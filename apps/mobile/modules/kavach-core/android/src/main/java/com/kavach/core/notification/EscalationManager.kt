package com.kavach.core.notification

import android.content.Context
import android.os.SystemClock
import com.kavach.core.db.EmergencyEventEntity
import com.kavach.core.db.EscalationStateEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.KeystoreFieldCipher
import com.kavach.core.db.NotificationHistoryEntity
import com.kavach.core.db.OutboxItemEntity
import com.kavach.core.db.SmsQueueEntity
import com.kavach.core.db.UuidV7Generator
import com.kavach.core.journey.JourneyState
import com.kavach.core.service.KavachCoreRuntime
import org.json.JSONObject
import java.util.UUID
import kotlin.math.max

/** Native-only escalation coordinator. SQLite is committed before notifications, SMS, or backend work. */
class EscalationManager(
  private val context: Context,
  private val dao: KavachDatabaseDao,
  private val notifications: SafetyNotifications = SafetyNotifications(context)
) {
  private val scheduler = EscalationAlarmScheduler(context)

  fun configure(firstAfterEtaMs: Long, reminderAfterMs: Long, finalAfterMs: Long): EscalationTiming {
    val timing = EscalationTiming(firstAfterEtaMs, reminderAfterMs, finalAfterMs)
    val nowElapsed = SystemClock.elapsedRealtime()
    dao.setConfigValue(CONFIG_FIRST_AFTER_ETA, timing.firstAfterEtaMs.toString(), nowElapsed)
    dao.setConfigValue(CONFIG_REMINDER_AFTER, timing.reminderAfterMs.toString(), nowElapsed)
    dao.setConfigValue(CONFIG_FINAL_AFTER, timing.finalAfterMs.toString(), nowElapsed)
    reconcile(SystemClock.elapsedRealtime(), System.currentTimeMillis())
    return timing
  }

  fun getTiming(): EscalationTiming {
    return EscalationTiming(
      firstAfterEtaMs = dao.getConfigValue(CONFIG_FIRST_AFTER_ETA)?.toLongOrNull() ?: EscalationTiming.DEFAULT_FIRST_AFTER_ETA_MS,
      reminderAfterMs = dao.getConfigValue(CONFIG_REMINDER_AFTER)?.toLongOrNull() ?: EscalationTiming.DEFAULT_REMINDER_AFTER_MS,
      finalAfterMs = dao.getConfigValue(CONFIG_FINAL_AFTER)?.toLongOrNull() ?: EscalationTiming.DEFAULT_FINAL_AFTER_MS
    )
  }

  fun reconcile(nowElapsedMs: Long, nowWallMs: Long, clockChanged: Boolean = false, afterBoot: Boolean = false) {
    var journey = dao.getActiveJourney()
    if (journey == null || JourneyState.fromWireName(journey.state).isTerminal) {
      stopScheduledJourney(nowElapsedMs)
      return
    }

    val timing = getTiming()
    var persisted = dao.getEscalationState(journey.id)
    if (persisted?.stage == 4 && persisted.response == "extend_eta" && persisted.etaWallMs == journey.currentEtaMs) {
      KavachCoreRuntime.getInstance(context).journeyMonitor.extendEta(journey.id, 15, nowElapsedMs, nowWallMs)
      journey = dao.getJourneyById(journey.id) ?: journey
      persisted = dao.getEscalationState(journey.id)
    } else if (persisted?.stage == 4 && persisted.response == "arrived") {
      KavachCoreRuntime.getInstance(context).journeyMonitor.confirmArrival(journey.id, nowElapsedMs, nowWallMs)
      scheduler.cancel(journey.id)
      return
    }
    if (persisted == null) {
      val state = EscalationStateMachine.monitoring(journey.id, journey.currentEtaMs, timing, nowWallMs)
      persisted = state.toEntity(nowElapsedMs + max(0L, (state.deadlineWallMs ?: nowWallMs) - nowWallMs), timing)
      dao.initializeEscalationState(persisted)
      persisted = dao.getEscalationState(journey.id) ?: persisted
    } else if (persisted.firstAfterEtaMs != timing.firstAfterEtaMs || persisted.reminderAfterMs != timing.reminderAfterMs || persisted.finalAfterMs != timing.finalAfterMs) {
      val deadline = when (persisted.stage) {
        0 -> persisted.etaWallMs + timing.firstAfterEtaMs
        1 -> persisted.updatedWallMs + timing.reminderAfterMs
        2 -> persisted.updatedWallMs + timing.finalAfterMs
        else -> null
      }
      persisted = persisted.copy(
        deadlineWallMs = deadline,
        deadlineElapsedMs = deadline?.let { nowElapsedMs + max(0L, it - nowWallMs) },
        firstAfterEtaMs = timing.firstAfterEtaMs,
        reminderAfterMs = timing.reminderAfterMs,
        finalAfterMs = timing.finalAfterMs,
        updatedWallMs = nowWallMs
      )
      dao.updateEscalationState(persisted)
    } else if (persisted.etaWallMs != journey.currentEtaMs && (persisted.stage != 4 || persisted.response == "extend_eta")) {
      val reset = EscalationStateMachine.onEtaChanged(persisted.toState(), journey.currentEtaMs, timing, nowWallMs)
      persisted = reset.toEntity(nowElapsedMs + max(0L, (reset.deadlineWallMs ?: nowWallMs) - nowWallMs), timing)
      dao.updateEscalationState(persisted)
    } else if (afterBoot && persisted.deadlineWallMs != null) {
      persisted = persisted.copy(deadlineElapsedMs = nowElapsedMs + max(0L, persisted.deadlineWallMs - nowWallMs), updatedWallMs = nowWallMs)
      dao.updateEscalationState(persisted)
    } else if (clockChanged && persisted.deadlineElapsedMs != null && persisted.deadlineWallMs != null) {
      val remaining = max(0L, persisted.deadlineElapsedMs - nowElapsedMs)
      persisted = persisted.copy(deadlineWallMs = nowWallMs + remaining, updatedWallMs = nowWallMs)
      dao.updateEscalationState(persisted)
    } else if (persisted.deadlineElapsedMs == null && persisted.deadlineWallMs != null) {
      persisted = persisted.copy(deadlineElapsedMs = nowElapsedMs + max(0L, persisted.deadlineWallMs - nowWallMs))
      dao.updateEscalationState(persisted)
    }

    var current = persisted
    val transition = EscalationStateMachine.advanceDue(current.toState(), nowWallMs, timing)
    if (transition != null) {
      val nextElapsed = transition.next.deadlineWallMs?.let { nowElapsedMs + max(0L, it - nowWallMs) }
      val next = transition.next.toEntity(nextElapsed, timing)
      val eventKey = "${journey.id}:${transition.next.stage}"
      val contextData = buildContext(journey.id, journey.destinationName, journey.currentEtaMs, nowWallMs, eventKey)
      val channel = if (transition.event == "reminder") "reminder" else "safety"
      val history = NotificationHistoryEntity(
        id = UuidV7Generator.generate(nowWallMs),
        eventKey = eventKey,
        journeyId = journey.id,
        eventType = transition.event,
        channel = channel,
        title = NotificationMessages.title(transition.event),
        body = NotificationMessages.factualBody(transition.event, contextData),
        status = "created",
        contextJson = contextData.toJson(),
        createdWallMs = nowWallMs,
        updatedWallMs = nowWallMs
      )
      val suppressContact = current.contactAcknowledged
      val sms = if (suppressContact) null else prepareSms(history, contextData, nowWallMs)
      val outbox = if (suppressContact) null else makeNotificationOutbox(history, contextData, nowElapsedMs)
      val committed = dao.persistEscalationTransition(current, next, history, sms, outbox)
      if (committed) {
        val posted = notifications.post(history)
        dao.setNotificationStatus(eventKey, if (posted) "notified" else "permission-blocked", nowWallMs)
        if (sms != null) SmsQueueWorker.enqueue(context, sms.id)
        if (outbox != null && KavachCoreRuntime.getInstance(context).tokenStore.getSession() != null) {
          com.kavach.core.sync.SyncWorker.enqueueImmediateSync(context)
        }
        current = next
      } else {
        current = dao.getEscalationState(journey.id) ?: current
      }
    }

    val deadline = current.deadlineWallMs
    if (current.stage in 0..2 && deadline != null) {
      val exactAllowed = scheduler.schedule(journey.id, deadline)
      dao.setConfigValue(CONFIG_SCHEDULED_JOURNEY_ID, journey.id, nowElapsedMs)
      dao.setConfigValue(CONFIG_EXACT_ALARM_GUARANTEED, exactAllowed.toString(), nowElapsedMs)
    } else {
      scheduler.cancel(journey.id)
      dao.setConfigValue(CONFIG_SCHEDULED_JOURNEY_ID, "", nowElapsedMs)
      dao.setConfigValue(CONFIG_EXACT_ALARM_GUARANTEED, "true", nowElapsedMs)
    }
  }

  fun respond(journeyId: String, responseKey: String, response: String, nowElapsedMs: Long, nowWallMs: Long): Boolean {
    val state = dao.getEscalationState(journeyId) ?: return false
    if (response !in RESPONSES) return false
    val journey = dao.getJourneyById(journeyId) ?: return false
    val payload = JSONObject().apply {
      put("responseKey", responseKey)
      put("response", response)
      put("journeyId", journeyId)
      put("respondedAt", nowWallMs)
    }
    val contextData = buildContext(journeyId, journey.destinationName, journey.currentEtaMs, nowWallMs, responseKey)
    val responseType = when (response) {
      "safe" -> "user_safe_response"
      "extend_eta" -> "user_eta_extended"
      "arrived" -> "journey_completed"
      "need_assistance" -> "need_assistance"
      else -> "sos_activated"
    }
    val history = NotificationHistoryEntity(
      id = UuidV7Generator.generate(nowWallMs), eventKey = "${journeyId}:response:$responseKey",
      journeyId = journeyId, eventType = responseType, channel = "safety",
      title = NotificationMessages.title(responseType),
      body = NotificationMessages.factualBody(responseType, contextData), status = "created",
      contextJson = JSONObject(contextData.toJson()).put("response", response).toString(),
      createdWallMs = nowWallMs, updatedWallMs = nowWallMs
    )
    val shouldContact = response == "need_assistance" || response == "activate_sos"
    val sms = if (shouldContact) prepareSms(history, contextData, nowWallMs) else null
    val outbox = if (shouldContact) makeNotificationOutbox(history, contextData, nowElapsedMs) else null
    val emergencyEvent = if (response == "activate_sos") {
      EmergencyEventEntity(
        id = UuidV7Generator.generate(nowWallMs),
        eventType = "sos",
        journeyId = journeyId,
        locationRecordId = dao.getLatestLocationRecord()?.id,
        status = "active",
        activatedElapsedMs = nowElapsedMs,
        activatedWallMs = nowWallMs,
        resolvedWallMs = null,
        payloadJson = JSONObject(contextData.toJson()).put("manualAction", true).toString(),
        synced = false
      )
    } else null
    val saved = dao.persistEscalationResponse(
      responseKey, journeyId, response, payload.toString(), nowWallMs, history, sms, outbox, emergencyEvent
    )
    if (!saved) return dao.getEscalationState(journeyId)?.responseKey == responseKey

    scheduler.cancel(journeyId)
    val posted = notifications.post(history, includeResponses = false)
    dao.setNotificationStatus(history.eventKey, if (posted) "notified" else "permission-blocked", nowWallMs)
    if (sms != null) SmsQueueWorker.enqueue(context, sms.id)
    if (outbox != null && KavachCoreRuntime.getInstance(context).tokenStore.getSession() != null) {
      com.kavach.core.sync.SyncWorker.enqueueImmediateSync(context)
    }
    when (response) {
      "extend_eta" -> {
        val updated = KavachCoreRuntime.getInstance(context).journeyMonitor.extendEta(journeyId, 15, nowElapsedMs, nowWallMs)
        if (updated != null) reconcile(nowElapsedMs, nowWallMs)
      }
      "arrived" -> {
        val runtime = KavachCoreRuntime.getInstance(context)
        runtime.journeyMonitor.confirmArrival(journeyId, nowElapsedMs, nowWallMs)
        runtime.geofenceHelper.clearDestinationHint(journeyId)
        onJourneyTerminated(journeyId)
      }
    }
    return true
  }

  fun acknowledgeContact(journeyId: String, nowWallMs: Long): Boolean {
    val acknowledged = dao.acknowledgeContact(journeyId, nowWallMs)
    if (acknowledged) reconcile(SystemClock.elapsedRealtime(), nowWallMs)
    return acknowledged
  }

  fun onJourneyTerminated(journeyId: String) {
    scheduler.cancel(journeyId)
    val journey = dao.getJourneyById(journeyId)
    if (journey?.state == "arrived") {
      recordOperationalEvent(journeyId, "journey_completed", SystemClock.elapsedRealtime(), System.currentTimeMillis())
    }
    val state = dao.getEscalationState(journeyId) ?: return
    dao.updateEscalationState(state.copy(
      stage = 4,
      deadlineWallMs = null,
      deadlineElapsedMs = null,
      response = state.response ?: "journey_ended",
      updatedWallMs = System.currentTimeMillis()
    ))
  }

  fun notificationWarnings(): List<String> {
    val warnings = mutableListOf<String>()
    if (!notifications.notificationPermissionGranted()) warnings.add("NOTIFICATION_PERMISSION_REQUIRED")
    if (dao.getConfigValue(CONFIG_EXACT_ALARM_GUARANTEED) == "false") warnings.add("EXACT_ALARM_UNAVAILABLE_WORKMANAGER_FALLBACK_INEXACT")
    return warnings
  }

  fun listHistory(limit: Int = 50): List<NotificationHistoryEntity> = dao.getNotificationHistory(limit)

  fun recordOperationalEvent(journeyId: String, eventType: String, nowElapsedMs: Long, nowWallMs: Long): Boolean {
    if (eventType !in setOf("journey_started", "journey_completed", "location_unavailable", "battery_critical")) return false
    val journey = dao.getJourneyById(journeyId) ?: return false
    val eventKey = "$journeyId:notify:$eventType"
    val contextData = buildContext(journeyId, journey.destinationName, journey.currentEtaMs, nowWallMs, eventKey)
    val history = NotificationHistoryEntity(
      id = UuidV7Generator.generate(nowWallMs), eventKey = eventKey, journeyId = journeyId,
      eventType = eventType, channel = "safety", title = NotificationMessages.title(eventType),
      body = NotificationMessages.factualBody(eventType, contextData), status = "created",
      contextJson = contextData.toJson(), createdWallMs = nowWallMs, updatedWallMs = nowWallMs
    )
    val contactAck = dao.getEscalationState(journeyId)?.contactAcknowledged == true
    val sms = if (contactAck) null else prepareSms(history, contextData, nowWallMs)
    val outbox = if (contactAck) null else makeNotificationOutbox(history, contextData, nowElapsedMs)
    val inserted = dao.persistNotificationEvent(history, sms, outbox)
    if (inserted) {
      val posted = notifications.post(history, includeResponses = false)
      dao.setNotificationStatus(eventKey, if (posted) "notified" else "permission-blocked", nowWallMs)
      if (sms != null) SmsQueueWorker.enqueue(context, sms.id)
      if (outbox != null && KavachCoreRuntime.getInstance(context).tokenStore.getSession() != null) {
        com.kavach.core.sync.SyncWorker.enqueueImmediateSync(context)
      }
    }
    return inserted
  }

  fun previewSmsSegments(eventType: String): SmsSegmentEstimate? {
    val journey = dao.getActiveJourney() ?: return null
    val contextData = buildContext(journey.id, journey.destinationName, journey.currentEtaMs, System.currentTimeMillis(), "preview")
    return SmsSegmentCounter.estimate(NotificationMessages.factualBody(eventType, contextData))
  }

  private fun buildContext(journeyId: String, destination: String, etaWallMs: Long, nowWallMs: Long, eventId: String): NotificationContext {
    val fix = dao.getLatestLocationRecord()
    val health = dao.getLatestDeviceHealthSnapshot()
    val ageMs = fix?.let { max(0L, nowWallMs - it.wallClockMs) }
    val age = ageMs?.let { "${it / 60_000L} min old" } ?: "unavailable"
    return NotificationContext(
      destination = destination,
      delayMinutes = max(0L, (nowWallMs - etaWallMs) / 60_000L),
      lastLocation = fix?.let { String.format(java.util.Locale.US, "%.5f,%.5f", it.latitude, it.longitude) } ?: "unavailable",
      locationAge = age,
      accuracy = fix?.let { "±${it.accuracy.toInt()} m" } ?: "unavailable",
      gpsStatus = health?.gpsState ?: "unknown",
      networkStatus = health?.connectivityState ?: fix?.networkStatus ?: "unknown",
      eventId = eventId
    )
  }

  private fun prepareSms(history: NotificationHistoryEntity, contextData: NotificationContext, nowWallMs: Long): SmsQueueEntity? {
    val encryptedPhone = dao.getEncryptedTrustedContactPhone() ?: return null
    val phone = try { KeystoreFieldCipher().decrypt(encryptedPhone) } catch (_: Throwable) { return null }
    if (phone.isBlank()) return null
    val body = NotificationMessages.factualBody(history.eventType, contextData)
    val estimate = SmsSegmentCounter.estimate(body)
    return SmsQueueEntity(
      id = UuidV7Generator.generate(nowWallMs),
      eventId = history.eventKey,
      dedupeKey = "${history.eventKey}:sms",
      messageType = history.eventType,
      recipientEncrypted = encryptedPhone,
      bodyEncrypted = KeystoreFieldCipher().encrypt(body),
      subscriptionId = dao.getConfigValue(CONFIG_SMS_SUBSCRIPTION_ID)?.toIntOrNull(),
      status = "queued",
      attempts = 0,
      maxAttempts = 3,
      nextAttemptWallMs = nowWallMs,
      createdWallMs = nowWallMs,
      expiresWallMs = nowWallMs + SMS_RETENTION_MS,
      segmentCount = estimate.segments
    )
  }

  private fun makeNotificationOutbox(history: NotificationHistoryEntity, contextData: NotificationContext, nowElapsedMs: Long): OutboxItemEntity {
    val body = JSONObject().apply {
      put("id", history.id)
      put("eventKey", history.eventKey)
      put("journeyId", history.journeyId)
      put("eventType", history.eventType)
      put("title", history.title)
      put("body", history.body)
      put("context", JSONObject(contextData.toJson()))
      put("createdAt", history.createdWallMs)
    }
    val envelope = JSONObject().apply {
      put("method", "POST")
      put("path", "/api/v1/notification-events")
      put("body", body)
    }.toString()
    return OutboxItemEntity(
      id = history.id,
      type = "notification.event",
      priority = 10,
      payload = envelope,
      status = "pending",
      retryCount = 0,
      nextAttemptAtElapsedMs = nowElapsedMs,
      createdAtWallMs = history.createdWallMs,
      expiresAtWallMs = history.createdWallMs + 7L * 24L * 60L * 60_000L
    )
  }

  private fun stopScheduledJourney(nowElapsedMs: Long) {
    val prior = dao.getConfigValue(CONFIG_SCHEDULED_JOURNEY_ID)
    if (!prior.isNullOrBlank()) scheduler.cancel(prior)
    dao.setConfigValue(CONFIG_SCHEDULED_JOURNEY_ID, "", nowElapsedMs)
  }

  companion object {
    const val CONFIG_FIRST_AFTER_ETA = "escalation_first_after_eta_ms"
    const val CONFIG_REMINDER_AFTER = "escalation_reminder_after_ms"
    const val CONFIG_FINAL_AFTER = "escalation_final_after_ms"
    const val CONFIG_EXACT_ALARM_GUARANTEED = "escalation_exact_alarm_guaranteed"
    const val CONFIG_SMS_SUBSCRIPTION_ID = "sms_subscription_id"
    private const val CONFIG_SCHEDULED_JOURNEY_ID = "escalation_scheduled_journey_id"
    private const val SMS_RETENTION_MS = 7L * 24L * 60L * 60_000L
    private val RESPONSES = setOf("safe", "extend_eta", "arrived", "need_assistance", "activate_sos")
  }
}

private fun EscalationStateEntity.toState() = EscalationState(
  journeyId = journeyId,
  stage = stage,
  etaWallMs = etaWallMs,
  deadlineWallMs = deadlineWallMs,
  contactAcknowledged = contactAcknowledged,
  responseKey = responseKey,
  response = response,
  updatedWallMs = updatedWallMs
)

private fun EscalationState.toEntity(deadlineElapsedMs: Long?, timing: EscalationTiming) = EscalationStateEntity(
  journeyId = journeyId,
  stage = stage,
  etaWallMs = etaWallMs,
  deadlineWallMs = deadlineWallMs,
  deadlineElapsedMs = deadlineElapsedMs,
  contactAcknowledged = contactAcknowledged,
  responseKey = responseKey,
  response = response,
  updatedWallMs = updatedWallMs,
  firstAfterEtaMs = timing.firstAfterEtaMs,
  reminderAfterMs = timing.reminderAfterMs,
  finalAfterMs = timing.finalAfterMs
)
