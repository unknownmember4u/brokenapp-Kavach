package com.kavach.core.eta

import com.kavach.core.auth.NativeTokenStore
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.RouteCacheEntity
import com.kavach.core.location.GeoMath
import com.kavach.core.location.LocationQualityState
import com.kavach.core.routing.OfflineDistanceRoutingProvider
import com.kavach.core.routing.RouteEstimate
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

enum class EtaConfidence(val wireName: String) {
  HIGH("high"),
  MEDIUM("medium"),
  LOW("low")
}

enum class RoutingMode(val wireName: String) {
  ONLINE("online"),
  CACHED("cached"),
  OFFLINE("offline")
}

data class EtaResult(
  val durationSeconds: Long,
  val etaWallMs: Long,
  val calculatedElapsedMs: Long,
  val calculatedWallMs: Long,
  val routingSource: String,
  val routingMode: RoutingMode,
  val isOffline: Boolean,
  val isCached: Boolean,
  val trafficAware: Boolean,
  val confidence: EtaConfidence,
  val remainingDistanceMeters: Double,
  val deviationMeters: Double,
  val routeGeometry: List<LatLngPoint>
)

object EtaConfidenceEvaluator {
  fun evaluate(
    routingMode: RoutingMode,
    qualityState: LocationQualityState,
    accuracyMeters: Float,
    isMock: Boolean,
    deviationMeters: Double,
    etaAgeMs: Long
  ): EtaConfidence {
    if (
      isMock ||
      qualityState == LocationQualityState.UNAVAILABLE ||
      qualityState == LocationQualityState.STALE ||
      qualityState == LocationQualityState.LOW_CONFIDENCE ||
      !accuracyMeters.isFinite() ||
      accuracyMeters > 100f ||
      deviationMeters > 150.0 ||
      routingMode == RoutingMode.OFFLINE
    ) {
      return EtaConfidence.LOW
    }

    if (
      routingMode == RoutingMode.ONLINE &&
      qualityState == LocationQualityState.HIGH_CONFIDENCE &&
      accuracyMeters <= 35f &&
      deviationMeters <= 50.0 &&
      etaAgeMs <= 180_000L
    ) {
      return EtaConfidence.HIGH
    }

    return EtaConfidence.MEDIUM
  }
}

data class StabilizedEta(
  val durationSeconds: Long,
  val jumpSuppressed: Boolean
)

/**
 * Hysteresis & deadband stabilizer preventing ETA clock jitter from GPS noise.
 */
class EtaStabilizer {
  private var lastDurationS: Long? = null
  private var lastElapsedMs: Long? = null
  private var pendingDir: Int = 0
  private var pendingCount: Int = 0

  fun stabilize(rawDurationSeconds: Long, nowElapsedMs: Long, forceImmediate: Boolean = false): StabilizedEta {
    val clean = rawDurationSeconds.coerceAtLeast(0L)
    val prevDur = lastDurationS
    val prevElapsed = lastElapsedMs

    if (prevDur == null || prevElapsed == null || forceImmediate) {
      lastDurationS = clean
      lastElapsedMs = nowElapsedMs
      pendingDir = 0
      pendingCount = 0
      return StabilizedEta(clean, jumpSuppressed = false)
    }

    val elapsedS = ((nowElapsedMs - prevElapsed).coerceAtLeast(0L)) / 1000L
    val expectedCurrentS = (prevDur - elapsedS).coerceAtLeast(0L)
    val diffS = clean - expectedCurrentS
    val deadbandS = maxOf(90L, (expectedCurrentS * 0.10).roundToLong())

    if (abs(diffS) <= deadbandS) {
      lastDurationS = expectedCurrentS
      lastElapsedMs = nowElapsedMs
      pendingDir = 0
      pendingCount = 0
      return StabilizedEta(expectedCurrentS, jumpSuppressed = abs(clean - expectedCurrentS) >= 15L)
    }

    val dir = if (diffS > 0L) 1 else -1
    if (pendingDir == dir) {
      pendingCount += 1
    } else {
      pendingDir = dir
      pendingCount = 1
    }

    if (pendingCount >= 2) {
      lastDurationS = clean
      lastElapsedMs = nowElapsedMs
      pendingDir = 0
      pendingCount = 0
      return StabilizedEta(clean, jumpSuppressed = false)
    }

    lastDurationS = expectedCurrentS
    lastElapsedMs = nowElapsedMs
    return StabilizedEta(expectedCurrentS, jumpSuppressed = true)
  }

