package com.kavach.core.notification

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.kavach.core.service.KavachCoreRuntime
import java.util.concurrent.TimeUnit

class EscalationAlarmScheduler(private val context: Context) {
  private val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

  /** Returns true only if Android permits the scheduled exact alarm. */
  fun schedule(journeyId: String, deadlineWallMs: Long): Boolean {
    val pending = pendingIntent(journeyId)
    val exactAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
    if (exactAllowed) {
      try {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadlineWallMs, pending)
        WorkManager.getInstance(context).cancelUniqueWork(workName(journeyId))
        return true
      } catch (_: SecurityException) {
        // Permission may have been revoked between checking and setting the alarm.
      }
    }
    val delay = (deadlineWallMs - System.currentTimeMillis()).coerceAtLeast(0L)
    val request = OneTimeWorkRequestBuilder<EscalationDeadlineWorker>()
      .setInputData(Data.Builder().putString(KEY_JOURNEY_ID, journeyId).build())
      .setInitialDelay(delay, TimeUnit.MILLISECONDS)
      .addTag(TAG_ESCALATION)
      .build()
    WorkManager.getInstance(context).enqueueUniqueWork(workName(journeyId), ExistingWorkPolicy.REPLACE, request)
    return false
  }

  fun cancel(journeyId: String) {
    alarmManager.cancel(pendingIntent(journeyId))
    WorkManager.getInstance(context).cancelUniqueWork(workName(journeyId))
  }

  private fun pendingIntent(journeyId: String): PendingIntent {
    val intent = Intent(context, EscalationAlarmReceiver::class.java).apply {
      action = ACTION_ESCALATION_DEADLINE
      data = android.net.Uri.parse("kavach://escalation/${android.net.Uri.encode(journeyId)}")
      putExtra(KEY_JOURNEY_ID, journeyId)
    }
    return PendingIntent.getBroadcast(
      context,
      journeyId.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun workName(journeyId: String) = "kavach_escalation_$journeyId"

  companion object {
    const val ACTION_ESCALATION_DEADLINE = "com.kavach.core.action.ESCALATION_DEADLINE"
    const val KEY_JOURNEY_ID = "journey_id"
    const val TAG_ESCALATION = "kavach_escalation"
  }
}

class EscalationAlarmReceiver : android.content.BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != EscalationAlarmScheduler.ACTION_ESCALATION_DEADLINE) return
    val journeyId = intent.getStringExtra(EscalationAlarmScheduler.KEY_JOURNEY_ID) ?: return
    val runtime = KavachCoreRuntime.getInstance(context.applicationContext)
    if (runtime.dao.getActiveJourney()?.id != journeyId) return
    runtime.escalationManager.reconcile(android.os.SystemClock.elapsedRealtime(), System.currentTimeMillis())
  }
}

class EscalationDeadlineWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val journeyId = inputData.getString(EscalationAlarmScheduler.KEY_JOURNEY_ID) ?: return Result.failure()
    val runtime = KavachCoreRuntime.getInstance(applicationContext)
    if (runtime.dao.getActiveJourney()?.id != journeyId) return Result.success()
    runtime.escalationManager.reconcile(android.os.SystemClock.elapsedRealtime(), System.currentTimeMillis())
    return Result.success()
  }
}
