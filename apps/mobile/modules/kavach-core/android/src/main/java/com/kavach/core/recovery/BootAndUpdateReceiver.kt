package com.kavach.core.recovery

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.kavach.core.db.RecoveryEventEntity
import com.kavach.core.service.KavachCoreRuntime
import com.kavach.core.service.LocationForegroundService
import java.util.UUID

/**
 * Native boot and package-update recovery receiver.
 * Restores state from SQLite and records recovery outcomes without starting Hermes/JS.
 */
class BootAndUpdateReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val triggerSource = when (action) {
      Intent.ACTION_BOOT_COMPLETED -> "boot_completed"
      Intent.ACTION_MY_PACKAGE_REPLACED -> "my_package_replaced"
      else -> return
    }

    val appCtx = context.applicationContext
    val runtime = KavachCoreRuntime.getInstance(appCtx)
    val sharingEnabled = runtime.dao.isLocationSharingEnabled()
    val journeyId = runtime.dao.getActiveJourneyId()
    val nowElapsed = SystemClock.elapsedRealtime()
    val nowWall = System.currentTimeMillis()

    if (!sharingEnabled) {
      runtime.dao.insertRecoveryEvent(
        RecoveryEventEntity(
          id = UUID.randomUUID().toString(),
          triggerSource = triggerSource,
          restoredSharingEnabled = false,
          restoredJourneyId = journeyId,
          outcome = "idle",
          detail = "Sharing was disabled prior to $triggerSource",
          elapsedRealtimeMs = nowElapsed,
          wallClockMs = nowWall
        )
      )
      return
    }

    LocationWatchdogWorker.ensureScheduled(appCtx)
    val (outcome, detail) = LocationForegroundService.startFromBackground(appCtx)
    runtime.dao.insertRecoveryEvent(
      RecoveryEventEntity(
        id = UUID.randomUUID().toString(),
        triggerSource = triggerSource,
        restoredSharingEnabled = true,
        restoredJourneyId = journeyId,
        outcome = outcome,
        detail = detail,
        elapsedRealtimeMs = nowElapsed,
        wallClockMs = nowWall
      )
    )
  }
}