  fun reset() {
    lastDurationS = null
    lastElapsedMs = null
    pendingDir = 0
    pendingCount = 0
  }
}

data class RecalculationDecision(
  val shouldRecalculate: Boolean,
  val allowOnlineRequest: Boolean,
  val reason: String?
)

/**
 * Triggers recalculation on significant movement, route deviation, stale ETA, connectivity return,
 * traffic changes, or delay, while enforcing request caps and minimum online intervals.
 */
class RecalculationPolicy(
  private val maxOnlineRequestsPerJourney: Int = 60,
  private val minOnlineIntervalMs: Long = 30_000L,
  private val moveThresholdMeters: Double = 150.0,
  private val deviationThresholdMeters: Double = 100.0,
  private val staleIntervalMs: Long = 180_000L
) {
  private var lastCalcElapsedMs: Long? = null
  private var lastOnlineReqElapsedMs: Long? = null
  private var lastCalcLat: Double? = null
  private var lastCalcLng: Double? = null
  private var wasOnline: Boolean = false
  private var consecutiveDeviations: Int = 0
  private var onlineRequestCount: Int = 0

  fun evaluate(
    latitude: Double,
    longitude: Double,
    deviationMeters: Double,
    nowElapsedMs: Long,
    nowWallMs: Long,
    currentEtaWallMs: Long,
    isOnline: Boolean,
    trafficChanged: Boolean = false
  ): RecalculationDecision {
    val movedM = if (lastCalcLat != null && lastCalcLng != null) {
      GeoMath.haversineMeters(lastCalcLat!!, lastCalcLng!!, latitude, longitude)
    } else {
      Double.POSITIVE_INFINITY
    }

    if (deviationMeters > deviationThresholdMeters) {
      consecutiveDeviations += 1
    } else {
      consecutiveDeviations = 0
    }

    val reconnected = !wasOnline && isOnline
    val isStale = lastCalcElapsedMs == null || (nowElapsedMs - lastCalcElapsedMs!!) >= staleIntervalMs
    val isDelayed = nowWallMs > currentEtaWallMs
    val movedEnough = movedM >= moveThresholdMeters
    val deviated = consecutiveDeviations >= 2

    val reason = when {
      lastCalcElapsedMs == null -> "initial"
      deviated -> "route_deviation"
      reconnected -> "connectivity_restored"
      trafficChanged -> "traffic_changed"
      isDelayed -> "eta_delayed"
      isStale -> "eta_stale"
      movedEnough -> "significant_movement"
      else -> null
    }

    val rateLimitOk = lastOnlineReqElapsedMs == null ||
      (nowElapsedMs - lastOnlineReqElapsedMs!!) >= minOnlineIntervalMs
    val withinCap = onlineRequestCount < maxOnlineRequestsPerJourney
    val allowOnline = reason != null && isOnline && (rateLimitOk || deviated || reconnected) && withinCap

    return RecalculationDecision(
      shouldRecalculate = reason != null,
      allowOnlineRequest = allowOnline,
      reason = reason
    )
  }

  fun recordCalculated(
    latitude: Double,
    longitude: Double,
    nowElapsedMs: Long,
    isOnline: Boolean,
    usedOnlineProvider: Boolean
  ) {
    lastCalcElapsedMs = nowElapsedMs
    lastCalcLat = latitude
    lastCalcLng = longitude
    wasOnline = isOnline
    if (usedOnlineProvider) {
      lastOnlineReqElapsedMs = nowElapsedMs
      onlineRequestCount += 1
      consecutiveDeviations = 0
    }
  }

  fun getOnlineRequestCount(): Int = onlineRequestCount

  fun reset() {
    lastCalcElapsedMs = null
    lastOnlineReqElapsedMs = null
    lastCalcLat = null
    lastCalcLng = null
    wasOnline = false
    consecutiveDeviations = 0
    onlineRequestCount = 0
  }
}

