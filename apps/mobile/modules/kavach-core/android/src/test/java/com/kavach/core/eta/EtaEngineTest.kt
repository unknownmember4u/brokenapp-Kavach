package com.kavach.core.eta

import com.kavach.core.db.RouteCacheEntity
import com.kavach.core.location.LocationQualityState
import com.kavach.core.routing.OfflineDistanceRoutingProvider
import com.kavach.core.routing.RouteEstimate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class InMemoryRouteCache : RouteCacheBackend {
  val map = HashMap<String, RouteCacheEntity>()
  override fun get(cacheKey: String, nowWallMs: Long): RouteCacheEntity? {
    val item = map[cacheKey] ?: return null
    return if (item.expiresWallMs > nowWallMs) item else null
  }
  override fun put(entry: RouteCacheEntity) {
    map[entry.cacheKey] = entry
  }
}

class EtaEngineTest {
  @Test
  fun projectsOntoRouteTracksForwardProgressAndSnapsDisplayOnly() {
    val route = listOf(
      LatLngPoint(28.6139, 77.2090),
      LatLngPoint(28.6220, 77.2140),
      LatLngPoint(28.6304, 77.2177)
    )
    val encoded = RouteGeometryProjector.encodePolyline(route, 6)
    val decoded = RouteGeometryProjector.decodePolyline(encoded, 6)
    assertEquals(3, decoded.size)

    val proj = RouteGeometryProjector.project(28.6180, 77.2116, route, 0)
    assertTrue(proj.distanceToRouteMeters < 35.0)
    assertTrue(proj.routeProgress > 0.1)

    val snapped = RouteGeometryProjector.snapForDisplayOnly(
      latitude = 28.6180,
      longitude = 77.2116,
      qualityState = LocationQualityState.HIGH_CONFIDENCE,
      isMock = false,
      route = route
    )
    assertTrue(snapped.snapped)

    val unsnappedPoorGps = RouteGeometryProjector.snapForDisplayOnly(
      latitude = 28.6180,
      longitude = 77.2116,
      qualityState = LocationQualityState.LOW_CONFIDENCE,
      isMock = false,
      route = route
    )
    assertFalse(unsnappedPoorGps.snapped)
  }

  @Test
  fun enforcesConfidenceRulesStabilizationAndRecalculationCaps() {
    assertEquals(
      EtaConfidence.HIGH,
      EtaConfidenceEvaluator.evaluate(
        routingMode = RoutingMode.ONLINE,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        accuracyMeters = 10f,
        isMock = false,
        deviationMeters = 8.0,
        etaAgeMs = 15_000L
      )
    )
    assertEquals(
      EtaConfidence.LOW,
      EtaConfidenceEvaluator.evaluate(
        routingMode = RoutingMode.OFFLINE,
        qualityState = LocationQualityState.HIGH_CONFIDENCE,
        accuracyMeters = 8f,
        isMock = false,
        deviationMeters = 0.0,
        etaAgeMs = 0L
      )
    )

    val stabilizer = EtaStabilizer()
    assertEquals(600L, stabilizer.stabilize(600L, 0L, forceImmediate = true).durationSeconds)
    val noise = stabilizer.stabilize(645L, 10_000L)
    assertEquals(590L, noise.durationSeconds)
    assertTrue(noise.jumpSuppressed)

    val policy = RecalculationPolicy(maxOnlineRequestsPerJourney = 1, minOnlineIntervalMs = 30_000L)
    val first = policy.evaluate(28.6139, 77.2090, 5.0, 0L, 1_700_000_000_000L, 1_700_000_600_000L, isOnline = true)
    assertTrue(first.allowOnlineRequest)
    policy.recordCalculated(28.6139, 77.2090, 0L, isOnline = true, usedOnlineProvider = true)

    // Exceeding request cap disables subsequent online calls cleanly
    val capped = policy.evaluate(28.6220, 77.2140, 200.0, 60_000L, 1_700_000_060_000L, 1_700_000_600_000L, isOnline = true)
    assertTrue(capped.shouldRecalculate)
    assertFalse(capped.allowOnlineRequest)
  }

  @Test
  fun coordinatesOnlineCachedAndSpeedBlendedOfflineFallbacksQuickly() {
    val cacheBackend = InMemoryRouteCache()
    val cachedProvider = CachedRoutingProvider(cacheBackend)
    val offlineProvider = OfflineDistanceRoutingProvider()

    var onlineFails = false
    val fakeOnline = object : OnlineRouteClient {
      override fun estimateFromBackend(
        originLat: Double,
        originLng: Double,
        destLat: Double,
        destLng: Double,
        mode: String,
        recalculate: Boolean,
        nowWallMs: Long
      ): RouteEstimate? {
        if (onlineFails) return null
        return RouteEstimate(
          distanceMeters = 2600.0,
          durationSeconds = 360L,
          estimatedArrivalWallMs = nowWallMs + 360_000L,
          routingSource = "valhalla_self_hosted",
          routingMode = "online",
          etaIsOffline = false,
          isCached = false,
          trafficAware = false,
          confidence = "medium",
          disclaimer = "Online road estimate",
          calculatedAtWallMs = nowWallMs,
          geometry = listOf(LatLngPoint(originLat, originLng), LatLngPoint(destLat, destLng))
        )
      }
    }

    val coordinator = RoutingCoordinator(fakeOnline, cachedProvider, offlineProvider)
    val now = 1_700_000_000_000L

    val online = coordinator.resolveRoute(28.6139, 77.2090, 28.6304, 77.2177, "driving", allowOnline = true, recalculate = false, nowWallMs = now)
    assertEquals("online", online.routingMode)

    onlineFails = true
    val cached = coordinator.resolveRoute(28.6139, 77.2090, 28.6304, 77.2177, "driving", allowOnline = true, recalculate = false, nowWallMs = now + 1000)
    assertEquals("cached", cached.routingMode)
    assertTrue(cached.isCached)
    assertFalse(cached.trafficAware)

    // Uncached pair resolves offline under 1 second with observed speed blending
    val t0 = System.nanoTime()
    val offline = coordinator.resolveRoute(28.5000, 77.1000, 28.5500, 77.1500, "driving", allowOnline = false, recalculate = false, nowWallMs = now, observedSpeedMps = 12.0, observedSampleCount = 5)
    val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
    assertEquals("offline", offline.routingMode)
    assertEquals("low", offline.confidence)
    assertTrue("Offline ETA must complete under 1000ms (was ${elapsedMs}ms)", elapsedMs < 1000L)
  }
}
