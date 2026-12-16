package com.kavach.core.location

enum class LocationPriority {
  HIGH_ACCURACY,
  BALANCED_POWER_ACCURACY,
  LOW_POWER
}

enum class LocationQualityState {
  ACQUIRING,
  HIGH_CONFIDENCE,
  ACCEPTABLE,
  LOW_CONFIDENCE,
  STALE,
  UNAVAILABLE
}

enum class AccuracyClassification {
  EXCELLENT,
  GOOD,
  MODERATE,
  LOW,
  POOR
}

enum class MovementState {
  STATIONARY,
  WALKING,
  VEHICLE,
  UNKNOWN
}

enum class SchedulerMode {
  STATIONARY,
  WALKING,
  VEHICLE,
  SOS,
  LOW_BATTERY
}

data class LocationRequestConfig(
  val intervalMs: Long,
  val minUpdateIntervalMs: Long,
  val minUpdateDistanceMeters: Float,
  val priority: LocationPriority,
  val maxWaitMs: Long = intervalMs * 2
)

data class RawLocationFix(
  val latitude: Double,
  val longitude: Double,
  val accuracyMeters: Float,
  val altitudeMeters: Double?,
  val speedMps: Float?,
  val bearingDegrees: Float?,
  val provider: String,
  val isMock: Boolean,
  val elapsedRealtimeMs: Long,
  val wallClockMs: Long
)

data class ProcessedLocation(
  val rawFix: RawLocationFix,
  val accepted: Boolean,
  val rejectionReason: String?,
  val qualityState: LocationQualityState,
  val accuracyClassification: AccuracyClassification,
  val movementState: MovementState,
  val confidenceScore: Double,
  val fixAgeMs: Long,
  val distanceFromPreviousMeters: Double?,
  val impliedSpeedMps: Double?,
  val isImplausibleJump: Boolean,
  val shouldPersist: Boolean,
  val readyForNetworkSync: Boolean
)

data class LocationSourceError(
  val provider: String,
  val code: String,
  val message: String,
  val recoverableByFallback: Boolean
)
