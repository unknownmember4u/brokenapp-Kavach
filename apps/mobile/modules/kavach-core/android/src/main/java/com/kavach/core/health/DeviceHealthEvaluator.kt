package com.kavach.core.health

data class DeviceHealthState(
  val batteryLevel: Int,
  val isCharging: Boolean,
  val gpsState: String,
  val fineLocationGranted: Boolean,
  val coarseLocationGranted: Boolean,
  val backgroundLocationGranted: Boolean,
  val notificationsGranted: Boolean,
  val smsGranted: Boolean,
  val batteryOptimizationIgnored: Boolean,
  val connectivityState: String,
  val lastFixWallMs: Long?,
  val lastFixElapsedMs: Long?,
  val lastSyncWallMs: Long?,
  val serviceRunning: Boolean,
  val serviceHeartbeatElapsedMs: Long?,
  val recordedWallMs: Long,
  val warnings: List<String>
)

/**
 * Pure Kotlin device-health evaluator generating honest warning codes (PRD Section 4.10 & 13).
 */
object DeviceHealthEvaluator {
  fun evaluateWarnings(
    batteryLevel: Int,
    isCharging: Boolean,
    gpsState: String,
    fineLocationGranted: Boolean,
    coarseLocationGranted: Boolean,
    backgroundLocationGranted: Boolean,
    notificationsGranted: Boolean,
    batteryOptimizationIgnored: Boolean,
    serviceRunning: Boolean,
    sharingEnabled: Boolean,
    lastFixElapsedMs: Long?,
    nowElapsedMs: Long,
    staleThresholdMs: Long = 120_000L
  ): List<String> {
    val warnings = mutableListOf<String>()

    if (!fineLocationGranted && !coarseLocationGranted) {
      warnings.add("LOCATION_PERMISSION_DENIED")
    } else if (!fineLocationGranted) {
      warnings.add("FINE_LOCATION_DENIED")
    }

    if (!backgroundLocationGranted) {
      warnings.add("BACKGROUND_LOCATION_DENIED")
    }
    if (gpsState != "enabled") {
      warnings.add("GPS_DISABLED")
    }
    if (!notificationsGranted) {
      warnings.add("NOTIFICATION_PERMISSION_DENIED")
    }
    if (!batteryOptimizationIgnored) {
      warnings.add("BATTERY_OPTIMIZATION_ACTIVE")
    }
    if (!isCharging && batteryLevel in 0..15) {
      warnings.add("BATTERY_CRITICALLY_LOW")
    }
    if (sharingEnabled && !serviceRunning) {
      warnings.add("BACKGROUND_SERVICE_STOPPED")
    }
    if (sharingEnabled && lastFixElapsedMs != null && (nowElapsedMs - lastFixElapsedMs) > staleThresholdMs) {
      warnings.add("LOCATION_FIX_STALE")
    }

    return warnings
  }
}
