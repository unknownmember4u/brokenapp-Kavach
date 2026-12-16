package com.kavach.core.notification

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.kavach.core.service.KavachCoreRuntime

class EscalationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    intent ?: return
    val runtime = KavachCoreRuntime.getInstance(context.applicationContext)
    val nowElapsed = SystemClock.elapsedRealtime()
    val nowWall = System.currentTimeMillis()
    when (intent.action) {
      SafetyNotifications.ACTION_PRIMARY_RESPONSE -> {
        val journeyId = intent.getStringExtra(SafetyNotifications.EXTRA_JOURNEY_ID) ?: return
        val response = intent.getStringExtra(SafetyNotifications.EXTRA_RESPONSE) ?: return
        val responseKey = intent.getStringExtra(SafetyNotifications.EXTRA_RESPONSE_KEY) ?: return
        runtime.escalationManager.respond(journeyId, responseKey, response, nowElapsed, nowWall)
        if (runtime.tokenStore.getSession() != null) {
          com.kavach.core.sync.SyncWorker.enqueueImmediateSync(context.applicationContext)
        }
      }
      SafetyNotifications.ACTION_CONTACT_ACK -> {
        val journeyId = intent.getStringExtra(SafetyNotifications.EXTRA_JOURNEY_ID) ?: return
        runtime.escalationManager.acknowledgeContact(journeyId, nowWall)
      }
    }
  }
}
