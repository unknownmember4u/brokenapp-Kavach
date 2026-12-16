package com.kavach.core.journey

import com.kavach.core.routing.OfflineDistanceRoutingProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JourneyStateMachineTest {
  @Test
  fun enforcesValidTransitionsAcrossAllEightStates() {
    val start = JourneyStateMachine.transition(JourneyState.DRAFT, JourneyTransitionEvent.CONFIRM_START)
    assertTrue(start.allowed)
    assertEquals(JourneyState.ACTIVE, start.toState)
    assertTrue(start.sideEffects.contains(JourneySideEffect.START_MONITORING))
    assertTrue(start.sideEffects.contains(JourneySideEffect.ENQUEUE_OUTBOX))

    val moving = JourneyStateMachine.transition(JourneyState.ACTIVE, JourneyTransitionEvent.MOVEMENT_DETECTED)
    assertTrue(moving.allowed)
    assertEquals(JourneyState.IN_PROGRESS, moving.toState)

    val delayed = JourneyStateMachine.transition(JourneyState.IN_PROGRESS, JourneyTransitionEvent.ETA_EXCEEDED)
    assertTrue(delayed.allowed)
    assertEquals(JourneyState.DELAYED, delayed.toState)

    val rejectedExtendPast = JourneyStateMachine.transition(
      JourneyState.DELAYED,
      JourneyTransitionEvent.EXTEND_ETA,
      extendedEtaInFuture = false
    )
    assertFalse(rejectedExtendPast.allowed)

    val extended = JourneyStateMachine.transition(
      JourneyState.DELAYED,
      JourneyTransitionEvent.EXTEND_ETA,
      extendedEtaInFuture = true
    )
    assertTrue(extended.allowed)
    assertEquals(JourneyState.IN_PROGRESS, extended.toState)
    assertTrue(extended.sideEffects.contains(JourneySideEffect.UPDATE_ETA))

    val interrupted = JourneyStateMachine.transition(JourneyState.IN_PROGRESS, JourneyTransitionEvent.INTERRUPT)
    assertTrue(interrupted.allowed)
    assertEquals(JourneyState.INTERRUPTED, interrupted.toState)

    val recovered = JourneyStateMachine.transition(JourneyState.INTERRUPTED, JourneyTransitionEvent.RECOVER)
    assertTrue(recovered.allowed)
    assertEquals(JourneyState.IN_PROGRESS, recovered.toState)

    val arrived = JourneyStateMachine.transition(JourneyState.IN_PROGRESS, JourneyTransitionEvent.ARRIVAL_DETECTED)
    assertTrue(arrived.allowed)
    assertEquals(JourneyState.ARRIVED, arrived.toState)
    assertTrue(arrived.sideEffects.contains(JourneySideEffect.STOP_MONITORING))
  }

  @Test
  fun blocksTransitionsOutOfTerminalStates() {
    val terminals = listOf(JourneyState.ARRIVED, JourneyState.CANCELLED, JourneyState.EXPIRED)
    for (state in terminals) {
      assertTrue(state.isTerminal)
      for (event in JourneyTransitionEvent.entries) {
        val res = JourneyStateMachine.transition(state, event)
        assertFalse("Expected $event out of ${state.wireName} to be rejected", res.allowed)
      }
    }
  }

  @Test
  fun offlineRoutingProviderClearlyLabelsStraightLineApproximation() {
    val provider = OfflineDistanceRoutingProvider()
    val estimate = provider.estimate(
      originLat = 28.6139,
      originLng = 77.2090,
      destLat = 28.6304,
      destLng = 77.2177,
      mode = "driving",
      nowWallMs = 1_700_000_000_000L
    )
    assertEquals("offline_straight_line_approx", estimate.routingSource)
    assertTrue(estimate.etaIsOffline)
    assertEquals("low", estimate.confidence)
    assertEquals(false, estimate.trafficAware)
    assertTrue(estimate.distanceMeters > 1_800.0)
    assertTrue(estimate.durationSeconds >= 60L)
    assertTrue(estimate.estimatedArrivalWallMs > 1_700_000_000_000L)
  }
}
