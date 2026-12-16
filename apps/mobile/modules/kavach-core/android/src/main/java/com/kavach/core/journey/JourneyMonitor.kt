package com.kavach.core.journey

import com.kavach.core.db.JourneyEntity
import com.kavach.core.db.JourneyProgressEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.OutboxItemEntity
import com.kavach.core.db.UuidV7Generator
import com.kavach.core.eta.DaoRouteCacheBackend
import com.kavach.core.eta.EtaConfidence
import com.kavach.core.eta.EtaConfidenceEvaluator
import com.kavach.core.eta.EtaStabilizer
import com.kavach.core.eta.LatLngPoint
import com.kavach.core.eta.RecalculationPolicy
import com.kavach.core.eta.RouteGeometryProjector
import com.kavach.core.eta.RoutingCoordinator
import com.kavach.core.eta.RoutingMode
import com.kavach.core.health.DeviceHealthState
import com.kavach.core.location.GeoMath
import com.kavach.core.location.MovementState
import com.kavach.core.location.ProcessedLocation
import com.kavach.core.routing.OfflineDistanceRoutingProvider
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * Coordinates active journey lifecycle, route geometry projection, ETA stabilization & recalculation,
 * bounded-rate progress persistence, multi-observation arrival detection, and outbox sync enqueueing.
 */
