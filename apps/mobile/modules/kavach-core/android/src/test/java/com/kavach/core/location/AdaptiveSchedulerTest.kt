package com.kavach.core.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdaptiveSchedulerTest {
  @Test
  fun enforcesHysteresisDwellTimesAndPriorityOverrides() {
    val scheduler = AdaptiveScheduler(
      minDwellVehicleToWalkingMs = 30_000L,
      minDwellMovingToStationaryMs = 45_000L
    )

    // Starts stationary
    assertEquals(SchedulerMode.STATIONARY, scheduler.currentMode)

    // Significant motion triggers WALKING
    val d1 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 0.2f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 80,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = true,
        elapsedRealtimeMs = 10_000L
      )
    )
    assertEquals(SchedulerMode.WALKING, d1.mode)
    assertTrue(d1.changed)

    // Speed >= 5 m/s transitions immediately to VEHICLE
    val d2 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 7.5f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 80,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = 15_000L
      )
    )
    assertEquals(SchedulerMode.VEHICLE, d2.mode)

    // Speed drops to 1 m/s before 30s dwell -> holds VEHICLE
    val d3 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 1.0f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 80,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = 30_000L // only 15s since entering VEHICLE
      )
    )
    assertEquals(SchedulerMode.VEHICLE, d3.mode)
    assertFalse(d3.changed)

    // After 30s dwell -> steps down to WALKING
    val d4 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 1.5f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 80,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = 50_000L
      )
    )
    assertEquals(SchedulerMode.WALKING, d4.mode)

    // Low battery <= 15% when not charging -> LOW_BATTERY
    val d5 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 8.0f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 14,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = 60_000L
      )
    )
    assertEquals(SchedulerMode.LOW_BATTERY, d5.mode)

    // Battery at 18% (below 20% exit hysteresis) stays LOW_BATTERY while discharging
    val d6 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 8.0f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 18,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = 70_000L
      )
    )
    assertEquals(SchedulerMode.LOW_BATTERY, d6.mode)

    // SOS overrides LOW_BATTERY immediately
    val d7 = scheduler.evaluate(
      SchedulerInput(
        speedMps = 0f,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        batteryPercent = 10,
        isCharging = false,
        isSosActive = true,
        significantMotionDetected = false,
        elapsedRealtimeMs = 80_000L
      )
    )
    assertEquals(SchedulerMode.SOS, d7.mode)
    assertEquals(1_000L, d7.requestConfig.intervalMs)
  }
}
