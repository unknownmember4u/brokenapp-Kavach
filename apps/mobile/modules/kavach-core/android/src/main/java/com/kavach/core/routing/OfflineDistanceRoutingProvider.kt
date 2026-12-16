package com.kavach.core.routing

import com.kavach.core.location.GeoMath
import kotlin.math.roundToInt

data class RouteEstimate(
  val distanceMeters: Double,
  val durationSeconds: Long,
  val estimatedArrivalWallMs: Long,
  val routingSource: String,
  val etaIsOffline: Boolean,
  val confidence: String,
  val disclaimer: String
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
 * Offline straight-line approximation RoutingProvider (PRD Section 4.5, ADR-0008).
 * Explicitly labels results as approximate offline estimates — never pretends to be road/traffic routing.
 */
class OfflineDistanceRoutingProvider(
  private val roadWindingFactor: Double = 1.25
) : RoutingProvider {
  override val providerId: String = SOURCE_ID

  override fun estimate(
    originLat: Double,
    originLng: Double,
    destLat: Double,
    destLng: Double,
    mode: String,
    nowWallMs: Long
  ): RouteEstimate {
    val straightMeters = GeoMath.haversineMeters(originLat, originLng, destLat, destLng)
    val approxDistance = straightMeters * roadWindingFactor
    val speedMps = when (mode) {
      "walking" -> 1.35
      "transit" -> 5.5
      else -> 8.33 // ~30 km/h conservative urban driving
    }
    val rawSeconds = (approxDistance / speedMps).roundToInt().toLong()
    val durationSeconds = if (approxDistance > 10.0) rawSeconds.coerceAtLeast(60L) else 0L

    return RouteEstimate(
      distanceMeters = approxDistance,
      durationSeconds = durationSeconds,
      estimatedArrivalWallMs = nowWallMs + durationSeconds * 1_000L,
      routingSource = SOURCE_ID,
      etaIsOffline = true,
      confidence = "approximate",
      disclaimer = "Approximate offline straight-line estimate (no road or live traffic data)"
    )
  }

  companion object {
    const val SOURCE_ID = "offline_straight_line_approx"
  }
}
