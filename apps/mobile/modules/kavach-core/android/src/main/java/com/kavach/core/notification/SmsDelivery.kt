package com.kavach.core.notification

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.kavach.core.db.KeystoreFieldCipher
import com.kavach.core.db.SmsQueueEntity
import com.kavach.core.service.KavachCoreRuntime
import java.util.ArrayList
import java.util.concurrent.TimeUnit

class SmsPlatformStatus(
  val simState: String,
  val smsCapable: Boolean,
  val smsPermissionGranted: Boolean,
  val phoneStatePermissionGranted: Boolean,
  val signalLevel: Int?,
  val subscriptions: List<Pair<Int, String>>,
  val selectionRequired: Boolean
)

object SmsPlatform {
  fun status(context: Context): SmsPlatformStatus {
    val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
    val simState = try {
      when (telephony?.simState) {
        TelephonyManager.SIM_STATE_READY -> "ready"
        TelephonyManager.SIM_STATE_ABSENT -> "absent"
        TelephonyManager.SIM_STATE_PIN_REQUIRED -> "pin_required"
        TelephonyManager.SIM_STATE_PUK_REQUIRED -> "puk_required"
        else -> "unknown"
      }
    } catch (_: SecurityException) { "permission_required" }
    val subscriptions = try {
      SubscriptionManager.from(context).activeSubscriptionInfoList.orEmpty().map {
        it.subscriptionId to (it.displayName?.toString() ?: "SIM ${it.simSlotIndex + 1}")
      }
    } catch (_: SecurityException) { emptyList() }
    val signal = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) telephony?.signalStrength?.level else null
    } catch (_: SecurityException) { null }
    val smsCapable = try { telephony?.isSmsCapable == true } catch (_: SecurityException) { false }
    val defaultSub = SubscriptionManager.getDefaultSmsSubscriptionId()
    val selectionRequired = subscriptions.size > 1 && subscriptions.none { it.first == defaultSub }
    val smsPermissionGranted = context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED
    val phoneStatePermissionGranted = context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED
    return SmsPlatformStatus(simState, smsCapable, smsPermissionGranted, phoneStatePermissionGranted, signal, subscriptions, selectionRequired)
  }

  fun manager(context: Context, selectedSubscriptionId: Int?): SmsManager {
    val status = status(context)
    if (!status.smsCapable) throw IllegalStateException("SMS_NOT_SUPPORTED")
    if (status.simState != "ready") throw IllegalStateException("SIM_NOT_READY:${status.simState}")
    val defaultSubscription = SubscriptionManager.getDefaultSmsSubscriptionId()
    val selected = selectedSubscriptionId?.takeIf { id -> status.subscriptions.any { it.first == id } }
      ?: status.subscriptions.singleOrNull()?.first
      ?: defaultSubscription.takeIf { id -> status.subscriptions.any { it.first == id } }
      ?: throw IllegalStateException("SIM_SELECTION_REQUIRED")
    if (selectedSubscriptionId != null && status.subscriptions.none { it.first == selectedSubscriptionId }) {
      throw IllegalStateException("SELECTED_SIM_UNAVAILABLE")
    }
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(SmsManager::class.java).createForSubscriptionId(selected)
    } else {
      @Suppress("DEPRECATION")
      SmsManager.getSmsManagerForSubscriptionId(selected)
    }
  }
}

class SmsQueueWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val id = inputData.getString(KEY_SMS_ID) ?: return Result.failure()
    val runtime = KavachCoreRuntime.getInstance(applicationContext)
    val dao = runtime.dao
    val item = dao.getSmsQueueItem(id) ?: return Result.success()
    val nowWall = System.currentTimeMillis()
    if (item.status !in setOf("queued", "failed") || item.attempts >= item.maxAttempts || item.expiresWallMs <= nowWall) return Result.success()

    if (applicationContext.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
      dao.markSmsUnavailable(id, "permission_required")
      return Result.success()
    }
    val lastSend = dao.getConfigValue(CONFIG_LAST_SMS_SEND_WALL_MS)?.toLongOrNull() ?: 0L
    val rateWait = MIN_SEND_INTERVAL_MS - (nowWall - lastSend)
    if (rateWait > 0) {
      enqueue(applicationContext, id, rateWait)
      return Result.success()
    }

    val recipient = try { KeystoreFieldCipher().decrypt(item.recipientEncrypted) } catch (_: Throwable) {
      dao.markSmsUnavailable(id, "recipient_decrypt_failed")
      return Result.success()
    }
    val body = try { KeystoreFieldCipher().decrypt(item.bodyEncrypted) } catch (_: Throwable) {
      dao.markSmsUnavailable(id, "body_decrypt_failed")
      return Result.success()
    }
    val smsManager = try { SmsPlatform.manager(applicationContext, item.subscriptionId) } catch (error: Throwable) {
      dao.markSmsUnavailable(id, error.message ?: "sms_capability_unavailable")
      return Result.success()
    }

    // Claim in SQLite before calling the radio. A restart during this window becomes possibly-sent.
    if (!dao.markSmsSending(id, android.os.SystemClock.elapsedRealtime())) return Result.success()
    val parts = smsManager.divideMessage(body)
    if (parts.size != item.segmentCount) {
      // Encoding/segment behavior differs by carrier/device; send the platform's actual multipart shape,
      // but never silently let callback indexing exceed the persisted segment records.
      dao.ensureSmsSegmentCount(id, parts.size)
    }
    val sent = ArrayList<PendingIntent>(parts.size)
    val delivered = ArrayList<PendingIntent>(parts.size)
    parts.forEachIndexed { index, _ ->
      sent.add(statusPendingIntent(applicationContext, item.id, index, SmsSendStatusReceiver.ACTION_SENT))
      delivered.add(statusPendingIntent(applicationContext, item.id, index, SmsSendStatusReceiver.ACTION_DELIVERED))
    }
    return try {
      if (parts.size == 1) {
        smsManager.sendTextMessage(recipient, null, parts[0], sent[0], delivered[0])
      } else {
        smsManager.sendMultipartTextMessage(recipient, null, parts, sent, delivered)
      }
      dao.setConfigValue(CONFIG_LAST_SMS_SEND_WALL_MS, nowWall.toString(), android.os.SystemClock.elapsedRealtime())
      Result.success()
    } catch (error: Throwable) {
      parts.indices.forEach { index -> dao.updateSmsSegment(id, index, "failed", nowWall) }
      scheduleRetryIfEligible(applicationContext, dao.getSmsQueueItem(id))
      Result.success()
    }
  }

  companion object {
    const val KEY_SMS_ID = "sms_id"
    private const val CONFIG_LAST_SMS_SEND_WALL_MS = "last_sms_send_wall_ms"
    private const val MIN_SEND_INTERVAL_MS = 30_000L
    private fun workName(id: String) = "kavach_sms_$id"

    fun enqueue(context: Context, id: String, delayMs: Long = 0L) {
      val request = OneTimeWorkRequestBuilder<SmsQueueWorker>()
        .setInputData(Data.Builder().putString(KEY_SMS_ID, id).build())
        .setInitialDelay(delayMs.coerceAtLeast(0L), TimeUnit.MILLISECONDS)
        .build()
      WorkManager.getInstance(context.applicationContext)
        .enqueueUniqueWork(workName(id), ExistingWorkPolicy.KEEP, request)
    }

    fun enqueueReady(context: Context) {
      val dao = KavachCoreRuntime.getInstance(context.applicationContext).dao
      dao.getReadySmsQueue(System.currentTimeMillis()).forEach { enqueue(context, it.id) }
    }

    fun scheduleRetryIfEligible(context: Context, item: SmsQueueEntity?) {
      if (item == null || item.status != "failed" || item.attempts >= item.maxAttempts) return
      val delay = when (item.attempts) { 1 -> 60_000L; 2 -> 5 * 60_000L; else -> 15 * 60_000L }
      KavachCoreRuntime.getInstance(context).dao.scheduleSmsRetry(item.id, System.currentTimeMillis() + delay)
      enqueue(context, item.id, delay)
    }

    private fun statusPendingIntent(context: Context, messageId: String, segment: Int, action: String): PendingIntent {
      val intent = Intent(context, SmsSendStatusReceiver::class.java).apply {
        this.action = action
        data = android.net.Uri.parse("kavach://sms/$messageId/$segment/$action")
        putExtra(SmsSendStatusReceiver.EXTRA_MESSAGE_ID, messageId)
        putExtra(SmsSendStatusReceiver.EXTRA_SEGMENT, segment)
      }
      return PendingIntent.getBroadcast(
        context,
        "${messageId}:$segment:$action".hashCode(),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
  }
}

class SmsSendStatusReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val id = intent.getStringExtra(EXTRA_MESSAGE_ID) ?: return
    val index = intent.getIntExtra(EXTRA_SEGMENT, -1)
    if (index < 0) return
    val runtime = KavachCoreRuntime.getInstance(context.applicationContext)
    val now = System.currentTimeMillis()
    val success = resultCode == Activity.RESULT_OK
    val status = when (action) {
      ACTION_SENT -> if (success) "sent" else "failed"
      ACTION_DELIVERED -> if (success) "delivered" else "delivery_failed"
      else -> return
    }
    runtime.dao.updateSmsSegment(id, index, status, now)
    if (status == "failed") SmsQueueWorker.scheduleRetryIfEligible(context, runtime.dao.getSmsQueueItem(id))
  }

  companion object {
    const val ACTION_SENT = "com.kavach.core.action.SMS_SENT"
    const val ACTION_DELIVERED = "com.kavach.core.action.SMS_DELIVERED"
    const val EXTRA_MESSAGE_ID = "sms_message_id"
    const val EXTRA_SEGMENT = "sms_segment_index"
  }
}
