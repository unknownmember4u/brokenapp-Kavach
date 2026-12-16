package com.kavach.core.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EmergencyStateMachineTest {
  @Test
  fun lifecycleIsIdempotentAndTerminalStatesDoNotReopen() {
    assertEquals("active", EmergencyStateMachine.transition("active", "active"))
    assertEquals("acknowledged", EmergencyStateMachine.transition("active", "acknowledged"))
    assertEquals("cancelled", EmergencyStateMachine.transition("active", "cancelled"))
    assertEquals("resolved", EmergencyStateMachine.transition("acknowledged", "resolved"))
    assertEquals("cancelled", EmergencyStateMachine.merge("cancelled", "active"))
    assertEquals("resolved", EmergencyStateMachine.merge("resolved", "acknowledged"))
    assertFalse(EmergencyStateMachine.canTransition("cancelled", "active"))
    assertTrue(EmergencyStateMachine.canTransition("active", "acknowledged"))
  }

  @Test
  fun channelStatusNeverMovesBackwardOrInfersDelivery() {
    assertEquals("queued", EmergencyStateMachine.channelTransition("sending", "queued"))
    assertEquals("sent", EmergencyStateMachine.channelTransition("sent", "sending"))
    assertEquals("delivered", EmergencyStateMachine.channelTransition("sent", "delivered"))
    assertEquals("failed", EmergencyStateMachine.channelTransition("queued", "failed"))
    assertEquals("acknowledged", EmergencyStateMachine.channelTransition("delivered", "acknowledged"))
    assertEquals("acknowledged", EmergencyStateMachine.channelTransition("acknowledged", "delivered"))
  }
}
