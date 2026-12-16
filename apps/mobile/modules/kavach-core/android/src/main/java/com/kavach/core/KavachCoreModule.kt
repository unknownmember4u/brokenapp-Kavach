package com.kavach.core

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import com.kavach.core.auth.PublicSessionStatus
import com.kavach.core.auth.StoredAuthSession
import com.kavach.core.db.JourneyEntity
import com.kavach.core.db.JourneyProgressEntity
import com.kavach.core.db.SavedDestinationEntity
import com.kavach.core.db.StorageEncryptionBenchmark
import com.kavach.core.recovery.LocationWatchdogWorker
import com.kavach.core.service.CoreRuntimeStateSnapshot
import com.kavach.core.service.KavachCoreRuntime
import com.kavach.core.service.LocationForegroundService
import com.kavach.core.notification.EscalationManager
import com.kavach.core.notification.SmsPlatform
import com.kavach.core.notification.SmsSegmentCounter
import com.kavach.core.sync.SyncWorker
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.util.UUID

/**
 * Local Expo Modules API native core for KAVACH.
 * Owns SQLite persistence, location acquisition, foreground service, health diagnostics,
 * and boot/update recovery without requiring Hermes/JS for safety functions.
 */
class KavachCoreModule : Module() {
  private var runtimeListener: ((CoreRuntimeStateSnapshot) -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("KavachCore")

    Events("onStateUpdate")

    OnStartObserving {
      val ctx = appContext.reactContext ?: return@OnStartObserving
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val listener: (CoreRuntimeStateSnapshot) -> Unit = { snapshot ->
        sendEvent("onStateUpdate", snapshotToMap(snapshot))
      }
      runtimeListener = listener
      runtime.addListener(listener)
      runtime.emitIfAllowed(force = true)
    }

    OnStopObserving {
      val ctx = appContext.reactContext
      val active = runtimeListener
      runtimeListener = null
      if (ctx != null && active != null) {
        KavachCoreRuntime.getInstance(ctx).removeListener(active)
      }
    }

    Function("ping") {
      mapOf(
        "ok" to true,
        "pong" to "kavach-core",
        "version" to VERSION,
        "elapsedRealtimeMs" to SystemClock.elapsedRealtime().toDouble()
      )
    }

    Function("getCoreStatus") {
      val ctx = appContext.reactContext
      val runtime = ctx?.let { KavachCoreRuntime.getInstance(it) }
      mapOf(
        "moduleName" to "kavach-core",
        "version" to VERSION,
        "elapsedRealtimeMs" to SystemClock.elapsedRealtime().toDouble(),
        "jsEngineRequiredForSafety" to false,
        "activeListenerCount" to (runtime?.throttler?.getListenerCount() ?: 0)
      )
    }

    Function("getCurrentState") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      snapshotToMap(runtime.buildSnapshot())
    }

