package com.kavach.core.sync

import com.kavach.core.auth.NativeTokenStore
import com.kavach.core.auth.StoredAuthSession
import com.kavach.core.auth.TokenStorageBackend
import com.kavach.core.db.AesGcmCipherCore
import com.kavach.core.db.LocationRecordEntity
import com.kavach.core.db.OutboxItemEntity
import com.kavach.core.db.UuidV7Generator
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.zip.GZIPInputStream
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class InMemoryTokenBackend : TokenStorageBackend {
  val store = HashMap<String, String>()
  override fun readEncrypted(key: String): String? = store[key]
  override fun writeEncrypted(key: String, value: String) {
    store[key] = value
  }
  override fun delete(key: String) {
    store.remove(key)
  }
}

private class FakeSyncClock(
  var elapsedMs: Long = 10_000L,
  var wallMs: Long = 1_765_000_000_000L
) : SyncClock {
  override fun elapsedRealtimeMs(): Long = elapsedMs
  override fun wallClockMs(): Long = wallMs
}

private class FakeOutboxStore : SyncOutboxStore {
  val records = mutableListOf<LocationRecordEntity>()
  val retryStates = HashMap<String, SyncRetryState>()
  var lastSyncWallMs: Long? = null
  var clockSkewMs: Long = 0L
  val auditLogs = mutableListOf<Pair<String, String>>()
  val metrics = mutableMapOf<String, Long>()
  var circuit = SyncCircuitBreakerState()

  override fun getUnsyncedLocations(limit: Int): List<LocationRecordEntity> {
    return records.filter { !it.synced && !it.pinnedByEmergency || !it.synced }
      .filter { !permanentlyFailed.contains(it.id) && !syncedIds.contains(it.id) }
      .sortedBy { it.clientSeq }
      .take(limit)
  }

  val syncedIds = HashSet<String>()
  val permanentlyFailed = HashSet<String>()
  val outboxItems = mutableListOf<OutboxItemEntity>()
  val syncedOutboxIds = HashSet<String>()
  val failedOutboxIds = HashSet<String>()

  override fun getReadyOutboxItems(nowElapsedMs: Long, nowWallMs: Long, limit: Int): List<OutboxItemEntity> {
    return outboxItems
      .filter { !syncedOutboxIds.contains(it.id) && !failedOutboxIds.contains(it.id) }
      .sortedBy { OutboxQueuePolicy.queueClass(it.type).priority * -1 }
      .take(limit)
  }

  override fun markOutboxSynced(id: String) {
    syncedOutboxIds.add(id)
  }

  override fun markOutboxFailed(id: String) {
    failedOutboxIds.add(id)
  }

  override fun markOutboxRetry(
    id: String,
    retryCount: Int,
    nextAttemptAtElapsedMs: Long,
    nextAttemptAtWallMs: Long,
    reason: String
  ) {
    outboxItems.replaceAll { row ->
      if (row.id == id) row.copy(retryCount = retryCount, nextAttemptAtElapsedMs = nextAttemptAtElapsedMs,
        nextAttemptAtWallMs = nextAttemptAtWallMs, lastError = reason) else row
    }
  }

  override fun incrementMetric(metric: String, amount: Long, nowWallMs: Long) {
    metrics[metric] = (metrics[metric] ?: 0L) + amount
  }

  override fun getCircuitBreaker(): SyncCircuitBreakerState = circuit

  override fun saveCircuitBreaker(state: SyncCircuitBreakerState) {
    circuit = state
  }

  override fun markLocationsSynced(ids: List<String>) {
    syncedIds.addAll(ids)
  }

  override fun markLocationsPermanentlyFailed(ids: List<String>) {
    permanentlyFailed.addAll(ids)
  }

  override fun getRetryState(key: String): SyncRetryState = retryStates[key] ?: SyncRetryState()

  override fun saveRetryState(key: String, state: SyncRetryState) {
    retryStates[key] = state
  }

  override fun recordLastSyncWallMs(wallMs: Long, elapsedMs: Long) {
    lastSyncWallMs = wallMs
  }

  override fun recordClockSkewMs(skewMs: Long, elapsedMs: Long) {
    clockSkewMs = skewMs
  }

