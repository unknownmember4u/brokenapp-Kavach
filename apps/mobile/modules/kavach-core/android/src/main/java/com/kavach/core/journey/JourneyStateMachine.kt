package com.kavach.core.journey

import com.kavach.core.location.GeoMath

enum class JourneyState(val wireName: String, val isTerminal: Boolean) {
  DRAFT("draft", false),
  ACTIVE("active", false),
  IN_PROGRESS("in_progress", false),
  DELAYED("delayed", false),
  ARRIVED("arrived", true),
  CANCELLED("cancelled", true),
  EXPIRED("expired", true),
  INTERRUPTED("interrupted", false);

  companion object {
    fun fromWireName(value: String): JourneyState {
      return entries.firstOrNull { it.wireName == value } ?: INTERRUPTED
    }
  }
}

enum class JourneyTransitionEvent {
  CONFIRM_START,
  MOVEMENT_DETECTED,
  ETA_EXCEEDED,
  EXTEND_ETA,
  ARRIVAL_DETECTED,
  MANUAL_ARRIVE,
  CANCEL,
  EXPIRE,
  INTERRUPT,
  RECOVER
}

enum class JourneySideEffect {
  START_MONITORING,
  STOP_MONITORING,
  PERSIST_EVENT,
  ENQUEUE_OUTBOX,
  UPDATE_ETA
}

data class JourneyTransitionResult(
  val allowed: Boolean,
  val fromState: JourneyState,
  val toState: JourneyState,
  val sideEffects: Set<JourneySideEffect>,
  val reason: String? = null
)

/**
 * Pure Kotlin 8-state Journey State Machine (PRD Section 4.4).
 *
 * Allowed transitions:
 * - DRAFT -> ACTIVE (CONFIRM_START), CANCELLED (CANCEL)
 * - ACTIVE -> IN_PROGRESS (MOVEMENT_DETECTED), DELAYED (ETA_EXCEEDED), ARRIVED (ARRIVAL_DETECTED/MANUAL_ARRIVE),
 *             CANCELLED (CANCEL), EXPIRED (EXPIRE), INTERRUPTED (INTERRUPT)
 * - IN_PROGRESS -> DELAYED (ETA_EXCEEDED), ARRIVED (ARRIVAL_DETECTED/MANUAL_ARRIVE),
 *                  CANCELLED (CANCEL), EXPIRED (EXPIRE), INTERRUPTED (INTERRUPT)
 * - DELAYED -> IN_PROGRESS (EXTEND_ETA when new ETA > now), ARRIVED (ARRIVAL_DETECTED/MANUAL_ARRIVE),
 *              CANCELLED (CANCEL), EXPIRED (EXPIRE), INTERRUPTED (INTERRUPT)
 * - INTERRUPTED -> IN_PROGRESS (RECOVER when active), EXPIRED (EXPIRE), CANCELLED (CANCEL),
 *                  ARRIVED (MANUAL_ARRIVE)
 * - ARRIVED / CANCELLED / EXPIRED -> terminal (no transitions permitted)
 */
