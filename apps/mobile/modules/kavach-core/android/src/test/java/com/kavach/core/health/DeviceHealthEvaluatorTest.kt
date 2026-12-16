package com.kavach.core.health

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceHealthEvaluatorTest {
  @Test
  fun reportsPermissionRevocationBatteryAndStaleServiceWarningsHonestly() {
    val warnings = DeviceHealthEvaluator.evaluateWarnings(
      batteryLevel = 12,
      isCharging = false,
      gpsState = "disabled",
      fineLocationGranted = false,
      coarseLocationGranted = false,
      backgroundLocationGranted = false,
      notificationsGranted = false,
      batteryOptimizationIgnored = false,
      serviceRunning = false,
      sharingEnabled = true,
      lastFixElapsedMs = 10_000L,
      nowElapsedMs = 200_000L
    )

    assertTrue(warnings.contains("LOCATION_PERMISSION_DENIED"))
    assertTrue(warnings.contains("BACKGROUND_LOCATION_DENIED"))
    assertTrue(warnings.contains("GPS_DISABLED"))
    assertTrue(warnings.contains("NOTIFICATION_PERMISSION_DENIED"))
    assertTrue(warnings.contains("BATTERY_OPTIMIZATION_ACTIVE"))
    assertTrue(warnings.contains("BATTERY_CRITICALLY_LOW"))
    assertTrue(warnings.contains("BACKGROUND_SERVICE_STOPPED"))
    assertTrue(warnings.contains("LOCATION_FIX_STALE"))
  }

  @Test
  fun producesNoWarningsWhenAllRequirementsHealthy() {
    val warnings = DeviceHealthEvaluator.evaluateWarnings(
      batteryLevel = 80,
      isCharging = false,
      gpsState = "enabled",
      fineLocationGranted = true,
      coarseLocationGranted = true,
      backgroundLocationGranted = true,
      notificationsGranted = true,
      batteryOptimizationIgnored = true,
      serviceRunning = true,
      sharingEnabled = true,
      lastFixElapsedMs = 95_000L,
      nowElapsedMs = 100_000L
    )

    assertFalse(warnings.isNotEmpty())
  }
}