  override fun recordSyncAudit(action: String, detail: String, wallMs: Long) {
    auditLogs.add(action to detail)
  }
}

class SyncEngineTest {
  private fun createTokenStore(): Pair<NativeTokenStore, InMemoryTokenBackend> {
    val backend = InMemoryTokenBackend()
    val key = SecretKeySpec(ByteArray(32) { (it + 1).toByte() }, "AES")
    val cipher = AesGcmCipherCore(keyProvider = { key })
    val store = NativeTokenStore(backend, cipher)
    return store to backend
  }

  private fun sampleLocation(seq: Long, wallMs: Long = 1_765_000_000_000L): LocationRecordEntity {
    return LocationRecordEntity(
      id = UuidV7Generator.generate(wallMs),
      clientSeq = seq,
      latitude = 28.6139,
      longitude = 77.2090,
      accuracy = 6.5,
      altitude = 215.0,
      speed = 1.2,
      bearing = 90.0,
      provider = "fused",
      isMock = false,
      qualityState = "HIGH_CONFIDENCE",
      batteryLevel = 88,
      networkStatus = "online_cellular",
      elapsedRealtimeMs = 10_000L + seq * 1000L,
      wallClockMs = wallMs + seq * 1000L
    )
  }

  @Test
  fun encryptsTokensAtRestAndNeverExposesTokensInPublicStatus() {
    val (tokenStore, backend) = createTokenStore()
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "secret-access-jwt",
        refreshToken = "secret-refresh-opaque",
        expiresAtEpochMs = 2_000_000_000_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )

    val rawStored = backend.store.values.joinToString("|")
    assertFalse(rawStored.contains("secret-access-jwt"))
    assertFalse(rawStored.contains("secret-refresh-opaque"))

