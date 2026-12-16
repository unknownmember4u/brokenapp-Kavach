package com.kavach.core.notification

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import com.kavach.core.db.EmergencyChannelEntity
import com.kavach.core.db.EmergencyEventEntity
import com.kavach.core.db.EmergencyEventSnapshot
import com.kavach.core.db.EmergencyTimelineEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.KeystoreFieldCipher
import com.kavach.core.db.OutboxItemEntity
import com.kavach.core.db.SmsQueueEntity
import com.kavach.core.db.SosTestRecipientEntity
import com.kavach.core.db.UuidV7Generator
import com.kavach.core.location.SchedulerMode
import com.kavach.core.service.KavachCoreRuntime
import com.kavach.core.sync.SyncWorker
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.max

data class SosConfiguration(
  val holdDurationMs: Long,
  val minHoldMs: Long = SosManager.MIN_HOLD_MS,
  val maxHoldMs: Long = SosManager.MAX_HOLD_MS,
  val cancellationWindowMs: Long = SosManager.CANCELLATION_WINDOW_MS
)

data class SosPreflight(
  val locationAvailable: Boolean,
  val latitude: Double?,
  val longitude: Double?,
  val accuracyM: Double?,
  val locationAgeMs: Long?,
  val locationLabel: String,
  val smsAvailable: Boolean,
  val simState: String,
  val internetAvailable: Boolean,
  val pairedContactAvailable: Boolean,
  val testRecipientCount: Int,
  val holdDurationMs: Long,
  val cancellationWindowMs: Long,
  val warnings: List<String>
)

data class SosLocationAssessment(
  val label: String,
  val latitude: Double?,
  val longitude: Double?,
  val accuracyM: Double?,
  val ageMs: Long?,
  val locationRecordId: String?
)

/**
 * Native SOS workflow owner. All state transitions are durable in SQLite before side effects.
 * No emergency-service numbers are ever used for SMS or intents.
 */
