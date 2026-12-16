package com.kavach.core.recovery

import android.content.Context
import android.os.SystemClock
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.kavach.core.db.RecoveryEventEntity
import com.kavach.core.service.KavachCoreRuntime
import com.kavach.core.service.LocationForegroundService
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * WorkManager watchdog verifying LocationForegroundService health every 15 minutes
 * when location sharing is enabled. Records honest OS restriction outcomes if blocked.
 */
class LocationWatchdogWorker(
  appContext: Context,
  params: WorkerParameters
) : Worker(appContext, params) {

  override fun doWork(): Result {
    val runtime = KavachCoreRuntime.getInstance(applicationContext)
    val sharingEnabled = runtime.dao.isLocationSharingEnabled()
    val journeyId = runtime.dao.getActiveJourneyId()
    val nowElapsed = SystemClock.elapsedRealtime()
    val nowWall = System.currentTimeMillis()

    if (!sharingEnabled) {
      return Result.success()
    }

    val lastHeartbeat = runtime.dao.getServiceHeartbeatElapsedMs()
    val stale = lastHeartbeat == null || (nowElapsed - lastHeartbeat) > STALE_HEARTBEAT_MS

    if (!runtime.isServiceRunning() || stale) {
      val (outcome, detail) = LocationForegroundService.startFromBackground(applicationContext)
      runtime.dao.insertRecoveryEvent(
        RecoveryEventEntity(
          id = UUID.randomUUID().toString(),
          triggerSource = "watchdog",
          restoredSharingEnabled = true,
          restoredJourneyId = journeyId,
          outcome = outcome,
          detail = detail,
          elapsedRealtimeMs = nowElapsed,
          wallClockMs = nowWall
        )
      )
    }

    runtime.dao.runRetentionCleanup(nowWall)
    return Result.success()
  }

  companion object {
    private const val WORK_NAME = "kavach_location_watchdog"
    private const val STALE_HEARTBEAT_MS = 120_000L

    fun ensureScheduled(context: Context) {
      val request = PeriodicWorkRequestBuilder<LocationWatchdogWorker>(15, TimeUnit.MINUTES).build()
      WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
        WORK_NAME,
        ExistingPeriodicWorkPolicy.KEEP,
        request
      )
    }

    fun cancel(context: Context) {
      WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK_NAME)
    }
  }
}
