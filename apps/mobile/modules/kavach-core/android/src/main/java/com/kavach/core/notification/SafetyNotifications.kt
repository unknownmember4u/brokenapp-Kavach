package com.kavach.core.notification

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.kavach.core.db.NotificationHistoryEntity
import java.util.UUID

class SafetyNotifications(private val context: Context) {
  private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  fun ensureChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    manager.createNotificationChannels(
      listOf(
        NotificationChannel(CHANNEL_SAFETY, "Safety alerts", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Journey delay updates and safety responses"
          enableVibration(true)
        },
        NotificationChannel(CHANNEL_REMINDER, "Journey reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "Local journey follow-up reminders"
        },
        NotificationChannel(CHANNEL_SHARING, "Location sharing", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Persistent indicator while location sharing is active"
          setShowBadge(false)
        }
      )
    )
  }

  fun post(history: NotificationHistoryEntity, includeResponses: Boolean = true): Boolean {
    ensureChannels()
    if (!notificationPermissionGranted()) return false
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(Intent.ACTION_MAIN).setPackage(context.packageName)
    val open = PendingIntent.getActivity(
      context, history.id.hashCode(), launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val channel = if (history.eventType == "reminder") CHANNEL_REMINDER else CHANNEL_SAFETY
    val notification = Notification.Builder(context, channel)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(history.title)
      .setContentText(history.body)
      .setStyle(Notification.BigTextStyle().bigText(history.body))
      .setContentIntent(open)
      .setAutoCancel(history.eventType != "final_escalation")
      .setCategory(Notification.CATEGORY_STATUS)
      .setOnlyAlertOnce(true)

    if (includeResponses && history.journeyId != null) {
      addAction(notification, history, "safe", "I'm Safe")
      addAction(notification, history, "extend_eta", "Extend ETA")
      addAction(notification, history, "arrived", "Arrived")
      addAction(notification, history, "need_assistance", "Need Assistance")
      addAction(notification, history, "activate_sos", "Activate SOS")
    }
    return try {
      manager.notify(history.id.hashCode(), notification.build())
      true
    } catch (_: SecurityException) {
      false
    }
  }

  fun postPersistentSharing(status: String) {
    ensureChannels()
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val content = open?.let {
      PendingIntent.getActivity(context, 9101, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val notification = Notification.Builder(context, CHANNEL_SHARING)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle("KAVACH location sharing")
      .setContentText(status)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .apply { if (content != null) setContentIntent(content) }
      .build()
    manager.notify(PERSISTENT_SHARING_NOTIFICATION_ID, notification)
  }

  fun notificationPermissionGranted(): Boolean =
    Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED

  private fun addAction(builder: Notification.Builder, history: NotificationHistoryEntity, response: String, label: String) {
    val intent = Intent(context, EscalationActionReceiver::class.java).apply {
      action = ACTION_PRIMARY_RESPONSE
      putExtra(EXTRA_JOURNEY_ID, history.journeyId)
      putExtra(EXTRA_RESPONSE, response)
      putExtra(EXTRA_RESPONSE_KEY, "${history.eventKey}:$response")
    }
    val pending = PendingIntent.getBroadcast(
      context,
      "${history.eventKey}:$response".hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    builder.addAction(Notification.Action.Builder(null, label, pending).build())
  }

  companion object {
    const val CHANNEL_SAFETY = "kavach_safety_alerts"
    const val CHANNEL_REMINDER = "kavach_journey_reminders"
    const val CHANNEL_SHARING = "kavach_location_sharing"
    const val PERSISTENT_SHARING_NOTIFICATION_ID = 4101
    const val ACTION_PRIMARY_RESPONSE = "com.kavach.core.action.PRIMARY_ESCALATION_RESPONSE"
    const val ACTION_CONTACT_ACK = "com.kavach.core.action.CONTACT_ACK"
    const val EXTRA_JOURNEY_ID = "journey_id"
    const val EXTRA_RESPONSE = "response"
    const val EXTRA_RESPONSE_KEY = "response_key"

    fun newResponseKey(): String = UUID.randomUUID().toString()
  }
}