class JourneyMonitor(
  private val dao: KavachDatabaseDao,
  private val routingCoordinator: RoutingCoordinator = RoutingCoordinator(
    onlineClient = null,
    cachedProvider = com.kavach.core.eta.CachedRoutingProvider(DaoRouteCacheBackend(dao)),
    offlineProvider = OfflineDistanceRoutingProvider()
  ),
  private val arrivalDetector: ArrivalDetector = ArrivalDetector(),
  private val stabilizer: EtaStabilizer = EtaStabilizer(),
  private val recalculationPolicy: RecalculationPolicy = RecalculationPolicy(),
  private val progressPersistIntervalMs: Long = 10_000L
) {
  private var lastProgressPersistElapsedMs: Long = Long.MIN_VALUE
  private var lastOutboxEtaWallMs: Long = Long.MIN_VALUE
  private var lastObservedSegmentIdx: Int = 0
  private var observedEwmaSpeedMps: Double? = null
  private var observedSpeedSamples: Int = 0
  private var currentRoutePoints: List<LatLngPoint> = emptyList()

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
    nowWallMs: Long,
    allowOnline: Boolean = true
  ): JourneyEntity {
    val existing = dao.getActiveJourney()
    if (existing != null) {
      throw IllegalStateException("An active journey (${existing.id}) already exists")
    }

    val estimate = routingCoordinator.resolveRoute(
      originLat = originLat,
      originLng = originLng,
      destLat = destLat,
      destLng = destLng,
      mode = preferredRouteMode,
      allowOnline = allowOnline,
      recalculate = false,
      nowWallMs = nowWallMs
    )
    val geometry = if (estimate.geometry.size >= 2) {
      estimate.geometry
    } else {
      listOf(LatLngPoint(originLat, originLng), LatLngPoint(destLat, destLng))
    }
    val geometryJson = RouteGeometryProjector.toGeometryJson(geometry)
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
      updatedWallMs = nowWallMs,
      trafficAware = estimate.trafficAware,
      confidence = estimate.confidence,
      routeGeometryJson = geometryJson,
      etaCalculatedWallMs = nowWallMs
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
    stabilizer.reset()
    recalculationPolicy.reset()
    stabilizer.stabilize(estimate.durationSeconds, nowElapsedMs, forceImmediate = true)
    recalculationPolicy.recordCalculated(
      latitude = originLat,
      longitude = originLng,
      nowElapsedMs = nowElapsedMs,
      isOnline = !estimate.etaIsOffline,
      usedOnlineProvider = !estimate.etaIsOffline
    )
    currentRoutePoints = geometry
    lastObservedSegmentIdx = 0
    observedEwmaSpeedMps = null
    observedSpeedSamples = 0
    lastOutboxEtaWallMs = estimate.estimatedArrivalWallMs
    lastProgressPersistElapsedMs = Long.MIN_VALUE
    return journey
  }

  fun onLocationFix(
    fix: ProcessedLocation,
    health: DeviceHealthState,
    nowElapsedMs: Long,
    nowWallMs: Long
  ): JourneyEntity? {
    var active = dao.getActiveJourney() ?: return null
    val currentState = JourneyState.fromWireName(active.state)
    if (currentState.isTerminal) return active

    if (currentRoutePoints.size < 2) {
      val parsed = RouteGeometryProjector.parseGeometryJson(active.routeGeometryJson)
      currentRoutePoints = if (parsed.size >= 2) {
        parsed
      } else {
        listOf(LatLngPoint(active.originLat, active.originLng), LatLngPoint(active.destLat, active.destLng))
      }
    }

    val projection = RouteGeometryProjector.project(
      latitude = fix.rawFix.latitude,
      longitude = fix.rawFix.longitude,
      route = currentRoutePoints,
      minSegmentIndex = lastObservedSegmentIdx
    )
    lastObservedSegmentIdx = projection.nearestSegmentIndex
    val remainingDistance = projection.remainingMeters
    val routeProgress = projection.routeProgress

    if (fix.accepted) {
      val speedVal = fix.rawFix.speedMps?.toDouble() ?: fix.impliedSpeedMps
      if (speedVal != null && speedVal.isFinite() && speedVal in 0.4..45.0) {
        observedEwmaSpeedMps = observedEwmaSpeedMps?.let { 0.35 * speedVal + 0.65 * it } ?: speedVal
        observedSpeedSamples += 1
      }
    }

    val isOnline = health.connectivityState != "offline" && health.connectivityState != "unknown"
    val recalcDecision = recalculationPolicy.evaluate(
      latitude = fix.rawFix.latitude,
      longitude = fix.rawFix.longitude,
      deviationMeters = projection.distanceToRouteMeters,
      nowElapsedMs = nowElapsedMs,
      nowWallMs = nowWallMs,
      currentEtaWallMs = active.currentEtaMs,
      isOnline = isOnline
    )

    if (fix.accepted && recalcDecision.shouldRecalculate) {
      val resolved = routingCoordinator.resolveRoute(
        originLat = fix.rawFix.latitude,
        originLng = fix.rawFix.longitude,
        destLat = active.destLat,
        destLng = active.destLng,
        mode = active.preferredRouteMode,
        allowOnline = recalcDecision.allowOnlineRequest,
        recalculate = recalcDecision.reason == "route_deviation" || recalcDecision.reason == "traffic_changed",
        nowWallMs = nowWallMs,
        observedSpeedMps = observedEwmaSpeedMps,
        observedSampleCount = observedSpeedSamples
      )
      val nextRoute = if (resolved.geometry.size >= 2) resolved.geometry else currentRoutePoints
      val forceImmediate =
        recalcDecision.reason == "route_deviation" || recalcDecision.reason == "connectivity_restored"
      val stabilized = stabilizer.stabilize(resolved.durationSeconds, nowElapsedMs, forceImmediate = forceImmediate)
      val newEtaWallMs = nowWallMs + stabilized.durationSeconds * 1_000L
      val routingMode = when (resolved.routingMode) {
        "online" -> RoutingMode.ONLINE
        "cached" -> RoutingMode.CACHED
        else -> RoutingMode.OFFLINE
      }
      val etaConfidence = EtaConfidenceEvaluator.evaluate(
        routingMode = routingMode,
        qualityState = fix.qualityState,
        accuracyMeters = fix.rawFix.accuracyMeters,
        isMock = fix.rawFix.isMock,
        deviationMeters = projection.distanceToRouteMeters,
        etaAgeMs = 0L
      )
      val updatedGeomJson = RouteGeometryProjector.toGeometryJson(nextRoute)
      if (resolved.geometry.size >= 2) {
        currentRoutePoints = resolved.geometry
        lastObservedSegmentIdx = 0
      }

      val shouldSyncEta =
        lastOutboxEtaWallMs == Long.MIN_VALUE ||
        abs(newEtaWallMs - lastOutboxEtaWallMs) >= 30_000L ||
        resolved.routingSource != active.routingSource ||
        etaConfidence.wireName != active.confidence
      val outbox = if (shouldSyncEta) {
        lastOutboxEtaWallMs = newEtaWallMs
        val patchBody = JSONObject().apply {
          put("currentEta", Instant.ofEpochMilli(newEtaWallMs).toString())
          put("routingSource", resolved.routingSource)
          put("etaIsOffline", resolved.etaIsOffline)
          put("trafficAware", resolved.trafficAware)
          put("confidence", etaConfidence.wireName)
          put("distanceRemainingM", remainingDistance)
          put("etaCalculatedAt", Instant.ofEpochMilli(nowWallMs).toString())
          if (resolved.geometry.size >= 2) {
            put("routeGeometry", JSONArray(updatedGeomJson))
          }
        }
        val envelope = JSONObject().apply {
          put("method", "PATCH")
          put("path", "/api/v1/journeys/${active.id}")
          put("body", patchBody)
        }.toString()
        OutboxItemEntity(
          id = UuidV7Generator.generate(nowWallMs),
          type = "journey.patch",
          priority = 9,
          payload = envelope,
          status = "pending",
          retryCount = 0,
          nextAttemptAtElapsedMs = nowElapsedMs,
          createdAtWallMs = nowWallMs,
          expiresAtWallMs = nowWallMs + 2L * 24L * 60L * 60L * 1000L
        )
      } else {
        null
      }

      dao.updateJourneyEtaTx(
        journeyId = active.id,
        currentEtaMs = newEtaWallMs,
        routingSource = resolved.routingSource,
        etaIsOffline = resolved.etaIsOffline,
        trafficAware = resolved.trafficAware,
        confidence = etaConfidence.wireName,
        routeGeometryJson = if (resolved.geometry.size >= 2) updatedGeomJson else null,
        etaCalculatedWallMs = nowWallMs,
        outboxItem = outbox,
        nowWallMs = nowWallMs
      )
      recalculationPolicy.recordCalculated(
        latitude = fix.rawFix.latitude,
        longitude = fix.rawFix.longitude,
        nowElapsedMs = nowElapsedMs,
        isOnline = isOnline,
        usedOnlineProvider = !resolved.etaIsOffline
      )
      active = dao.getJourneyById(active.id) ?: active
    }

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

    if (nextState == JourneyState.ARRIVED) {
      val etaErrorSec = abs((nowWallMs - journey.initialEtaMs) / 1000.0)
      dao.recordMetricSample("eta.error_s", etaErrorSec, nowWallMs)
      if (currentState == JourneyState.DELAYED && nowWallMs <= journey.initialEtaMs) {
        dao.incrementMetricCounter("journey.false_delays", 1L, nowWallMs)
      }
    } else if (currentState == JourneyState.DELAYED && nextState == JourneyState.IN_PROGRESS && nowWallMs <= journey.initialEtaMs) {
      dao.incrementMetricCounter("journey.false_delays", 1L, nowWallMs)
    }

    return journey.copy(
      state = nextState.wireName,
      currentEtaMs = newEtaWallMs ?: journey.currentEtaMs,
      completedWallMs = completedWallMs,
      updatedWallMs = nowWallMs
    )
  }
}
