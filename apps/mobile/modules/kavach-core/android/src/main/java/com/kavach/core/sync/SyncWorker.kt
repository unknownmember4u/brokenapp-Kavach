package com.kavach.core.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.kavach.core.service.KavachCoreRuntime
import java.util.concurrent.TimeUnit

/**
 * WorkManager background sync worker running natively in Kotlin without starting Hermes/JS.
 * Automatically triggers on network recovery via NetworkType.CONNECTED constraint.
 */
class SyncWorker(
  appContext: Context,
  params: WorkerParameters
) : Worker(appContext, params) {

  override fun doWork(): Result {
    val runtime = KavachCoreRuntime.getInstance(applicationContext)
    val outcome = runtime.syncEngine.syncPending(forceImmediate = false)
    runtime.emitIfAllowed()

    return when (outcome) {
      is SyncOutcome.Synced -> {
        if (runtime.dao.getUnsyncedLocationCount() > 0L || runtime.dao.getPendingOutboxCount() > 0L) {
          enqueueImmediateSync(applicationContext)
        }
        Result.success()
      }
      is SyncOutcome.AuthRevoked -> {
        SyncWorker.cancelAll(applicationContext)
        runtime.dao.clearCachesOnRevocation(System.currentTimeMillis())
        Result.success()
      }
      is SyncOutcome.NothingToSync,
      is SyncOutcome.Unauthenticated,
      is SyncOutcome.PermanentFailure,
      is SyncOutcome.BackoffActive -> Result.success()
      is SyncOutcome.RetryLater -> Result.retry()
    }
  }

  companion object {
    private const val ONE_TIME_WORK_NAME = "kavach_location_sync_immediate"
    private const val PERIODIC_WORK_NAME = "kavach_location_sync_periodic"

    private fun connectedConstraints(): Constraints {
      return Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()
    }

    fun enqueueImmediateSync(context: Context) {
      val request = OneTimeWorkRequestBuilder<SyncWorker>()
        .setConstraints(connectedConstraints())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
        .build()
      WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
        ONE_TIME_WORK_NAME,
        ExistingWorkPolicy.APPEND_OR_REPLACE,
        request
      )
    }

    fun ensurePeriodicSync(context: Context) {
      val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
        .setConstraints(connectedConstraints())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
        .build()
      WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
        PERIODIC_WORK_NAME,
        ExistingPeriodicWorkPolicy.KEEP,
        request
      )
    }

    fun cancelAll(context: Context) {
      val wm = WorkManager.getInstance(context.applicationContext)
      wm.cancelUniqueWork(ONE_TIME_WORK_NAME)
      wm.cancelUniqueWork(PERIODIC_WORK_NAME)
    }
  }
}