interface RouteCacheBackend {
  fun get(cacheKey: String, nowWallMs: Long): RouteCacheEntity?
  fun put(entry: RouteCacheEntity)
}

class DaoRouteCacheBackend(private val dao: KavachDatabaseDao) : RouteCacheBackend {
  override fun get(cacheKey: String, nowWallMs: Long): RouteCacheEntity? = dao.getRouteCache(cacheKey, nowWallMs)
  override fun put(entry: RouteCacheEntity) = dao.upsertRouteCache(entry)
}

interface OnlineRouteClient {
  fun estimateFromBackend(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    recalculate: Boolean,
    nowWallMs: Long
  ): RouteEstimate?
}

/**
 * Calls KAVACH's own authenticated backend /api/v1/routing/* endpoint.
 * Zero external routing provider API keys ever reside on the phone.
 */
class HttpBackendOnlineRoutingProvider(
  private val tokenStore: NativeTokenStore,
  private val timeoutMs: Int = 2500
) : OnlineRouteClient {
  override fun estimateFromBackend(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    recalculate: Boolean,
    nowWallMs: Long
  ): RouteEstimate? {
    val session = tokenStore.getSession() ?: return null
    val path = if (recalculate) "/api/v1/routing/recalculate" else "/api/v1/routing/estimate"
    val endpoint = "${session.baseUrl.trimEnd('/')}$path"
    val body = JSONObject().apply {
      put("originLatitude", originLat)
      put("originLongitude", originLng)
      put("destinationLatitude", destLat)
      put("destinationLongitude", destLng)
      put("mode", mode)
    }.toString()

    val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = timeoutMs
      readTimeout = timeoutMs
      doOutput = true
      setRequestProperty("Content-Type", "application/json")
      setRequestProperty("Authorization", "Bearer ${session.accessToken}")
    }
    return try {
      OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
        writer.write(body)
      }
      if (conn.responseCode !in 200..299) {
        null
      } else {
        val text = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use {
          it.readText()
        }
        parseBackendResponse(text, nowWallMs)
      }
    } catch (_: Throwable) {
      null
    } finally {
      conn.disconnect()
    }
  }

  private fun parseBackendResponse(jsonText: String, nowWallMs: Long): RouteEstimate? {
    val obj = JSONObject(jsonText)
    val durationS = obj.optLong("durationSeconds", -1L)
    val distanceM = obj.optDouble("distanceMeters", -1.0)
    if (durationS < 0L || distanceM < 0.0 || !distanceM.isFinite()) return null
    val routingSource = obj.optString("routingSource", "backend_routing")
    val routingMode = obj.optString("routingMode", "online")
    val etaIsOffline = obj.optBoolean("etaIsOffline", false)
    val isCached = obj.optBoolean("isCached", false)
    val trafficAware = obj.optBoolean("trafficAware", false)
    val confidence = obj.optString("confidence", "medium")
    val etaIso = obj.optString("estimatedArrival", "")
    val etaWallMs = try {
      Instant.parse(etaIso).toEpochMilli()
    } catch (_: Throwable) {
      nowWallMs + durationS * 1_000L
    }

    val geomArray: JSONArray? = obj.optJSONArray("geometry")
    val points = mutableListOf<LatLngPoint>()
    if (geomArray != null) {
      for (i in 0 until geomArray.length()) {
        val pair = geomArray.optJSONArray(i) ?: continue
        if (pair.length() < 2) continue
        val lng = pair.optDouble(0, Double.NaN)
        val lat = pair.optDouble(1, Double.NaN)
        if (lat.isFinite() && lng.isFinite()) {
          points.add(LatLngPoint(lat, lng))
        }
      }
    }

    return RouteEstimate(
      distanceMeters = distanceM,
      durationSeconds = durationS,
      estimatedArrivalWallMs = etaWallMs,
      routingSource = routingSource,
      routingMode = routingMode,
      etaIsOffline = etaIsOffline,
      isCached = isCached,
      trafficAware = trafficAware,
      confidence = confidence,
      disclaimer = if (etaIsOffline) {
        "Approximate offline straight-line estimate (no road or live traffic data)"
      } else if (trafficAware) {
        "Online traffic-aware road estimate"
      } else {
        "Online road estimate (free-flow, no live traffic)"
      },
      calculatedAtWallMs = nowWallMs,
      geometry = points
    )
  }
}

