package com.kavach.core.service

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UiEventThrottlerTest {
  @Test
  fun emitsNothingWithoutListenersAndCapsToOneHertzWithListeners() {
    val throttler = UiEventThrottler(minIntervalMs = 1_000L)

    assertFalse(throttler.shouldEmit(1_000L))
    throttler.setListenerCount(1)

    assertTrue(throttler.shouldEmit(1_000L))
    assertFalse(throttler.shouldEmit(1_500L))
    assertFalse(throttler.shouldEmit(1_999L))
    assertTrue(throttler.shouldEmit(2_000L))

    throttler.setListenerCount(0)
    assertFalse(throttler.shouldEmit(5_000L))
  }
}
