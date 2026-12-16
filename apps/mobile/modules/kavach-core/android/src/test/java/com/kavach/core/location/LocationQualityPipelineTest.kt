package com.kavach.core.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationQualityPipelineTest {
  private fun fix(
    lat: Double = 28.6139,
    lng: Double = 77.2090,
    accuracy: Float = 8f,
    speed: Float? = 1.2f,
    isMock: Boolean = false,
    elapsedMs: Long = 100_000L,
    wallMs: Long = 1_700_000_100_000L
  ) = RawLocationFix(
    latitude = lat,
    longitude = lng,
    accuracyMeters = accuracy,
    altitudeMeters = 216.0,
    speedMps = speed,
    bearingDegrees = 90f,
    provider = "fused",
    isMock = isMock,
    elapsedRealtimeMs = elapsedMs,
    wallClockMs = wallMs
  )

  @Test
  fun rejectsInvalidCoordinatesAccuracyAndFutureTimestamps() {
    val pipeline = LocationQualityPipeline()

    val badLat = pipeline.process(fix(lat = 91.5), 100_000L)
    assertFalse(badLat.accepted)
    assertEquals(LocationQualityState.UNAVAILABLE, badLat.qualityState)

    val badLng = pipeline.process(fix(lng = -181.0), 100_000L)
    assertFalse(badLng.accepted)
    assertEquals("INVALID_COORDINATES", badLng.rejectionReason)

    val badAcc = pipeline.process(fix(accuracy = -1f), 100_000L)
    assertFalse(badAcc.accepted)
    assertEquals("INVALID_ACCURACY", badAcc.rejectionReason)

    val futureTs = pipeline.process(fix(elapsedMs = 200_000L), 100_000L)
    assertFalse(futureTs.accepted)
    assertEquals("FUTURE_MONOTONIC_TIMESTAMP", futureTs.rejectionReason)
  }

  @Test
  fun classifiesQualityBoundariesAndDetectsStaleTimestamps() {
    val pipeline = LocationQualityPipeline()

    assertEquals(AccuracyClassification.EXCELLENT, LocationQualityPipeline.classifyAccuracy(5f))
    assertEquals(AccuracyClassification.GOOD, LocationQualityPipeline.classifyAccuracy(10f))
    assertEquals(AccuracyClassification.MODERATE, LocationQualityPipeline.classifyAccuracy(25f))
    assertEquals(AccuracyClassification.LOW, LocationQualityPipeline.classifyAccuracy(50f))
    assertEquals(AccuracyClassification.POOR, LocationQualityPipeline.classifyAccuracy(51f))

    val high = pipeline.process(fix(accuracy = 25f, elapsedMs = 100_000L), 101_000L)
    assertTrue(high.accepted)
    assertEquals(LocationQualityState.HIGH_CONFIDENCE, high.qualityState)
    assertFalse(high.readyForNetworkSync) // Phase 1 zero network traffic

    val acceptable = pipeline.process(fix(accuracy = 45f, elapsedMs = 105_000L), 106_000L)
    assertTrue(acceptable.accepted)
    assertEquals(LocationQualityState.ACCEPTABLE, acceptable.qualityState)

    val low = pipeline.process(fix(accuracy = 75f, elapsedMs = 110_000L), 111_000L)
    assertTrue(low.accepted)
    assertEquals(LocationQualityState.LOW_CONFIDENCE, low.qualityState)

    val stale = pipeline.process(fix(elapsedMs = 100_000L), 250_000L)
    assertFalse(stale.accepted)
    assertEquals(LocationQualityState.STALE, stale.qualityState)
  }

  @Test
  fun acceptsFastVehicleMovementWhileRejectingUnconfirmedImplausibleJumps() {
    val pipeline = LocationQualityPipeline()

    // Initial point in Delhi
    val f1 = pipeline.process(fix(lat = 28.6139, lng = 77.2090, elapsedMs = 100_000L), 100_000L)
    assertTrue(f1.accepted)

    // Genuine highway speed: ~300 m in 10s = 30 m/s (108 km/h) -> MUST be accepted
    val f2 = pipeline.process(
      fix(lat = 28.6166, lng = 77.2090, speed = 30f, elapsedMs = 110_000L),
      110_000L
    )
    assertTrue(f2.accepted)
    assertFalse(f2.isImplausibleJump)
    assertEquals(MovementState.VEHICLE, f2.movementState)

    // Single implausible teleport (~111 km in 2s) -> rejected once
    val jump1 = pipeline.process(
      fix(lat = 29.6166, lng = 77.2090, speed = 5f, elapsedMs = 112_000L),
      112_000L
    )
    assertFalse(jump1.accepted)
    assertTrue(jump1.isImplausibleJump)
    assertEquals("IMPLAUSIBLE_GPS_JUMP", jump1.rejectionReason)

    // Confirmed by second fix near the new point -> accepted
    val jumpConfirm = pipeline.process(
      fix(lat = 29.6167, lng = 77.2091, speed = 5f, elapsedMs = 115_000L),
      115_000L
    )
    assertTrue(jumpConfirm.accepted)
  }

  @Test
  fun preservesRawCoordinatesAndMockLocationStatus() {
    val pipeline = LocationQualityPipeline()
    val rawLat = 28.53551234
    val rawLng = 77.39104321
    val res = pipeline.process(
      fix(lat = rawLat, lng = rawLng, accuracy = 8f, isMock = true, elapsedMs = 100_000L),
      100_500L
    )
    assertTrue(res.accepted)
    assertTrue(res.rawFix.isMock)
    assertEquals(rawLat, res.rawFix.latitude, 0.0)
    assertEquals(rawLng, res.rawFix.longitude, 0.0)
    assertTrue(res.confidenceScore < 0.6)
  }

  @Test
  fun reportsUnavailableWhenPermissionsOrGpsRevoked() {
    val pipeline = LocationQualityPipeline()
    pipeline.process(fix(elapsedMs = 100_000L), 100_500L)

    assertEquals(
      LocationQualityState.UNAVAILABLE,
      pipeline.evaluateCurrentState(101_000L, hasLocationPermission = false, gpsEnabled = true)
    )
    assertEquals(
      LocationQualityState.UNAVAILABLE,
      pipeline.evaluateCurrentState(101_000L, hasLocationPermission = true, gpsEnabled = false)
    )
    assertEquals(
      LocationQualityState.STALE,
      pipeline.evaluateCurrentState(260_000L, hasLocationPermission = true, gpsEnabled = true)
    )
  }
}
