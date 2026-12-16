package com.kavach.core.location

import kotlin.math.abs

/**
 * Pure Kotlin 10-step Location Quality Pipeline implementing PRD Section 10.3–10.4.
 * Preserves unmodified raw coordinates and mock-location indicator at all times.
 */
class LocationQualityPipeline(
  private val staleThresholdMs: Long = DEFAULT_STALE_THRESHOLD_MS,
  private val maxFutureClockToleranceMs: Long = DEFAULT_FUTURE_TOLERANCE_MS,
  private val maxPlausibleSpeedMps: Double = DEFAULT_MAX_PLAUSIBLE_SPEED_MPS,
  private val phase1SyncDisabled: Boolean = true
) {
  private var lastAcceptedFix: RawLocationFix? = null
  private var consecutiveCandidateCount: Int = 0
  private var pendingJumpCandidate: RawLocationFix? = null

  fun process(fix: RawLocationFix, nowElapsedMs: Long): ProcessedLocation {
    // 1. Validate coordinate ranges
    if (!GeoMath.isValidCoordinate(fix.latitude, fix.longitude)) {
      return rejected(fix, nowElapsedMs, "INVALID_COORDINATES", LocationQualityState.UNAVAILABLE)
    }
    if (abs(fix.latitude) < 1e-6 && abs(fix.longitude) < 1e-6 && fix.accuracyMeters > 1000f) {
      return rejected(fix, nowElapsedMs, "NULL_ISLAND_LOW_ACCURACY", LocationQualityState.UNAVAILABLE)
    }

    // 2. Validate timestamp (monotonic elapsedRealtime + wallClock)
    if (fix.elapsedRealtimeMs <= 0L || fix.wallClockMs <= 0L) {
      return rejected(fix, nowElapsedMs, "INVALID_TIMESTAMP", LocationQualityState.UNAVAILABLE)
    }
    if (fix.elapsedRealtimeMs > nowElapsedMs + maxFutureClockToleranceMs) {
      return rejected(fix, nowElapsedMs, "FUTURE_MONOTONIC_TIMESTAMP", LocationQualityState.UNAVAILABLE)
    }

    // 3. Inspect horizontal accuracy
    if (!fix.accuracyMeters.isFinite() || fix.accuracyMeters < 0f) {
      return rejected(fix, nowElapsedMs, "INVALID_ACCURACY", LocationQualityState.UNAVAILABLE)
    }
    val accuracyClass = classifyAccuracy(fix.accuracyMeters)

    // 4. Detect stale observations using monotonic clock
    val fixAgeMs = (nowElapsedMs - fix.elapsedRealtimeMs).coerceAtLeast(0L)
    if (fixAgeMs > staleThresholdMs) {
      return ProcessedLocation(
        rawFix = fix,
        accepted = false,
        rejectionReason = "STALE_FIX",
        qualityState = LocationQualityState.STALE,
        accuracyClassification = accuracyClass,
        movementState = MovementState.UNKNOWN,
        confidenceScore = 0.1,
        fixAgeMs = fixAgeMs,
        distanceFromPreviousMeters = null,
        impliedSpeedMps = null,
        isImplausibleJump = false,
        shouldPersist = false,
        readyForNetworkSync = false
      )
    }

    // 5. Compare against previous accepted observation
    val prev = lastAcceptedFix
    var distanceMeters: Double? = null
    var impliedSpeedMps: Double? = null
    var isImplausibleJump = false

    if (prev != null) {
      distanceMeters = GeoMath.haversineMeters(
        prev.latitude,
        prev.longitude,
        fix.latitude,
        fix.longitude
      )
      val dtMs = (fix.elapsedRealtimeMs - prev.elapsedRealtimeMs).coerceAtLeast(1L)
      val dtSeconds = dtMs / 1000.0
      impliedSpeedMps = distanceMeters / dtSeconds

      // 6. Identify implausible jumps WITHOUT discarding genuine fast vehicle movement.
      // Only flag extreme spikes (> 95 m/s ≈ 342 km/h) over short windows unless confirmed by a second fix.
      val exceedsTeleportThreshold =
        impliedSpeedMps > maxPlausibleSpeedMps && distanceMeters > 500.0 && dtMs < 120_000L

      if (exceedsTeleportThreshold) {
        val prevCandidate = pendingJumpCandidate
        val confirmedBySecondFix = prevCandidate != null &&
          GeoMath.haversineMeters(
            prevCandidate.latitude,
            prevCandidate.longitude,
            fix.latitude,
            fix.longitude
          ) <= 500.0

        if (!confirmedBySecondFix) {
          pendingJumpCandidate = fix
          consecutiveCandidateCount = 1
          isImplausibleJump = true
          return ProcessedLocation(
            rawFix = fix,
            accepted = false,
            rejectionReason = "IMPLAUSIBLE_GPS_JUMP",
            qualityState = LocationQualityState.LOW_CONFIDENCE,
            accuracyClassification = accuracyClass,
            movementState = MovementState.UNKNOWN,
            confidenceScore = 0.2,
            fixAgeMs = fixAgeMs,
            distanceFromPreviousMeters = distanceMeters,
            impliedSpeedMps = impliedSpeedMps,
            isImplausibleJump = true,
            shouldPersist = true, // Preserve raw fix & mock status in local audit/history if needed
            readyForNetworkSync = false
          )
        }
      }
    }

    pendingJumpCandidate = null
    consecutiveCandidateCount = 0

    // 7. Determine movement state
    val effectiveSpeed = fix.speedMps?.toDouble() ?: impliedSpeedMps
    val movementState = classifyMovement(effectiveSpeed)

    // 8. Calculate location confidence and quality state
    val qualityState = when {
      fix.accuracyMeters <= 25f -> LocationQualityState.HIGH_CONFIDENCE
      fix.accuracyMeters <= 50f -> LocationQualityState.ACCEPTABLE
      else -> LocationQualityState.LOW_CONFIDENCE
    }
    val baseConfidence = when (qualityState) {
      LocationQualityState.HIGH_CONFIDENCE -> 0.92
      LocationQualityState.ACCEPTABLE -> 0.72
      LocationQualityState.LOW_CONFIDENCE -> 0.40
      else -> 0.10
    }
    val confidenceScore = if (fix.isMock) (baseConfidence * 0.5) else baseConfidence

    // 9. Update current position (accept non-stale, valid fix)
    lastAcceptedFix = fix

    // 10. Sync handoff (Phase 1 generates zero network traffic)
    return ProcessedLocation(
      rawFix = fix,
      accepted = true,
      rejectionReason = null,
      qualityState = qualityState,
      accuracyClassification = accuracyClass,
      movementState = movementState,
      confidenceScore = confidenceScore,
      fixAgeMs = fixAgeMs,
      distanceFromPreviousMeters = distanceMeters,
      impliedSpeedMps = impliedSpeedMps,
      isImplausibleJump = false,
      shouldPersist = true,
      readyForNetworkSync = !phase1SyncDisabled
    )
  }

  /**
   * Honest current quality state when queried between fixes or after permission/sensor changes.
   */
  fun evaluateCurrentState(
    nowElapsedMs: Long,
    hasLocationPermission: Boolean,
    gpsEnabled: Boolean
  ): LocationQualityState {
    if (!hasLocationPermission || !gpsEnabled) {
      return LocationQualityState.UNAVAILABLE
    }
    val last = lastAcceptedFix ?: return LocationQualityState.ACQUIRING
    val ageMs = (nowElapsedMs - last.elapsedRealtimeMs).coerceAtLeast(0L)
    if (ageMs > staleThresholdMs) {
      return LocationQualityState.STALE
    }
    return when {
      last.accuracyMeters <= 25f -> LocationQualityState.HIGH_CONFIDENCE
      last.accuracyMeters <= 50f -> LocationQualityState.ACCEPTABLE
      else -> LocationQualityState.LOW_CONFIDENCE
    }
  }

  fun reset() {
    lastAcceptedFix = null
    pendingJumpCandidate = null
    consecutiveCandidateCount = 0
  }

  private fun rejected(
    fix: RawLocationFix,
    nowElapsedMs: Long,
    reason: String,
    state: LocationQualityState
  ): ProcessedLocation {
    val age = if (fix.elapsedRealtimeMs in 1..nowElapsedMs) {
      nowElapsedMs - fix.elapsedRealtimeMs
    } else {
      0L
    }
    return ProcessedLocation(
      rawFix = fix,
      accepted = false,
      rejectionReason = reason,
      qualityState = state,
      accuracyClassification = AccuracyClassification.POOR,
      movementState = MovementState.UNKNOWN,
      confidenceScore = 0.0,
      fixAgeMs = age,
      distanceFromPreviousMeters = null,
      impliedSpeedMps = null,
      isImplausibleJump = false,
      shouldPersist = false,
      readyForNetworkSync = false
    )
  }

  companion object {
    const val DEFAULT_STALE_THRESHOLD_MS = 120_000L
    const val DEFAULT_FUTURE_TOLERANCE_MS = 30_000L
    const val DEFAULT_MAX_PLAUSIBLE_SPEED_MPS = 95.0 // ~342 km/h

    fun classifyAccuracy(accuracyMeters: Float): AccuracyClassification {
      if (!accuracyMeters.isFinite() || accuracyMeters < 0f) return AccuracyClassification.POOR
      return when {
        accuracyMeters <= 5f -> AccuracyClassification.EXCELLENT
        accuracyMeters <= 10f -> AccuracyClassification.GOOD
        accuracyMeters <= 25f -> AccuracyClassification.MODERATE
        accuracyMeters <= 50f -> AccuracyClassification.LOW
        else -> AccuracyClassification.POOR
      }
    }

    fun classifyMovement(speedMps: Double?): MovementState {
      if (speedMps == null || !speedMps.isFinite() || speedMps < 0.0) {
        return MovementState.UNKNOWN
      }
      return when {
        speedMps < 0.6 -> MovementState.STATIONARY
        speedMps < 4.5 -> MovementState.WALKING
        else -> MovementState.VEHICLE
      }
    }
  }
}
