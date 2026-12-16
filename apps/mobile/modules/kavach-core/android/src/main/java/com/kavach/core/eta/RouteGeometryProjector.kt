package com.kavach.core.eta

import com.kavach.core.location.GeoMath
import com.kavach.core.location.LocationQualityState
import org.json.JSONArray
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToLong

data class LatLngPoint(
  val latitude: Double,
  val longitude: Double
)

data class RouteProjectionResult(
  val snappedLat: Double,
  val snappedLng: Double,
  val distanceToRouteMeters: Double,
  val traveledMeters: Double,
  val remainingMeters: Double,
  val totalRouteMeters: Double,
  val nearestSegmentIndex: Int,
  val routeProgress: Double
)

data class DisplaySnapResult(
  val latitude: Double,
  val longitude: Double,
  val snapped: Boolean,
  val distanceToRouteMeters: Double
)

object RouteGeometryProjector {
  private const val MAX_DISPLAY_SNAP_DISTANCE_M = 35.0

  fun project(
    latitude: Double,
    longitude: Double,
    route: List<LatLngPoint>,
    minSegmentIndex: Int = 0
  ): RouteProjectionResult {
    if (route.isEmpty()) {
      return RouteProjectionResult(latitude, longitude, 0.0, 0.0, 0.0, 0.0, 0, 0.0)
    }
    if (route.size == 1) {
      val pt = route[0]
      val d = GeoMath.haversineMeters(latitude, longitude, pt.latitude, pt.longitude)
      return RouteProjectionResult(pt.latitude, pt.longitude, d, 0.0, d, d, 0, 0.0)
    }

    val cumulative = DoubleArray(route.size)
    var totalM = 0.0
    for (i in 0 until route.size - 1) {
      val a = route[i]
      val b = route[i + 1]
      totalM += GeoMath.haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude)
      cumulative[i + 1] = totalM
    }

    val startIdx = minSegmentIndex.coerceIn(0, route.size - 2)
    val cosLat = cos(Math.toRadians(latitude))
    var bestSeg = startIdx
    var bestDist = Double.POSITIVE_INFINITY
    var bestLat = latitude
    var bestLng = longitude
    var bestT = 0.0

    for (i in startIdx until route.size - 1) {
      val a = route[i]
      val b = route[i + 1]
      val ax = (a.longitude - longitude) * cosLat
      val ay = a.latitude - latitude
      val bx = (b.longitude - longitude) * cosLat
      val by = b.latitude - latitude
      val dx = bx - ax
      val dy = by - ay
      val lenSq = dx * dx + dy * dy
      val t = if (lenSq > 1e-18) (-(ax * dx + ay * dy) / lenSq).coerceIn(0.0, 1.0) else 0.0
      val pLng = a.longitude + t * (b.longitude - a.longitude)
      val pLat = a.latitude + t * (b.latitude - a.latitude)
      val dist = GeoMath.haversineMeters(latitude, longitude, pLat, pLng)
      if (dist < bestDist) {
        bestDist = dist
        bestSeg = i
        bestLat = pLat
        bestLng = pLng
        bestT = t
      }
    }

    val segStart = cumulative[bestSeg]
    val segEnd = cumulative[bestSeg + 1]
    val traveled = segStart + bestT * (segEnd - segStart)
    val remaining = (totalM - traveled).coerceAtLeast(0.0)
    val progress = if (totalM > 0.0) (traveled / totalM).coerceIn(0.0, 1.0) else 0.0

