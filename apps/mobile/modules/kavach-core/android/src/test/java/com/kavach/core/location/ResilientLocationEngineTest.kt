package com.kavach.core.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ResilientLocationEngineTest {
  private class FakeSource(
    override val providerName: String,
    private val available: Boolean,
    private val failWith: LocationSourceError? = null
  ) : LocationSource {
    var started = false
    var stopped = false

    override fun isAvailable(): Boolean = available

    override fun startUpdates(
      config: LocationRequestConfig,
      onFix: (RawLocationFix) -> Unit,
      onError: (LocationSourceError) -> Unit
    ) {
      started = true
      if (failWith != null) {
        onError(failWith)
      }
    }

    override fun stopUpdates() {
      stopped = true
    }
  }

  @Test
  fun fallsBackToPlatformLocationSourceWhenFusedUnavailableOrFails() {
    val config = AdaptiveScheduler().configForMode(SchedulerMode.WALKING)

    val fusedUnavailable = FakeSource("fused", available = false)
    val platform1 = FakeSource("platform_location_manager", available = true)
    val engine1 = ResilientLocationEngine(fusedUnavailable, platform1)
    engine1.start(config, onFix = {}, onError = {})
    assertEquals("platform_location_manager", engine1.activeProviderName)
    assertTrue(platform1.started)

    val fusedFailing = FakeSource(
      "fused",
      available = true,
      failWith = LocationSourceError("fused", "FUSED_FAILED", "err", recoverableByFallback = true)
    )
    val platform2 = FakeSource("platform_location_manager", available = true)
    val engine2 = ResilientLocationEngine(fusedFailing, platform2)
    engine2.start(config, onFix = {}, onError = {})
    assertEquals("platform_location_manager", engine2.activeProviderName)
    assertTrue(platform2.started)
  }
}