object JourneyStateMachine {
  fun transition(
    currentState: JourneyState,
    event: JourneyTransitionEvent,
    extendedEtaInFuture: Boolean = true
  ): JourneyTransitionResult {
    if (currentState.isTerminal) {
      return JourneyTransitionResult(
        allowed = false,
        fromState = currentState,
        toState = currentState,
        sideEffects = emptySet(),
        reason = "Cannot transition from terminal state ${currentState.wireName}"
      )
    }

    val target: JourneyState? = when (currentState) {
      JourneyState.DRAFT -> when (event) {
        JourneyTransitionEvent.CONFIRM_START -> JourneyState.ACTIVE
        JourneyTransitionEvent.CANCEL -> JourneyState.CANCELLED
        JourneyTransitionEvent.EXPIRE -> JourneyState.EXPIRED
        else -> null
      }
      JourneyState.ACTIVE -> when (event) {
        JourneyTransitionEvent.MOVEMENT_DETECTED -> JourneyState.IN_PROGRESS
        JourneyTransitionEvent.ETA_EXCEEDED -> JourneyState.DELAYED
        JourneyTransitionEvent.ARRIVAL_DETECTED,
        JourneyTransitionEvent.MANUAL_ARRIVE -> JourneyState.ARRIVED
        JourneyTransitionEvent.CANCEL -> JourneyState.CANCELLED
        JourneyTransitionEvent.EXPIRE -> JourneyState.EXPIRED
        JourneyTransitionEvent.INTERRUPT -> JourneyState.INTERRUPTED
        JourneyTransitionEvent.EXTEND_ETA -> JourneyState.ACTIVE
        JourneyTransitionEvent.RECOVER -> JourneyState.ACTIVE
        else -> null
      }
      JourneyState.IN_PROGRESS -> when (event) {
        JourneyTransitionEvent.ETA_EXCEEDED -> JourneyState.DELAYED
        JourneyTransitionEvent.ARRIVAL_DETECTED,
        JourneyTransitionEvent.MANUAL_ARRIVE -> JourneyState.ARRIVED
        JourneyTransitionEvent.CANCEL -> JourneyState.CANCELLED
        JourneyTransitionEvent.EXPIRE -> JourneyState.EXPIRED
        JourneyTransitionEvent.INTERRUPT -> JourneyState.INTERRUPTED
        JourneyTransitionEvent.EXTEND_ETA -> JourneyState.IN_PROGRESS
        JourneyTransitionEvent.RECOVER -> JourneyState.IN_PROGRESS
        else -> null
      }
      JourneyState.DELAYED -> when (event) {
        JourneyTransitionEvent.EXTEND_ETA ->
          if (extendedEtaInFuture) JourneyState.IN_PROGRESS else JourneyState.DELAYED
        JourneyTransitionEvent.ARRIVAL_DETECTED,
        JourneyTransitionEvent.MANUAL_ARRIVE -> JourneyState.ARRIVED
        JourneyTransitionEvent.CANCEL -> JourneyState.CANCELLED
        JourneyTransitionEvent.EXPIRE -> JourneyState.EXPIRED
        JourneyTransitionEvent.INTERRUPT -> JourneyState.INTERRUPTED
        JourneyTransitionEvent.RECOVER -> JourneyState.DELAYED
        else -> null
      }
      JourneyState.INTERRUPTED -> when (event) {
        JourneyTransitionEvent.RECOVER -> JourneyState.IN_PROGRESS
        JourneyTransitionEvent.MANUAL_ARRIVE,
        JourneyTransitionEvent.ARRIVAL_DETECTED -> JourneyState.ARRIVED
        JourneyTransitionEvent.CANCEL -> JourneyState.CANCELLED
        JourneyTransitionEvent.EXPIRE -> JourneyState.EXPIRED
        else -> null
      }
      JourneyState.ARRIVED,
      JourneyState.CANCELLED,
      JourneyState.EXPIRED -> null
    }

    if (target == null) {
      return JourneyTransitionResult(
        allowed = false,
        fromState = currentState,
        toState = currentState,
        sideEffects = emptySet(),
        reason = "Invalid transition ${currentState.wireName} + ${event.name}"
      )
    }

    val effects = mutableSetOf(JourneySideEffect.PERSIST_EVENT, JourneySideEffect.ENQUEUE_OUTBOX)
    if (event == JourneyTransitionEvent.CONFIRM_START || event == JourneyTransitionEvent.RECOVER) {
      effects.add(JourneySideEffect.START_MONITORING)
    }
    if (event == JourneyTransitionEvent.EXTEND_ETA) {
      effects.add(JourneySideEffect.UPDATE_ETA)
    }
    if (target.isTerminal) {
      effects.add(JourneySideEffect.STOP_MONITORING)
    }

    return JourneyTransitionResult(
      allowed = true,
      fromState = currentState,
      toState = target,
      sideEffects = effects
    )
  }

  fun isNonTerminal(state: JourneyState): Boolean = !state.isTerminal
}

data class ArrivalEvaluation(
  val arrived: Boolean,
  val observationsInsideCount: Int,
  val dwellElapsedMs: Long,
  val distanceToDestinationMeters: Double,
  val rejectionReason: String? = null
)

/**
 * Multi-observation arrival detector (PRD Section 4.4).
 * Never declares arrival from a single inaccurate GPS fix; requires multiple
 * accepted, accurate, movement-stable fixes inside the destination geofence radius
 * spanning a minimum monotonic dwell window.
 */
