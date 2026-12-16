package com.kavach.core.sync

import com.kavach.core.auth.NativeTokenStore
import com.kavach.core.auth.StoredAuthSession
import com.kavach.core.db.LocationRecordEntity
import com.kavach.core.db.OutboxItemEntity
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.zip.GZIPOutputStream
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

data class HttpTransportResponse(
  val statusCode: Int,
  val body: String,
  val errorMessage: String? = null
)

interface SyncTransport {
  fun postLocationsBatch(
    baseUrl: String,
    accessToken: String,
    payloadBytes: ByteArray,
    gzipped: Boolean
  ): HttpTransportResponse

  fun refreshTokens(
    baseUrl: String,
    refreshToken: String,
    deviceId: String
  ): HttpTransportResponse

  fun getCurrentDevice(
    baseUrl: String,
    accessToken: String
  ): HttpTransportResponse

  fun sendOutboxRequest(
    method: String,
    url: String,
    accessToken: String,
    idempotencyKey: String,
    jsonBody: String
  ): HttpTransportResponse = HttpTransportResponse(501, "")

  fun getContactAcknowledgement(baseUrl: String, accessToken: String, journeyId: String): HttpTransportResponse =
    HttpTransportResponse(501, "")
}

interface SyncOutboxStore {
  fun getUnsyncedLocations(limit: Int): List<LocationRecordEntity>
  fun markLocationsSynced(ids: List<String>)
  fun markLocationsPermanentlyFailed(ids: List<String>)
  fun getReadyOutboxItems(nowElapsedMs: Long, nowWallMs: Long, limit: Int): List<OutboxItemEntity> = emptyList()
  fun getPendingOutboxCount(): Long = 0L
  fun markOutboxSynced(id: String) {}
  fun markOutboxFailed(id: String) {}
  fun markOutboxRetry(
    id: String,
    retryCount: Int,
    nextAttemptAtElapsedMs: Long,
    nextAttemptAtWallMs: Long,
    reason: String
  ) {}
  fun getRetryState(key: String): SyncRetryState
  fun saveRetryState(key: String, state: SyncRetryState)
  fun recordLastSyncWallMs(wallMs: Long, elapsedMs: Long)
  fun recordClockSkewMs(skewMs: Long, elapsedMs: Long)
  fun recordSyncAudit(action: String, detail: String, wallMs: Long)
  fun getActiveJourneyId(): String? = null
  fun markContactAcknowledged(journeyId: String, nowWallMs: Long) {}
  fun incrementMetric(metric: String, amount: Long = 1L, nowWallMs: Long) {}
  fun getCircuitBreaker(): SyncCircuitBreakerState = SyncCircuitBreakerState()
  fun saveCircuitBreaker(state: SyncCircuitBreakerState) {}
}

data class SyncCircuitBreakerState(
  val consecutiveFailures: Int = 0,
  val openUntilElapsedMs: Long = 0L
)

data class SyncRetryState(
  val retryCount: Int = 0,
  val nextAttemptElapsedMs: Long = 0L
)

interface SyncClock {
  fun elapsedRealtimeMs(): Long
  fun wallClockMs(): Long
}

object SystemSyncClock : SyncClock {
  override fun elapsedRealtimeMs(): Long = android.os.SystemClock.elapsedRealtime()
  override fun wallClockMs(): Long = System.currentTimeMillis()
}

sealed class SyncOutcome {
  data class Synced(
    val acceptedCount: Int,
    val duplicateCount: Int,
    val rejectedCount: Int,
    val clockSkewMs: Long?
  ) : SyncOutcome()

  data object NothingToSync : SyncOutcome()
  data object Unauthenticated : SyncOutcome()
  data class BackoffActive(val remainingMs: Long) : SyncOutcome()
  data class RetryLater(val retryCount: Int, val delayMs: Long, val reason: String) : SyncOutcome()
  data class PermanentFailure(val reason: String) : SyncOutcome()
  data class AuthRevoked(val reason: String) : SyncOutcome()
}

/**
 * Pure Kotlin synchronization coordinator for KAVACH background uploads.
 * Owns batching, gzip compression, exponential backoff with jitter, single-flight token refresh,
 * permanent vs transient error classification, and server clock skew estimation.
 */
