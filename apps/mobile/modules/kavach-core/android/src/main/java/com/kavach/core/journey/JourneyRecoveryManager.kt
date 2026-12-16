package com.kavach.core.journey

import com.kavach.core.db.JourneyEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.RecoveryEventEntity
import java.util.UUID

/**
 * Restores active journeys cleanly after process death, reboot, service restart, or wall-clock jumps,
 * preventing duplicate journeys and recording honest recovery events.
 */
class JourneyRecoveryManager(
  private val dao: KavachDatabaseDao,
  private val monitor: JourneyMonitor
) {
  fun recover(
    triggerSource: String,
    nowElapsedMs: Long,
    nowWallMs: Long
  ): JourneyEntity? {
    val active = dao.getActiveJourney() ?: return null
    val state = JourneyState.fromWireName(active.state)

    // Guard against stale > 24h abandoned journeys
    val maxJourneyLifetimeMs = 24L * 60L * 60L * 1000L
    val ageByWall = (nowWallMs - active.startedWallMs).coerceAtLeast(0L)
    if (triggerSource != "clock_changed" && ageByWall > maxJourneyLifetimeMs) {
      val expired = monitor.applyEvent(
        journey = active,
        event = JourneyTransitionEvent.EXPIRE,
        newEtaWallMs = null,
        nowElapsedMs = nowElapsedMs,
        nowWallMs = nowWallMs
      )
      dao.insertRecoveryEvent(
        RecoveryEventEntity(
          id = UUID.randomUUID().toString(),
          triggerSource = triggerSource,
          restoredSharingEnabled = dao.isLocationSharingEnabled(),
          restoredJourneyId = expired.id,
          outcome = "expired_on_recovery",
          detail = "Active journey exceeded 24h lifetime and transitioned to expired",
          elapsedRealtimeMs = nowElapsedMs,
          wallClockMs = nowWallMs
        )
      )
      return expired
    }

    val restored = if (state == JourneyState.INTERRUPTED) {
      monitor.applyEvent(
        journey = active,
        event = JourneyTransitionEvent.RECOVER,
        newEtaWallMs = null,
        nowElapsedMs = nowElapsedMs,
        nowWallMs = nowWallMs
      )
    } else {
      active
    }

    dao.setConfigValue(KavachDatabaseDao.CONFIG_ACTIVE_JOURNEY_ID, restored.id, nowElapsedMs)
    dao.insertRecoveryEvent(
      RecoveryEventEntity(
        id = UUID.randomUUID().toString(),
        triggerSource = triggerSource,
        restoredSharingEnabled = dao.isLocationSharingEnabled(),
        restoredJourneyId = restored.id,
        outcome = "journey_restored",
        detail = "Restored journey ${restored.id} in state=${restored.state}",
        elapsedRealtimeMs = nowElapsedMs,
        wallClockMs = nowWallMs
      )
    )
    return restored
  }
}
