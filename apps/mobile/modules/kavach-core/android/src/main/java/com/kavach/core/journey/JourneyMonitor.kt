package com.kavach.core.journey

import com.kavach.core.db.JourneyEntity
import com.kavach.core.db.JourneyProgressEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.OutboxItemEntity
import com.kavach.core.db.UuidV7Generator
import com.kavach.core.health.DeviceHealthState
import com.kavach.core.location.GeoMath
import com.kavach.core.location.MovementState
import com.kavach.core.location.ProcessedLocation
import com.kavach.core.routing.OfflineDistanceRoutingProvider
import com.kavach.core.routing.RoutingProvider
import org.json.JSONObject
import java.time.Instant

/**
 * Coordinates active journey lifecycle, bounded-rate progress persistence,
 * multi-observation arrival detection, and outbox synchronization enqueueing.
 */
class JourneyMonitor(
  private val dao: KavachDatabaseDao,
  private val routingProvider: RoutingProvider = OfflineDistanceRoutingProvider(),
  private val arrivalDetector: ArrivalDetector = ArrivalDetector(),
  private val progressPersistIntervalMs: Long = 10_000L
) {
  private var lastProgressPersistElapsedMs: Long = Long.MIN_VALUE

  fun startJourney(
    destinationId: String?,
    destinationName: String,
    destLat: Double,
    destLng: Double,
    geofenceRadiusM: Int,
    originLat: Double,
    originLng: Double,
    preferredRouteMode: String,
    nowElapsedMs: Long,
    nowWallMs: Long
  ): JourneyEntity {
    val existing = dao.getActiveJourney()
    if (existing != null) {
      throw IllegalStateException("An active journey (${existing.id}) already exists")
    }

    val estimate = routingProvider.estimate(
      originLat = originLat,
      originLng = originLng,
      destLat = destLat,
      destLng = destLng,
      mode = preferredRouteMode,
      nowWallMs = nowWallMs
    )
    val journeyId = UuidV7Generator.generate(nowWallMs)
    val journey = JourneyEntity(
      id = journeyId,
      destinationId = destinationId,
      destinationName = destinationName,
      destLat = destLat,
      destLng = destLng,
      geofenceRadiusM = geofenceRadiusM.coerceIn(25, 1000),
      originLat = originLat,
      originLng = originLng,
      initialEtaMs = estimate.estimatedArrivalWallMs,
      currentEtaMs = estimate.estimatedArrivalWallMs,
      routingSource = estimate.routingSource,
      etaIsOffline = estimate.etaIsOffline,
      state = JourneyState.ACTIVE.wireName,
      startedElapsedMs = nowElapsedMs,
      startedWallMs = nowWallMs,
      completedWallMs = null,
      preferredRouteMode = preferredRouteMode,
      updatedWallMs = nowWallMs
    )

    val createPayload = JSONObject().apply {
      put("id", journey.id)
      if (journey.destinationId != null) put("destinationId", journey.destinationId)
      put("destinationName", journey.destinationName)
      put("destinationLatitude", journey.destLat)
      put("destinationLongitude", journey.destLng)
      put("geofenceRadiusM", journey.geofenceRadiusM)
      put("originLatitude", journey.originLat)
      put("originLongitude", journey.originLng)
      put("initialEta", Instant.ofEpochMilli(journey.initialEtaMs).toString())
      put("routingSource", journey.routingSource)
      put("etaIsOffline", journey.etaIsOffline)
    }.toString()

    val outboxEnvelope = JSONObject().apply {
      put("method", "POST")
      put("path", "/api/v1/journeys")
      put("body", JSONObject(createPayload))
    }.toString()

    val eventId = UuidV7Generator.generate(nowWallMs)
    val outbox = OutboxItemEntity(
      id = eventId,
      type = "journey.create",
      priority = 10,
      payload = outboxEnvelope,
      status = "pending",
      retryCount = 0,
      nextAttemptAtElapsedMs = nowElapsedMs,
      createdAtWallMs = nowWallMs,
      expiresAtWallMs = nowWallMs + 7L * 24L * 60L * 60L * 1000L
    )

    val created = dao.createJourneyTx(
      journey = journey,
      eventId = eventId,
      eventPayloadJson = createPayload,
      outboxItem = outbox
    )
    if (!created) {
      throw IllegalStateException("Active journey already exists")
    }

    arrivalDetector.reset()
    lastProgressPersistElapsedMs = Long.MIN_VALUE
    return journey
  }

  fun onLocationFix(
    fix: ProcessedLocation,
    health: DeviceHealthState,
    nowElapsedMs: Long,
    nowWallMs: Long
  ): JourneyEntity? {
    val active = dao.getActiveJourney() ?: return null
    val currentState = JourneyState.fromWireName(active.state)
    if (currentState.isTerminal) return active

    val totalDistance = GeoMath.haversineMeters(
      active.originLat,
      active.originLng,
      active.destLat,
      active.destLng
    ).coerceAtLeast(1.0)
    val remainingDistance = GeoMath.haversineMeters(
      fix.rawFix.latitude,
      fix.rawFix.longitude,
      active.destLat,
      active.destLng
    )
    val routeProgress = (1.0 - (remainingDistance / totalDistance)).coerceIn(0.0, 1.0)

    if (
      lastProgressPersistElapsedMs == Long.MIN_VALUE ||
      (nowElapsedMs - lastProgressPersistElapsedMs) >= progressPersistIntervalMs
    ) {
      dao.upsertJourneyProgress(
        JourneyProgressEntity(
          journeyId = active.id,
          distanceRemainingM = remainingDistance,
          routeProgress = routeProgress,
          movementState = fix.movementState.name,
          qualityState = fix.qualityState.name,
          connectivityState = health.connectivityState,
          updatedElapsedMs = nowElapsedMs,
          updatedWallMs = nowWallMs
        )
      )
      lastProgressPersistElapsedMs = nowElapsedMs
    }

    val arrival = arrivalDetector.evaluate(
      latitude = fix.rawFix.latitude,
      longitude = fix.rawFix.longitude,
      accuracyMeters = fix.rawFix.accuracyMeters,
      speedMps = fix.rawFix.speedMps,
      acceptedFix = fix.accepted,
      isStale = fix.qualityState == com.kavach.core.location.LocationQualityState.STALE,
      elapsedRealtimeMs = nowElapsedMs,
      destLat = active.destLat,
      destLng = active.destLng,
      geofenceRadiusM = active.geofenceRadiusM
    )

    if (arrival.arrived) {
      return applyEvent(
        journey = active,
        event = JourneyTransitionEvent.ARRIVAL_DETECTED,
        newEtaWallMs = null,
        nowElapsedMs = nowElapsedMs,
        nowWallMs = nowWallMs,
        extraJson = JSONObject().apply {
          put("observations", arrival.observationsInsideCount)
          put("dwellMs", arrival.dwellElapsedMs)
        }
      )
    }

    if (currentState == JourneyState.ACTIVE &&
      (fix.movementState == MovementState.WALKING || fix.movementState == MovementState.VEHICLE)
    ) {
      return applyEvent(
        journey = active,
        event = JourneyTransitionEvent.MOVEMENT_DETECTED,
        newEtaWallMs = null,
        nowElapsedMs = nowElapsedMs,
        nowWallMs = nowWallMs
      )
    }

    if ((currentState == JourneyState.ACTIVE || currentState == JourneyState.IN_PROGRESS) &&
      nowWallMs > active.currentEtaMs
    ) {
      return applyEvent(
        journey = active,
        event = JourneyTransitionEvent.ETA_EXCEEDED,
        newEtaWallMs = null,
        nowElapsedMs = nowElapsedMs,
        nowWallMs = nowWallMs
      )
    }

    return active
  }

  fun extendEta(journeyId: String, extendMinutes: Int, nowElapsedMs: Long, nowWallMs: Long): JourneyEntity? {
    val journey = dao.getJourneyById(journeyId) ?: return null
    val base = maxOf(nowWallMs, journey.currentEtaMs)
    val newEta = base + extendMinutes.coerceIn(1, 240) * 60_000L
    return applyEvent(
      journey = journey,
      event = JourneyTransitionEvent.EXTEND_ETA,
      newEtaWallMs = newEta,
      nowElapsedMs = nowElapsedMs,
      nowWallMs = nowWallMs,
      extraJson = JSONObject().apply {
        put("action", "extend_eta")
        put("extendMinutes", extendMinutes.coerceIn(1, 240))
      }
    )
  }

  fun confirmArrival(journeyId: String, nowElapsedMs: Long, nowWallMs: Long): JourneyEntity? {
    val journey = dao.getJourneyById(journeyId) ?: return null
    arrivalDetector.reset()
    return applyEvent(
      journey = journey,
      event = JourneyTransitionEvent.MANUAL_ARRIVE,
      newEtaWallMs = null,
      nowElapsedMs = nowElapsedMs,
      nowWallMs = nowWallMs
    )
  }

  fun cancelJourney(journeyId: String, nowElapsedMs: Long, nowWallMs: Long): JourneyEntity? {
    val journey = dao.getJourneyById(journeyId) ?: return null
    arrivalDetector.reset()
    return applyEvent(
      journey = journey,
      event = JourneyTransitionEvent.CANCEL,
      newEtaWallMs = null,
      nowElapsedMs = nowElapsedMs,
      nowWallMs = nowWallMs
    )
  }

  fun applyEvent(
    journey: JourneyEntity,
    event: JourneyTransitionEvent,
    newEtaWallMs: Long?,
    nowElapsedMs: Long,
    nowWallMs: Long,
    extraJson: JSONObject = JSONObject()
  ): JourneyEntity {
    val currentState = JourneyState.fromWireName(journey.state)
    val transition = JourneyStateMachine.transition(
      currentState = currentState,
      event = event,
      extendedEtaInFuture = newEtaWallMs == null || newEtaWallMs > nowWallMs
    )
    if (!transition.allowed) {
      return journey
    }

    val nextState = transition.toState
    val completedWallMs = if (nextState.isTerminal) nowWallMs else null
    val eventId = UuidV7Generator.generate(nowWallMs)

    val outboxEnvelope = when (event) {
      JourneyTransitionEvent.MANUAL_ARRIVE,
      JourneyTransitionEvent.ARRIVAL_DETECTED -> JSONObject().apply {
        put("method", "POST")
        put("path", "/api/v1/journeys/${journey.id}/complete")
        put("body", JSONObject())
      }
      JourneyTransitionEvent.CANCEL -> JSONObject().apply {
        put("method", "POST")
        put("path", "/api/v1/journeys/${journey.id}/cancel")
        put("body", JSONObject())
      }
      JourneyTransitionEvent.EXTEND_ETA -> JSONObject().apply {
        put("method", "POST")
        put("path", "/api/v1/journeys/${journey.id}/acknowledge")
        put("body", extraJson)
      }
      else -> JSONObject().apply {
        put("method", "PATCH")
        put("path", "/api/v1/journeys/${journey.id}")
        put(
          "body",
          JSONObject().apply {
            put("state", nextState.wireName)
            if (newEtaWallMs != null) {
              put("currentEta", Instant.ofEpochMilli(newEtaWallMs).toString())
            }
          }
        )
      }
    }

    val outbox = if (transition.sideEffects.contains(JourneySideEffect.ENQUEUE_OUTBOX)) {
      OutboxItemEntity(
        id = eventId,
        type = "journey.${event.name.lowercase()}",
        priority = if (nextState.isTerminal) 9 else 7,
        payload = outboxEnvelope.toString(),
        status = "pending",
        retryCount = 0,
        nextAttemptAtElapsedMs = nowElapsedMs,
        createdAtWallMs = nowWallMs,
        expiresAtWallMs = nowWallMs + 7L * 24L * 60L * 60L * 1000L
      )
    } else {
      null
    }

    dao.transitionJourneyTx(
      journeyId = journey.id,
      newState = nextState.wireName,
      newEtaWallMs = newEtaWallMs,
      completedWallMs = completedWallMs,
      eventId = eventId,
      eventType = "journey.${event.name.lowercase()}",
      eventPayloadJson = extraJson.toString(),
      outboxItem = outbox,
      nowElapsedMs = nowElapsedMs,
      nowWallMs = nowWallMs
    )

    return journey.copy(
      state = nextState.wireName,
      currentEtaMs = newEtaWallMs ?: journey.currentEtaMs,
      completedWallMs = completedWallMs,
      updatedWallMs = nowWallMs
    )
  }
}