class SyncEngine(
  private val tokenStore: NativeTokenStore,
  private val outboxStore: SyncOutboxStore,
  private val transport: SyncTransport,
  private val clock: SyncClock = SystemSyncClock,
  private val jitterProvider: () -> Double = { Random.nextDouble() },
  private val batchSize: Int = 50,
  private val baseBackoffMs: Long = 5_000L,
  private val maxBackoffMs: Long = 15 * 60_000L
) {
  private val refreshMutex = Any()

  @Synchronized
  fun syncPending(forceImmediate: Boolean = false): SyncOutcome {
    var session = tokenStore.getSession() ?: return SyncOutcome.Unauthenticated
    session = syncContactAcknowledgement(session)

    val nowElapsed = clock.elapsedRealtimeMs()
    val outboxResult = syncPriorityOutbox(session)
    if (outboxResult.retryLater) {
      return SyncOutcome.RetryLater(
        1,
        outboxResult.retryDelayMs,
        outboxResult.failureReason ?: "OUTBOX_RETRY"
      )
    }
    // Do not let a location batch run while priority work remains queued.
    if (outboxResult.hasMore) {
      return SyncOutcome.Synced(outboxResult.processed, outboxResult.duplicateCount, 0, null)
    }

    val circuit = outboxStore.getCircuitBreaker()
    if (!forceImmediate && circuit.openUntilElapsedMs > nowElapsed) {
      return if (outboxResult.processed > 0) {
        SyncOutcome.Synced(outboxResult.processed, outboxResult.duplicateCount, 0, null)
      } else {
        SyncOutcome.RetryLater(1, circuit.openUntilElapsedMs - nowElapsed, "BACKEND_CIRCUIT_OPEN")
      }
    }

    val retryState = outboxStore.getRetryState(RETRY_KEY_LOCATIONS)
    if (!forceImmediate && retryState.nextAttemptElapsedMs > nowElapsed) {
      return if (outboxResult.processed > 0 || outboxResult.duplicateCount > 0) {
        SyncOutcome.Synced(outboxResult.processed, outboxResult.duplicateCount, 0, null)
      } else {
        SyncOutcome.BackoffActive(retryState.nextAttemptElapsedMs - nowElapsed)
      }
    }

    val pending = outboxStore.getUnsyncedLocations(
      minOf(batchSize.coerceIn(1, OutboxQueuePolicy.MAX_LOCATION_BATCH_RECORDS), OutboxQueuePolicy.MAX_LOCATION_BATCH_RECORDS)
    )
    if (pending.isEmpty()) {
      return if (outboxResult.processed > 0 || outboxResult.duplicateCount > 0) {
        SyncOutcome.Synced(outboxResult.processed, outboxResult.duplicateCount, 0, null)
      } else {
        SyncOutcome.NothingToSync
      }
    }

    // Proactively refresh if access token expires within 60 seconds
    if (session.expiresAtEpochMs <= clock.wallClockMs() + 60_000L) {
      val refreshed = refreshSingleFlight(session)
      if (refreshed == null) {
        return SyncOutcome.AuthRevoked("REFRESH_FAILED")
      }
      session = refreshed
    }

    val jsonPayload = buildBatchJson(session.deviceId, pending)
    val gzippedBytes = gzipCompress(jsonPayload.toByteArray(Charsets.UTF_8))

    var reqStartWall = clock.wallClockMs()
    var response = try {
      transport.postLocationsBatch(
        baseUrl = session.baseUrl,
        accessToken = session.accessToken,
        payloadBytes = gzippedBytes,
        gzipped = true
      )
    } catch (io: IOException) {
      return scheduleTransientRetry(retryState, "NETWORK_IO: ${io.message ?: "unavailable"}")
    }
    var reqEndWall = clock.wallClockMs()

    // Retry once after single-flight token refresh on 401 Unauthorized
    if (response.statusCode == 401) {
      val refreshed = refreshSingleFlight(session)
        ?: return SyncOutcome.AuthRevoked("TOKEN_REFRESH_REVOKED")
      session = refreshed
      reqStartWall = clock.wallClockMs()
      response = try {
        transport.postLocationsBatch(
          baseUrl = session.baseUrl,
          accessToken = session.accessToken,
          payloadBytes = gzippedBytes,
          gzipped = true
        )
      } catch (io: IOException) {
        return scheduleTransientRetry(retryState, "NETWORK_IO_AFTER_REFRESH")
      }
      reqEndWall = clock.wallClockMs()

      if (response.statusCode == 401) {
        tokenStore.clearSession("UNAUTHORIZED_AFTER_REFRESH")
        outboxStore.recordSyncAudit("sync.auth_revoked", "401 after refresh", reqEndWall)
        return SyncOutcome.AuthRevoked("UNAUTHORIZED_AFTER_REFRESH")
      }
    }

    return when (response.statusCode) {
      in 200..299 -> {
        val locationOutcome = handleBatchSuccess(
          responseBody = response.body,
          pending = pending,
          reqStartWall = reqStartWall,
          reqEndWall = reqEndWall
        )
        locationOutcome.copy(
          acceptedCount = locationOutcome.acceptedCount + outboxResult.processed,
          duplicateCount = locationOutcome.duplicateCount + outboxResult.duplicateCount
        )
      }
      400, 404, 422 -> {
        // Permanent payload rejection (do not infinite-retry malformed records)
        outboxStore.markLocationsPermanentlyFailed(pending.map { it.id })
        outboxStore.saveRetryState(RETRY_KEY_LOCATIONS, SyncRetryState(0, 0L))
        tokenStore.updateLastSyncError("PERMANENT_HTTP_${response.statusCode}")
        outboxStore.recordSyncAudit(
          "sync.permanent_error",
          "HTTP ${response.statusCode}",
          clock.wallClockMs()
        )
        SyncOutcome.PermanentFailure("HTTP_${response.statusCode}")
      }
      403 -> {
        tokenStore.updateLastSyncError("FORBIDDEN_403")
        outboxStore.recordSyncAudit("sync.forbidden", "HTTP 403", clock.wallClockMs())
        SyncOutcome.PermanentFailure("FORBIDDEN_403")
      }
      429, in 500..599 -> scheduleTransientRetry(retryState, "HTTP_${response.statusCode}")
      else -> scheduleTransientRetry(retryState, "HTTP_${response.statusCode}")
    }
  }

  private fun syncContactAcknowledgement(initialSession: StoredAuthSession): StoredAuthSession {
    val journeyId = outboxStore.getActiveJourneyId() ?: return initialSession
    var session = initialSession
    val response = try {
      transport.getContactAcknowledgement(session.baseUrl, session.accessToken, journeyId)
    } catch (_: IOException) {
      return session
    }
    val resolved = if (response.statusCode == 401) {
      refreshSingleFlight(session)?.let { refreshed ->
        session = refreshed
        try { transport.getContactAcknowledgement(session.baseUrl, session.accessToken, journeyId) } catch (_: IOException) { return session }
      } ?: return session
    } else response
    if (resolved.statusCode in 200..299) {
      val acknowledged = try { JSONObject(resolved.body).optBoolean("acknowledged", false) } catch (_: Throwable) { false }
      if (acknowledged) outboxStore.markContactAcknowledged(journeyId, clock.wallClockMs())
    }
    return session
  }

  private data class OutboxDrainResult(
    val processed: Int = 0,
    val duplicateCount: Int = 0,
    val hasMore: Boolean = false,
    val retryLater: Boolean = false,
    val retryDelayMs: Long = 0L,
    val failureReason: String? = null
  )

  private fun syncPriorityOutbox(initialSession: StoredAuthSession): OutboxDrainResult {
    var session = initialSession
    val nowElapsed = clock.elapsedRealtimeMs()
    val nowWall = clock.wallClockMs()
    val items = outboxStore.getReadyOutboxItems(
      nowElapsed,
      nowWall,
      OutboxQueuePolicy.MAX_BATCH_ITEMS + 1
    )
    if (items.isEmpty()) return OutboxDrainResult()

    val circuit = outboxStore.getCircuitBreaker()
    val emergencyProbe = items.firstOrNull()?.let { OutboxQueuePolicy.isEmergency(it.type) } == true
    if (circuit.openUntilElapsedMs > nowElapsed && !emergencyProbe) {
      return OutboxDrainResult(
        hasMore = true,
        retryLater = true,
        retryDelayMs = circuit.openUntilElapsedMs - nowElapsed,
        failureReason = "BACKEND_CIRCUIT_OPEN"
      )
    }

    val batch = items.take(OutboxQueuePolicy.MAX_BATCH_ITEMS)
    var processed = 0
    var duplicates = 0
    for (item in batch) {
      val supported = item.type.startsWith("journey.") ||
        item.type.startsWith("emergency.") ||
        item.type.startsWith("escalation.") ||
        item.type.startsWith("alert.") ||
        item.type.startsWith("health.") ||
        item.type == "notification.event"
      if (!supported) {
        outboxStore.markOutboxFailed(item.id)
        outboxStore.recordSyncAudit("sync.unsupported_outbox_type", item.type, nowWall)
        continue
      }
      val parsed = try {
        JSONObject(item.payload)
      } catch (_: Throwable) {
        outboxStore.markOutboxFailed(item.id)
        outboxStore.recordSyncAudit("sync.invalid_outbox_payload", item.type, nowWall)
        continue
      }
      val method = parsed.optString("method", "POST").uppercase()
      val apiPath = parsed.optString("path", "")
      val body = parsed.optJSONObject("body")?.toString() ?: "{}"
      if (apiPath.isBlank() || !apiPath.startsWith("/api/v1/")) {
        outboxStore.markOutboxFailed(item.id)
        outboxStore.recordSyncAudit("sync.invalid_outbox_path", item.type, nowWall)
        continue
      }

      val url = "${session.baseUrl.trimEnd('/')}$apiPath"
      var response = try {
        transport.sendOutboxRequest(method, url, session.accessToken, item.id, body)
      } catch (error: IOException) {
        return retryOutbox(item, nowElapsed, nowWall, "NETWORK_IO:${error.message ?: "unavailable"}", items.size > batch.size)
      }
      if (response.statusCode == 401) {
        session = refreshSingleFlight(session) ?: return OutboxDrainResult(
          hasMore = true,
          retryLater = true,
          retryDelayMs = 30_000L,
          failureReason = "AUTH_REFRESH_FAILED"
        )
        response = try {
          transport.sendOutboxRequest(method, url, session.accessToken, item.id, body)
        } catch (error: IOException) {
          return retryOutbox(item, nowElapsed, nowWall, "NETWORK_IO_AFTER_REFRESH:${error.message ?: "unavailable"}", items.size > batch.size)
        }
      }

      when {
        response.statusCode in 200..299 -> {
          val duplicate = try {
            JSONObject(response.body).optBoolean("duplicate", false)
          } catch (_: Throwable) { false }
          outboxStore.markOutboxSynced(item.id)
          processed += 1
          if (duplicate) {
            duplicates += 1
            outboxStore.incrementMetric("sync.duplicate_events", 1L, nowWall)
          }
          outboxStore.saveCircuitBreaker(SyncCircuitBreakerState())
        }
        response.statusCode == 409 -> {
          outboxStore.markOutboxSynced(item.id)
          processed += 1
          duplicates += 1
          outboxStore.incrementMetric("sync.duplicate_events", 1L, nowWall)
          outboxStore.saveCircuitBreaker(SyncCircuitBreakerState())
        }
        OutboxQueuePolicy.isPermanentFailure(response.statusCode) || response.statusCode == 403 -> {
          outboxStore.markOutboxFailed(item.id)
          outboxStore.recordSyncAudit(
            "sync.outbox_permanent_failure",
            "type=${item.type};http=${response.statusCode}",
            nowWall
          )
        }
        else -> return retryOutbox(
          item,
          nowElapsed,
          nowWall,
          "HTTP_${response.statusCode}",
          items.size > batch.size
        )
      }
    }
    return OutboxDrainResult(
      processed = processed,
      duplicateCount = duplicates,
      // A full batch yields to a subsequent WorkManager run before any locations are sent.
      hasMore = items.size > batch.size || batch.size == OutboxQueuePolicy.MAX_BATCH_ITEMS
    )
  }

  private fun retryOutbox(
    item: OutboxItemEntity,
    nowElapsed: Long,
    nowWall: Long,
    reason: String,
    hasMore: Boolean
  ): OutboxDrainResult {
    val attempts = item.retryCount + 1
    if (attempts >= OutboxQueuePolicy.MAX_ATTEMPTS) {
      outboxStore.markOutboxFailed(item.id)
      outboxStore.recordSyncAudit("sync.outbox_retry_exhausted", "type=${item.type};reason=$reason", nowWall)
      return OutboxDrainResult(hasMore = hasMore)
    }
    val delayMs = OutboxQueuePolicy.retryDelayMs(attempts, jitterProvider())
    outboxStore.markOutboxRetry(item.id, attempts, nowElapsed + delayMs, nowWall + delayMs, reason)
    val current = outboxStore.getCircuitBreaker()
    val failures = current.consecutiveFailures + 1
    val openUntil = if (failures >= OutboxQueuePolicy.CIRCUIT_FAILURE_THRESHOLD) {
      nowElapsed + OutboxQueuePolicy.CIRCUIT_OPEN_MS
    } else current.openUntilElapsedMs
    outboxStore.saveCircuitBreaker(SyncCircuitBreakerState(failures, openUntil))
    outboxStore.incrementMetric("sync.failures", 1L, nowWall)
    tokenStore.updateLastSyncError(reason)
    return OutboxDrainResult(
      hasMore = true,
      retryLater = true,
      retryDelayMs = delayMs,
      failureReason = reason
    )
  }

  /**
   * Synchronizes server clock skew via `GET /api/v1/devices/current`.
   */
  fun syncClockSkew(): Long? {
    var session = tokenStore.getSession() ?: return null
    var startWall = clock.wallClockMs()
    var resp = try {
      transport.getCurrentDevice(session.baseUrl, session.accessToken)
    } catch (_: IOException) {
      return null
    }
    var endWall = clock.wallClockMs()

    if (resp.statusCode == 401) {
      session = refreshSingleFlight(session) ?: return null
      startWall = clock.wallClockMs()
      resp = try {
        transport.getCurrentDevice(session.baseUrl, session.accessToken)
      } catch (_: IOException) {
        return null
      }
      endWall = clock.wallClockMs()
    }

    if (resp.statusCode !in 200..299) return null
    val serverTimeMs = extractJsonLong(resp.body, "serverTimeMs") ?: return null
    val midpointWall = (startWall + endWall) / 2L
    val skewMs = serverTimeMs - midpointWall
    val elapsed = clock.elapsedRealtimeMs()
    tokenStore.updateClockSkew(skewMs)
    outboxStore.recordClockSkewMs(skewMs, elapsed)
    return skewMs
  }

  private fun handleBatchSuccess(
    responseBody: String,
    pending: List<LocationRecordEntity>,
    reqStartWall: Long,
    reqEndWall: Long
  ): SyncOutcome.Synced {
    val parsedStatuses = parseBatchItemStatuses(responseBody)
    val toMarkSynced = mutableListOf<String>()
    val toMarkRejected = mutableListOf<String>()

    var acceptedCount = 0
    var duplicateCount = 0
    var rejectedCount = 0

    for (rec in pending) {
      when (parsedStatuses[rec.id]) {
        "accepted" -> {
          toMarkSynced.add(rec.id)
          acceptedCount += 1
        }
        "duplicate" -> {
          toMarkSynced.add(rec.id)
          duplicateCount += 1
        }
        "rejected" -> {
          toMarkRejected.add(rec.id)
          rejectedCount += 1
        }
        else -> {
          // If server returned 200 without individual breakdown, treat batch as synced.
          toMarkSynced.add(rec.id)
          acceptedCount += 1
        }
      }
    }

    outboxStore.markLocationsSynced(toMarkSynced)
    if (toMarkRejected.isNotEmpty()) {
      outboxStore.markLocationsPermanentlyFailed(toMarkRejected)
      outboxStore.recordSyncAudit(
        "sync.items_rejected",
        "rejected=${toMarkRejected.size}",
        reqEndWall
      )
    }

    outboxStore.saveRetryState(RETRY_KEY_LOCATIONS, SyncRetryState(0, 0L))
    outboxStore.saveCircuitBreaker(SyncCircuitBreakerState())
    outboxStore.incrementMetric("sync.success", 1L, reqEndWall)
    val elapsed = clock.elapsedRealtimeMs()
    outboxStore.recordLastSyncWallMs(reqEndWall, elapsed)
    tokenStore.updateLastSyncError(null)

    val serverTimeMs = extractJsonLong(responseBody, "serverTimeMs")
    var skewMs: Long? = null
    if (serverTimeMs != null) {
      val midpoint = (reqStartWall + reqEndWall) / 2L
      skewMs = serverTimeMs - midpoint
      tokenStore.updateClockSkew(skewMs)
      outboxStore.recordClockSkewMs(skewMs, elapsed)
    }

    return SyncOutcome.Synced(
      acceptedCount = acceptedCount,
      duplicateCount = duplicateCount,
      rejectedCount = rejectedCount,
      clockSkewMs = skewMs
    )
  }

  private fun refreshSingleFlight(staleSession: StoredAuthSession): StoredAuthSession? {
    synchronized(refreshMutex) {
      val latest = tokenStore.getSession() ?: return null
      // Another worker thread already refreshed this token while we waited on mutex
      if (latest.refreshToken != staleSession.refreshToken) {
        return latest
      }

      val reqStartWall = clock.wallClockMs()
      val resp = try {
        transport.refreshTokens(latest.baseUrl, latest.refreshToken, latest.deviceId)
      } catch (_: IOException) {
        return null
      }
      val reqEndWall = clock.wallClockMs()

      if (resp.statusCode == 401 || resp.statusCode == 403) {
        tokenStore.clearSession("REFRESH_REJECTED_${resp.statusCode}")
        outboxStore.recordSyncAudit(
          "sync.refresh_revoked",
          "HTTP ${resp.statusCode}",
          reqEndWall
        )
        return null
      }

      if (resp.statusCode !in 200..299) {
        return null
      }

      val nextAccess = extractJsonString(resp.body, "accessToken") ?: return null
      val nextRefresh = extractJsonString(resp.body, "refreshToken") ?: return null
      val expiresInSec = extractJsonLong(resp.body, "expiresInSeconds") ?: 900L
      val serverTimeMs = extractJsonLong(resp.body, "serverTimeMs")

      val skewMs = if (serverTimeMs != null) {
        serverTimeMs - ((reqStartWall + reqEndWall) / 2L)
      } else {
        latest.serverClockSkewMs
      }

      val updated = latest.copy(
        accessToken = nextAccess,
        refreshToken = nextRefresh,
        expiresAtEpochMs = reqEndWall + (expiresInSec * 1000L),
        serverClockSkewMs = skewMs,
        lastSyncError = null
      )
      tokenStore.saveSession(updated)
      if (serverTimeMs != null) {
        outboxStore.recordClockSkewMs(skewMs, clock.elapsedRealtimeMs())
      }
      return updated
    }
  }

  private fun scheduleTransientRetry(
    current: SyncRetryState,
    reason: String
  ): SyncOutcome.RetryLater {
    val nextAttempt = current.retryCount + 1
    val exp = (baseBackoffMs.toDouble() * 2.0.pow((nextAttempt - 1).coerceAtMost(10))).toLong()
    val capped = min(maxBackoffMs, exp)
    val jitterFactor = 0.5 + (0.5 * jitterProvider().coerceIn(0.0, 1.0))
    val delayMs = (capped * jitterFactor).toLong().coerceAtLeast(1_000L)

    val nowElapsed = clock.elapsedRealtimeMs()
    outboxStore.saveRetryState(
      RETRY_KEY_LOCATIONS,
      SyncRetryState(retryCount = nextAttempt, nextAttemptElapsedMs = nowElapsed + delayMs)
    )
    val breaker = outboxStore.getCircuitBreaker()
    val failures = breaker.consecutiveFailures + 1
    outboxStore.saveCircuitBreaker(
      SyncCircuitBreakerState(
        failures,
        if (failures >= OutboxQueuePolicy.CIRCUIT_FAILURE_THRESHOLD) {
          nowElapsed + OutboxQueuePolicy.CIRCUIT_OPEN_MS
        } else breaker.openUntilElapsedMs
      )
    )
    outboxStore.incrementMetric("sync.failures", 1L, clock.wallClockMs())
    tokenStore.updateLastSyncError(reason)
    return SyncOutcome.RetryLater(nextAttempt, delayMs, reason)
  }

  companion object {
    private const val RETRY_KEY_LOCATIONS = "sync_retry_locations"

    fun gzipCompress(data: ByteArray): ByteArray {
      val bos = ByteArrayOutputStream()
      GZIPOutputStream(bos).use { gzip ->
        gzip.write(data)
      }
      return bos.toByteArray()
    }

    fun buildBatchJson(deviceId: String, records: List<LocationRecordEntity>): String {
      val sb = StringBuilder(records.size * 220)
      sb.append("{\"records\":[")
      records.forEachIndexed { idx, rec ->
        if (idx > 0) sb.append(',')
        val recordedIso = DateTimeFormatter.ISO_INSTANT.format(
          Instant.ofEpochMilli(rec.wallClockMs).atOffset(ZoneOffset.UTC)
        )
        sb.append('{')
        sb.append("\"id\":\"").append(escapeJson(rec.id)).append("\",")
        sb.append("\"deviceId\":\"").append(escapeJson(deviceId)).append("\",")
        sb.append("\"clientSeq\":").append(rec.clientSeq).append(',')
        sb.append("\"latitude\":").append(rec.latitude).append(',')
        sb.append("\"longitude\":").append(rec.longitude).append(',')
        sb.append("\"accuracy\":").append(rec.accuracy).append(',')
        sb.append("\"altitude\":").append(rec.altitude?.toString() ?: "null").append(',')
        sb.append("\"speed\":").append(rec.speed?.toString() ?: "null").append(',')
        sb.append("\"bearing\":").append(rec.bearing?.toString() ?: "null").append(',')
        sb.append("\"provider\":\"").append(escapeJson(rec.provider)).append("\",")
        sb.append("\"isMock\":").append(rec.isMock).append(',')
        sb.append("\"batteryLevel\":").append(rec.batteryLevel).append(',')
        sb.append("\"networkStatus\":\"").append(escapeJson(rec.networkStatus)).append("\",")
        sb.append("\"recordedAt\":\"").append(recordedIso).append('"')
        sb.append('}')
      }
      sb.append("]}")
      return sb.toString()
    }

    private fun escapeJson(value: String): String {
      val sb = StringBuilder(value.length)
      for (ch in value) {
        when (ch) {
          '"' -> sb.append("\\\"")
          '\\' -> sb.append("\\\\")
          '\n' -> sb.append("\\n")
          '\r' -> sb.append("\\r")
          '\t' -> sb.append("\\t")
          else -> sb.append(ch)
        }
      }
      return sb.toString()
    }

    private fun extractJsonString(json: String, field: String): String? {
      val regex = Regex("\"${Regex.escape(field)}\"\\s*:\\s*\"([^\"]+)\"")
      return regex.find(json)?.groupValues?.getOrNull(1)
    }

    private fun extractJsonLong(json: String, field: String): Long? {
      val regex = Regex("\"${Regex.escape(field)}\"\\s*:\\s*(-?\\d+)")
      return regex.find(json)?.groupValues?.getOrNull(1)?.toLongOrNull()
    }

    private fun parseBatchItemStatuses(json: String): Map<String, String> {
      val map = HashMap<String, String>()
      val itemRegex = Regex("\\{[^{}]*?\"id\"\\s*:\\s*\"([^\"]+)\"[^{}]*?\"status\"\\s*:\\s*\"(accepted|duplicate|rejected)\"[^{}]*?\\}")
      for (match in itemRegex.findAll(json)) {
        val id = match.groupValues[1]
        val status = match.groupValues[2]
        map[id] = status
      }
      if (map.isEmpty()) {
        val altRegex = Regex("\\{[^{}]*?\"status\"\\s*:\\s*\"(accepted|duplicate|rejected)\"[^{}]*?\"id\"\\s*:\\s*\"([^\"]+)\"[^{}]*?\\}")
        for (match in altRegex.findAll(json)) {
          val status = match.groupValues[1]
          val id = match.groupValues[2]
          map[id] = status
        }
      }
      return map
    }
  }
}
