package com.kavach.core.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxQueuePolicyTest {
  @Test
  fun classifiesOutboxBySafetyPriority() {
    assertEquals(OutboxQueueClass.EMERGENCY, OutboxQueuePolicy.queueClass("emergency.create"))
    assertEquals(OutboxQueueClass.ALERT, OutboxQueuePolicy.queueClass("notification.event"))
    assertEquals(OutboxQueueClass.ALERT, OutboxQueuePolicy.queueClass("escalation.response"))
    assertEquals(OutboxQueueClass.JOURNEY, OutboxQueuePolicy.queueClass("journey.patch"))
    assertEquals(OutboxQueueClass.DEVICE_HEALTH, OutboxQueuePolicy.queueClass("health.heartbeat"))
  }

  @Test
  fun compactsOnlyReplaceableSnapshots() {
    assertEquals(
      "journey.patch:/api/v1/journeys/01900000-0000-7000-8000-000000000001",
      OutboxQueuePolicy.compactionKey(
        "journey.patch",
        "{\"path\":\"/api/v1/journeys/01900000-0000-7000-8000-000000000001\"}"
      )
    )
    assertEquals("health.heartbeat", OutboxQueuePolicy.compactionKey("health.heartbeat", "{}"))
    assertFalse(OutboxQueuePolicy.compactionKey("emergency.create", "{}").orEmpty().isNotEmpty())
    assertFalse(OutboxQueuePolicy.compactionKey("journey.cancel", "{}").orEmpty().isNotEmpty())
  }

  @Test
  fun retryDelayIsBoundedAndJittered() {
    assertEquals(2_500L, OutboxQueuePolicy.retryDelayMs(1, 0.0))
    assertEquals(5_000L, OutboxQueuePolicy.retryDelayMs(1, 1.0))
    assertEquals(OutboxQueuePolicy.MAX_BACKOFF_MS, OutboxQueuePolicy.retryDelayMs(30, 1.0))
    assertTrue(OutboxQueuePolicy.isPermanentFailure(422))
    assertFalse(OutboxQueuePolicy.isPermanentFailure(503))
  }
}
