package com.kavach.core.journey

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArrivalDetectorTest {
  private val destLat = 28.6139
  private val destLng = 77.2090

  @Test
  fun neverDeclaresArrivalOnSingleOrInaccurateGpsFix() {
    val detector = ArrivalDetector(minObservations = 3, minDwellMs = 15_000L)

    // Inaccurate fix inside radius must be ignored
    val inaccurate = detector.evaluate(
      latitude = destLat,
      longitude = destLng,
      accuracyMeters = 120f,
      speedMps = 0.5f,
      acceptedFix = true,
      isStale = false,
      elapsedRealtimeMs = 10_000L,
      destLat = destLat,
      destLng = destLng,
      geofenceRadiusM = 100
    )
    assertFalse(inaccurate.arrived)
    assertEquals("INACCURATE_FIX_FOR_ARRIVAL", inaccurate.rejectionReason)
    assertEquals(0, inaccurate.observationsInsideCount)

    // Single accurate fix must NOT trigger arrival yet
    val first = detector.evaluate(
      latitude = destLat,
      longitude = destLng,
      accuracyMeters = 12f,
      speedMps = 0.3f,
      acceptedFix = true,
      isStale = false,
      elapsedRealtimeMs = 20_000L,
      destLat = destLat,
      destLng = destLng,
      geofenceRadiusM = 100
    )
    assertFalse(first.arrived)
    assertEquals(1, first.observationsInsideCount)
  }

  @Test
  fun rejectsFastMovementAndResetsOnlyOutsideHysteresis() {
    val detector = ArrivalDetector(minObservations = 3, minDwellMs = 15_000L)

    // Fast drive-by (> 4.0 m/s) inside circle is rejected
    val fastDriveBy = detector.evaluate(
      latitude = destLat,
      longitude = destLng,
      accuracyMeters = 10f,
      speedMps = 11.5f,
      acceptedFix = true,
      isStale = false,
      elapsedRealtimeMs = 10_000L,
      destLat = destLat,
      destLng = destLng,
      geofenceRadiusM = 100
    )
    assertFalse(fastDriveBy.arrived)
    assertEquals("MOVEMENT_TOO_FAST_FOR_ARRIVAL", fastDriveBy.rejectionReason)

    // Obs 1 inside
    detector.evaluate(destLat, destLng, 10f, 0.4f, true, false, 20_000L, destLat, destLng, 100)
    // Minor jitter into hysteresis band (~110m from center when radius=100m, factor=1.25 -> 125m) does NOT reset
    val hysteresis = detector.evaluate(
      latitude = destLat + 0.00098,
      longitude = destLng,
      accuracyMeters = 12f,
      speedMps = 0.5f,
      acceptedFix = true,
      isStale = false,
      elapsedRealtimeMs = 26_000L,
      destLat = destLat,
      destLng = destLng,
      geofenceRadiusM = 100
    )
    assertFalse(hysteresis.arrived)
    assertEquals("IN_HYSTERESIS_BAND", hysteresis.rejectionReason)
    assertEquals(1, hysteresis.observationsInsideCount)

    // Obs 2 inside
    val obs2 = detector.evaluate(destLat, destLng, 10f, 0.2f, true, false, 30_000L, destLat, destLng, 100)
    assertFalse(obs2.arrived)
    assertEquals(2, obs2.observationsInsideCount)

    // Obs 3 inside spanning >= 15s dwell (20_000 -> 36_000 = 16s) -> arrived!
    val obs3 = detector.evaluate(destLat, destLng, 8f, 0.1f, true, false, 36_000L, destLat, destLng, 100)
    assertTrue(obs3.arrived)
    assertEquals(3, obs3.observationsInsideCount)
    assertTrue(obs3.dwellElapsedMs >= 15_000L)
  }
}
