package com.kavach.core

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import com.kavach.core.db.StorageEncryptionBenchmark
import com.kavach.core.recovery.LocationWatchdogWorker
import com.kavach.core.service.CoreRuntimeStateSnapshot
import com.kavach.core.service.KavachCoreRuntime
import com.kavach.core.service.LocationForegroundService
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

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
      } else {
        LocationWatchdogWorker.cancel(ctx)
        LocationForegroundService.stop(ctx)
      }

      val snapshot = runtime.buildSnapshot()
      runtime.emitIfAllowed(force = true)
      snapshotToMap(snapshot)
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
  }

  private fun requireContext() =
    requireNotNull(appContext.reactContext) { "React context is unavailable" }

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
      }
    )
  }

  companion object {
    private const val VERSION = "0.2.0"
    private const val CONFIG_ONBOARDING_COMPLETED = "onboarding_completed"
  }
}