    val publicStatus = tokenStore.getPublicStatus(lastSyncWallMs = 1234L, pendingOutboxCount = 2L)
    assertTrue(publicStatus.authenticated)
    assertEquals("user-1", publicStatus.userId)
    assertEquals("dev-1", publicStatus.deviceId)
    assertEquals(2L, publicStatus.pendingOutboxCount)
  }

  @Test
  fun uploadsGzippedBatchHandlesDuplicatesRejectsAndClockSkew() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock(elapsedMs = 50_000L, wallMs = 1_765_000_000_000L)
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "acc-1",
        refreshToken = "ref-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )

    val outbox = FakeOutboxStore()
    val loc1 = sampleLocation(1)
    val loc2 = sampleLocation(2)
    val loc3 = sampleLocation(3)
    outbox.records.addAll(listOf(loc1, loc2, loc3))

    var capturedGzipped = false
    var capturedDecompressedJson = ""
    val serverWallMs = clock.wallMs + 4_500L

    val transport = object : SyncTransport {
      override fun postLocationsBatch(
        baseUrl: String,
        accessToken: String,
        payloadBytes: ByteArray,
        gzipped: Boolean
      ): HttpTransportResponse {
        capturedGzipped = gzipped
        capturedDecompressedJson = GZIPInputStream(ByteArrayInputStream(payloadBytes))
          .bufferedReader(Charsets.UTF_8)
          .readText()
        return HttpTransportResponse(
          statusCode = 200,
          body = """
            {
              "acceptedCount": 1,
              "duplicateCount": 1,
              "rejectedCount": 1,
              "serverTimeMs": $serverWallMs,
              "results": [
                {"id":"${loc1.id}","clientSeq":1,"status":"accepted"},
                {"id":"${loc2.id}","clientSeq":2,"status":"duplicate"},
                {"id":"${loc3.id}","clientSeq":3,"status":"rejected","errorCode":"VALIDATION_ERROR"}
              ]
            }
          """.trimIndent()
        )
      }

      override fun refreshTokens(baseUrl: String, refreshToken: String, deviceId: String) =
        error("unused")

      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")
    }

    val engine = SyncEngine(tokenStore, outbox, transport, clock)
    val outcome = engine.syncPending()

    assertTrue(outcome is SyncOutcome.Synced)
    val synced = outcome as SyncOutcome.Synced
    assertEquals(1, synced.acceptedCount)
    assertEquals(1, synced.duplicateCount)
    assertEquals(1, synced.rejectedCount)
    assertEquals(4_500L, synced.clockSkewMs)
    assertTrue(capturedGzipped)
    assertTrue(capturedDecompressedJson.contains(loc1.id))
    assertTrue(outbox.syncedIds.containsAll(listOf(loc1.id, loc2.id)))
    assertTrue(outbox.permanentlyFailed.contains(loc3.id))
    assertEquals(4_500L, outbox.clockSkewMs)
    assertEquals(0, outbox.getUnsyncedLocations(10).size)
  }

  @Test
  fun appliesExponentialBackoffWithJitterAndRecoversWhenNetworkReturns() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock(elapsedMs = 10_000L, wallMs = 1_765_000_000_000L)
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "acc-1",
        refreshToken = "ref-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )
    val outbox = FakeOutboxStore()
    val loc1 = sampleLocation(1)
    outbox.records.add(loc1)

    var failNetwork = true
    val transport = object : SyncTransport {
      override fun postLocationsBatch(
        baseUrl: String,
        accessToken: String,
        payloadBytes: ByteArray,
        gzipped: Boolean
      ): HttpTransportResponse {
        if (failNetwork) {
          throw IOException("Network unreachable")
        }
        return HttpTransportResponse(
          statusCode = 200,
          body = """{"acceptedCount":1,"duplicateCount":0,"rejectedCount":0,"serverTimeMs":${clock.wallMs},"results":[{"id":"${loc1.id}","clientSeq":1,"status":"accepted"}]}"""
        )
      }

      override fun refreshTokens(baseUrl: String, refreshToken: String, deviceId: String) =
        error("unused")

      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")
    }

    val engine = SyncEngine(
      tokenStore = tokenStore,
      outboxStore = outbox,
      transport = transport,
      clock = clock,
      jitterProvider = { 1.0 },
      baseBackoffMs = 5_000L
    )

    val retry1 = engine.syncPending() as SyncOutcome.RetryLater
    assertEquals(1, retry1.retryCount)
    assertEquals(5_000L, retry1.delayMs)

    // Before backoff elapses, engine skips network call
    clock.elapsedMs += 2_000L
    val active = engine.syncPending()
    assertTrue(active is SyncOutcome.BackoffActive)

    // Advance past backoff and restore network
    clock.elapsedMs += 5_000L
    failNetwork = false
    val recovered = engine.syncPending()
    assertTrue(recovered is SyncOutcome.Synced)
    assertTrue(outbox.syncedIds.contains(loc1.id))
  }

  @Test
  fun refreshesTokenOn401AndClearsSessionWhenRefreshRevoked() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock(elapsedMs = 10_000L, wallMs = 1_765_000_000_000L)
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "expired-access",
        refreshToken = "valid-refresh-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )
    val outbox = FakeOutboxStore()
    val loc1 = sampleLocation(1)
    outbox.records.add(loc1)

    var refreshCount = 0
    var allowRefresh = true
    val transport = object : SyncTransport {
      override fun postLocationsBatch(
        baseUrl: String,
        accessToken: String,
        payloadBytes: ByteArray,
        gzipped: Boolean
      ): HttpTransportResponse {
        if (accessToken != "fresh-access-2") {
          return HttpTransportResponse(401, """{"error":{"code":"UNAUTHORIZED"}}""")
        }
        return HttpTransportResponse(
          200,
          """{"acceptedCount":1,"duplicateCount":0,"rejectedCount":0,"serverTimeMs":${clock.wallMs},"results":[{"id":"${loc1.id}","clientSeq":1,"status":"accepted"}]}"""
        )
      }

      override fun refreshTokens(
        baseUrl: String,
        refreshToken: String,
        deviceId: String
      ): HttpTransportResponse {
        refreshCount += 1
        if (!allowRefresh) {
          return HttpTransportResponse(401, """{"error":{"code":"UNAUTHORIZED"}}""")
        }
        return HttpTransportResponse(
          200,
          """{"accessToken":"fresh-access-2","refreshToken":"fresh-refresh-2","expiresInSeconds":900,"serverTimeMs":${clock.wallMs}}"""
        )
      }

      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")
    }

    val engine = SyncEngine(tokenStore, outbox, transport, clock)
    val outcome = engine.syncPending()
    assertTrue(outcome is SyncOutcome.Synced)
    assertEquals(1, refreshCount)
    assertEquals("fresh-refresh-2", tokenStore.getSession()?.refreshToken)

    // Now simulate revoked refresh on subsequent 401
    val loc2 = sampleLocation(2)
    outbox.records.add(loc2)
    allowRefresh = false
    tokenStore.saveSession(tokenStore.getSession()!!.copy(accessToken = "stale-again"))
    val revokedOutcome = engine.syncPending()
    assertTrue(revokedOutcome is SyncOutcome.AuthRevoked)
    assertNull(tokenStore.getSession())
  }

  @Test
  fun handlesPermanent400ErrorWithoutInfiniteRetry() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock()
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "acc-1",
        refreshToken = "ref-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )
    val outbox = FakeOutboxStore()
    val loc1 = sampleLocation(1)
    outbox.records.add(loc1)

    val transport = object : SyncTransport {
      override fun postLocationsBatch(
        baseUrl: String,
        accessToken: String,
        payloadBytes: ByteArray,
        gzipped: Boolean
      ) = HttpTransportResponse(400, """{"error":{"code":"VALIDATION_ERROR"}}""")

      override fun refreshTokens(baseUrl: String, refreshToken: String, deviceId: String) =
        error("unused")

      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")
    }

    val engine = SyncEngine(tokenStore, outbox, transport, clock)
    val outcome = engine.syncPending()
    assertTrue(outcome is SyncOutcome.PermanentFailure)
    assertTrue(outbox.permanentlyFailed.contains(loc1.id))
    assertNotNull(tokenStore.getLastSyncError())
    assertTrue(engine.syncPending() is SyncOutcome.NothingToSync)
  }

  @Test
  fun drainsJourneyOutboxEventsWithIdempotencyKeyOnReconnection() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock()
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "acc-1",
        refreshToken = "ref-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )
    val outbox = FakeOutboxStore()
    val itemId = UuidV7Generator.generate(clock.wallMs)
    outbox.outboxItems.add(
      OutboxItemEntity(
        id = itemId,
        type = "journey.create",
        priority = 10,
        payload = """{"method":"POST","path":"/api/v1/journeys","body":{"id":"$itemId","destinationName":"Home"}}""",
        status = "pending",
        retryCount = 0,
        nextAttemptAtElapsedMs = 0L,
        createdAtWallMs = clock.wallMs,
        expiresAtWallMs = clock.wallMs + 86_400_000L
      )
    )

    var capturedKey: String? = null
    var capturedUrl: String? = null
    val transport = object : SyncTransport {
      override fun postLocationsBatch(
        baseUrl: String,
        accessToken: String,
        payloadBytes: ByteArray,
        gzipped: Boolean
      ) = error("unused")

      override fun refreshTokens(baseUrl: String, refreshToken: String, deviceId: String) =
        error("unused")

      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")

      override fun sendOutboxRequest(
        method: String,
        url: String,
        accessToken: String,
        idempotencyKey: String,
        jsonBody: String
      ): HttpTransportResponse {
        capturedKey = idempotencyKey
        capturedUrl = url
        return HttpTransportResponse(200, """{"id":"$itemId","state":"active"}""")
      }
    }

    val engine = SyncEngine(tokenStore, outbox, transport, clock)
    val outcome = engine.syncPending()
    assertTrue(outcome is SyncOutcome.Synced)
    assertEquals(itemId, capturedKey)
    assertEquals("https://kavach.local/api/v1/journeys", capturedUrl)
    assertTrue(outbox.syncedOutboxIds.contains(itemId))
  }

  @Test
  fun prioritizesEmergencySosAheadOf200LocationBacklog() {
    val (tokenStore, _) = createTokenStore()
    val clock = FakeSyncClock()
    tokenStore.saveSession(
      StoredAuthSession(
        baseUrl = "https://kavach.local",
        accessToken = "acc-1",
        refreshToken = "ref-1",
        expiresAtEpochMs = clock.wallMs + 900_000L,
        userId = "user-1",
        role = "primary",
        deviceId = "dev-1"
      )
    )
    val outbox = FakeOutboxStore()
    // Queue 200 location fixes AND 1 emergency activation outbox item
    repeat(200) { idx ->
      outbox.records.add(
        LocationRecordEntity(
          id = UuidV7Generator.generate(clock.wallMs + idx),
          clientSeq = idx.toLong() + 1L,
          latitude = 28.6139,
          longitude = 77.209,
          accuracy = 10.0,
          altitude = null,
          speed = 1.0,
          bearing = 0.0,
          provider = "fused",
          isMock = false,
          qualityState = "HIGH_CONFIDENCE",
          batteryLevel = 80,
          networkStatus = "online_wifi",
          elapsedRealtimeMs = clock.elapsedMs + idx,
          wallClockMs = clock.wallMs + idx
        )
      )
    }
    val emergencyId = UuidV7Generator.generate(clock.wallMs + 999L)
    outbox.outboxItems.add(
      OutboxItemEntity(
        id = emergencyId,
        type = "emergency.create",
        priority = 1000,
        payload = """{"method":"POST","path":"/api/v1/emergency","body":{"id":"$emergencyId"}}""",
        status = "pending",
        retryCount = 0,
        nextAttemptAtElapsedMs = 0L,
        createdAtWallMs = clock.wallMs,
        expiresAtWallMs = Long.MAX_VALUE
      )
    )

    val callOrder = mutableListOf<String>()
    val transport = object : SyncTransport {
      override fun postLocationsBatch(baseUrl: String, accessToken: String, payloadBytes: ByteArray, gzipped: Boolean): HttpTransportResponse {
        callOrder.add("locations")
        return HttpTransportResponse(200, """{"acceptedCount":50,"duplicateCount":0,"rejectedCount":0,"serverTimeMs":${clock.wallMs},"results":[]}""")
      }
      override fun refreshTokens(baseUrl: String, refreshToken: String, deviceId: String) = error("unused")
      override fun getCurrentDevice(baseUrl: String, accessToken: String) = error("unused")
      override fun sendOutboxRequest(method: String, url: String, accessToken: String, idempotencyKey: String, jsonBody: String): HttpTransportResponse {
        callOrder.add("emergency")
        return HttpTransportResponse(200, """{"id":"$emergencyId","status":"active"}""")
      }
    }

    val engine = SyncEngine(tokenStore, outbox, transport, clock)
    engine.syncPending()
    assertTrue(callOrder.isNotEmpty())
    assertEquals("emergency", callOrder.first())
    assertTrue(outbox.syncedOutboxIds.contains(emergencyId))
  }

  @Test
  fun classifiesConnectivityStatesCorrectlyForCaptivePortalOfflineAndUnreachableBackend() {
    assertEquals(
      "offline",
      com.kavach.core.health.DeviceHealthCollector.classifyConnectivity(
        hasNetwork = false, hasInternet = false, isCaptivePortal = false,
        isValidated = false, isWifi = false, isCellular = false, circuitBreakerOpen = false
      )
    )
    assertEquals(
      "captive_portal",
      com.kavach.core.health.DeviceHealthCollector.classifyConnectivity(
        hasNetwork = true, hasInternet = true, isCaptivePortal = true,
        isValidated = false, isWifi = true, isCellular = false, circuitBreakerOpen = false
      )
    )
    assertEquals(
      "online_backend_unreachable",
      com.kavach.core.health.DeviceHealthCollector.classifyConnectivity(
        hasNetwork = true, hasInternet = true, isCaptivePortal = false,
        isValidated = true, isWifi = true, isCellular = false, circuitBreakerOpen = true
      )
    )
    assertEquals(
      "online_wifi",
      com.kavach.core.health.DeviceHealthCollector.classifyConnectivity(
        hasNetwork = true, hasInternet = true, isCaptivePortal = false,
        isValidated = true, isWifi = true, isCellular = false, circuitBreakerOpen = false
      )
    )
  }
}
