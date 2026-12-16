package com.kavach.core.location

data class SchedulerInput(
  val speedMps: Float?,
  val qualityState: LocationQualityState,
  val batteryPercent: Int,
  val isCharging: Boolean,
  val isSosActive: Boolean,
  val significantMotionDetected: Boolean,
  val elapsedRealtimeMs: Long
)

data class SchedulerDecision(
  val mode: SchedulerMode,
  val requestConfig: LocationRequestConfig,
  val changed: Boolean
)

/**
 * Pure Kotlin adaptive location scheduler state machine with hysteresis and minimum dwell times
 * using monotonic elapsedRealtimeMs (PRD Section 4.2 & Addendum A.3 #7).
 */
class AdaptiveScheduler(
  private val lowBatteryThresholdPercent: Int = 15,
  private val lowBatteryExitPercent: Int = 20,
  private val minDwellVehicleToWalkingMs: Long = 30_000L,
  private val minDwellMovingToStationaryMs: Long = 45_000L
) {
  var currentMode: SchedulerMode = SchedulerMode.STATIONARY
    private set

  private var modeEnteredElapsedMs: Long = 0L

  fun evaluate(input: SchedulerInput): SchedulerDecision {
    val previous = currentMode
    val dwellElapsed = (input.elapsedRealtimeMs - modeEnteredElapsedMs).coerceAtLeast(0L)

    val nextMode = when {
      // 1. SOS overrides everything immediately
      input.isSosActive -> SchedulerMode.SOS

      // 2. Low battery policy (with hysteresis so charging/20% exits cleanly)
      !input.isCharging && input.batteryPercent <= lowBatteryThresholdPercent ->
        SchedulerMode.LOW_BATTERY

      previous == SchedulerMode.LOW_BATTERY &&
        !input.isCharging &&
        input.batteryPercent < lowBatteryExitPercent ->
        SchedulerMode.LOW_BATTERY

      else -> evaluateMovementMode(previous, dwellElapsed, input)
    }

    val changed = nextMode != previous
    if (changed) {
      currentMode = nextMode
      modeEnteredElapsedMs = input.elapsedRealtimeMs
    }

    return SchedulerDecision(
      mode = currentMode,
      requestConfig = configForMode(currentMode),
      changed = changed
    )
  }

  private fun evaluateMovementMode(
    previous: SchedulerMode,
    dwellElapsed: Long,
    input: SchedulerInput
  ): SchedulerMode {
    val trustedSpeed = when (input.qualityState) {
      LocationQualityState.HIGH_CONFIDENCE,
      LocationQualityState.ACCEPTABLE -> input.speedMps
      else -> null
    }

    // Immediate promotion on clear high speed or significant motion
    if (trustedSpeed != null && trustedSpeed >= VEHICLE_ENTER_MPS) {
      return SchedulerMode.VEHICLE
    }

    if (previous == SchedulerMode.VEHICLE) {
      // Hysteresis + dwell before stepping down from VEHICLE
      val shouldHoldVehicle =
        trustedSpeed == null ||
          trustedSpeed >= VEHICLE_EXIT_MPS ||
          dwellElapsed < minDwellVehicleToWalkingMs
      if (shouldHoldVehicle) {
        return SchedulerMode.VEHICLE
      }
      return if (trustedSpeed >= WALKING_EXIT_MPS) SchedulerMode.WALKING else SchedulerMode.STATIONARY
    }

    if (
      (trustedSpeed != null && trustedSpeed >= WALKING_ENTER_MPS) ||
      input.significantMotionDetected
    ) {
      return SchedulerMode.WALKING
    }

    if (previous == SchedulerMode.WALKING) {
      val shouldHoldWalking =
        (trustedSpeed != null && trustedSpeed >= WALKING_EXIT_MPS) ||
          dwellElapsed < minDwellMovingToStationaryMs
      if (shouldHoldWalking) {
        return SchedulerMode.WALKING
      }
    }

    return SchedulerMode.STATIONARY
  }

  fun configForMode(mode: SchedulerMode): LocationRequestConfig {
    return when (mode) {
      SchedulerMode.STATIONARY -> LocationRequestConfig(
        intervalMs = 45_000L,
        minUpdateIntervalMs = 30_000L,
        minUpdateDistanceMeters = 10f,
        priority = LocationPriority.BALANCED_POWER_ACCURACY
      )
      SchedulerMode.WALKING -> LocationRequestConfig(
        intervalMs = 7_000L,
        minUpdateIntervalMs = 5_000L,
        minUpdateDistanceMeters = 5f,
        priority = LocationPriority.HIGH_ACCURACY
      )
      SchedulerMode.VEHICLE -> LocationRequestConfig(
        intervalMs = 3_000L,
        minUpdateIntervalMs = 2_000L,
        minUpdateDistanceMeters = 10f,
        priority = LocationPriority.HIGH_ACCURACY
      )
      SchedulerMode.SOS -> LocationRequestConfig(
        intervalMs = 1_000L,
        minUpdateIntervalMs = 1_000L,
        minUpdateDistanceMeters = 0f,
        priority = LocationPriority.HIGH_ACCURACY
      )
      SchedulerMode.LOW_BATTERY -> LocationRequestConfig(
        intervalMs = 60_000L,
        minUpdateIntervalMs = 45_000L,
        minUpdateDistanceMeters = 25f,
        priority = LocationPriority.BALANCED_POWER_ACCURACY
      )
    }
  }

  fun reset(nowElapsedMs: Long = 0L) {
    currentMode = SchedulerMode.STATIONARY
    modeEnteredElapsedMs = nowElapsedMs
  }

  companion object {
    const val VEHICLE_ENTER_MPS = 5.0f  // ~18 km/h
    const val VEHICLE_EXIT_MPS = 3.5f   // ~12.6 km/h
    const val WALKING_ENTER_MPS = 0.8f  // ~2.9 km/h
    const val WALKING_EXIT_MPS = 0.4f   // ~1.4 km/h
  }
}