class CachedRoutingProvider(
  private val cacheBackend: RouteCacheBackend
) {
  fun lookup(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    nowWallMs: Long
  ): RouteEstimate? {
    val key = cacheKey(originLat, originLng, destLat, destLng, mode)
    val entry = cacheBackend.get(key, nowWallMs) ?: return null
    val geometry = RouteGeometryProjector.decodePolyline(entry.polylineEnc, 6)
    return RouteEstimate(
      distanceMeters = entry.distanceMeters,
      durationSeconds = entry.durationSeconds,
      estimatedArrivalWallMs = nowWallMs + entry.durationSeconds * 1_000L,
      routingSource = "cached_route:${entry.routingSource}",
      routingMode = "cached",
      etaIsOffline = true,
      isCached = true,
      trafficAware = false,
      confidence = "medium",
      disclaimer = "Cached route geometry (offline fallback; not live traffic)",
      calculatedAtWallMs = nowWallMs,
      geometry = geometry
    )
  }

  fun store(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    estimate: RouteEstimate,
    nowWallMs: Long,
    ttlMs: Long = 6L * 60L * 60L * 1000L
  ) {
    if (estimate.geometry.size < 2) return
    val key = cacheKey(originLat, originLng, destLat, destLng, mode)
    val encoded = RouteGeometryProjector.encodePolyline(estimate.geometry, 6)
    cacheBackend.put(
      RouteCacheEntity(
        cacheKey = key,
        originLat = originLat,
        originLng = originLng,
        destLat = destLat,
        destLng = destLng,
        polylineEnc = encoded,
        durationSeconds = estimate.durationSeconds,
        distanceMeters = estimate.distanceMeters,
        cachedWallMs = nowWallMs,
        expiresWallMs = nowWallMs + ttlMs,
        mode = mode,
        routingSource = estimate.routingSource,
        trafficAware = estimate.trafficAware,
        confidence = estimate.confidence
      )
    )
  }

  companion object {
    fun cacheKey(
      originLat: Double,
      originLng: Double,
      destLat: Double,
      destLng: Double,
      mode: String
    ): String {
      return String.format(
        Locale.US,
        "%s:%.3f,%.3f->%.3f,%.3f",
        mode,
        originLat,
        originLng,
        destLat,
        destLng
      )
    }
  }
}

/**
 * Chooses provider cleanly in priority order:
 * Online (authenticated backend) -> Cached (SQLite route_cache) -> OfflineDistance (with speed blending).
 */
class RoutingCoordinator(
  private val onlineClient: OnlineRouteClient?,
  private val cachedProvider: CachedRoutingProvider?,
  private val offlineProvider: OfflineDistanceRoutingProvider = OfflineDistanceRoutingProvider()
) {
  fun resolveRoute(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    allowOnline: Boolean,
    recalculate: Boolean,
    nowWallMs: Long,
    observedSpeedMps: Double? = null,
    observedSampleCount: Int = 0
  ): RouteEstimate {
    if (allowOnline && onlineClient != null) {
      val online = onlineClient.estimateFromBackend(
        originLat = originLat,
        originLng = originLng,
        destLat = destLat,
        destLng = destLng,
        mode = mode,
        recalculate = recalculate,
        nowWallMs = nowWallMs
      )
      if (online != null) {
        if (!online.etaIsOffline && online.geometry.size >= 2) {
          cachedProvider?.store(originLat, originLng, destLat, destLng, mode, online, nowWallMs)
        }
        return online
      }
    }

    if (!recalculate && cachedProvider != null) {
      val cached = cachedProvider.lookup(originLat, originLng, destLat, destLng, mode, nowWallMs)
      if (cached != null) return cached
    }

    return offlineProvider.estimateWithObservedSpeed(
      originLat = originLat,
      originLng = originLng,
      destLat = destLat,
      destLng = destLng,
      mode = mode,
      nowWallMs = nowWallMs,
      observedSpeedMps = observedSpeedMps,
      observedSampleCount = observedSampleCount
    )
  }
}
