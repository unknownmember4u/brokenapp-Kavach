package com.kavach.core.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EscalationStateMachineTest {
  @Test
  fun advancesConfiguredStagesOnceAndStopsAtFinalStage() {
    val timing = EscalationTiming(firstAfterEtaMs = 60_000, reminderAfterMs = 120_000, finalAfterMs = 180_000)
    var state = EscalationStateMachine.monitoring("journey", 1_000_000, timing, 0)
    assertEquals(1_060_000, state.deadlineWallMs)

    val first = EscalationStateMachine.advanceDue(state, 1_060_000, timing)!!
    assertEquals("first_notification", first.event)
    assertEquals(1, first.next.stage)
    assertEquals(1_180_000, first.next.deadlineWallMs)
    assertNull(EscalationStateMachine.advanceDue(first.next, 1_060_000, timing))

    val reminder = EscalationStateMachine.advanceDue(first.next, 1_180_000, timing)!!
    assertEquals("reminder", reminder.event)
    val final = EscalationStateMachine.advanceDue(reminder.next, 1_360_000, timing)!!
    assertEquals(3, final.next.stage)
    assertNull(final.next.deadlineWallMs)
    assertNull(EscalationStateMachine.advanceDue(final.next, Long.MAX_VALUE, timing))
  }

  @Test
  fun delayedWorkDoesNotEmitCatchUpBurstAndContactAckDoesNotMarkSafe() {
    val timing = EscalationTiming()
    val stage0 = EscalationStateMachine.monitoring("journey", 1_000_000, timing, 0)
    val late = EscalationStateMachine.advanceDue(stage0, 3_000_000, timing)!!.next
    assertEquals(3_300_000, late.deadlineWallMs)

    val ack = EscalationStateMachine.acknowledgeContact(late, 3_000_000)
    assertTrue(ack.contactAcknowledged)
    assertEquals(1, ack.stage)
    assertNull(ack.response)
    assertFalse(ack.stage == 4)
  }

  @Test
  fun responsesAreIdempotentAndEtaExtensionResetsGracePeriod() {
    val timing = EscalationTiming()
    val initial = EscalationStateMachine.monitoring("journey", 1_000_000, timing, 0)
    val response = EscalationStateMachine.respond(initial, "response-1", "safe", 5_000)
    assertEquals(4, response.stage)
    assertNull(response.deadlineWallMs)
    assertEquals(response, EscalationStateMachine.respond(response, "different", "activate_sos", 6_000))

    val extended = EscalationStateMachine.onEtaChanged(initial, 2_000_000, timing, 10_000)
    assertEquals(0, extended.stage)
    assertEquals(2_180_000, extended.deadlineWallMs)
  }

  @Test
  fun estimatesGsmExtensionAndUnicodeSegmentsExactly() {
    assertEquals(1, SmsSegmentCounter.estimate("hello €").segments)
    assertEquals(2, SmsSegmentCounter.estimate("a".repeat(161)).segments)
    assertEquals(2, SmsSegmentCounter.estimate("^".repeat(81)).segments)
    assertEquals("UCS-2", SmsSegmentCounter.estimate("नमस्ते").encoding)
    assertEquals(2, SmsSegmentCounter.estimate("😀".repeat(36)).segments)
  }
}