    return RouteProjectionResult(
      snappedLat = bestLat,
      snappedLng = bestLng,
      distanceToRouteMeters = bestDist,
      traveledMeters = traveled,
      remainingMeters = remaining,
      totalRouteMeters = totalM,
      nearestSegmentIndex = bestSeg,
      routeProgress = progress
    )
  }

  /**
   * Display-only route snapping (CLAUDE.md Rule 5 / PRD 4.5).
   * Never mutates stored raw fixes. Snaps marker only when fix is non-mock, accepted quality,
   * and within 35 meters of route geometry.
   */
  fun snapForDisplayOnly(
    latitude: Double,
    longitude: Double,
    qualityState: LocationQualityState,
    isMock: Boolean,
    route: List<LatLngPoint>,
    minSegmentIndex: Int = 0,
    maxSnapDistanceMeters: Double = MAX_DISPLAY_SNAP_DISTANCE_M
  ): DisplaySnapResult {
    if (
      route.size < 2 ||
      isMock ||
      (qualityState != LocationQualityState.HIGH_CONFIDENCE && qualityState != LocationQualityState.ACCEPTABLE)
    ) {
      return DisplaySnapResult(latitude, longitude, snapped = false, distanceToRouteMeters = 0.0)
    }
    val proj = project(latitude, longitude, route, minSegmentIndex)
    return if (proj.distanceToRouteMeters <= maxSnapDistanceMeters) {
      DisplaySnapResult(proj.snappedLat, proj.snappedLng, snapped = true, proj.distanceToRouteMeters)
    } else {
      DisplaySnapResult(latitude, longitude, snapped = false, proj.distanceToRouteMeters)
    }
  }

  fun decodePolyline(encoded: String, precision: Int = 6): List<LatLngPoint> {
    if (encoded.isEmpty()) return emptyList()
    val factor = 10.0.pow(precision)
    val out = mutableListOf<LatLngPoint>()
    var index = 0
    var lat = 0
    var lng = 0
    while (index < encoded.length) {
      var shift = 0
      var result = 0
      var b: Int
      do {
        b = encoded[index++].code - 63
        result = result or ((b and 0x1f) shl shift)
        shift += 5
      } while (b >= 0x20 && index < encoded.length)
      val dLat = if ((result and 1) != 0) (result shr 1).inv() else result shr 1
      lat += dLat

      shift = 0
      result = 0
      do {
        if (index >= encoded.length) break
        b = encoded[index++].code - 63
        result = result or ((b and 0x1f) shl shift)
        shift += 5
      } while (b >= 0x20)
      val dLng = if ((result and 1) != 0) (result shr 1).inv() else result shr 1
      lng += dLng

      out.add(LatLngPoint(lat / factor, lng / factor))
    }
    return out
  }

  fun encodePolyline(points: List<LatLngPoint>, precision: Int = 6): String {
    val factor = 10.0.pow(precision)
    val sb = StringBuilder()
    fun encodeVal(v: Long) {
      var value = if (v < 0L) (v shl 1).inv() else (v shl 1)
      while (value >= 0x20L) {
        sb.append(((0x20L or (value and 0x1fL)) + 63L).toInt().toChar())
        value = value shr 5
      }
      sb.append((value + 63L).toInt().toChar())
    }
    var prevLat = 0L
    var prevLng = 0L
    for (pt in points) {
      val iLat = (pt.latitude * factor).roundToLong()
      val iLng = (pt.longitude * factor).roundToLong()
      encodeVal(iLat - prevLat)
      encodeVal(iLng - prevLng)
      prevLat = iLat
      prevLng = iLng
    }
    return sb.toString()
  }

  fun toGeometryJson(points: List<LatLngPoint>): String {
    val arr = JSONArray()
    for (pt in points) {
      val pair = JSONArray()
      pair.put(pt.longitude)
      pair.put(pt.latitude)
      arr.put(pair)
    }
    return arr.toString()
  }

  fun parseGeometryJson(json: String?): List<LatLngPoint> {
    if (json.isNullOrBlank()) return emptyList()
    return try {
      val arr = JSONArray(json)
      val out = ArrayList<LatLngPoint>(arr.length())
      for (i in 0 until arr.length()) {
        val pair = arr.optJSONArray(i) ?: continue
        if (pair.length() < 2) continue
        val lng = pair.optDouble(0, Double.NaN)
        val lat = pair.optDouble(1, Double.NaN)
        if (lat.isFinite() && lng.isFinite()) {
          out.add(LatLngPoint(lat, lng))
        }
      }
      out
    } catch (_: Throwable) {
      emptyList()
    }
  }
}