class ArrivalDetector(
  private val minObservations: Int = DEFAULT_MIN_OBSERVATIONS,
  private val minDwellMs: Long = DEFAULT_MIN_DWELL_MS,
  private val maxArrivalSpeedMps: Float = DEFAULT_MAX_SPEED_MPS
) {
  private var firstInsideElapsedMs: Long? = null
  private var insideObservations: Int = 0

  fun evaluate(
    latitude: Double,
    longitude: Double,
    accuracyMeters: Float,
    speedMps: Float?,
    acceptedFix: Boolean,
    isStale: Boolean,
    elapsedRealtimeMs: Long,
    destLat: Double,
    destLng: Double,
    geofenceRadiusM: Int
  ): ArrivalEvaluation {
    val distance = GeoMath.haversineMeters(latitude, longitude, destLat, destLng)
    val maxAllowedAccuracy = minOf(geofenceRadiusM * 0.75f, 50f).coerceAtLeast(15f)

    if (!acceptedFix || isStale) {
      return ArrivalEvaluation(
        arrived = false,
        observationsInsideCount = insideObservations,
        dwellElapsedMs = currentDwell(elapsedRealtimeMs),
        distanceToDestinationMeters = distance,
        rejectionReason = "FIX_UNACCEPTED_OR_STALE"
      )
    }

    if (!accuracyMeters.isFinite() || accuracyMeters > maxAllowedAccuracy) {
      return ArrivalEvaluation(
        arrived = false,
        observationsInsideCount = insideObservations,
        dwellElapsedMs = currentDwell(elapsedRealtimeMs),
        distanceToDestinationMeters = distance,
        rejectionReason = "INACCURATE_FIX_FOR_ARRIVAL"
      )
    }

    // Hysteresis exit: only reset streak when clearly outside radius * 1.25
    if (distance > geofenceRadiusM * HYSTERESIS_EXIT_FACTOR) {
      reset()
      return ArrivalEvaluation(
        arrived = false,
        observationsInsideCount = 0,
        dwellElapsedMs = 0L,
        distanceToDestinationMeters = distance,
        rejectionReason = "OUTSIDE_GEOFENCE"
      )
    }

    if (distance > geofenceRadiusM) {
      return ArrivalEvaluation(
        arrived = false,
        observationsInsideCount = insideObservations,
        dwellElapsedMs = currentDwell(elapsedRealtimeMs),
        distanceToDestinationMeters = distance,
        rejectionReason = "IN_HYSTERESIS_BAND"
      )
    }

    if (speedMps != null && speedMps.isFinite() && speedMps > maxArrivalSpeedMps) {
      return ArrivalEvaluation(
        arrived = false,
        observationsInsideCount = insideObservations,
        dwellElapsedMs = currentDwell(elapsedRealtimeMs),
        distanceToDestinationMeters = distance,
        rejectionReason = "MOVEMENT_TOO_FAST_FOR_ARRIVAL"
      )
    }

    if (firstInsideElapsedMs == null) {
      firstInsideElapsedMs = elapsedRealtimeMs
    }
    insideObservations += 1
    val dwell = currentDwell(elapsedRealtimeMs)
    val arrived = insideObservations >= minObservations && dwell >= minDwellMs

    return ArrivalEvaluation(
      arrived = arrived,
      observationsInsideCount = insideObservations,
      dwellElapsedMs = dwell,
      distanceToDestinationMeters = distance,
      rejectionReason = if (arrived) null else "AWAITING_DWELL_AND_OBSERVATIONS"
    )
  }

  fun reset() {
    firstInsideElapsedMs = null
    insideObservations = 0
  }

  private fun currentDwell(nowElapsedMs: Long): Long {
    val start = firstInsideElapsedMs ?: return 0L
    return (nowElapsedMs - start).coerceAtLeast(0L)
  }

  companion object {
    const val DEFAULT_MIN_OBSERVATIONS = 3
    const val DEFAULT_MIN_DWELL_MS = 15_000L
    const val DEFAULT_MAX_SPEED_MPS = 4.0f
    const val HYSTERESIS_EXIT_FACTOR = 1.25
  }
}
