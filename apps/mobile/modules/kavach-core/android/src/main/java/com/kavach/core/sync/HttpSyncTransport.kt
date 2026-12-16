package com.kavach.core.sync

import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.LocationRecordEntity
import com.kavach.core.db.OutboxItemEntity
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

/**
 * Lightweight HttpURLConnection transport for Kotlin background sync (zero external HTTP libs).
 */
class HttpSyncTransport(
  private val connectTimeoutMs: Int = 10_000,
  private val readTimeoutMs: Int = 15_000
) : SyncTransport {

  override fun postLocationsBatch(
    baseUrl: String,
    accessToken: String,
    payloadBytes: ByteArray,
    gzipped: Boolean
  ): HttpTransportResponse {
    val conn = (URL("${baseUrl.trimEnd('/')}/api/v1/locations").openConnection() as HttpURLConnection)
    return try {
      conn.requestMethod = "POST"
      conn.connectTimeout = connectTimeoutMs
      conn.readTimeout = readTimeoutMs
      conn.doOutput = true
      conn.setRequestProperty("Authorization", "Bearer $accessToken")
      conn.setRequestProperty("Content-Type", "application/json")
      if (gzipped) {
        conn.setRequestProperty("Content-Encoding", "gzip")
      }
      conn.outputStream.use { os ->
        os.write(payloadBytes)
      }
      readResponse(conn)
    } finally {
      conn.disconnect()
    }
  }

  override fun refreshTokens(
    baseUrl: String,
    refreshToken: String,
    deviceId: String
  ): HttpTransportResponse {
    val body = JSONObject().apply {
      put("refreshToken", refreshToken)
      put("deviceId", deviceId)
    }.toString()
    return postJson(
      url = "${baseUrl.trimEnd('/')}/api/v1/auth/refresh",
      accessToken = null,
      jsonBody = body
    )
  }

  override fun getContactAcknowledgement(
    baseUrl: String,
    accessToken: String,
    journeyId: String
  ): HttpTransportResponse {
    val conn = (URL("${baseUrl.trimEnd('/')}/api/v1/notification-events/acknowledgements?journeyId=${java.net.URLEncoder.encode(journeyId, Charsets.UTF_8.name())}").openConnection() as HttpURLConnection)
    return try {
      conn.requestMethod = "GET"
      conn.connectTimeout = connectTimeoutMs
      conn.readTimeout = readTimeoutMs
      conn.setRequestProperty("Authorization", "Bearer $accessToken")
      readResponse(conn)
    } finally {
      conn.disconnect()
    }
  }

  override fun getCurrentDevice(baseUrl: String, accessToken: String): HttpTransportResponse {
    val conn = (URL("${baseUrl.trimEnd('/')}/api/v1/devices/current").openConnection() as HttpURLConnection)
    return try {
      conn.requestMethod = "GET"
      conn.connectTimeout = connectTimeoutMs
      conn.readTimeout = readTimeoutMs
      conn.setRequestProperty("Authorization", "Bearer $accessToken")
      readResponse(conn)
    } finally {
      conn.disconnect()
    }
  }

  override fun sendOutboxRequest(
    method: String,
    url: String,
    accessToken: String,
    idempotencyKey: String,
    jsonBody: String
  ): HttpTransportResponse {
    val conn = (URL(url).openConnection() as HttpURLConnection)
    return try {
      conn.requestMethod = method
      conn.connectTimeout = connectTimeoutMs
      conn.readTimeout = readTimeoutMs
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "application/json")
      conn.setRequestProperty("Authorization", "Bearer $accessToken")
      conn.setRequestProperty("Idempotency-Key", idempotencyKey)
      conn.outputStream.use { os ->
        os.write(jsonBody.toByteArray(Charsets.UTF_8))
      }
      readResponse(conn)
    } finally {
      conn.disconnect()
    }
  }

  fun postJson(url: String, accessToken: String?, jsonBody: String): HttpTransportResponse {
    val conn = (URL(url).openConnection() as HttpURLConnection)
    return try {
      conn.requestMethod = "POST"
      conn.connectTimeout = connectTimeoutMs
      conn.readTimeout = readTimeoutMs
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "application/json")
      if (accessToken != null) {
        conn.setRequestProperty("Authorization", "Bearer $accessToken")
      }
      conn.outputStream.use { os ->
        os.write(jsonBody.toByteArray(Charsets.UTF_8))
      }
      readResponse(conn)
    } finally {
      conn.disconnect()
    }
  }

  private fun readResponse(conn: HttpURLConnection): HttpTransportResponse {
    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
    val text = stream?.use { s ->
      BufferedReader(InputStreamReader(s, Charsets.UTF_8)).readText()
    } ?: ""
    return HttpTransportResponse(statusCode = code, body = text)
  }
}