class SosManager(
  private val context: Context,
  private val dao: KavachDatabaseDao,
  private val cipher: KeystoreFieldCipher = KeystoreFieldCipher(),
  private val nowWallMs: () -> Long = { System.currentTimeMillis() },
  private val nowElapsedMs: () -> Long = { SystemClock.elapsedRealtime() }
) {
  fun getConfiguration(): SosConfiguration {
    val configured = dao.getConfigValue(CONFIG_HOLD_DURATION_MS)?.toLongOrNull()
    return SosConfiguration(holdDurationMs = normalizeHoldDurationMs(configured))
  }

  fun setHoldDurationMs(requestedMs: Long, elapsedMs: Long = nowElapsedMs()): SosConfiguration {
    val normalized = normalizeHoldDurationMs(requestedMs)
    dao.setConfigValue(CONFIG_HOLD_DURATION_MS, normalized.toString(), elapsedMs)
    return SosConfiguration(holdDurationMs = normalized)
  }

  fun getPreflight(): SosPreflight {
    val nowWall = nowWallMs()
    val sms = SmsPlatform.status(context)
    val location = assessLatestLocation(dao.getLatestLocationRecord(), nowWall)
    val connectivity = isInternetAvailable(context)
    val testRecipientCount = dao.listSosTestRecipients().count { it.enabled }
    val pairedContactAvailable = dao.hasActiveTrustedContact()
    val warnings = mutableListOf<String>()

    if (location.label == "unavailable") warnings.add("LOCATION_UNAVAILABLE")
    if (location.label == "last_known") warnings.add("LOCATION_LAST_KNOWN")
    if (!sms.smsCapable) warnings.add("SMS_NOT_SUPPORTED")
    if (sms.simState != "ready") warnings.add("SIM_NOT_READY")
    if (!sms.smsPermissionGranted) warnings.add("SMS_PERMISSION_REQUIRED")
    if (sms.selectionRequired) warnings.add("SIM_SELECTION_REQUIRED")
    if (!connectivity) warnings.add("INTERNET_UNAVAILABLE")
    if (!pairedContactAvailable) warnings.add("TRUSTED_CONTACT_NOT_CONFIGURED")
    if (testRecipientCount == 0) warnings.add("NO_SOS_TEST_RECIPIENTS")

    val config = getConfiguration()
    val smsAvailable = sms.smsCapable && sms.simState == "ready" && sms.smsPermissionGranted && !sms.selectionRequired
    return SosPreflight(
      locationAvailable = location.label != "unavailable",
      latitude = location.latitude,
      longitude = location.longitude,
      accuracyM = location.accuracyM,
      locationAgeMs = location.ageMs,
      locationLabel = location.label,
      smsAvailable = smsAvailable,
      simState = sms.simState,
      internetAvailable = connectivity,
      pairedContactAvailable = pairedContactAvailable,
      testRecipientCount = testRecipientCount,
      holdDurationMs = config.holdDurationMs,
      cancellationWindowMs = config.cancellationWindowMs,
      warnings = warnings
    )
  }

  fun activate(testMode: Boolean): EmergencyEventSnapshot {
    val wall = nowWallMs()
    val elapsed = nowElapsedMs()
    val active = dao.getActiveEmergency()
    if (active != null && active.event.status in setOf("active", "acknowledged")) {
      return active
    }

    val eventId = UuidV7Generator.generate(wall)
    val location = assessLatestLocation(dao.getLatestLocationRecord(), wall)
    val smsStatus = SmsPlatform.status(context)
    val recipients = selectSmsRecipients(testMode, dao, cipher)
    val payloadJson = buildSosPayload(
      testMode = testMode,
      nowWallMs = wall,
      location = location,
      smsSimState = smsStatus.simState,
      recipientCount = recipients.size,
      cancellationWindowMs = CANCELLATION_WINDOW_MS,
      boundedLocationWindowMs = BOUNDED_LOCATION_WINDOW_MS
    )

    val event = EmergencyEventEntity(
      id = eventId,
      eventType = if (testMode) "sos_test" else "sos",
      journeyId = dao.getActiveJourney()?.id,
      locationRecordId = location.locationRecordId,
      status = "active",
      activatedElapsedMs = elapsed,
      activatedWallMs = wall,
      resolvedWallMs = null,
      payloadJson = payloadJson,
      synced = false,
      testMode = testMode,
      version = 1,
      cancelDeadlineWallMs = wall + CANCELLATION_WINDOW_MS,
      acknowledgedWallMs = null,
      cancelledWallMs = null,
      lastUpdatedWallMs = wall
    )

    val channels = buildInitialChannels(eventId, recipients, smsStatus, wall)
    val timeline = EmergencyTimelineEntity(
      id = UuidV7Generator.generate(wall),
      emergencyEventId = eventId,
      eventType = if (testMode) "test_sos_activated" else "sos_activated",
      status = "active",
      createdWallMs = wall,
      detailJson = JSONObject()
        .put("testMode", testMode)
        .put("smsRecipientCount", recipients.size)
        .put("locationLabel", location.label)
        .toString()
    )

    val smsItems = recipients.map { recipient ->
      val body = buildSosSmsBody(testMode = testMode, nowWallMs = wall, location = location, eventId = eventId)
      val estimate = SmsSegmentCounter.estimate(body)
      SmsQueueEntity(
        id = UuidV7Generator.generate(wall),
        eventId = eventId,
        dedupeKey = "sos:$eventId:${recipient.key}",
        messageType = if (testMode) "sos_test" else "sos",
        recipientEncrypted = recipient.encryptedPhone,
        bodyEncrypted = cipher.encrypt(body),
        subscriptionId = dao.getConfigValue(EscalationManager.CONFIG_SMS_SUBSCRIPTION_ID)?.toIntOrNull(),
        status = "queued",
        attempts = 0,
        maxAttempts = 3,
        nextAttemptWallMs = wall,
        createdWallMs = wall,
        expiresWallMs = wall + SMS_RETENTION_MS,
        segmentCount = estimate.segments
      )
    }

    val outbox = listOf(
      makeEmergencyOutboxItem(
        eventId = eventId,
        type = if (testMode) "emergency.sos_test" else "emergency.sos",
        payload = buildEmergencyOutboxPayload(event, location),
        nowElapsedMs = elapsed,
        nowWallMs = wall
      )
    )

    val created = dao.persistEmergencyActivation(event, channels, timeline, smsItems, outbox)
    if (!created) {
      return dao.getActiveEmergency() ?: dao.getEmergencySnapshot(eventId)
        ?: throw IllegalStateException("SOS activation failed to persist and no active emergency exists")
    }

    applyPostActivationSideEffects(smsItems, testMode)
    return dao.getEmergencySnapshot(eventId)
      ?: throw IllegalStateException("SOS activation persisted but snapshot could not be loaded")
  }

  fun getActiveEmergency(): EmergencyEventSnapshot? = dao.getActiveEmergency()

  fun getEmergencyHistory(limit: Int = 50): List<EmergencyEventSnapshot> = dao.listEmergencyHistory(limit)

  fun cancel(id: String): EmergencyEventSnapshot? {
    val nowWall = nowWallMs()
    val nowElapsed = nowElapsedMs()
    val existing = dao.getEmergencySnapshot(id) ?: return null
    if (existing.event.status in TERMINAL_STATUSES) return existing

    val timeline = EmergencyTimelineEntity(
      id = UuidV7Generator.generate(nowWall),
      emergencyEventId = id,
      eventType = "sos_cancelled",
      status = "cancelled",
      createdWallMs = nowWall,
      detailJson = JSONObject().put("actor", "primary_device").toString()
    )
    val followUpSms = buildFollowUpSms(existing, "cancelled", nowWall)
    val outbox = listOf(
      makeEmergencyOutboxItem(
        eventId = id,
        type = "emergency.cancelled",
        payload = buildEmergencyLifecyclePayload(id, "cancelled", existing.event.testMode, nowWall),
        nowElapsedMs = nowElapsed,
        nowWallMs = nowWall
      )
    )
    val changed = dao.transitionEmergency(
      emergencyId = id,
      requestedStatus = "cancelled",
      actor = "primary_device",
      detailJson = timeline.detailJson,
      nowWallMs = nowWall,
      timeline = timeline,
      smsItems = if (changedForCancel(existing)) followUpSms else emptyList(),
      outboxItems = if (changedForCancel(existing)) outbox else emptyList()
    )
    // We must only enqueue side effects when transition changed. Re-check by reading state.
    val after = dao.getEmergencySnapshot(id) ?: existing
    if (changed) {
      followUpSms.forEach { SmsQueueWorker.enqueue(context, it.id) }
      if (KavachCoreRuntime.getInstance(context).tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(context)
      }
      onEmergencyBecameInactive()
      emitState()
    }
    return after
  }

  fun resolve(id: String): EmergencyEventSnapshot? {
    val nowWall = nowWallMs()
    val nowElapsed = nowElapsedMs()
    val existing = dao.getEmergencySnapshot(id) ?: return null
    if (existing.event.status in TERMINAL_STATUSES) return existing

    val timeline = EmergencyTimelineEntity(
      id = UuidV7Generator.generate(nowWall),
      emergencyEventId = id,
      eventType = "sos_resolved",
      status = "resolved",
      createdWallMs = nowWall,
      detailJson = JSONObject().put("actor", "primary_device").toString()
    )
    val followUpSms = buildFollowUpSms(existing, "resolved", nowWall)
    val outbox = listOf(
      makeEmergencyOutboxItem(
        eventId = id,
        type = "emergency.resolved",
        payload = buildEmergencyLifecyclePayload(id, "resolved", existing.event.testMode, nowWall),
        nowElapsedMs = nowElapsed,
        nowWallMs = nowWall
      )
    )
    val changed = dao.transitionEmergency(
      emergencyId = id,
      requestedStatus = "resolved",
      actor = "primary_device",
      detailJson = timeline.detailJson,
      nowWallMs = nowWall,
      timeline = timeline,
      smsItems = followUpSms,
      outboxItems = outbox
    )
    val after = dao.getEmergencySnapshot(id) ?: existing
    if (changed) {
      followUpSms.forEach { SmsQueueWorker.enqueue(context, it.id) }
      if (KavachCoreRuntime.getInstance(context).tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(context)
      }
      onEmergencyBecameInactive()
      emitState()
    }
    return after
  }

  fun acknowledge(id: String): EmergencyEventSnapshot? {
    val nowWall = nowWallMs()
    val existing = dao.getEmergencySnapshot(id) ?: return null
    if (existing.event.status in TERMINAL_STATUSES) return existing
    if (existing.event.status == "acknowledged") return existing

    val timeline = EmergencyTimelineEntity(
      id = UuidV7Generator.generate(nowWall),
      emergencyEventId = id,
      eventType = "sos_acknowledged",
      status = "acknowledged",
      createdWallMs = nowWall,
      detailJson = JSONObject().put("actor", "primary_device").toString()
    )
    val changed = dao.transitionEmergency(
      emergencyId = id,
      requestedStatus = "acknowledged",
      actor = "primary_device",
      detailJson = timeline.detailJson,
      nowWallMs = nowWall,
      timeline = timeline,
      smsItems = emptyList(),
      outboxItems = emptyList()
    )
    val after = dao.getEmergencySnapshot(id) ?: existing
    if (changed) emitState()
    return after
  }

  fun saveSosTestRecipient(phoneNumber: String): List<SosTestRecipientEntity> {
    val normalized = normalizePhoneNumber(phoneNumber)
    require(normalized.isNotBlank()) { "Phone number is required" }
    val nowWall = nowWallMs()
    val existing = dao.listSosTestRecipients()
    val already = existing.firstOrNull {
      runCatching { cipher.decrypt(it.phoneNumberEncrypted) }.getOrNull() == normalized
    }
    val id = already?.id ?: UuidV7Generator.generate(nowWall)
    dao.saveSosTestRecipient(id, cipher.encrypt(normalized), nowWall)
    return dao.listSosTestRecipients()
  }

  fun removeSosTestRecipient(id: String): List<SosTestRecipientEntity> {
    dao.removeSosTestRecipient(id)
    return dao.listSosTestRecipients()
  }

  fun listSosTestRecipients(): List<SosTestRecipientEntity> = dao.listSosTestRecipients()

  fun recoverIfNeeded(triggerSource: String, nowWall: Long = nowWallMs(), nowElapsed: Long = nowElapsedMs()) {
    val active = dao.getActiveEmergency() ?: return
    val event = active.event
    if (event.status !in setOf("active", "acknowledged")) return
    val activatedWall = event.activatedWallMs
    val deadline = activatedWall + BOUNDED_LOCATION_WINDOW_MS
    if (nowWall > deadline) {
      // Bounded window expired; do not restart SOS location mode, but keep record/notification recoverable.
      postOrUpdateNotification(active, expired = true)
      emitState()
      return
    }
    KavachCoreRuntime.getInstance(context).scheduler.evaluate(
      com.kavach.core.location.SchedulerInput(
        speedMps = null,
        qualityState = com.kavach.core.location.LocationQualityState.UNAVAILABLE,
        batteryPercent = 100,
        isCharging = false,
        isSosActive = true,
        significantMotionDetected = false,
        elapsedRealtimeMs = nowElapsed
      )
    )
    // Ensure foreground service is running if sharing was active; otherwise only restore notification/state.
    postOrUpdateNotification(active, expired = false)
    emitState()
  }

  private fun changedForCancel(existing: EmergencyEventSnapshot): Boolean {
    return EmergencyStateMachine.canTransition(existing.event.status, "cancelled")
  }

  private fun applyPostActivationSideEffects(smsItems: List<SmsQueueEntity>, testMode: Boolean) {
    val runtime = KavachCoreRuntime.getInstance(context)
    // Force SOS scheduler mode (bounded by recovery deadline; do not start unbounded loop).
    runtime.scheduler.evaluate(
      com.kavach.core.location.SchedulerInput(
        speedMps = null,
        qualityState = com.kavach.core.location.LocationQualityState.UNAVAILABLE,
        batteryPercent = 100,
        isCharging = false,
        isSosActive = true,
        significantMotionDetected = false,
        elapsedRealtimeMs = nowElapsedMs()
      )
    )
    postOrUpdateNotification(dao.getActiveEmergency() ?: return, expired = false)
    smsItems.forEach { SmsQueueWorker.enqueue(context, it.id) }
    if (runtime.tokenStore.getSession() != null) {
      SyncWorker.enqueueImmediateSync(context)
    }
    emitState()
  }

  private fun onEmergencyBecameInactive() {
    val runtime = KavachCoreRuntime.getInstance(context)
    cancelNotification()
    // Scheduler will naturally fall back on next heartbeat/evaluation; mark no SOS active now.
    runtime.scheduler.evaluate(
      com.kavach.core.location.SchedulerInput(
        speedMps = null,
        qualityState = com.kavach.core.location.LocationQualityState.UNAVAILABLE,
        batteryPercent = 100,
        isCharging = false,
        isSosActive = false,
        significantMotionDetected = false,
        elapsedRealtimeMs = nowElapsedMs()
      )
    )
  }

  private fun emitState() {
    runCatching { KavachCoreRuntime.getInstance(context).emitIfAllowed(force = true) }
  }

  private fun postOrUpdateNotification(snapshot: EmergencyEventSnapshot, expired: Boolean) {
    val notifications = SafetyNotifications(context)
    notifications.ensureChannels()
    if (!notifications.notificationPermissionGranted()) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val title = if (snapshot.event.testMode) "KAVACH Test SOS active" else "KAVACH SOS active"
    val text = when {
      expired -> "SOS record is active. Location boost window ended; you can still resolve or cancel."
      snapshot.event.testMode -> "Test drill recorded. No emergency services were contacted."
      else -> "Emergency event recorded. Use Cancel if safe, Resolve when handled."
    }
    val openIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(Intent.ACTION_MAIN).setPackage(context.packageName)
    val openPending = PendingIntent.getActivity(
      context, snapshot.event.id.hashCode(), openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or pendingIntentImmutableFlags()
    )
    val cancelPending = actionPendingIntent(snapshot.event.id, ACTION_CANCEL_SOS)
    val resolvePending = actionPendingIntent(snapshot.event.id, ACTION_RESOLVE_SOS)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(context, SafetyNotifications.CHANNEL_SAFETY)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_dialog_alert)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(Notification.BigTextStyle().bigText(text))
      .setContentIntent(openPending)
      .setOngoing(snapshot.event.status == "active" || snapshot.event.status == "acknowledged")
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_ALARM)
      .addAction(Notification.Action.Builder(null, "Cancel", cancelPending).build())
      .addAction(Notification.Action.Builder(null, "Resolve", resolvePending).build())
      .build()
    try {
      manager.notify(SOS_NOTIFICATION_ID, notification)
    } catch (_: SecurityException) {
      // Permission blocked; state remains durable in SQLite.
    }
  }

  private fun cancelNotification() {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    manager.cancel(SOS_NOTIFICATION_ID)
  }

  private fun actionPendingIntent(eventId: String, action: String): PendingIntent {
    val intent = Intent(context, SosActionReceiver::class.java).apply {
      this.action = action
      putExtra(EXTRA_EMERGENCY_ID, eventId)
    }
    return PendingIntent.getBroadcast(
      context,
      "$action:$eventId".hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or pendingIntentImmutableFlags()
    )
  }

  private fun buildFollowUpSms(existing: EmergencyEventSnapshot, status: String, nowWall: Long): List<SmsQueueEntity> {
    val event = existing.event
    val recipients = selectSmsRecipients(event.testMode, dao, cipher)
    if (recipients.isEmpty()) return emptyList()
    val location = assessLatestLocation(dao.getLatestLocationRecord(), nowWall)
    val body = buildSosFollowUpBody(event.testMode, status, nowWall, location, event.id)
    return recipients.map { recipient ->
      val estimate = SmsSegmentCounter.estimate(body)
      SmsQueueEntity(
        id = UuidV7Generator.generate(nowWall),
        eventId = event.id,
        dedupeKey = "sos:$status:${event.id}:${recipient.key}",
        messageType = if (event.testMode) "sos_test_$status" else "sos_$status",
        recipientEncrypted = recipient.encryptedPhone,
        bodyEncrypted = cipher.encrypt(body),
        subscriptionId = dao.getConfigValue(EscalationManager.CONFIG_SMS_SUBSCRIPTION_ID)?.toIntOrNull(),
        status = "queued",
        attempts = 0,
        maxAttempts = 3,
        nextAttemptWallMs = nowWall,
        createdWallMs = nowWall,
        expiresWallMs = nowWall + SMS_RETENTION_MS,
        segmentCount = estimate.segments
      )
    }
  }

  companion object {
    const val MIN_HOLD_MS = 1000L
    const val MAX_HOLD_MS = 3000L
    const val DEFAULT_HOLD_MS = 2000L
    const val CANCELLATION_WINDOW_MS = 5000L
    const val BOUNDED_LOCATION_WINDOW_MS = 15L * 60L * 1000L
    const val SMS_RETENTION_MS = 7L * 24L * 60L * 60L * 1000L
    const val CURRENT_LOCATION_MAX_AGE_MS = 60_000L
    const val CURRENT_LOCATION_MAX_ACCURACY_M = 100.0
    const val CONFIG_HOLD_DURATION_MS = "sos_hold_duration_ms"
    const val ACTION_CANCEL_SOS = "com.kavach.core.action.SOS_CANCEL"
    const val ACTION_RESOLVE_SOS = "com.kavach.core.action.SOS_RESOLVE"
    const val EXTRA_EMERGENCY_ID = "emergency_event_id"
    private const val SOS_NOTIFICATION_ID = 4301

    fun normalizeHoldDurationMs(value: Long?): Long {
      val raw = value ?: DEFAULT_HOLD_MS
      return raw.coerceIn(MIN_HOLD_MS, MAX_HOLD_MS)
    }

    fun normalizePhoneNumber(input: String): String = input.trim().replace(" ", "").replace("-", "")

    fun assessLatestLocation(
      record: com.kavach.core.db.LocationRecordEntity?,
      nowWallMs: Long
    ): SosLocationAssessment {
      if (record == null) {
        return SosLocationAssessment("unavailable", null, null, null, null, null)
      }
      val ageMs = max(0L, nowWallMs - record.wallClockMs)
      val isCurrent = ageMs <= CURRENT_LOCATION_MAX_AGE_MS && record.accuracy <= CURRENT_LOCATION_MAX_ACCURACY_M
      return SosLocationAssessment(
        label = if (isCurrent) "current" else "last_known",
        latitude = record.latitude,
        longitude = record.longitude,
        accuracyM = record.accuracy,
        ageMs = ageMs,
        locationRecordId = record.id
      )
    }

    fun buildSosPayload(
      testMode: Boolean,
      nowWallMs: Long,
      location: SosLocationAssessment,
      smsSimState: String,
      recipientCount: Int,
      cancellationWindowMs: Long,
      boundedLocationWindowMs: Long
    ): String {
      val json = JSONObject()
        .put("testMode", testMode)
        .put("label", if (testMode) TEST_SOS_LABEL else REAL_SOS_LABEL)
        .put("activatedWallMs", nowWallMs)
        .put("cancellationWindowMs", cancellationWindowMs)
        .put("boundedLocationWindowMs", boundedLocationWindowMs)
        .put("smsSimState", smsSimState)
        .put("smsRecipientCount", recipientCount)
        .put("locationLabel", location.label)
      if (location.latitude != null && location.longitude != null) {
        json.put("latitude", location.latitude)
        json.put("longitude", location.longitude)
      }
      if (location.accuracyM != null) json.put("accuracyM", location.accuracyM)
      if (location.ageMs != null) json.put("locationAgeMs", location.ageMs)
      if (location.locationRecordId != null) json.put("locationRecordId", location.locationRecordId)
      return json.toString()
    }

    fun selectSmsRecipients(
      testMode: Boolean,
      dao: KavachDatabaseDao,
      cipher: KeystoreFieldCipher
    ): List<SosSmsRecipient> {
      if (testMode) {
        return dao.listSosTestRecipients().filter { it.enabled }.mapNotNull { recipient ->
          val number = runCatching { cipher.decrypt(recipient.phoneNumberEncrypted) }.getOrNull()
          val normalized = number?.let(::normalizePhoneNumber)
          if (normalized.isNullOrBlank()) null else SosSmsRecipient(
            key = "test:${recipient.id}",
            label = "test_recipient",
            encryptedPhone = recipient.phoneNumberEncrypted
          )
        }
      }
      val trusted = dao.getEncryptedTrustedContactPhone() ?: return emptyList()
      val number = runCatching { cipher.decrypt(trusted) }.getOrNull()?.let(::normalizePhoneNumber)
      if (number.isNullOrBlank()) return emptyList()
      return listOf(SosSmsRecipient(key = "trusted", label = "trusted_contact", encryptedPhone = trusted))
    }

    fun buildSosSmsBody(
      testMode: Boolean,
      nowWallMs: Long,
      location: SosLocationAssessment,
      eventId: String
    ): String {
      val prefix = if (testMode) TEST_SOS_LABEL else REAL_SOS_LABEL
      val locationText = formatLocation(location)
      return "$prefix\nEvent: ${eventId.take(8)}\nTime: $nowWallMs\nLocation: $locationText\nOpen KAVACH for details."
    }

    fun buildSosFollowUpBody(
      testMode: Boolean,
      status: String,
      nowWallMs: Long,
      location: SosLocationAssessment,
      eventId: String
    ): String {
      val prefix = if (testMode) TEST_SOS_LABEL else REAL_SOS_LABEL
      val verb = if (status == "cancelled") "CANCELLED" else "RESOLVED"
      val locationText = formatLocation(location)
      return "$prefix\nStatus: $verb\nEvent: ${eventId.take(8)}\nTime: $nowWallMs\nLocation: $locationText"
    }

    private fun formatLocation(location: SosLocationAssessment): String {
      val lat = location.latitude
      val lng = location.longitude
      if (lat == null || lng == null) return "unavailable"
      val coords = String.format(Locale.US, "%.5f,%.5f", lat, lng)
      val age = location.ageMs?.let { "${it / 1000}s old" } ?: "age unknown"
      val accuracy = location.accuracyM?.let { "±${it.toInt()}m" } ?: "accuracy unknown"
      return "$coords ($accuracy, ${location.label}, $age)"
    }

    private fun buildInitialChannels(
      eventId: String,
      recipients: List<SosSmsRecipient>,
      smsStatus: SmsPlatformStatus,
      nowWallMs: Long
    ): List<EmergencyChannelEntity> {
      val channels = mutableListOf<EmergencyChannelEntity>()
      val smsStatusValue = when {
        recipients.isEmpty() -> "not_configured"
        !smsStatus.smsCapable -> "unsupported"
        smsStatus.simState != "ready" -> "sim_unavailable"
        !smsStatus.smsPermissionGranted -> "permission_required"
        smsStatus.selectionRequired -> "sim_selection_required"
        else -> "queued"
      }
      if (recipients.isEmpty()) {
        channels.add(
          EmergencyChannelEntity(
            emergencyEventId = eventId,
            channel = "sms",
            recipientLabel = "none",
            status = smsStatusValue,
            attempts = 0,
            updatedWallMs = nowWallMs,
            failureReason = if (smsStatusValue == "not_configured") "no_recipient" else smsStatusValue
          )
        )
      } else {
        recipients.forEach { recipient ->
          channels.add(
            EmergencyChannelEntity(
              emergencyEventId = eventId,
              channel = "sms",
              recipientLabel = recipient.label,
              status = smsStatusValue,
              attempts = 0,
              updatedWallMs = nowWallMs,
              failureReason = if (smsStatusValue == "queued") null else smsStatusValue
            )
          )
        }
      }
      channels.add(
        EmergencyChannelEntity(
          emergencyEventId = eventId,
          channel = "backend",
          recipientLabel = "kavach_backend",
          status = "queued",
          attempts = 0,
          updatedWallMs = nowWallMs,
          failureReason = null
        )
      )
      return channels
    }

    private fun buildEmergencyOutboxPayload(event: EmergencyEventEntity, location: SosLocationAssessment): String {
      val body = JSONObject(event.payloadJson)
        .put("eventId", event.id)
        .put("eventType", event.eventType)
        .put("status", event.status)
        .put("activatedWallMs", event.activatedWallMs)
        .put("cancelDeadlineWallMs", event.cancelDeadlineWallMs)
        .put("testMode", event.testMode)
      if (event.journeyId != null) body.put("journeyId", event.journeyId)
      if (location.locationRecordId != null) body.put("locationRecordId", location.locationRecordId)
      return JSONObject().apply {
        put("method", "POST")
        put("path", "/api/v1/emergency-events")
        put("body", body)
      }.toString()
    }

    private fun buildEmergencyLifecyclePayload(id: String, status: String, testMode: Boolean, nowWallMs: Long): String {
      val body = JSONObject()
        .put("eventId", id)
        .put("status", status)
        .put("testMode", testMode)
        .put("updatedWallMs", nowWallMs)
      return JSONObject().apply {
        put("method", "PATCH")
        put("path", "/api/v1/emergency-events/$id")
        put("body", body)
      }.toString()
    }

    private fun makeEmergencyOutboxItem(
      eventId: String,
      type: String,
      payload: String,
      nowElapsedMs: Long,
      nowWallMs: Long
    ): OutboxItemEntity {
      return OutboxItemEntity(
        id = "$type:$eventId:$nowWallMs",
        type = type,
        priority = 1000,
        payload = payload,
        status = "pending",
        retryCount = 0,
        nextAttemptAtElapsedMs = nowElapsedMs,
        createdAtWallMs = nowWallMs,
        expiresAtWallMs = Long.MAX_VALUE,
        nextAttemptAtWallMs = nowWallMs,
        lastError = null
      )
    }

    private fun isInternetAvailable(context: Context): Boolean {
      val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return false
      val network = cm.activeNetwork ?: return false
      val caps = cm.getNetworkCapabilities(network) ?: return false
      return caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun pendingIntentImmutableFlags(): Int {
      return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    }

    const val TEST_SOS_LABEL = "TEST SOS — DRILL — NOT AN EMERGENCY"
    const val REAL_SOS_LABEL = "KAVACH SOS"
    private val TERMINAL_STATUSES = setOf("cancelled", "resolved")
  }
}

data class SosSmsRecipient(
  val key: String,
  val label: String,
  val encryptedPhone: String
)

class SosActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val eventId = intent.getStringExtra(SosManager.EXTRA_EMERGENCY_ID) ?: return
    val runtime = KavachCoreRuntime.getInstance(context.applicationContext)
    when (action) {
      SosManager.ACTION_CANCEL_SOS -> runtime.sosManager.cancel(eventId)
      SosManager.ACTION_RESOLVE_SOS -> runtime.sosManager.resolve(eventId)
    }
  }
}
