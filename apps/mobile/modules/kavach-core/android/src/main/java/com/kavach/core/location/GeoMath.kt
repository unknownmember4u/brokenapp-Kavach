package com.kavach.core.location

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure Kotlin geospatial math helpers (ADR-0003: zero mega-libraries).
 */
object GeoMath {
  private const val EARTH_RADIUS_METERS = 6_371_000.0

  fun isValidCoordinate(latitude: Double, longitude: Double): Boolean {
    if (!latitude.isFinite() || !longitude.isFinite()) return false
    if (latitude < -90.0 || latitude > 90.0) return false
    if (longitude < -180.0 || longitude > 180.0) return false
    return true
  }

  fun haversineMeters(
    lat1: Double,
    lon1: Double,
    lat2: Double,
    lon2: Double
  ): Double {
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val rLat1 = Math.toRadians(lat1)
    val rLat2 = Math.toRadians(lat2)

    val a = sin(dLat / 2.0).pow(2) +
      cos(rLat1) * cos(rLat2) * sin(dLon / 2.0).pow(2)
    val c = 2.0 * asin(sqrt(a.coerceIn(0.0, 1.0)))
    return EARTH_RADIUS_METERS * c
  }
}
