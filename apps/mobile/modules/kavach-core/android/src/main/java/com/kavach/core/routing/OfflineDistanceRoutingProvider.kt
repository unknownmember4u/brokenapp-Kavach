package com.kavach.core.routing

import com.kavach.core.eta.LatLngPoint
import com.kavach.core.location.GeoMath
import kotlin.math.roundToInt

data class RouteEstimate(
  val distanceMeters: Double,
  val durationSeconds: Long,
  val estimatedArrivalWallMs: Long,
  val routingSource: String,
  val routingMode: String,
  val etaIsOffline: Boolean,
  val isCached: Boolean,
  val trafficAware: Boolean,
  val confidence: String,
  val disclaimer: String,
  val calculatedAtWallMs: Long = estimatedArrivalWallMs - durationSeconds * 1_000L,
  val geometry: List<LatLngPoint> = emptyList()
)

interface RoutingProvider {
  val providerId: String
  fun estimate(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    nowWallMs: Long
  ): RouteEstimate
}

/**
 * Offline straight-line approximation RoutingProvider (PRD Section 4.5, ADR-0008, ADR-0016).
 * Supports observed movement speed blending once enough accepted samples exist.
 * Explicitly labels results as approximate offline estimates — never claims live road/traffic data.
 */
class OfflineDistanceRoutingProvider(
  private val roadWindingFactor: Double = 1.25,
  private val walkingSpeedMps: Double = 1.35,
  private val transitSpeedMps: Double = 5.5,
  private val drivingSpeedMps: Double = 8.33
) : RoutingProvider {
  override val providerId: String = SOURCE_ID

  override fun estimate(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    nowWallMs: Long
  ): RouteEstimate = estimateWithObservedSpeed(
    originLat = originLat,
    originLng = originLng,
    destLat = destLat,
    destLng = destLng,
    mode = mode,
    nowWallMs = nowWallMs,
    observedSpeedMps = null,
    observedSampleCount = 0
  )

  fun estimateWithObservedSpeed(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    nowWallMs: Long,
    observedSpeedMps: Double?,
    observedSampleCount: Int
  ): RouteEstimate {
    val straightMeters = GeoMath.haversineMeters(originLat, originLng, destLat, destLng)
    val approxDistance = straightMeters * roadWindingFactor
    val profileSpeed = when (mode) {
      "walking" -> walkingSpeedMps
      "transit" -> transitSpeedMps
      else -> drivingSpeedMps
    }
    val effectiveSpeed = if (
      observedSpeedMps != null &&
      observedSampleCount >= MIN_SAMPLES_FOR_BLEND &&
      observedSpeedMps in 0.4..45.0
    ) {
      0.55 * observedSpeedMps + 0.45 * profileSpeed
    } else {
      profileSpeed
    }
    val rawSeconds = (approxDistance / effectiveSpeed).roundToInt().toLong()
    val durationSeconds = if (approxDistance > 10.0) rawSeconds.coerceAtLeast(60L) else 0L

    return RouteEstimate(
      distanceMeters = approxDistance,
      durationSeconds = durationSeconds,
      estimatedArrivalWallMs = nowWallMs + durationSeconds * 1_000L,
      routingSource = SOURCE_ID,
      routingMode = "offline",
      etaIsOffline = true,
      isCached = false,
      trafficAware = false,
      confidence = "low",
      disclaimer = "Approximate offline straight-line estimate (no road or live traffic data)",
      calculatedAtWallMs = nowWallMs,
      geometry = listOf(LatLngPoint(originLat, originLng), LatLngPoint(destLat, destLng))
    )
  }

  companion object {
    const val SOURCE_ID = "offline_straight_line_approx"
    const val MIN_SAMPLES_FOR_BLEND = 4
  }
}