/**
 * DAO-backed SyncOutboxStore persisting sync watermarks, retry backoff state, and clock skew in SQLite.
 */
class DaoSyncOutboxStore(
  private val dao: KavachDatabaseDao
) : SyncOutboxStore {

  override fun getUnsyncedLocations(limit: Int): List<LocationRecordEntity> {
    return dao.getUnsyncedLocations(limit)
  }

  override fun markLocationsSynced(ids: List<String>) {
    dao.markLocationsSyncStatus(ids, 1)
  }

  override fun markLocationsPermanentlyFailed(ids: List<String>) {
    dao.markLocationsSyncStatus(ids, -1)
  }

  override fun getReadyOutboxItems(
    nowElapsedMs: Long,
    nowWallMs: Long,
    limit: Int
  ): List<OutboxItemEntity> {
    return dao.getReadyOutboxItems(nowElapsedMs, nowWallMs, limit)
  }

  override fun getPendingOutboxCount(): Long = dao.getPendingOutboxCount()

  override fun markOutboxSynced(id: String) {
    dao.markOutboxStatus(id, "synced")
  }

  override fun markOutboxFailed(id: String) {
    dao.markOutboxStatus(id, "failed")
  }

  override fun markOutboxRetry(
    id: String,
    retryCount: Int,
    nextAttemptAtElapsedMs: Long,
    nextAttemptAtWallMs: Long,
    reason: String
  ) {
    dao.markOutboxRetry(id, retryCount, nextAttemptAtElapsedMs, nextAttemptAtWallMs, reason)
  }

  override fun incrementMetric(metric: String, amount: Long, nowWallMs: Long) {
    dao.incrementMetricCounter(metric, amount, nowWallMs)
  }

  override fun getCircuitBreaker(): SyncCircuitBreakerState {
    val values = dao.getConfigValue(CONFIG_CIRCUIT_BREAKER)?.split(":") ?: return SyncCircuitBreakerState()
    return SyncCircuitBreakerState(
      consecutiveFailures = values.getOrNull(0)?.toIntOrNull() ?: 0,
      openUntilElapsedMs = values.getOrNull(1)?.toLongOrNull() ?: 0L
    )
  }

  override fun saveCircuitBreaker(state: SyncCircuitBreakerState) {
    dao.setConfigValue(
      CONFIG_CIRCUIT_BREAKER,
      "${state.consecutiveFailures}:${state.openUntilElapsedMs}",
      android.os.SystemClock.elapsedRealtime()
    )
  }

  override fun getRetryState(key: String): SyncRetryState {
    val raw = dao.getConfigValue(key) ?: return SyncRetryState()
    val parts = raw.split(':')
    val count = parts.getOrNull(0)?.toIntOrNull() ?: 0
    val nextMs = parts.getOrNull(1)?.toLongOrNull() ?: 0L
    return SyncRetryState(count, nextMs)
  }

  override fun saveRetryState(key: String, state: SyncRetryState) {
    dao.setConfigValue(
      key,
      "${state.retryCount}:${state.nextAttemptElapsedMs}",
      android.os.SystemClock.elapsedRealtime()
    )
  }

  override fun recordLastSyncWallMs(wallMs: Long, elapsedMs: Long) {
    dao.setLastSyncWallMs(wallMs, elapsedMs)
  }

  override fun recordClockSkewMs(skewMs: Long, elapsedMs: Long) {
    dao.setServerClockSkewMs(skewMs, elapsedMs)
  }

  override fun getActiveJourneyId(): String? = dao.getActiveJourney()?.id

  override fun markContactAcknowledged(journeyId: String, nowWallMs: Long) {
    dao.acknowledgeContact(journeyId, nowWallMs)
  }

  override fun recordSyncAudit(action: String, detail: String, wallMs: Long) {
    dao.insertAuditLog(
      action = action,
      resourceType = "sync",
      resourceId = "outbox",
      metadataJson = JSONObject().put("detail", detail.take(180)).toString(),
      wallClockMs = wallMs
    )
  }

  companion object {
    private const val CONFIG_CIRCUIT_BREAKER = "sync_circuit_breaker"
  }
}