    Function("isOnboardingCompleted") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      runtime.dao.getConfigValue(CONFIG_ONBOARDING_COMPLETED) == "true"
    }

    Function("recordOnboardingConsent") { accepted: Boolean ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val nowElapsed = SystemClock.elapsedRealtime()
      runtime.dao.setConfigValue(
        CONFIG_ONBOARDING_COMPLETED,
        if (accepted) "true" else "false",
        nowElapsed
      )
      runtime.dao.insertAuditLog(
        action = if (accepted) "onboarding.consent_granted" else "onboarding.consent_revoked",
        resourceType = "consent",
        resourceId = "primary_user",
        metadataJson = "{\"phase\":1}",
        wallClockMs = System.currentTimeMillis()
      )
      true
    }

    Function("setLocationSharingEnabled") { enabled: Boolean ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val nowElapsed = SystemClock.elapsedRealtime()

      runtime.dao.setLocationSharingEnabled(enabled, nowElapsed)
      runtime.dao.insertAuditLog(
        action = if (enabled) "sharing.enabled" else "sharing.disabled",
        resourceType = "location_sharing",
        resourceId = "primary_device",
        metadataJson = "{}",
        wallClockMs = System.currentTimeMillis()
      )

      if (enabled) {
        LocationWatchdogWorker.ensureScheduled(ctx)
        LocationForegroundService.startFromForeground(ctx)
        if (runtime.tokenStore.getSession() != null) {
          SyncWorker.ensurePeriodicSync(ctx)
          SyncWorker.enqueueImmediateSync(ctx)
        }
      } else {
        LocationWatchdogWorker.cancel(ctx)
        LocationForegroundService.stop(ctx)
      }

      val snapshot = runtime.buildSnapshot()
      runtime.emitIfAllowed(force = true)
      snapshotToMap(snapshot)
    }

    Function("configureApiBaseUrl") { baseUrl: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      runtime.tokenStore.setBaseUrl(baseUrl)
      true
    }

    Function("getSessionStatus") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      sessionStatusToMap(
        runtime.tokenStore.getPublicStatus(
          lastSyncWallMs = runtime.dao.getLastSyncWallMs(),
          pendingOutboxCount = runtime.dao.getUnsyncedLocationCount()
        )
      )
    }

    Function("getTileAuthHeader") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val session = runtime.tokenStore.getSession()
      if (session != null && session.accessToken.isNotBlank()) {
        "Bearer ${session.accessToken}"
      } else {
        null
      }
    }

    AsyncFunction("loginNative") { phoneNumber: String, password: String, deviceName: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val baseUrl = runtime.tokenStore.getBaseUrl()
        ?: throw IllegalStateException("API base URL must be configured before login")

      val existingDeviceId = runtime.tokenStore.getSession()?.deviceId
      val loginBody = JSONObject().apply {
        put("phoneNumber", phoneNumber.trim())
        put("password", password)
        if (existingDeviceId != null) {
          put("deviceId", existingDeviceId)
        }
      }.toString()

      val loginResp = runtime.syncTransport.postJson(
        url = "${baseUrl.trimEnd('/')}/api/v1/auth/login",
        accessToken = null,
        jsonBody = loginBody
      )
      if (loginResp.statusCode !in 200..299) {
        runtime.tokenStore.updateLastSyncError("LOGIN_HTTP_${loginResp.statusCode}")
        throw IllegalStateException("Authentication failed (${loginResp.statusCode})")
      }

      val loginJson = JSONObject(loginResp.body)
      var accessToken = loginJson.getString("accessToken")
      var refreshToken = loginJson.getString("refreshToken")
      var expiresInSec = loginJson.optLong("expiresInSeconds", 900L)
      var serverTimeMs = loginJson.optLong("serverTimeMs", System.currentTimeMillis())
      val userId = loginJson.getString("userId")
      val role = loginJson.getString("role")
      var deviceId = if (loginJson.isNull("deviceId")) null else loginJson.optString("deviceId", "")
        .ifBlank { null }

      if (deviceId == null) {
        val regBody = JSONObject().apply {
          put("deviceName", deviceName.ifBlank { "KAVACH Android" })
          put("platform", "android")
        }.toString()
        val regResp = runtime.syncTransport.postJson(
          url = "${baseUrl.trimEnd('/')}/api/v1/devices/register",
          accessToken = accessToken,
          jsonBody = regBody
        )
        if (regResp.statusCode !in 200..299) {
          throw IllegalStateException("Device registration failed (${regResp.statusCode})")
        }
        val regJson = JSONObject(regResp.body)
        deviceId = regJson.getString("id")
        serverTimeMs = regJson.optLong("serverTimeMs", serverTimeMs)
      }

      val nowWall = System.currentTimeMillis()
      val skewMs = serverTimeMs - nowWall
      runtime.tokenStore.saveSession(
        StoredAuthSession(
          baseUrl = baseUrl,
          accessToken = accessToken,
          refreshToken = refreshToken,
          expiresAtEpochMs = nowWall + (expiresInSec * 1000L),
          userId = userId,
          role = role,
          deviceId = deviceId,
          serverClockSkewMs = skewMs,
          lastSyncError = null
        )
      )
      runtime.dao.setServerClockSkewMs(skewMs, SystemClock.elapsedRealtime())
      SyncWorker.ensurePeriodicSync(ctx)
      SyncWorker.enqueueImmediateSync(ctx)

      sessionStatusToMap(
        runtime.tokenStore.getPublicStatus(
          lastSyncWallMs = runtime.dao.getLastSyncWallMs(),
          pendingOutboxCount = runtime.dao.getUnsyncedLocationCount()
        )
      )
    }

    AsyncFunction("logoutNative") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val session = runtime.tokenStore.getSession()
      if (session != null) {
        try {
          val logoutBody = JSONObject().apply {
            put("refreshToken", session.refreshToken)
          }.toString()
          runtime.syncTransport.postJson(
            url = "${session.baseUrl.trimEnd('/')}/api/v1/auth/logout",
            accessToken = session.accessToken,
            jsonBody = logoutBody
          )
        } catch (_: Throwable) {
          // Always clear local session even if server is offline
        }
      }
      runtime.tokenStore.clearSession(null)
      SyncWorker.cancelAll(ctx)
      runtime.dao.clearCachesOnRevocation(System.currentTimeMillis())
      sessionStatusToMap(
        runtime.tokenStore.getPublicStatus(
          lastSyncWallMs = runtime.dao.getLastSyncWallMs(),
          pendingOutboxCount = runtime.dao.getUnsyncedLocationCount()
        )
      )
    }

    AsyncFunction("triggerSyncNow") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      runtime.syncEngine.syncPending(forceImmediate = true)
      runtime.emitIfAllowed(force = true)
      sessionStatusToMap(
        runtime.tokenStore.getPublicStatus(
          lastSyncWallMs = runtime.dao.getLastSyncWallMs(),
          pendingOutboxCount = runtime.dao.getUnsyncedLocationCount()
        )
      )
    }

    Function("runStorageBenchmark") { iterations: Int ->
      val ctx = requireContext()
      val report = StorageEncryptionBenchmark(ctx).run(iterations)
      mapOf(
        "p16TargetP95Ms" to report.p16TargetP95Ms,
        "selectedStrategy" to report.selectedStrategy,
        "plainWal" to mapOf(
          "mode" to report.plainWal.mode,
          "iterations" to report.plainWal.iterations,
          "p50Ms" to report.plainWal.p50Ms,
          "p95Ms" to report.plainWal.p95Ms,
          "meanMs" to report.plainWal.meanMs,
          "maxMs" to report.plainWal.maxMs,
          "passesP16Budget" to report.plainWal.passesP16Budget
        ),
        "keystoreAesGcmWal" to mapOf(
          "mode" to report.keystoreAesGcmWal.mode,
          "iterations" to report.keystoreAesGcmWal.iterations,
          "p50Ms" to report.keystoreAesGcmWal.p50Ms,
          "p95Ms" to report.keystoreAesGcmWal.p95Ms,
          "meanMs" to report.keystoreAesGcmWal.meanMs,
          "maxMs" to report.keystoreAesGcmWal.maxMs,
          "passesP16Budget" to report.keystoreAesGcmWal.passesP16Budget
        )
      )
    }

    Function("openAppSettings") {
      val ctx = requireContext()
      val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
        data = Uri.fromParts("package", ctx.packageName, null)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(intent)
      true
    }

    Function("openDialer") { number: String ->
      val normalized = number.trim().replace(" ", "").replace("-", "")
      require(normalized.matches(Regex("^\\+?[0-9*#]{1,20}$"))) { "Invalid dial target" }
      val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$normalized")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      requireContext().startActivity(intent)
      true
    }

    Function("openTrustedContactDialer") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val encrypted = runtime.dao.getEncryptedTrustedContactPhone() ?: return@Function false
      val number = try { com.kavach.core.db.KeystoreFieldCipher().decrypt(encrypted) } catch (_: Throwable) { return@Function false }
      if (!number.matches(Regex("^\\+?[0-9*#]{1,20}$"))) return@Function false
      val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      requireContext().startActivity(intent)
      true
    }

    Function("open112Dialer") {
      val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      requireContext().startActivity(intent)
      true
    }

    Function("openExactAlarmSettings") {
      val ctx = requireContext()
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
        val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
          data = Uri.parse("package:${ctx.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(intent)
      }
      true
    }

    @SuppressLint("BatteryLife")
    Function("openBatteryOptimizationSettings") {
      val ctx = requireContext()
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
        data = Uri.parse("package:${ctx.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        ctx.startActivity(intent)
      } catch (_: Throwable) {
        val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(fallback)
      }
      true
    }

    Function("listSavedDestinations") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.listSavedDestinations().map { destToMap(it) }
    }

    Function("saveDestination") {
      id: String?,
      name: String,
      address: String?,
      latitude: Double,
      longitude: Double,
      geofenceRadiusM: Int,
      preferredRouteMode: String,
      category: String ->
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val destId = if (id.isNullOrBlank()) UUID.randomUUID().toString() else id
      val isDefault = category != "custom"
      val entity = SavedDestinationEntity(
        id = destId,
        name = name.trim(),
        address = address?.trim()?.takeIf { it.isNotEmpty() },
        latitude = latitude,
        longitude = longitude,
        geofenceRadiusM = geofenceRadiusM.coerceIn(25, 1000),
        preferredRouteMode = preferredRouteMode,
        updatedAtMs = System.currentTimeMillis(),
        category = category,
        isDefault = isDefault
      )
      runtime.dao.upsertSavedDestination(entity)
      destToMap(entity)
    }

    Function("deleteDestination") { id: String ->
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.deleteSavedDestination(id)
      true
    }

    Function("listRecentDestinations") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.listRecentDestinations(10).map { recent ->
        mapOf(
          "id" to recent.id,
          "name" to recent.name,
          "address" to recent.address,
          "latitude" to recent.latitude,
          "longitude" to recent.longitude,
          "geofenceRadiusM" to recent.geofenceRadiusM,
          "preferredRouteMode" to recent.preferredRouteMode,
          "lastUsedWallMs" to recent.lastUsedWallMs.toDouble()
        )
      }
    }

    Function("estimateOfflineRoute") {
      originLat: Double,
      originLng: Double,
      destLat: Double,
      destLng: Double,
      mode: String ->
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val est = runtime.routingProvider.estimate(
        originLat = originLat,
        originLng = originLng,
        destLat = destLat,
        destLng = destLng,
        mode = mode,
        nowWallMs = System.currentTimeMillis()
      )
      mapOf(
        "distanceMeters" to est.distanceMeters,
        "durationSeconds" to est.durationSeconds.toDouble(),
        "estimatedArrivalWallMs" to est.estimatedArrivalWallMs.toDouble(),
        "routingSource" to est.routingSource,
        "routingMode" to est.routingMode,
        "etaIsOffline" to est.etaIsOffline,
        "isCached" to est.isCached,
        "trafficAware" to est.trafficAware,
        "confidence" to est.confidence,
        "calculatedAtWallMs" to est.calculatedAtWallMs.toDouble(),
        "geometry" to est.geometry.map { listOf(it.longitude, it.latitude) },
        "disclaimer" to est.disclaimer
      )
    }

    AsyncFunction("estimateRoute") {
      originLat: Double,
      originLng: Double,
      destLat: Double,
      destLng: Double,
      mode: String,
      allowOnline: Boolean ->
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val est = runtime.routingCoordinator.resolveRoute(
        originLat = originLat,
        originLng = originLng,
        destLat = destLat,
        destLng = destLng,
        mode = mode,
        allowOnline = allowOnline,
        recalculate = false,
        nowWallMs = System.currentTimeMillis()
      )
      mapOf(
        "distanceMeters" to est.distanceMeters,
        "durationSeconds" to est.durationSeconds.toDouble(),
        "estimatedArrivalWallMs" to est.estimatedArrivalWallMs.toDouble(),
        "routingSource" to est.routingSource,
        "routingMode" to est.routingMode,
        "etaIsOffline" to est.etaIsOffline,
        "isCached" to est.isCached,
        "trafficAware" to est.trafficAware,
        "confidence" to est.confidence,
        "calculatedAtWallMs" to est.calculatedAtWallMs.toDouble(),
        "geometry" to est.geometry.map { listOf(it.longitude, it.latitude) },
        "disclaimer" to est.disclaimer
      )
    }

    Function("configureEscalationTiming") { firstAfterEtaMs: Long, reminderAfterMs: Long, finalAfterMs: Long ->
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val timing = runtime.escalationManager.configure(firstAfterEtaMs, reminderAfterMs, finalAfterMs)
      mapOf(
        "firstAfterEtaMs" to timing.firstAfterEtaMs.toDouble(),
        "reminderAfterMs" to timing.reminderAfterMs.toDouble(),
        "finalAfterMs" to timing.finalAfterMs.toDouble(),
        "warnings" to runtime.escalationManager.notificationWarnings()
      )
    }

    Function("getEscalationStatus") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      val journey = runtime.dao.getActiveJourney()
      val state = journey?.let { runtime.dao.getEscalationState(it.id) }
      val timing = runtime.escalationManager.getTiming()
      mapOf(
        "stage" to (state?.stage ?: 0),
        "journeyId" to journey?.id,
        "deadlineWallMs" to state?.deadlineWallMs?.toDouble(),
        "contactAcknowledged" to (state?.contactAcknowledged ?: false),
        "response" to state?.response,
        "timing" to mapOf(
          "firstAfterEtaMs" to timing.firstAfterEtaMs.toDouble(),
          "reminderAfterMs" to timing.reminderAfterMs.toDouble(),
          "finalAfterMs" to timing.finalAfterMs.toDouble()
        ),
        "warnings" to runtime.escalationManager.notificationWarnings()
      )
    }

    Function("respondToEscalation") { journeyId: String, response: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val responseKey = com.kavach.core.db.UuidV7Generator.generate(System.currentTimeMillis())
      val accepted = runtime.escalationManager.respond(
        journeyId, responseKey, response,
        SystemClock.elapsedRealtime(), System.currentTimeMillis()
      )
      if (accepted && runtime.tokenStore.getSession() != null) SyncWorker.enqueueImmediateSync(ctx)
      val state = runtime.dao.getEscalationState(journeyId)
      mapOf(
        "accepted" to accepted,
        "stage" to (state?.stage ?: 0),
        "response" to state?.response,
        "deadlineWallMs" to state?.deadlineWallMs?.toDouble()
      )
    }

    Function("listNotificationHistory") {
      KavachCoreRuntime.getInstance(requireContext()).escalationManager.listHistory().map { event ->
        mapOf(
          "id" to event.id, "eventKey" to event.eventKey, "journeyId" to event.journeyId,
          "eventType" to event.eventType, "channel" to event.channel, "title" to event.title,
          "body" to event.body, "status" to event.status, "contextJson" to event.contextJson,
          "createdWallMs" to event.createdWallMs.toDouble(), "updatedWallMs" to event.updatedWallMs.toDouble()
        )
      }
    }

    Function("listSmsQueueHistory") {
      KavachCoreRuntime.getInstance(requireContext()).dao.getRecentSmsQueue().map { item ->
        mapOf(
          "id" to item.id, "messageType" to item.messageType, "status" to item.status,
          "attempts" to item.attempts, "maxAttempts" to item.maxAttempts,
          "segmentCount" to item.segmentCount, "failureReason" to item.failureReason,
          "createdWallMs" to item.createdWallMs.toDouble(),
          "deliveredWallMs" to item.deliveredWallMs?.toDouble()
        )
      }
    }

    Function("previewSmsSegments") { eventType: String ->
      val estimate = KavachCoreRuntime.getInstance(requireContext()).escalationManager.previewSmsSegments(eventType)
      estimate?.let {
        mapOf("encoding" to it.encoding, "segments" to it.segments, "units" to it.units,
          "singlePartCapacity" to it.singlePartCapacity, "multipartCapacity" to it.multipartCapacity)
      }
    }

    Function("estimateSmsSegments") { body: String ->
      val estimate = SmsSegmentCounter.estimate(body)
      mapOf(
        "encoding" to estimate.encoding,
        "segments" to estimate.segments,
        "units" to estimate.units,
        "singlePartCapacity" to estimate.singlePartCapacity,
        "multipartCapacity" to estimate.multipartCapacity
      )
    }

    Function("retryPendingSms") {
      com.kavach.core.notification.SmsQueueWorker.enqueueReady(requireContext())
      true
    }

    Function("getSmsPlatformStatus") {
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val status = SmsPlatform.status(ctx)
      mapOf(
        "simState" to status.simState,
        "smsCapable" to status.smsCapable,
        "smsPermissionGranted" to status.smsPermissionGranted,
        "phoneStatePermissionGranted" to status.phoneStatePermissionGranted,
        "signalLevel" to status.signalLevel,
        "selectionRequired" to status.selectionRequired,
        "selectedSubscriptionId" to runtime.dao.getConfigValue(EscalationManager.CONFIG_SMS_SUBSCRIPTION_ID)?.toIntOrNull(),
        "subscriptions" to status.subscriptions.map { mapOf("subscriptionId" to it.first, "label" to it.second) }
      )
    }

    Function("setSmsSubscriptionId") { subscriptionId: Int? ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val active = SmsPlatform.status(ctx).subscriptions
      if (subscriptionId != null && active.none { it.first == subscriptionId }) {
        throw IllegalArgumentException("Selected SIM is not active")
      }
      runtime.dao.setConfigValue(
        EscalationManager.CONFIG_SMS_SUBSCRIPTION_ID,
        subscriptionId?.toString() ?: "",
        SystemClock.elapsedRealtime()
      )
      true
    }

    Function("startJourney") {
      destinationId: String?,
      destinationName: String,
      destLat: Double,
      destLng: Double,
      geofenceRadiusM: Int,
      originLat: Double,
      originLng: Double,
      preferredRouteMode: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val nowElapsed = SystemClock.elapsedRealtime()
      val nowWall = System.currentTimeMillis()
      val journey = runtime.journeyMonitor.startJourney(
        destinationId = destinationId,
        destinationName = destinationName,
        destLat = destLat,
        destLng = destLng,
        geofenceRadiusM = geofenceRadiusM,
        originLat = originLat,
        originLng = originLng,
        preferredRouteMode = preferredRouteMode,
        nowElapsedMs = nowElapsed,
        nowWallMs = nowWall
      )
      runtime.escalationManager.reconcile(nowElapsed, nowWall)
      runtime.escalationManager.recordOperationalEvent(journey.id, "journey_started", nowElapsed, nowWall)
      runtime.geofenceHelper.registerDestinationHint(
        journeyId = journey.id,
        lat = journey.destLat,
        lng = journey.destLng,
        radiusMeters = journey.geofenceRadiusM
      )
      if (!runtime.dao.isLocationSharingEnabled()) {
        runtime.dao.setLocationSharingEnabled(true, nowElapsed)
      }
      LocationWatchdogWorker.ensureScheduled(ctx)
      LocationForegroundService.startFromForeground(ctx)
      if (runtime.tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(ctx)
      }
      runtime.emitIfAllowed(force = true)
      snapshotToMap(runtime.buildSnapshot())
    }

    Function("extendJourneyEta") { journeyId: String, extendMinutes: Int ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      runtime.journeyMonitor.extendEta(
        journeyId = journeyId,
        extendMinutes = extendMinutes,
        nowElapsedMs = SystemClock.elapsedRealtime(),
        nowWallMs = System.currentTimeMillis()
      )
      runtime.escalationManager.reconcile(SystemClock.elapsedRealtime(), System.currentTimeMillis())
      if (runtime.tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(ctx)
      }
      runtime.emitIfAllowed(force = true)
      snapshotToMap(runtime.buildSnapshot())
    }

    Function("confirmJourneyArrival") { journeyId: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val updated = runtime.journeyMonitor.confirmArrival(
        journeyId = journeyId,
        nowElapsedMs = SystemClock.elapsedRealtime(),
        nowWallMs = System.currentTimeMillis()
      )
      if (updated != null) {
        runtime.geofenceHelper.clearDestinationHint(updated.id)
        runtime.escalationManager.onJourneyTerminated(updated.id)
      }
      if (runtime.tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(ctx)
      }
      runtime.emitIfAllowed(force = true)
      snapshotToMap(runtime.buildSnapshot())
    }

    Function("cancelJourney") { journeyId: String ->
      val ctx = requireContext()
      val runtime = KavachCoreRuntime.getInstance(ctx)
      val updated = runtime.journeyMonitor.cancelJourney(
        journeyId = journeyId,
        nowElapsedMs = SystemClock.elapsedRealtime(),
        nowWallMs = System.currentTimeMillis()
      )
      if (updated != null) {
        runtime.geofenceHelper.clearDestinationHint(updated.id)
        runtime.escalationManager.onJourneyTerminated(updated.id)
      }
      if (runtime.tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(ctx)
      }
      runtime.emitIfAllowed(force = true)
      snapshotToMap(runtime.buildSnapshot())
    }

    Function("getLocalMetricsSummary") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.getLocalMetricsSummary()
    }

    Function("runDataIntegrityCheck") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.runDataIntegrityCheckAndRecover(System.currentTimeMillis())
    }

    Function("pruneNonEmergencyForLowStorage") {
      val runtime = KavachCoreRuntime.getInstance(requireContext())
      runtime.dao.pruneNonEmergencyForLowStorage(System.currentTimeMillis())
    }
  }

  private fun requireContext() =
    requireNotNull(appContext.reactContext) { "React context is unavailable" }

  private fun sessionStatusToMap(status: PublicSessionStatus): Map<String, Any?> {
    return mapOf(
      "authenticated" to status.authenticated,
      "userId" to status.userId,
      "role" to status.role,
      "deviceId" to status.deviceId,
      "baseUrl" to status.baseUrl,
      "serverClockSkewMs" to status.serverClockSkewMs.toDouble(),
      "lastSyncWallMs" to status.lastSyncWallMs?.toDouble(),
      "pendingOutboxCount" to status.pendingOutboxCount.toDouble(),
      "lastSyncError" to status.lastSyncError
    )
  }

  private fun snapshotToMap(snapshot: CoreRuntimeStateSnapshot): Map<String, Any?> {
    val latest = snapshot.latestLocation
    val health = snapshot.health
    return mapOf(
      "sharingEnabled" to snapshot.sharingEnabled,
      "serviceRunning" to snapshot.serviceRunning,
      "qualityState" to snapshot.qualityState.name,
      "schedulerMode" to snapshot.schedulerMode.name,
      "activeProvider" to snapshot.activeProvider,
      "latestLocation" to latest?.let {
        mapOf(
          "id" to it.id,
          "clientSeq" to it.clientSeq.toDouble(),
          "latitude" to it.latitude,
          "longitude" to it.longitude,
          "accuracy" to it.accuracy,
          "altitude" to it.altitude,
          "speed" to it.speed,
          "bearing" to it.bearing,
          "provider" to it.provider,
          "isMock" to it.isMock,
          "qualityState" to it.qualityState,
          "batteryLevel" to it.batteryLevel,
          "networkStatus" to it.networkStatus,
          "elapsedRealtimeMs" to it.elapsedRealtimeMs.toDouble(),
          "wallClockMs" to it.wallClockMs.toDouble(),
          "synced" to it.synced
        )
      },
      "health" to mapOf(
        "batteryLevel" to health.batteryLevel,
        "isCharging" to health.isCharging,
        "gpsState" to health.gpsState,
        "fineLocationGranted" to health.fineLocationGranted,
        "coarseLocationGranted" to health.coarseLocationGranted,
        "backgroundLocationGranted" to health.backgroundLocationGranted,
        "notificationsGranted" to health.notificationsGranted,
        "smsGranted" to health.smsGranted,
        "batteryOptimizationIgnored" to health.batteryOptimizationIgnored,
        "connectivityState" to health.connectivityState,
        "lastFixWallMs" to health.lastFixWallMs?.toDouble(),
        "lastFixElapsedMs" to health.lastFixElapsedMs?.toDouble(),
        "lastSyncWallMs" to health.lastSyncWallMs?.toDouble(),
        "serviceRunning" to health.serviceRunning,
        "serviceHeartbeatElapsedMs" to health.serviceHeartbeatElapsedMs?.toDouble(),
        "recordedWallMs" to health.recordedWallMs.toDouble(),
        "warnings" to health.warnings
      ),
      "recentRecoveryEvents" to snapshot.recentRecoveryEvents.map { ev ->
        mapOf(
          "id" to ev.id,
          "triggerSource" to ev.triggerSource,
          "restoredSharingEnabled" to ev.restoredSharingEnabled,
          "restoredJourneyId" to ev.restoredJourneyId,
          "outcome" to ev.outcome,
          "detail" to ev.detail,
          "elapsedRealtimeMs" to ev.elapsedRealtimeMs.toDouble(),
          "wallClockMs" to ev.wallClockMs.toDouble()
        )
      },
      "activeJourney" to snapshot.activeJourney?.let { journeyToMap(it) },
      "activeJourneyProgress" to snapshot.activeJourneyProgress?.let { progressToMap(it) }
    )
  }

  private fun destToMap(dest: SavedDestinationEntity): Map<String, Any?> {
    return mapOf(
      "id" to dest.id,
      "name" to dest.name,
      "address" to dest.address,
      "latitude" to dest.latitude,
      "longitude" to dest.longitude,
      "geofenceRadiusM" to dest.geofenceRadiusM,
      "preferredRouteMode" to dest.preferredRouteMode,
      "updatedAtMs" to dest.updatedAtMs.toDouble(),
      "category" to dest.category,
      "isDefault" to dest.isDefault
    )
  }

  private fun journeyToMap(j: JourneyEntity): Map<String, Any?> {
    return mapOf(
      "id" to j.id,
      "destinationId" to j.destinationId,
      "destinationName" to j.destinationName,
      "destLat" to j.destLat,
      "destLng" to j.destLng,
      "geofenceRadiusM" to j.geofenceRadiusM,
      "originLat" to j.originLat,
      "originLng" to j.originLng,
      "initialEtaMs" to j.initialEtaMs.toDouble(),
      "currentEtaMs" to j.currentEtaMs.toDouble(),
      "routingSource" to j.routingSource,
      "etaIsOffline" to j.etaIsOffline,
      "state" to j.state,
      "startedElapsedMs" to j.startedElapsedMs.toDouble(),
      "startedWallMs" to j.startedWallMs.toDouble(),
      "completedWallMs" to j.completedWallMs?.toDouble(),
      "preferredRouteMode" to j.preferredRouteMode,
      "updatedWallMs" to j.updatedWallMs.toDouble(),
      "trafficAware" to j.trafficAware,
      "confidence" to j.confidence,
      "routeGeometry" to com.kavach.core.eta.RouteGeometryProjector.parseGeometryJson(j.routeGeometryJson)
        .map { listOf(it.longitude, it.latitude) },
      "etaCalculatedWallMs" to j.etaCalculatedWallMs?.toDouble()
    )
  }

  private fun progressToMap(p: JourneyProgressEntity): Map<String, Any?> {
    return mapOf(
      "journeyId" to p.journeyId,
      "distanceRemainingM" to p.distanceRemainingM,
      "routeProgress" to p.routeProgress,
      "movementState" to p.movementState,
      "qualityState" to p.qualityState,
      "connectivityState" to p.connectivityState,
      "updatedElapsedMs" to p.updatedElapsedMs.toDouble(),
      "updatedWallMs" to p.updatedWallMs.toDouble()
    )
  }

  companion object {
    private const val VERSION = "0.2.0"
    private const val CONFIG_ONBOARDING_COMPLETED = "onboarding_completed"
  }
}
