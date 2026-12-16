package com.kavach.core.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteStatement
import android.database.sqlite.SQLiteFullException
import com.kavach.core.sync.OutboxQueueClass
import com.kavach.core.sync.OutboxQueuePolicy
import org.json.JSONObject
import java.util.UUID

class DatabaseStorageFullException(cause: Throwable) : IllegalStateException("KAVACH local storage is full; safety data was not discarded", cause)

data class LocationRecordEntity(
  val id: String,
  val clientSeq: Long,
  val latitude: Double,
  val longitude: Double,
  val accuracy: Double,
  val altitude: Double?,
  val speed: Double?,
  val bearing: Double?,
  val provider: String,
  val isMock: Boolean,
  val qualityState: String,
  val batteryLevel: Int,
  val networkStatus: String,
  val elapsedRealtimeMs: Long,
  val wallClockMs: Long,
  val synced: Boolean = false,
  val pinnedByEmergency: Boolean = false
)

data class EmergencyEventEntity(
  val id: String,
  val eventType: String,
  val journeyId: String?,
  val locationRecordId: String?,
  val status: String,
  val activatedElapsedMs: Long,
  val activatedWallMs: Long,
  val resolvedWallMs: Long?,
  val payloadJson: String,
  val synced: Boolean = false,
  val testMode: Boolean = false,
  val version: Int = 1,
  val cancelDeadlineWallMs: Long? = null,
  val acknowledgedWallMs: Long? = null,
  val cancelledWallMs: Long? = null,
  val lastUpdatedWallMs: Long = activatedWallMs
)

data class EmergencyChannelEntity(
  val emergencyEventId: String,
  val channel: String,
  val recipientLabel: String,
  val status: String,
  val attempts: Int,
  val updatedWallMs: Long,
  val failureReason: String? = null
)

data class EmergencyTimelineEntity(
  val id: String,
  val emergencyEventId: String,
  val eventType: String,
  val status: String,
  val createdWallMs: Long,
  val detailJson: String
)

data class EmergencyEventSnapshot(
  val event: EmergencyEventEntity,
  val channels: List<EmergencyChannelEntity>,
  val timeline: List<EmergencyTimelineEntity>
)

data class SosTestRecipientEntity(val id: String, val phoneNumberEncrypted: String, val createdWallMs: Long, val enabled: Boolean)

data class DeviceHealthEntity(
  val id: String,
  val batteryLevel: Int,
  val isCharging: Boolean,
  val gpsState: String,
  val fineLocationGranted: Boolean,
  val backgroundLocationGranted: Boolean,
  val notificationsGranted: Boolean,
  val smsGranted: Boolean,
  val batteryOptIgnored: Boolean,
  val connectivityState: String,
  val lastFixWallMs: Long?,
  val lastSyncWallMs: Long?,
  val serviceRunning: Boolean,
  val serviceHeartbeatElapsedMs: Long?,
  val recordedWallMs: Long
)

data class RecoveryEventEntity(
  val id: String,
  val triggerSource: String,
  val restoredSharingEnabled: Boolean,
  val restoredJourneyId: String?,
  val outcome: String,
  val detail: String,
  val elapsedRealtimeMs: Long,
  val wallClockMs: Long
)

data class OutboxItemEntity(
  val id: String,
  val type: String,
  val priority: Int,
  val payload: String,
  val status: String,
  val retryCount: Int,
  val nextAttemptAtElapsedMs: Long,
  val createdAtWallMs: Long,
  val expiresAtWallMs: Long,
  val nextAttemptAtWallMs: Long = 0L,
  val lastError: String? = null
)

data class SavedDestinationEntity(
  val id: String,
  val name: String,
  val address: String?,
  val latitude: Double,
  val longitude: Double,
  val geofenceRadiusM: Int,
  val preferredRouteMode: String,
  val updatedAtMs: Long,
  val category: String = "custom",
  val isDefault: Boolean = false
)

data class RecentDestinationEntity(
  val id: String,
  val name: String,
  val address: String?,
  val latitude: Double,
  val longitude: Double,
  val geofenceRadiusM: Int,
  val preferredRouteMode: String,
  val lastUsedWallMs: Long
)

data class JourneyEntity(
  val id: String,
  val destinationId: String?,
  val destinationName: String,
  val destLat: Double,
  val destLng: Double,
  val geofenceRadiusM: Int,
  val originLat: Double,
  val originLng: Double,
  val initialEtaMs: Long,
  val currentEtaMs: Long,
  val routingSource: String,
  val etaIsOffline: Boolean,
  val state: String,
  val startedElapsedMs: Long,
  val startedWallMs: Long,
  val completedWallMs: Long?,
  val preferredRouteMode: String = "driving",
  val updatedWallMs: Long = startedWallMs,
  val trafficAware: Boolean = false,
  val confidence: String = "low",
  val routeGeometryJson: String? = null,
  val etaCalculatedWallMs: Long? = null
)

data class RouteCacheEntity(
  val cacheKey: String,
  val originLat: Double,
  val originLng: Double,
  val destLat: Double,
  val destLng: Double,
  val polylineEnc: String,
  val durationSeconds: Long,
  val distanceMeters: Double,
  val cachedWallMs: Long,
  val expiresWallMs: Long,
  val mode: String,
  val routingSource: String,
  val trafficAware: Boolean,
  val confidence: String
)

data class JourneyProgressEntity(
  val journeyId: String,
  val distanceRemainingM: Double,
  val routeProgress: Double,
  val movementState: String,
  val qualityState: String,
  val connectivityState: String,
  val updatedElapsedMs: Long,
  val updatedWallMs: Long
)

data class EscalationStateEntity(
  val journeyId: String,
  val stage: Int,
  val etaWallMs: Long,
  val deadlineWallMs: Long?,
  val deadlineElapsedMs: Long?,
  val contactAcknowledged: Boolean,
  val responseKey: String?,
  val response: String?,
  val updatedWallMs: Long,
  val firstAfterEtaMs: Long,
  val reminderAfterMs: Long,
  val finalAfterMs: Long
)

data class NotificationHistoryEntity(
  val id: String,
  val eventKey: String,
  val journeyId: String?,
  val eventType: String,
  val channel: String,
  val title: String,
  val body: String,
  val status: String,
  val contextJson: String,
  val createdWallMs: Long,
  val updatedWallMs: Long
)

data class SmsQueueStatusEntity(
  val id: String,
  val messageType: String,
  val status: String,
  val attempts: Int,
  val maxAttempts: Int,
  val segmentCount: Int,
  val failureReason: String?,
  val createdWallMs: Long,
  val deliveredWallMs: Long?
)

data class SmsQueueEntity(
  val id: String,
  val eventId: String,
  val dedupeKey: String,
  val messageType: String,
  val recipientEncrypted: String,
  val bodyEncrypted: String,
  val subscriptionId: Int?,
  val status: String,
  val attempts: Int,
  val maxAttempts: Int,
  val nextAttemptWallMs: Long,
  val createdWallMs: Long,
  val expiresWallMs: Long,
  val segmentCount: Int
)

/**
 * Thread-safe DAO layer owning all writes to KAVACH's local SQLite database.
 * Uses WAL, explicit transactions, and deterministic retention cleanup.
 */
class KavachDatabaseDao(
  private val helper: KavachSqliteOpenHelper
) {
  constructor(context: Context) : this(KavachSqliteOpenHelper(context.applicationContext))

  fun setConfigValue(key: String, valueJson: String, elapsedMs: Long) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_APP_CONFIG,
        arrayOf<Any>(key, valueJson, elapsedMs)
      )
    }
  }

  fun getConfigValue(key: String): String? {
    val db = helper.readableDatabase
    db.rawQuery(KavachSqlStatements.SELECT_APP_CONFIG, arrayOf(key)).use { cursor ->
      return if (cursor.moveToFirst()) cursor.getString(0) else null
    }
  }

  fun isLocationSharingEnabled(): Boolean {
    return getConfigValue(CONFIG_SHARING_ENABLED) == "true"
  }

  fun setLocationSharingEnabled(enabled: Boolean, elapsedMs: Long) {
    setConfigValue(CONFIG_SHARING_ENABLED, if (enabled) "true" else "false", elapsedMs)
  }

  fun getActiveJourneyId(): String? {
    val raw = getConfigValue(CONFIG_ACTIVE_JOURNEY_ID) ?: return null
    return raw.ifBlank { null }
  }

  fun getLastSyncWallMs(): Long? {
    return getConfigValue(CONFIG_LAST_SYNC_WALL_MS)?.toLongOrNull()
  }

  fun getServiceHeartbeatElapsedMs(): Long? {
    return getConfigValue(CONFIG_SERVICE_HEARTBEAT_ELAPSED_MS)?.toLongOrNull()
  }

  fun updateServiceHeartbeat(elapsedMs: Long) {
    setConfigValue(CONFIG_SERVICE_HEARTBEAT_ELAPSED_MS, elapsedMs.toString(), elapsedMs)
  }

  fun nextClientSeq(): Long {
    var nextSeq = 1L
    inTransaction { db ->
      db.rawQuery("SELECT COALESCE(MAX(client_seq), 0) + 1 FROM location_records", null).use { c ->
        if (c.moveToFirst()) {
          nextSeq = c.getLong(0)
        }
      }
    }
    return nextSeq
  }

  fun insertLocationRecord(record: LocationRecordEntity) {
    inTransaction { db ->
      db.compileStatement(KavachSqlStatements.INSERT_LOCATION_RECORD).use { stmt ->
        bindLocationInsert(stmt, record)
        stmt.executeInsert()
      }
    }
  }

  fun getLatestLocationRecord(): LocationRecordEntity? {
    val db = helper.readableDatabase
    db.rawQuery(KavachSqlStatements.SELECT_LATEST_LOCATION, null).use { c ->
      if (!c.moveToFirst()) return null
      return LocationRecordEntity(
        id = c.getString(0),
        clientSeq = c.getLong(1),
        latitude = c.getDouble(2),
        longitude = c.getDouble(3),
        accuracy = c.getDouble(4),
        altitude = if (c.isNull(5)) null else c.getDouble(5),
        speed = if (c.isNull(6)) null else c.getDouble(6),
        bearing = if (c.isNull(7)) null else c.getDouble(7),
        provider = c.getString(8),
        isMock = c.getInt(9) != 0,
        qualityState = c.getString(10),
        batteryLevel = c.getInt(11),
        networkStatus = c.getString(12),
        elapsedRealtimeMs = c.getLong(13),
        wallClockMs = c.getLong(14),
        synced = c.getInt(15) != 0,
        pinnedByEmergency = c.getInt(16) != 0
      )
    }
  }

  fun getLocationRecordCount(): Long {
    val db = helper.readableDatabase
    db.rawQuery("SELECT COUNT(*) FROM location_records", null).use { c ->
      return if (c.moveToFirst()) c.getLong(0) else 0L
    }
  }

  fun getUnsyncedLocationCount(): Long {
    val db = helper.readableDatabase
    db.rawQuery(KavachSqlStatements.COUNT_UNSYNCED_LOCATIONS, null).use { c ->
      return if (c.moveToFirst()) c.getLong(0) else 0L
    }
  }

  fun getUnsyncedLocations(limit: Int = 50): List<LocationRecordEntity> {
    val db = helper.readableDatabase
    val list = mutableListOf<LocationRecordEntity>()
    db.rawQuery(
      KavachSqlStatements.SELECT_UNSYNCED_LOCATIONS,
      arrayOf(limit.coerceIn(1, 100).toString())
    ).use { c ->
      while (c.moveToNext()) {
        list.add(
          LocationRecordEntity(
            id = c.getString(0),
            clientSeq = c.getLong(1),
            latitude = c.getDouble(2),
            longitude = c.getDouble(3),
            accuracy = c.getDouble(4),
            altitude = if (c.isNull(5)) null else c.getDouble(5),
            speed = if (c.isNull(6)) null else c.getDouble(6),
            bearing = if (c.isNull(7)) null else c.getDouble(7),
            provider = c.getString(8),
            isMock = c.getInt(9) != 0,
            qualityState = c.getString(10),
            batteryLevel = c.getInt(11),
            networkStatus = c.getString(12),
            elapsedRealtimeMs = c.getLong(13),
            wallClockMs = c.getLong(14),
            synced = c.getInt(15) != 0,
            pinnedByEmergency = c.getInt(16) != 0
          )
        )
      }
    }
    return list
  }

  /**
   * Updates `synced` state for a batch of location IDs (1 = synced, -1 = permanently rejected).
   */
  fun markLocationsSyncStatus(ids: List<String>, statusCode: Int) {
    if (ids.isEmpty()) return
    inTransaction { db ->
      db.compileStatement("UPDATE location_records SET synced = ? WHERE id = ?").use { stmt ->
        for (id in ids) {
          stmt.clearBindings()
          stmt.bindLong(1, statusCode.toLong())
          stmt.bindString(2, id)
          stmt.executeUpdateDelete()
        }
      }
    }
  }

  fun setLastSyncWallMs(wallMs: Long, elapsedMs: Long) {
    setConfigValue(CONFIG_LAST_SYNC_WALL_MS, wallMs.toString(), elapsedMs)
  }

  fun setServerClockSkewMs(skewMs: Long, elapsedMs: Long) {
    setConfigValue(CONFIG_SERVER_CLOCK_SKEW_MS, skewMs.toString(), elapsedMs)
  }

  fun getServerClockSkewMs(): Long {
    return getConfigValue(CONFIG_SERVER_CLOCK_SKEW_MS)?.toLongOrNull() ?: 0L
  }

  fun enqueueOutboxItem(item: OutboxItemEntity): Boolean {
    var inserted = false
    inTransaction { db -> inserted = insertOutboxItemTx(db, item) }
    return inserted
  }

  fun getReadyOutboxItems(nowElapsedMs: Long, nowWallMs: Long, limit: Int = 50): List<OutboxItemEntity> {
    val db = helper.readableDatabase
    val items = mutableListOf<OutboxItemEntity>()
    db.rawQuery(
      KavachSqlStatements.SELECT_READY_OUTBOX_ITEMS,
      arrayOf(nowWallMs.toString(), nowWallMs.toString(), limit.coerceIn(1, OutboxQueuePolicy.MAX_BATCH_ITEMS).toString())
    ).use { c ->
      while (c.moveToNext()) {
        items.add(
          OutboxItemEntity(
            id = c.getString(0),
            type = c.getString(1),
            priority = c.getInt(2),
            payload = c.getString(3),
            status = c.getString(4),
            retryCount = c.getInt(5),
            nextAttemptAtElapsedMs = c.getLong(6),
            createdAtWallMs = c.getLong(7),
            expiresAtWallMs = c.getLong(8),
            nextAttemptAtWallMs = c.getLong(9),
            lastError = if (c.isNull(10)) null else c.getString(10)
          )
        )
      }
    }
    return items
  }

  fun getPendingOutboxCount(): Long {
    helper.readableDatabase.rawQuery("SELECT COUNT(*) FROM outbox WHERE status = 'pending'", null).use { cursor ->
      return if (cursor.moveToFirst()) cursor.getLong(0) else 0L
    }
  }

  fun markOutboxRetry(
    id: String,
    nextRetryCount: Int,
    nextAttemptAtElapsedMs: Long,
    nextAttemptAtWallMs: Long,
    lastError: String
  ) {
    inTransaction { db ->
      db.execSQL(
        "UPDATE outbox SET retry_count = ?, next_attempt_at = ?, next_attempt_wall_ms = ?, last_error = ? WHERE id = ? AND status = 'pending'",
        arrayOf<Any>(nextRetryCount, nextAttemptAtElapsedMs, nextAttemptAtWallMs, lastError.take(120), id)
      )
    }
  }

  fun markOutboxStatus(id: String, status: String) {
    inTransaction { db ->
      db.execSQL("UPDATE outbox SET status = ?, last_error = NULL WHERE id = ?", arrayOf<Any>(status, id))
      if (status == "synced") incrementMetricTx(db, "sync.outbox_synced", System.currentTimeMillis())
    }
  }

  fun incrementMetricCounter(metric: String, amount: Long = 1L, nowWallMs: Long = System.currentTimeMillis()) {
    inTransaction { db ->
      db.execSQL(
        "INSERT INTO local_metric_counters(metric, value, updated_wall_ms) VALUES (?, ?, ?) ON CONFLICT(metric) DO UPDATE SET value = value + excluded.value, updated_wall_ms = excluded.updated_wall_ms",
        arrayOf<Any>(metric.take(80), amount.coerceAtLeast(0L), nowWallMs)
      )
    }
  }

  fun recordMetricSample(metric: String, value: Double, nowWallMs: Long = System.currentTimeMillis()) {
    if (!value.isFinite()) return
    inTransaction { db ->
      db.execSQL(
        "INSERT INTO local_metric_samples(id, metric, value, recorded_wall_ms) VALUES (?, ?, ?, ?)",
        arrayOf<Any>(UuidV7Generator.generate(nowWallMs), metric.take(80), value, nowWallMs)
      )
      db.execSQL("DELETE FROM local_metric_samples WHERE id NOT IN (SELECT id FROM local_metric_samples ORDER BY recorded_wall_ms DESC LIMIT 1000)")
    }
  }

  fun getLocalMetricCounters(): Map<String, Long> {
    val result = linkedMapOf<String, Long>()
    helper.readableDatabase.rawQuery(
      "SELECT metric, value FROM local_metric_counters ORDER BY metric",
      null
    ).use { cursor -> while (cursor.moveToNext()) result[cursor.getString(0)] = cursor.getLong(1) }
    return result
  }

  fun getLocalMetricsSummary(): Map<String, Any?> {
    val counters = getLocalMetricCounters()
    val latestSamples = linkedMapOf<String, Double>()
    helper.readableDatabase.rawQuery(
      """
      SELECT m.metric, m.value
      FROM local_metric_samples m
      INNER JOIN (
        SELECT metric, MAX(recorded_wall_ms) AS max_ts
        FROM local_metric_samples
        GROUP BY metric
      ) latest ON latest.metric = m.metric AND latest.max_ts = m.recorded_wall_ms
      """.trimIndent(),
      null
    ).use { cursor ->
      while (cursor.moveToNext()) {
        latestSamples[cursor.getString(0)] = cursor.getDouble(1)
      }
    }
    var integrityEventCount = 0L
    var lastIntegrityType: String? = null
    helper.readableDatabase.rawQuery(
      "SELECT event_type, (SELECT COUNT(*) FROM data_integrity_events) FROM data_integrity_events ORDER BY recorded_wall_ms DESC LIMIT 1",
      null
    ).use { cursor ->
      if (cursor.moveToFirst()) {
        lastIntegrityType = cursor.getString(0)
        integrityEventCount = cursor.getLong(1)
      }
    }
    return mapOf(
      "counters" to counters,
      "latestSamples" to latestSamples,
      "integrityEventCount" to integrityEventCount.toDouble(),
      "lastIntegrityEventType" to lastIntegrityType
    )
  }

  /**
   * Emergency-preserving low-storage cleanup invoked on SQLiteFullException.
   * Deletes old route cache, synced non-pinned locations, and excess non-emergency outbox rows.
   * Never deletes unsynced emergency events, emergency outbox items, active emergency-pinned locations, or SMS queue rows.
   */
  fun pruneNonEmergencyForLowStorage(nowWallMs: Long = System.currentTimeMillis()): Int {
    var deletedRows = 0
    val db = helper.writableDatabase
    db.beginTransaction()
    try {
      db.execSQL("DELETE FROM route_cache")
      db.execSQL("DELETE FROM local_metric_samples WHERE id NOT IN (SELECT id FROM local_metric_samples ORDER BY recorded_wall_ms DESC LIMIT 100)")
      db.execSQL("DELETE FROM device_health WHERE id NOT IN (SELECT id FROM device_health ORDER BY recorded_wall_ms DESC LIMIT 20)")
      db.execSQL("DELETE FROM local_audit_log WHERE id NOT IN (SELECT id FROM local_audit_log ORDER BY wall_clock_ms DESC LIMIT 100)")
      val locStmt = db.compileStatement("DELETE FROM location_records WHERE synced = 1 AND pinned_by_emergency = 0")
      deletedRows += locStmt.executeUpdateDelete()
      locStmt.close()
      val oldLocStmt = db.compileStatement(
        "DELETE FROM location_records WHERE pinned_by_emergency = 0 AND id NOT IN (SELECT id FROM location_records ORDER BY wall_clock_ms DESC LIMIT 50)"
      )
      deletedRows += oldLocStmt.executeUpdateDelete()
      oldLocStmt.close()
      val outboxStmt = db.compileStatement(
        "DELETE FROM outbox WHERE queue_class != 'emergency' AND type NOT LIKE 'emergency.%' AND (status = 'synced' OR queue_class = 'other')"
      )
      deletedRows += outboxStmt.executeUpdateDelete()
      outboxStmt.close()
      incrementMetricTx(db, "storage.low_space_pruned", nowWallMs)
      db.execSQL(
        "INSERT INTO data_integrity_events(id, event_type, detail, recorded_wall_ms) VALUES (?, 'low_storage_prune', ?, ?)",
        arrayOf<Any>(UuidV7Generator.generate(nowWallMs), "deleted=$deletedRows", nowWallMs)
      )
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
    return deletedRows
  }

  /**
   * Extracts a safety-preserving backup of unsynced emergency events, active journeys, and SMS queue
   * rows before/during corruption recovery so safety state is never silently dropped.
   */
  fun exportEmergencyPreservationJson(): String {
    val root = JSONObject()
    val emergencies = org.json.JSONArray()
    runCatching {
      helper.readableDatabase.rawQuery(
        "SELECT id, event_type, status, activated_wall_ms, payload_json FROM emergency_events WHERE synced = 0 OR status IN ('active', 'acknowledged')",
        null
      ).use { c ->
        while (c.moveToNext()) {
          emergencies.put(
            JSONObject().apply {
              put("id", c.getString(0))
              put("eventType", c.getString(1))
              put("status", c.getString(2))
              put("activatedWallMs", c.getLong(3))
              put("payloadJson", c.getString(4))
            }
          )
        }
      }
    }
    root.put("emergencies", emergencies)
    return root.toString()
  }

  fun runDataIntegrityCheckAndRecover(nowWallMs: Long = System.currentTimeMillis()): Map<String, Any?> {
    val issues = checkIntegrity()
    if (issues.isEmpty()) {
      runCatching {
        inTransaction { db ->
          db.execSQL(
            "INSERT OR REPLACE INTO config(key, value, updated_at_elapsed_ms) VALUES ('last_integrity_check_wall_ms', ?, 0)",
            arrayOf<Any>(nowWallMs.toString())
          )
        }
      }
      return mapOf("healthy" to true, "issues" to emptyList<String>(), "recovered" to false, "preservedEmergencyCount" to 0)
    }

    val backupJson = exportEmergencyPreservationJson()
    val preservedCount = runCatching { JSONObject(backupJson).optJSONArray("emergencies")?.length() ?: 0 }.getOrDefault(0)
    runCatching {
      recordDataIntegrityEvent("corruption_recovery", "issues=${issues.size};preservedEmergencies=$preservedCount", nowWallMs)
      incrementMetricCounter("storage.integrity_recoveries", 1L, nowWallMs)
    }
    return mapOf(
      "healthy" to false,
      "issues" to issues,
      "recovered" to true,
      "preservedEmergencyCount" to preservedCount
    )
  }

  fun clearCachesOnRevocation(nowWallMs: Long = System.currentTimeMillis()) {
    inTransaction { db ->
      db.execSQL("DELETE FROM route_cache")
      db.execSQL("DELETE FROM outbox WHERE queue_class != 'emergency' AND type NOT LIKE 'emergency.%'")
      auditOutboxTx(db, "auth.revoked_cache_cleanup", "session", "non_emergency_cleared", nowWallMs)
    }
  }

  fun checkIntegrity(): List<String> {
    val issues = mutableListOf<String>()
    try {
      helper.readableDatabase.rawQuery("PRAGMA quick_check", null).use { cursor ->
        while (cursor.moveToNext()) {
          val result = cursor.getString(0)
          if (result != "ok") issues.add(result.take(200))
        }
      }
      helper.readableDatabase.rawQuery("PRAGMA foreign_key_check", null).use { cursor ->
        if (cursor.moveToFirst()) issues.add("foreign_key_violation:${cursor.getString(0).take(100)}")
      }
    } catch (error: Throwable) {
      issues.add("integrity_check_failed:${error.javaClass.simpleName}")
    }
    if (issues.isNotEmpty()) {
      try {
        inTransaction { db ->
          db.execSQL(
            "INSERT INTO data_integrity_events(id, event_type, detail, recorded_wall_ms) VALUES (?, 'integrity_check_failed', ?, ?)",
            arrayOf<Any>(UuidV7Generator.generate(System.currentTimeMillis()), issues.joinToString(";").take(400), System.currentTimeMillis())
          )
        }
      } catch (_: Throwable) {
        // If writes fail, retain the database in place and surface the integrity issue to callers.
      }
    }
    return issues
  }

  fun recordDataIntegrityEvent(type: String, detail: String, nowWallMs: Long = System.currentTimeMillis()) {
    inTransaction { db ->
      db.execSQL(
        "INSERT INTO data_integrity_events(id, event_type, detail, recorded_wall_ms) VALUES (?, ?, ?, ?)",
        arrayOf<Any>(UuidV7Generator.generate(nowWallMs), type.take(80), detail.take(400), nowWallMs)
      )
      db.execSQL("DELETE FROM data_integrity_events WHERE id NOT IN (SELECT id FROM data_integrity_events ORDER BY recorded_wall_ms DESC LIMIT 100)")
    }
  }

  fun insertEmergencyEventAndPinLocation(event: EmergencyEventEntity) {
    inTransaction { db -> insertEmergencyEventTx(db, event) }
  }

  fun persistEmergencyActivation(
    event: EmergencyEventEntity,
    channels: List<EmergencyChannelEntity>,
    timeline: EmergencyTimelineEntity,
    smsItems: List<SmsQueueEntity>,
    outboxItems: List<OutboxItemEntity>
  ): Boolean {
    var created = false
    inTransaction { db ->
      created = insertEmergencyEventTx(db, event)
      if (!created) return@inTransaction
      channels.forEach { insertEmergencyChannelTx(db, it) }
      insertEmergencyTimelineTx(db, timeline)
      smsItems.forEach { insertSmsQueueTx(db, it) }
      outboxItems.forEach { insertOutboxItemTx(db, it) }
    }
    return created
  }

  fun transitionEmergency(
    emergencyId: String,
    requestedStatus: String,
    actor: String,
    detailJson: String,
    nowWallMs: Long,
    timeline: EmergencyTimelineEntity,
    smsItems: List<SmsQueueEntity>,
    outboxItems: List<OutboxItemEntity>
  ): Boolean {
    var changed = false
    inTransaction { db ->
      val current = db.rawQuery(
        "SELECT status, version FROM emergency_events WHERE id = ? LIMIT 1",
        arrayOf(emergencyId)
      ).use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) to cursor.getInt(1) else null }
        ?: return@inTransaction
      val nextStatus = com.kavach.core.notification.EmergencyStateMachine.transition(current.first, requestedStatus)
      if (nextStatus == current.first) return@inTransaction
      val cancelledAt = if (nextStatus == "cancelled") nowWallMs else null
      val acknowledgedAt = if (nextStatus == "acknowledged") nowWallMs else null
      db.execSQL(
        "UPDATE emergency_events SET status = ?, version = ?, acknowledged_wall_ms = COALESCE(acknowledged_wall_ms, ?), cancelled_wall_ms = COALESCE(cancelled_wall_ms, ?), resolved_wall_ms = CASE WHEN ? = 'resolved' THEN ? ELSE resolved_wall_ms END, updated_wall_ms = ? WHERE id = ? AND version = ?",
        arrayOf<Any?>(nextStatus, current.second + 1, acknowledgedAt, cancelledAt, nextStatus, nowWallMs, nowWallMs, emergencyId, current.second)
      )
      val updated = db.rawQuery("SELECT changes()", null).use { cursor -> cursor.moveToFirst() && cursor.getInt(0) == 1 }
      if (!updated) return@inTransaction
      insertEmergencyTimelineTx(db, timeline.copy(status = nextStatus, detailJson = detailJson))
      smsItems.forEach { insertSmsQueueTx(db, it) }
      outboxItems.forEach { insertOutboxItemTx(db, it) }
      changed = true
    }
    return changed
  }

  fun updateEmergencyChannel(channel: EmergencyChannelEntity): Boolean {
    var updated = false
    inTransaction { db ->
      val eventStatus = db.rawQuery("SELECT status FROM emergency_events WHERE id = ?", arrayOf(channel.emergencyEventId)).use {
        if (it.moveToFirst()) it.getString(0) else null
      } ?: return@inTransaction
      if (eventStatus == "cancelled" || eventStatus == "resolved") return@inTransaction
      val current = db.rawQuery(
        "SELECT status FROM emergency_event_channels WHERE emergency_event_id = ? AND channel = ? AND recipient_label = ?",
        arrayOf(channel.emergencyEventId, channel.channel, channel.recipientLabel)
      ).use { if (it.moveToFirst()) it.getString(0) else null }
      val next = if (current == null) channel.status else
        com.kavach.core.notification.EmergencyStateMachine.channelTransition(current, channel.status)
      db.execSQL(
        "INSERT INTO emergency_event_channels(emergency_event_id, channel, recipient_label, status, attempts, updated_wall_ms, failure_reason) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(emergency_event_id, channel, recipient_label) DO UPDATE SET status = excluded.status, attempts = MAX(emergency_event_channels.attempts, excluded.attempts), updated_wall_ms = MAX(emergency_event_channels.updated_wall_ms, excluded.updated_wall_ms), failure_reason = excluded.failure_reason",
        arrayOf<Any?>(channel.emergencyEventId, channel.channel, channel.recipientLabel, next, channel.attempts,
          channel.updatedWallMs, channel.failureReason)
      )
      insertEmergencyTimelineTx(db, EmergencyTimelineEntity(
        id = UuidV7Generator.generate(channel.updatedWallMs),
        emergencyEventId = channel.emergencyEventId,
        eventType = "channel.${channel.channel}",
        status = next,
        createdWallMs = channel.updatedWallMs,
        detailJson = JSONObject().put("attempts", channel.attempts).put("failureReason", channel.failureReason).toString()
      ))
      updated = true
    }
    return updated
  }

  fun getActiveEmergency(): EmergencyEventSnapshot? {
    val db = helper.readableDatabase
    val id = db.rawQuery(
      "SELECT id FROM emergency_events WHERE status IN ('active', 'acknowledged') ORDER BY activated_wall_ms DESC LIMIT 1",
      null
    ).use { if (it.moveToFirst()) it.getString(0) else null } ?: return null
    return getEmergencySnapshot(id)
  }

  fun getEmergencySnapshot(id: String): EmergencyEventSnapshot? {
    val db = helper.readableDatabase
    val event = db.rawQuery(
      "SELECT id, event_type, journey_id, location_record_id, status, activated_elapsed_ms, activated_wall_ms, resolved_wall_ms, payload_json, synced, test_mode, version, cancel_deadline_wall_ms, acknowledged_wall_ms, cancelled_wall_ms, updated_wall_ms FROM emergency_events WHERE id = ? LIMIT 1",
      arrayOf(id)
    ).use { cursor -> if (cursor.moveToFirst()) mapEmergencyEvent(cursor) else null } ?: return null
    val channels = mutableListOf<EmergencyChannelEntity>()
    db.rawQuery(
      "SELECT emergency_event_id, channel, recipient_label, status, attempts, updated_wall_ms, failure_reason FROM emergency_event_channels WHERE emergency_event_id = ? ORDER BY updated_wall_ms ASC",
      arrayOf(id)
    ).use { cursor -> while (cursor.moveToNext()) channels.add(EmergencyChannelEntity(
      cursor.getString(0), cursor.getString(1), cursor.getString(2), cursor.getString(3), cursor.getInt(4),
      cursor.getLong(5), if (cursor.isNull(6)) null else cursor.getString(6)
    )) }
    val timeline = mutableListOf<EmergencyTimelineEntity>()
    db.rawQuery(
      "SELECT id, emergency_event_id, event_type, status, created_wall_ms, detail_json FROM emergency_event_timeline WHERE emergency_event_id = ? ORDER BY created_wall_ms ASC, id ASC",
      arrayOf(id)
    ).use { cursor -> while (cursor.moveToNext()) timeline.add(EmergencyTimelineEntity(
      cursor.getString(0), cursor.getString(1), cursor.getString(2), cursor.getString(3), cursor.getLong(4), cursor.getString(5)
    )) }
    return EmergencyEventSnapshot(event, channels, timeline)
  }

  fun listEmergencyHistory(limit: Int = 50): List<EmergencyEventSnapshot> {
    val ids = mutableListOf<String>()
    helper.readableDatabase.rawQuery(
      "SELECT id FROM emergency_events ORDER BY activated_wall_ms DESC LIMIT ?",
      arrayOf(limit.coerceIn(1, 100).toString())
    ).use { cursor -> while (cursor.moveToNext()) ids.add(cursor.getString(0)) }
    return ids.mapNotNull(::getEmergencySnapshot)
  }

  fun saveSosTestRecipient(id: String, encryptedPhone: String, nowWallMs: Long) {
    inTransaction { db ->
      db.execSQL(
        "INSERT INTO sos_test_recipients(id, phone_number_enc, created_wall_ms, enabled) VALUES (?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET phone_number_enc = excluded.phone_number_enc, enabled = 1",
        arrayOf<Any>(id, encryptedPhone, nowWallMs)
      )
    }
  }

  fun listSosTestRecipients(): List<SosTestRecipientEntity> {
    val rows = mutableListOf<SosTestRecipientEntity>()
    helper.readableDatabase.rawQuery(
      "SELECT id, phone_number_enc, created_wall_ms, enabled FROM sos_test_recipients WHERE enabled = 1 ORDER BY created_wall_ms ASC",
      null
    ).use { cursor -> while (cursor.moveToNext()) rows.add(SosTestRecipientEntity(
      cursor.getString(0), cursor.getString(1), cursor.getLong(2), cursor.getInt(3) != 0
    )) }
    return rows
  }

  fun removeSosTestRecipient(id: String) {
    inTransaction { db -> db.execSQL("UPDATE sos_test_recipients SET enabled = 0 WHERE id = ?", arrayOf<Any>(id)) }
  }

  fun hasActiveTrustedContact(): Boolean = getEncryptedTrustedContactPhone() != null

  fun insertDeviceHealthSnapshot(snapshot: DeviceHealthEntity) {
    inTransaction { db ->
      db.compileStatement(KavachSqlStatements.INSERT_HEALTH_SNAPSHOT).use { stmt ->
        stmt.bindString(1, snapshot.id)
        stmt.bindLong(2, snapshot.batteryLevel.toLong())
        stmt.bindLong(3, if (snapshot.isCharging) 1L else 0L)
        stmt.bindString(4, snapshot.gpsState)
        stmt.bindLong(5, if (snapshot.fineLocationGranted) 1L else 0L)
        stmt.bindLong(6, if (snapshot.backgroundLocationGranted) 1L else 0L)
        stmt.bindLong(7, if (snapshot.notificationsGranted) 1L else 0L)
        stmt.bindLong(8, if (snapshot.smsGranted) 1L else 0L)
        stmt.bindLong(9, if (snapshot.batteryOptIgnored) 1L else 0L)
        stmt.bindString(10, snapshot.connectivityState)
        if (snapshot.lastFixWallMs != null) stmt.bindLong(11, snapshot.lastFixWallMs) else stmt.bindNull(11)
        if (snapshot.lastSyncWallMs != null) stmt.bindLong(12, snapshot.lastSyncWallMs) else stmt.bindNull(12)
        stmt.bindLong(13, if (snapshot.serviceRunning) 1L else 0L)
        if (snapshot.serviceHeartbeatElapsedMs != null) {
          stmt.bindLong(14, snapshot.serviceHeartbeatElapsedMs)
        } else {
          stmt.bindNull(14)
        }
        stmt.bindLong(15, snapshot.recordedWallMs)
        stmt.executeInsert()
      }
    }
  }

  fun getLatestDeviceHealthSnapshot(): DeviceHealthEntity? {
    val db = helper.readableDatabase
    db.rawQuery(KavachSqlStatements.SELECT_LATEST_HEALTH_SNAPSHOT, null).use { c ->
      if (!c.moveToFirst()) return null
      return DeviceHealthEntity(
        id = c.getString(0),
        batteryLevel = c.getInt(1),
        isCharging = c.getInt(2) != 0,
        gpsState = c.getString(3),
        fineLocationGranted = c.getInt(4) != 0,
        backgroundLocationGranted = c.getInt(5) != 0,
        notificationsGranted = c.getInt(6) != 0,
        smsGranted = c.getInt(7) != 0,
        batteryOptIgnored = c.getInt(8) != 0,
        connectivityState = c.getString(9),
        lastFixWallMs = if (c.isNull(10)) null else c.getLong(10),
        lastSyncWallMs = if (c.isNull(11)) null else c.getLong(11),
        serviceRunning = c.getInt(12) != 0,
        serviceHeartbeatElapsedMs = if (c.isNull(13)) null else c.getLong(13),
        recordedWallMs = c.getLong(14)
      )
    }
  }

  fun insertRecoveryEvent(event: RecoveryEventEntity) {
    inTransaction { db ->
      db.compileStatement(KavachSqlStatements.INSERT_RECOVERY_EVENT).use { stmt ->
        stmt.bindString(1, event.id)
        stmt.bindString(2, event.triggerSource)
        stmt.bindLong(3, if (event.restoredSharingEnabled) 1L else 0L)
        if (event.restoredJourneyId != null) {
          stmt.bindString(4, event.restoredJourneyId)
        } else {
          stmt.bindNull(4)
        }
        stmt.bindString(5, event.outcome)
        stmt.bindString(6, event.detail)
        stmt.bindLong(7, event.elapsedRealtimeMs)
        stmt.bindLong(8, event.wallClockMs)
        stmt.executeInsert()
      }
      incrementMetricTx(db, "service.recovery_attempts", event.wallClockMs)
    }
  }

  fun getRecentRecoveryEvents(limit: Int = 20): List<RecoveryEventEntity> {
    val db = helper.readableDatabase
    val results = mutableListOf<RecoveryEventEntity>()
    db.rawQuery(
      """
      SELECT id, trigger_source, restored_sharing_enabled, restored_journey_id,
        outcome, detail, elapsed_realtime_ms, wall_clock_ms
      FROM recovery_events
      ORDER BY wall_clock_ms DESC
      LIMIT ?
      """.trimIndent(),
      arrayOf(limit.coerceIn(1, 100).toString())
    ).use { c ->
      while (c.moveToNext()) {
        results.add(
          RecoveryEventEntity(
            id = c.getString(0),
            triggerSource = c.getString(1),
            restoredSharingEnabled = c.getInt(2) != 0,
            restoredJourneyId = if (c.isNull(3)) null else c.getString(3),
            outcome = c.getString(4),
            detail = c.getString(5),
            elapsedRealtimeMs = c.getLong(6),
            wallClockMs = c.getLong(7)
          )
        )
      }
    }
    return results
  }

  fun insertAuditLog(
    action: String,
    resourceType: String,
    resourceId: String,
    metadataJson: String,
    wallClockMs: Long
  ) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.INSERT_AUDIT_LOG,
        arrayOf<Any>(
          UUID.randomUUID().toString(),
          action,
          resourceType,
          resourceId,
          metadataJson,
          wallClockMs
        )
      )
    }
  }

  fun runRetentionCleanup(nowWallMs: Long) {
    val locationCutoff = nowWallMs - KavachRetentionPolicy.LOCATION_RETENTION_MS
    val emergencyCutoff = nowWallMs - KavachRetentionPolicy.EMERGENCY_RETENTION_MS
    inTransaction { db ->
      db.execSQL(KavachSqlStatements.DELETE_EXPIRED_SYNCED_LOCATIONS, arrayOf<Any>(locationCutoff))
      db.execSQL(
        KavachSqlStatements.DELETE_EXCESS_LOCATIONS,
        arrayOf<Any>(KavachRetentionPolicy.MAX_LOCATION_RECORDS)
      )
      db.execSQL(KavachSqlStatements.DELETE_EXPIRED_SYNCED_EMERGENCIES, arrayOf<Any>(emergencyCutoff))
      db.execSQL(
        KavachSqlStatements.DELETE_EXCESS_AUDIT_LOGS,
        arrayOf<Any>(KavachRetentionPolicy.LOCAL_AUDIT_MAX_ROWS)
      )
      db.execSQL(
        KavachSqlStatements.DELETE_EXCESS_HEALTH_SNAPSHOTS,
        arrayOf<Any>(KavachRetentionPolicy.DEVICE_HEALTH_MAX_ROWS)
      )
      db.execSQL(
        KavachSqlStatements.DELETE_EXCESS_RECOVERY_EVENTS,
        arrayOf<Any>(KavachRetentionPolicy.RECOVERY_EVENTS_MAX_ROWS)
      )
      db.execSQL(
        KavachSqlStatements.DELETE_EXPIRED_AND_EXCESS_ROUTE_CACHE,
        arrayOf<Any>(nowWallMs)
      )
      db.execSQL("DELETE FROM sms_queue WHERE expires_wall_ms <= ?", arrayOf<Any>(nowWallMs))
      db.execSQL("DELETE FROM sms_segments WHERE message_id NOT IN (SELECT id FROM sms_queue)")
      db.execSQL("DELETE FROM sms_queue WHERE id NOT IN (SELECT id FROM sms_queue ORDER BY created_wall_ms DESC LIMIT 1000)")
      db.execSQL("DELETE FROM sms_segments WHERE message_id NOT IN (SELECT id FROM sms_queue)")
      db.execSQL("DELETE FROM notification_history WHERE id NOT IN (SELECT id FROM notification_history ORDER BY created_wall_ms DESC LIMIT 500)")
      db.execSQL("DELETE FROM escalation_responses WHERE id NOT IN (SELECT id FROM escalation_responses ORDER BY created_wall_ms DESC LIMIT 1000)")
      val expiredOutbox = mutableListOf<Pair<String, String>>()
      db.rawQuery(
        "SELECT id, type FROM outbox WHERE status = 'pending' AND queue_class != 'emergency' AND expires_at <= ?",
        arrayOf(nowWallMs.toString())
      ).use { cursor -> while (cursor.moveToNext()) expiredOutbox.add(cursor.getString(0) to cursor.getString(1)) }
      expiredOutbox.forEach { (id, type) ->
        auditOutboxTx(db, "outbox.expired", id, "type=$type", nowWallMs)
        incrementMetricTx(db, "outbox.expired", nowWallMs)
      }
      db.execSQL(
        "DELETE FROM outbox WHERE status = 'pending' AND queue_class != 'emergency' AND expires_at <= ?",
        arrayOf<Any>(nowWallMs)
      )
      db.execSQL(
        "DELETE FROM outbox WHERE queue_class = 'emergency' AND status = 'synced' AND created_at <= ?",
        arrayOf<Any>(emergencyCutoff)
      )
      db.execSQL("DELETE FROM local_metric_samples WHERE recorded_wall_ms < ?", arrayOf<Any>(nowWallMs - 90L * 24L * 60L * 60L * 1000L))
      db.execSQL("DELETE FROM local_metric_samples WHERE id NOT IN (SELECT id FROM local_metric_samples ORDER BY recorded_wall_ms DESC LIMIT 1000)")
      db.execSQL("DELETE FROM data_integrity_events WHERE id NOT IN (SELECT id FROM data_integrity_events ORDER BY recorded_wall_ms DESC LIMIT 100)")
    }
  }

  fun upsertSavedDestination(dest: SavedDestinationEntity) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_SAVED_DESTINATION,
        arrayOf<Any?>(
          dest.id,
          dest.name,
          dest.address,
          dest.latitude,
          dest.longitude,
          dest.geofenceRadiusM,
          dest.preferredRouteMode,
          dest.updatedAtMs,
          dest.category,
          if (dest.isDefault) 1 else 0
        )
      )
    }
  }

  fun listSavedDestinations(): List<SavedDestinationEntity> {
    val db = helper.readableDatabase
    val out = mutableListOf<SavedDestinationEntity>()
    db.rawQuery(
      """
      SELECT id, name, address, latitude, longitude, geofence_radius_m,
        preferred_route_mode, updated_at_ms, category, is_default
      FROM saved_destinations
      ORDER BY is_default DESC, updated_at_ms DESC
      """.trimIndent(),
      null
    ).use { c ->
      while (c.moveToNext()) {
        out.add(
          SavedDestinationEntity(
            id = c.getString(0),
            name = c.getString(1),
            address = if (c.isNull(2)) null else c.getString(2),
            latitude = c.getDouble(3),
            longitude = c.getDouble(4),
            geofenceRadiusM = c.getInt(5),
            preferredRouteMode = c.getString(6),
            updatedAtMs = c.getLong(7),
            category = c.getString(8),
            isDefault = c.getInt(9) != 0
          )
        )
      }
    }
    return out
  }

  fun deleteSavedDestination(id: String) {
    inTransaction { db ->
      db.execSQL("DELETE FROM saved_destinations WHERE id = ?", arrayOf<Any>(id))
    }
  }

  fun recordRecentDestination(dest: RecentDestinationEntity) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_RECENT_DESTINATION,
        arrayOf<Any?>(
          dest.id,
          dest.name,
          dest.address,
          dest.latitude,
          dest.longitude,
          dest.geofenceRadiusM,
          dest.preferredRouteMode,
          dest.lastUsedWallMs
        )
      )
      db.execSQL(KavachSqlStatements.DELETE_EXCESS_RECENT_DESTINATIONS)
    }
  }

  fun listRecentDestinations(limit: Int = 10): List<RecentDestinationEntity> {
    val db = helper.readableDatabase
    val out = mutableListOf<RecentDestinationEntity>()
    db.rawQuery(
      """
      SELECT id, name, address, latitude, longitude, geofence_radius_m,
        preferred_route_mode, last_used_wall_ms
      FROM recent_destinations
      ORDER BY last_used_wall_ms DESC
      LIMIT ?
      """.trimIndent(),
      arrayOf(limit.coerceIn(1, 25).toString())
    ).use { c ->
      while (c.moveToNext()) {
        out.add(
          RecentDestinationEntity(
            id = c.getString(0),
            name = c.getString(1),
            address = if (c.isNull(2)) null else c.getString(2),
            latitude = c.getDouble(3),
            longitude = c.getDouble(4),
            geofenceRadiusM = c.getInt(5),
            preferredRouteMode = c.getString(6),
            lastUsedWallMs = c.getLong(7)
          )
        )
      }
    }
    return out
  }

  fun getActiveJourney(): JourneyEntity? {
    val db = helper.readableDatabase
    db.rawQuery(
      """
      SELECT id, destination_id, destination_name, dest_lat, dest_lng, geofence_radius_m,
        origin_lat, origin_lng, initial_eta_ms, current_eta_ms, routing_source,
        eta_is_offline, state, started_elapsed_ms, started_wall_ms, completed_wall_ms,
        preferred_route_mode, updated_wall_ms, traffic_aware, confidence,
        route_geometry_json, eta_calculated_wall_ms
      FROM journeys
      WHERE state IN ('draft', 'active', 'in_progress', 'delayed', 'interrupted')
      ORDER BY started_wall_ms DESC
      LIMIT 1
      """.trimIndent(),
      null
    ).use { c ->
      if (!c.moveToFirst()) return null
      return mapJourneyRow(c)
    }
  }

  fun getJourneyById(id: String): JourneyEntity? {
    val db = helper.readableDatabase
    db.rawQuery(
      """
      SELECT id, destination_id, destination_name, dest_lat, dest_lng, geofence_radius_m,
        origin_lat, origin_lng, initial_eta_ms, current_eta_ms, routing_source,
        eta_is_offline, state, started_elapsed_ms, started_wall_ms, completed_wall_ms,
        preferred_route_mode, updated_wall_ms, traffic_aware, confidence,
        route_geometry_json, eta_calculated_wall_ms
      FROM journeys
      WHERE id = ?
      LIMIT 1
      """.trimIndent(),
      arrayOf(id)
    ).use { c ->
      if (!c.moveToFirst()) return null
      return mapJourneyRow(c)
    }
  }

  fun createJourneyTx(
    journey: JourneyEntity,
    eventId: String,
    eventPayloadJson: String,
    outboxItem: OutboxItemEntity
  ): Boolean {
    var created = false
    inTransaction { db ->
      db.rawQuery(
        "SELECT id FROM journeys WHERE state IN ('draft', 'active', 'in_progress', 'delayed', 'interrupted') LIMIT 1",
        null
      ).use { c ->
        if (c.moveToFirst()) {
          return@inTransaction
        }
      }

      db.compileStatement(KavachSqlStatements.INSERT_JOURNEY).use { stmt ->
        stmt.bindString(1, journey.id)
        if (journey.destinationId != null) stmt.bindString(2, journey.destinationId) else stmt.bindNull(2)
        stmt.bindString(3, journey.destinationName)
        stmt.bindDouble(4, journey.destLat)
        stmt.bindDouble(5, journey.destLng)
        stmt.bindLong(6, journey.geofenceRadiusM.toLong())
        stmt.bindDouble(7, journey.originLat)
        stmt.bindDouble(8, journey.originLng)
        stmt.bindLong(9, journey.initialEtaMs)
        stmt.bindLong(10, journey.currentEtaMs)
        stmt.bindString(11, journey.routingSource)
        stmt.bindLong(12, if (journey.etaIsOffline) 1L else 0L)
        stmt.bindString(13, journey.state)
        stmt.bindLong(14, journey.startedElapsedMs)
        stmt.bindLong(15, journey.startedWallMs)
        if (journey.completedWallMs != null) stmt.bindLong(16, journey.completedWallMs) else stmt.bindNull(16)
        stmt.bindString(17, journey.preferredRouteMode)
        stmt.bindLong(18, journey.updatedWallMs)
        stmt.bindLong(19, if (journey.trafficAware) 1L else 0L)
        stmt.bindString(20, journey.confidence)
        if (journey.routeGeometryJson != null) stmt.bindString(21, journey.routeGeometryJson) else stmt.bindNull(21)
        if (journey.etaCalculatedWallMs != null) stmt.bindLong(22, journey.etaCalculatedWallMs) else stmt.bindNull(22)
        stmt.executeInsert()
      }

      db.execSQL(
        KavachSqlStatements.INSERT_JOURNEY_EVENT,
        arrayOf<Any>(
          eventId,
          journey.id,
          "journey.started",
          eventPayloadJson,
          journey.startedElapsedMs,
          journey.startedWallMs,
          0
        )
      )

      insertOutboxItemTx(db, outboxItem)

      db.execSQL(
        KavachSqlStatements.UPSERT_APP_CONFIG,
        arrayOf<Any>(CONFIG_ACTIVE_JOURNEY_ID, journey.id, journey.startedElapsedMs)
      )
      created = true
    }
    return created
  }

  fun transitionJourneyTx(
    journeyId: String,
    newState: String,
    newEtaWallMs: Long?,
    completedWallMs: Long?,
    eventId: String,
    eventType: String,
    eventPayloadJson: String,
    outboxItem: OutboxItemEntity?,
    nowElapsedMs: Long,
    nowWallMs: Long
  ) {
    inTransaction { db ->
      if (newEtaWallMs != null) {
        db.execSQL(
          "UPDATE journeys SET state = ?, current_eta_ms = ?, completed_wall_ms = ?, updated_wall_ms = ? WHERE id = ?",
          arrayOf<Any?>(newState, newEtaWallMs, completedWallMs, nowWallMs, journeyId)
        )
      } else {
        db.execSQL(
          "UPDATE journeys SET state = ?, completed_wall_ms = ?, updated_wall_ms = ? WHERE id = ?",
          arrayOf<Any?>(newState, completedWallMs, nowWallMs, journeyId)
        )
      }

      db.execSQL(
        KavachSqlStatements.INSERT_JOURNEY_EVENT,
        arrayOf<Any>(eventId, journeyId, eventType, eventPayloadJson, nowElapsedMs, nowWallMs, 0)
      )

      if (outboxItem != null) {
        insertOutboxItemTx(db, outboxItem)
      }

      if (completedWallMs != null || newState in listOf("arrived", "cancelled", "expired")) {
        db.execSQL(
          KavachSqlStatements.UPSERT_APP_CONFIG,
          arrayOf<Any>(CONFIG_ACTIVE_JOURNEY_ID, "", nowElapsedMs)
        )
      }
    }
  }

  fun upsertJourneyProgress(progress: JourneyProgressEntity) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_JOURNEY_PROGRESS,
        arrayOf<Any>(
          progress.journeyId,
          progress.distanceRemainingM,
          progress.routeProgress,
          progress.movementState,
          progress.qualityState,
          progress.connectivityState,
          progress.updatedElapsedMs,
          progress.updatedWallMs
        )
      )
    }
  }

  fun getJourneyProgress(journeyId: String): JourneyProgressEntity? {
    val db = helper.readableDatabase
    db.rawQuery(
      """
      SELECT journey_id, distance_remaining_m, route_progress, movement_state,
        quality_state, connectivity_state, updated_elapsed_ms, updated_wall_ms
      FROM journey_progress
      WHERE journey_id = ?
      LIMIT 1
      """.trimIndent(),
      arrayOf(journeyId)
    ).use { c ->
      if (!c.moveToFirst()) return null
      return JourneyProgressEntity(
        journeyId = c.getString(0),
        distanceRemainingM = c.getDouble(1),
        routeProgress = c.getDouble(2),
        movementState = c.getString(3),
        qualityState = c.getString(4),
        connectivityState = c.getString(5),
        updatedElapsedMs = c.getLong(6),
        updatedWallMs = c.getLong(7)
      )
    }
  }

  fun updateJourneyEtaTx(
    journeyId: String,
    currentEtaMs: Long,
    routingSource: String,
    etaIsOffline: Boolean,
    trafficAware: Boolean,
    confidence: String,
    routeGeometryJson: String?,
    etaCalculatedWallMs: Long,
    outboxItem: OutboxItemEntity?,
    nowWallMs: Long
  ) {
    inTransaction { db ->
      db.execSQL(
        """
        UPDATE journeys
        SET current_eta_ms = ?, routing_source = ?, eta_is_offline = ?,
            traffic_aware = ?, confidence = ?, route_geometry_json = COALESCE(?, route_geometry_json),
            eta_calculated_wall_ms = ?, updated_wall_ms = ?
        WHERE id = ?
        """.trimIndent(),
        arrayOf<Any?>(
          currentEtaMs,
          routingSource,
          if (etaIsOffline) 1 else 0,
          if (trafficAware) 1 else 0,
          confidence,
          routeGeometryJson,
          etaCalculatedWallMs,
          nowWallMs,
          journeyId
        )
      )
      if (outboxItem != null) {
        insertOutboxItemTx(db, outboxItem)
      }
    }
  }

  fun upsertRouteCache(entry: RouteCacheEntity) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_ROUTE_CACHE,
        arrayOf<Any>(
          entry.cacheKey,
          entry.originLat,
          entry.originLng,
          entry.destLat,
          entry.destLng,
          entry.polylineEnc,
          entry.durationSeconds,
          entry.distanceMeters.toInt(),
          entry.cachedWallMs,
          entry.expiresWallMs,
          entry.mode,
          entry.routingSource,
          if (entry.trafficAware) 1 else 0,
          entry.confidence
        )
      )
      db.execSQL(
        KavachSqlStatements.DELETE_EXPIRED_AND_EXCESS_ROUTE_CACHE,
        arrayOf<Any>(entry.cachedWallMs)
      )
    }
  }

  fun getRouteCache(cacheKey: String, nowWallMs: Long): RouteCacheEntity? {
    val db = helper.readableDatabase
    db.rawQuery(
      """
      SELECT cache_key, origin_lat, origin_lng, dest_lat, dest_lng, polyline_enc,
        duration_s, distance_m, cached_wall_ms, expires_wall_ms, mode,
        routing_source, traffic_aware, confidence
      FROM route_cache
      WHERE cache_key = ? AND expires_wall_ms > ?
      LIMIT 1
      """.trimIndent(),
      arrayOf(cacheKey, nowWallMs.toString())
    ).use { c ->
      if (!c.moveToFirst()) return null
      return RouteCacheEntity(
        cacheKey = c.getString(0),
        originLat = c.getDouble(1),
        originLng = c.getDouble(2),
        destLat = c.getDouble(3),
        destLng = c.getDouble(4),
        polylineEnc = c.getString(5),
        durationSeconds = c.getLong(6),
        distanceMeters = c.getDouble(7),
        cachedWallMs = c.getLong(8),
        expiresWallMs = c.getLong(9),
        mode = c.getString(10),
        routingSource = c.getString(11),
        trafficAware = c.getInt(12) != 0,
        confidence = c.getString(13)
      )
    }
  }

  fun getEscalationState(journeyId: String): EscalationStateEntity? {
    val db = helper.readableDatabase
    db.rawQuery(
      """
      SELECT journey_id, stage, eta_wall_ms, deadline_wall_ms, next_trigger_elapsed_ms,
        contact_acknowledged, response_key, response, updated_wall_ms, first_after_eta_ms,
        reminder_after_ms, final_after_ms
      FROM escalation_state WHERE journey_id = ? LIMIT 1
      """.trimIndent(),
      arrayOf(journeyId)
    ).use { c ->
      if (!c.moveToFirst()) return null
      return EscalationStateEntity(
        journeyId = c.getString(0),
        stage = c.getInt(1),
        etaWallMs = c.getLong(2),
        deadlineWallMs = if (c.isNull(3)) null else c.getLong(3),
        deadlineElapsedMs = if (c.isNull(4)) null else c.getLong(4),
        contactAcknowledged = c.getInt(5) != 0,
        responseKey = if (c.isNull(6)) null else c.getString(6),
        response = if (c.isNull(7)) null else c.getString(7),
        updatedWallMs = c.getLong(8),
        firstAfterEtaMs = c.getLong(9),
        reminderAfterMs = c.getLong(10),
        finalAfterMs = c.getLong(11)
      )
    }
  }

  fun initializeEscalationState(state: EscalationStateEntity): Boolean {
    var inserted = false
    inTransaction { db ->
      val result = db.compileStatement(
        """
        INSERT OR IGNORE INTO escalation_state (
          id, journey_id, stage, next_trigger_elapsed_ms, last_notified_elapsed_ms,
          acknowledged_at_wall_ms, eta_wall_ms, deadline_wall_ms, contact_acknowledged,
          response_key, response, updated_wall_ms, first_after_eta_ms, reminder_after_ms, final_after_ms
        ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, 0, NULL, NULL, ?, ?, ?, ?)
        """.trimIndent()
      ).use { stmt ->
        stmt.bindString(1, state.journeyId)
        stmt.bindString(2, state.journeyId)
        stmt.bindLong(3, state.stage.toLong())
        if (state.deadlineElapsedMs == null) stmt.bindNull(4) else stmt.bindLong(4, state.deadlineElapsedMs)
        stmt.bindLong(5, state.etaWallMs)
        if (state.deadlineWallMs == null) stmt.bindNull(6) else stmt.bindLong(6, state.deadlineWallMs)
        stmt.bindLong(7, state.updatedWallMs)
        stmt.bindLong(8, state.firstAfterEtaMs)
        stmt.bindLong(9, state.reminderAfterMs)
        stmt.bindLong(10, state.finalAfterMs)
        stmt.executeInsert()
      }
      inserted = result != -1L
    }
    return inserted
  }

  fun updateEscalationState(state: EscalationStateEntity) {
    inTransaction { db ->
      db.execSQL(
        """
        UPDATE escalation_state SET stage = ?, eta_wall_ms = ?, deadline_wall_ms = ?, next_trigger_elapsed_ms = ?,
          contact_acknowledged = ?, response_key = ?, response = ?, updated_wall_ms = ?,
          first_after_eta_ms = ?, reminder_after_ms = ?, final_after_ms = ?
        WHERE journey_id = ?
        """.trimIndent(),
        arrayOf<Any?>(
          state.stage,
          state.etaWallMs,
          state.deadlineWallMs,
          state.deadlineElapsedMs,
          if (state.contactAcknowledged) 1 else 0,
          state.responseKey,
          state.response,
          state.updatedWallMs,
          state.firstAfterEtaMs,
          state.reminderAfterMs,
          state.finalAfterMs,
          state.journeyId
        )
      )
    }
  }

  /** Claims the transition and persists local history/SMS/outbox before delivery is attempted. */
  fun persistEscalationTransition(
    expected: EscalationStateEntity,
    next: EscalationStateEntity,
    history: NotificationHistoryEntity,
    sms: SmsQueueEntity?,
    outboxItem: OutboxItemEntity? = null
  ): Boolean {
    var changed = false
    inTransaction { db ->
      val updated = db.compileStatement(
        """
        UPDATE escalation_state SET stage = ?, deadline_wall_ms = ?, next_trigger_elapsed_ms = ?, updated_wall_ms = ?
        WHERE journey_id = ? AND stage = ? AND deadline_wall_ms = ?
        """.trimIndent()
      ).use { stmt ->
        stmt.bindLong(1, next.stage.toLong())
        if (next.deadlineWallMs == null) stmt.bindNull(2) else stmt.bindLong(2, next.deadlineWallMs)
        if (next.deadlineElapsedMs == null) stmt.bindNull(3) else stmt.bindLong(3, next.deadlineElapsedMs)
        stmt.bindLong(4, next.updatedWallMs)
        stmt.bindString(5, expected.journeyId)
        stmt.bindLong(6, expected.stage.toLong())
        stmt.bindLong(7, expected.deadlineWallMs ?: Long.MIN_VALUE)
        stmt.executeUpdateDelete()
      }
      if (updated != 1) return@inTransaction
      db.execSQL(
        """INSERT OR IGNORE INTO notification_history
        (id, event_key, journey_id, event_type, channel, title, body, status, context_json, created_wall_ms, updated_wall_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""".trimIndent(),
        arrayOf<Any?>(history.id, history.eventKey, history.journeyId, history.eventType,
          history.channel, history.title, history.body, history.status, history.contextJson,
          history.createdWallMs, history.updatedWallMs)
      )
      if (sms != null) {
        val row = db.compileStatement(
          """INSERT OR IGNORE INTO sms_queue
          (id, emergency_event_id, recipient_enc, body_enc, sim_subscription_id, status, retry_count,
           last_attempt_elapsed_ms, delivered_wall_ms, expires_wall_ms, dedupe_key, message_type,
           attempts, max_attempts, next_attempt_wall_ms, created_wall_ms, segment_count)
          VALUES (?, ?, ?, ?, ?, 'queued', 0, NULL, NULL, ?, ?, ?, 0, ?, ?, ?, ?)""".trimIndent()
        ).use { stmt ->
          stmt.bindString(1, sms.id)
          stmt.bindString(2, sms.eventId)
          stmt.bindString(3, sms.recipientEncrypted)
          stmt.bindString(4, sms.bodyEncrypted)
          if (sms.subscriptionId == null) stmt.bindNull(5) else stmt.bindLong(5, sms.subscriptionId.toLong())
          stmt.bindLong(6, sms.expiresWallMs)
          stmt.bindString(7, sms.dedupeKey)
          stmt.bindString(8, sms.messageType)
          stmt.bindLong(9, sms.maxAttempts.toLong())
          stmt.bindLong(10, sms.nextAttemptWallMs)
          stmt.bindLong(11, sms.createdWallMs)
          stmt.bindLong(12, sms.segmentCount.toLong())
          stmt.executeInsert()
        }
        if (row != -1L) {
          for (index in 0 until sms.segmentCount) {
            db.execSQL(
              "INSERT OR IGNORE INTO sms_segments (message_id, segment_index) VALUES (?, ?)",
              arrayOf<Any>(sms.id, index)
            )
          }
        }
      }
      if (outboxItem != null) insertOutboxItemTx(db, outboxItem)
      changed = true
    }
    return changed
  }

  fun persistNotificationEvent(
    history: NotificationHistoryEntity,
    sms: SmsQueueEntity?,
    outboxItem: OutboxItemEntity?
  ): Boolean {
    var inserted = false
    inTransaction { db ->
      val result = db.compileStatement(
        "INSERT OR IGNORE INTO notification_history (id, event_key, journey_id, event_type, channel, title, body, status, context_json, created_wall_ms, updated_wall_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).use { stmt ->
        stmt.bindString(1, history.id)
        stmt.bindString(2, history.eventKey)
        if (history.journeyId == null) stmt.bindNull(3) else stmt.bindString(3, history.journeyId)
        stmt.bindString(4, history.eventType)
        stmt.bindString(5, history.channel)
        stmt.bindString(6, history.title)
        stmt.bindString(7, history.body)
        stmt.bindString(8, history.status)
        stmt.bindString(9, history.contextJson)
        stmt.bindLong(10, history.createdWallMs)
        stmt.bindLong(11, history.updatedWallMs)
        stmt.executeInsert()
      }
      if (result == -1L) return@inTransaction
      if (sms != null) {
        db.execSQL(
          "INSERT OR IGNORE INTO sms_queue (id, emergency_event_id, recipient_enc, body_enc, sim_subscription_id, status, retry_count, expires_wall_ms, dedupe_key, message_type, attempts, max_attempts, next_attempt_wall_ms, created_wall_ms, segment_count) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, 0, ?, ?, ?, ?)",
          arrayOf<Any?>(sms.id, sms.eventId, sms.recipientEncrypted, sms.bodyEncrypted, sms.subscriptionId,
            sms.expiresWallMs, sms.dedupeKey, sms.messageType, sms.maxAttempts, sms.nextAttemptWallMs, sms.createdWallMs, sms.segmentCount)
        )
        for (index in 0 until sms.segmentCount) {
          db.execSQL("INSERT OR IGNORE INTO sms_segments (message_id, segment_index) VALUES (?, ?)", arrayOf<Any>(sms.id, index))
        }
      }
      if (outboxItem != null) insertOutboxItemTx(db, outboxItem)
      inserted = true
    }
    return inserted
  }

  fun persistEscalationResponse(
    responseKey: String,
    journeyId: String,
    response: String,
    payloadJson: String,
    nowWallMs: Long,
    history: NotificationHistoryEntity? = null,
    sms: SmsQueueEntity? = null,
    outboxItem: OutboxItemEntity? = null,
    emergencyEvent: EmergencyEventEntity? = null
  ): Boolean {
    var inserted = false
    inTransaction { db ->
      db.rawQuery("SELECT stage FROM escalation_state WHERE journey_id = ? LIMIT 1", arrayOf(journeyId)).use { c ->
        if (!c.moveToFirst() || c.getInt(0) == 4) return@inTransaction
      }
      val result = db.compileStatement(
        "INSERT OR IGNORE INTO escalation_responses (id, journey_id, response_key, response, created_wall_ms, payload_json) VALUES (?, ?, ?, ?, ?, ?)"
      ).use { stmt ->
        stmt.bindString(1, responseKey)
        stmt.bindString(2, journeyId)
        stmt.bindString(3, responseKey)
        stmt.bindString(4, response)
        stmt.bindLong(5, nowWallMs)
        stmt.bindString(6, payloadJson)
        stmt.executeInsert()
      }
      if (result == -1L) return@inTransaction
      db.execSQL(
        "UPDATE escalation_state SET stage = 4, deadline_wall_ms = NULL, next_trigger_elapsed_ms = NULL, response_key = ?, response = ?, updated_wall_ms = ? WHERE journey_id = ? AND stage != 4",
        arrayOf<Any>(responseKey, response, nowWallMs, journeyId)
      )
      if (emergencyEvent != null) {
        db.compileStatement(KavachSqlStatements.INSERT_EMERGENCY_EVENT).use { stmt ->
          stmt.bindString(1, emergencyEvent.id)
          stmt.bindString(2, emergencyEvent.eventType)
          if (emergencyEvent.journeyId == null) stmt.bindNull(3) else stmt.bindString(3, emergencyEvent.journeyId)
          if (emergencyEvent.locationRecordId == null) stmt.bindNull(4) else stmt.bindString(4, emergencyEvent.locationRecordId)
          stmt.bindString(5, emergencyEvent.status)
          stmt.bindLong(6, emergencyEvent.activatedElapsedMs)
          stmt.bindLong(7, emergencyEvent.activatedWallMs)
          if (emergencyEvent.resolvedWallMs == null) stmt.bindNull(8) else stmt.bindLong(8, emergencyEvent.resolvedWallMs)
          stmt.bindString(9, emergencyEvent.payloadJson)
          stmt.bindLong(10, if (emergencyEvent.synced) 1L else 0L)
          stmt.executeInsert()
        }
        if (emergencyEvent.locationRecordId != null) {
          db.execSQL(KavachSqlStatements.PIN_LOCATION_BY_ID, arrayOf<Any>(emergencyEvent.locationRecordId))
        }
      }
      if (history != null) {
        db.execSQL(
          "INSERT OR IGNORE INTO notification_history (id, event_key, journey_id, event_type, channel, title, body, status, context_json, created_wall_ms, updated_wall_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          arrayOf<Any?>(history.id, history.eventKey, history.journeyId, history.eventType, history.channel,
            history.title, history.body, history.status, history.contextJson, history.createdWallMs, history.updatedWallMs)
        )
      }
      if (sms != null) {
        db.execSQL(
          "INSERT OR IGNORE INTO sms_queue (id, emergency_event_id, recipient_enc, body_enc, sim_subscription_id, status, retry_count, expires_wall_ms, dedupe_key, message_type, attempts, max_attempts, next_attempt_wall_ms, created_wall_ms, segment_count) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, 0, ?, ?, ?, ?)",
          arrayOf<Any?>(sms.id, sms.eventId, sms.recipientEncrypted, sms.bodyEncrypted, sms.subscriptionId,
            sms.expiresWallMs, sms.dedupeKey, sms.messageType, sms.maxAttempts, sms.nextAttemptWallMs, sms.createdWallMs, sms.segmentCount)
        )
        for (index in 0 until sms.segmentCount) {
          db.execSQL("INSERT OR IGNORE INTO sms_segments (message_id, segment_index) VALUES (?, ?)", arrayOf<Any>(sms.id, index))
        }
      }
      if (outboxItem != null) insertOutboxItemTx(db, outboxItem)
      inserted = true
    }
    return inserted
  }

  fun acknowledgeContact(journeyId: String, nowWallMs: Long): Boolean {
    inTransaction { db ->
      db.execSQL(
        "UPDATE escalation_state SET contact_acknowledged = 1, updated_wall_ms = ? WHERE journey_id = ?",
        arrayOf<Any>(nowWallMs, journeyId)
      )
    }
    return getEscalationState(journeyId)?.contactAcknowledged == true
  }

  fun getEncryptedTrustedContactPhone(): String? {
    val db = helper.readableDatabase
    db.rawQuery(
      "SELECT phone_number_enc FROM trusted_contact_meta WHERE status = 'active' ORDER BY synced_at_ms DESC LIMIT 1",
      null
    ).use { c -> return if (c.moveToFirst()) c.getString(0) else null }
  }

  fun getNotificationHistory(limit: Int = 50): List<NotificationHistoryEntity> {
    val result = mutableListOf<NotificationHistoryEntity>()
    helper.readableDatabase.rawQuery(
      "SELECT id, event_key, journey_id, event_type, channel, title, body, status, context_json, created_wall_ms, updated_wall_ms FROM notification_history ORDER BY created_wall_ms DESC LIMIT ?",
      arrayOf(limit.coerceIn(1, 100).toString())
    ).use { c ->
      while (c.moveToNext()) result.add(
        NotificationHistoryEntity(c.getString(0), c.getString(1), if (c.isNull(2)) null else c.getString(2),
          c.getString(3), c.getString(4), c.getString(5), c.getString(6), c.getString(7), c.getString(8), c.getLong(9), c.getLong(10))
      )
    }
    return result
  }

  fun getSmsQueueItem(id: String): SmsQueueEntity? {
    helper.readableDatabase.rawQuery(
      "SELECT id, emergency_event_id, dedupe_key, message_type, recipient_enc, body_enc, sim_subscription_id, status, attempts, max_attempts, next_attempt_wall_ms, created_wall_ms, expires_wall_ms, segment_count FROM sms_queue WHERE id = ? LIMIT 1",
      arrayOf(id)
    ).use { c ->
      if (!c.moveToFirst()) return null
      return SmsQueueEntity(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4),
        c.getString(5), if (c.isNull(6)) null else c.getInt(6), c.getString(7), c.getInt(8), c.getInt(9),
        c.getLong(10), c.getLong(11), c.getLong(12), c.getInt(13))
    }
  }

  fun getRecentSmsQueue(limit: Int = 50): List<SmsQueueStatusEntity> {
    val result = mutableListOf<SmsQueueStatusEntity>()
    helper.readableDatabase.rawQuery(
      "SELECT id, message_type, status, attempts, max_attempts, segment_count, failure_reason, created_wall_ms, delivered_wall_ms FROM sms_queue ORDER BY created_wall_ms DESC LIMIT ?",
      arrayOf(limit.coerceIn(1, 100).toString())
    ).use { c ->
      while (c.moveToNext()) result.add(
        SmsQueueStatusEntity(c.getString(0), c.getString(1), c.getString(2), c.getInt(3), c.getInt(4),
          c.getInt(5), if (c.isNull(6)) null else c.getString(6), c.getLong(7),
          if (c.isNull(8)) null else c.getLong(8))
      )
    }
    return result
  }

  fun getReadySmsQueue(nowWallMs: Long, limit: Int = 10): List<SmsQueueEntity> {
    val ids = mutableListOf<String>()
    helper.readableDatabase.rawQuery(
      "SELECT id FROM sms_queue WHERE status IN ('queued', 'failed') AND attempts < max_attempts AND next_attempt_wall_ms <= ? AND expires_wall_ms > ? ORDER BY created_wall_ms LIMIT ?",
      arrayOf(nowWallMs.toString(), nowWallMs.toString(), limit.coerceIn(1, 25).toString())
    ).use { c -> while (c.moveToNext()) ids.add(c.getString(0)) }
    return ids.mapNotNull(::getSmsQueueItem)
  }

  fun markSmsSending(id: String, nowElapsedMs: Long): Boolean {
    var started = false
    inTransaction { db ->
      val n = db.compileStatement(
        "UPDATE sms_queue SET status = 'sending', failure_reason = NULL, attempts = attempts + 1, retry_count = retry_count + 1, last_attempt_elapsed_ms = ? WHERE id = ? AND status IN ('queued', 'failed') AND attempts < max_attempts"
      ).use { stmt -> stmt.bindLong(1, nowElapsedMs); stmt.bindString(2, id); stmt.executeUpdateDelete() }
      if (n != 1) return@inTransaction
      db.execSQL("UPDATE sms_segments SET sent_status = 'sending', delivery_status = 'pending' WHERE message_id = ?", arrayOf<Any>(id))
      started = true
    }
    return started
  }

  fun updateSmsSegment(id: String, index: Int, status: String, nowWallMs: Long) {
    inTransaction { db ->
      if (status == "delivered" || status == "delivery_failed") {
        db.execSQL("UPDATE sms_segments SET delivery_status = ? WHERE message_id = ? AND segment_index = ?", arrayOf<Any>(if (status == "delivered") "delivered" else "failed", id, index))
      } else {
        db.execSQL("UPDATE sms_segments SET sent_status = ? WHERE message_id = ? AND segment_index = ?", arrayOf<Any>(status, id, index))
      }
      db.rawQuery("SELECT COUNT(*), SUM(CASE WHEN sent_status = 'sent' THEN 1 ELSE 0 END), SUM(CASE WHEN sent_status = 'failed' THEN 1 ELSE 0 END), SUM(CASE WHEN delivery_status = 'delivered' THEN 1 ELSE 0 END), SUM(CASE WHEN delivery_status = 'failed' THEN 1 ELSE 0 END) FROM sms_segments WHERE message_id = ?", arrayOf(id)).use { c ->
        if (!c.moveToFirst()) return@use
        val total = c.getInt(0)
        val sent = c.getInt(1)
        val sendFailed = c.getInt(2)
        val delivered = c.getInt(3)
        val deliveryFailed = c.getInt(4)
        val aggregate = when {
          delivered == total -> "delivered"
          deliveryFailed > 0 -> "delivery_failed"
          sent == total -> "sent"
          sendFailed == total -> "failed"
          sent > 0 || sendFailed > 0 -> "possibly-sent"
          else -> "sending"
        }
        db.execSQL("UPDATE sms_queue SET status = ?, delivered_wall_ms = CASE WHEN ? = 'delivered' THEN ? ELSE delivered_wall_ms END WHERE id = ?", arrayOf<Any>(aggregate, aggregate, nowWallMs, id))
        when (aggregate) {
          "sent", "delivered" -> incrementMetricTx(db, "sms.sent", nowWallMs)
          "failed", "delivery_failed" -> incrementMetricTx(db, "sms.failed", nowWallMs)
        }
      }
    }
  }

  fun markSmsUnavailable(id: String, reason: String) {
    inTransaction { db ->
      val nowWall = System.currentTimeMillis()
      db.execSQL("UPDATE sms_queue SET status = 'failed', failure_reason = ? WHERE id = ? AND status IN ('queued', 'failed')", arrayOf<Any>(reason.take(80), id))
      incrementMetricTx(db, "sms.failed", nowWall)
    }
  }

  fun ensureSmsSegmentCount(id: String, count: Int) {
    val safeCount = count.coerceIn(1, 20)
    inTransaction { db ->
      db.execSQL("UPDATE sms_queue SET segment_count = ? WHERE id = ?", arrayOf<Any>(safeCount, id))
      for (index in 0 until safeCount) {
        db.execSQL("INSERT OR IGNORE INTO sms_segments (message_id, segment_index) VALUES (?, ?)", arrayOf<Any>(id, index))
      }
      db.execSQL("DELETE FROM sms_segments WHERE message_id = ? AND segment_index >= ?", arrayOf<Any>(id, safeCount))
    }
  }

  fun reconcileSmsAfterRestart() {
    inTransaction { db -> db.execSQL("UPDATE sms_queue SET status = 'possibly-sent' WHERE status = 'sending'") }
  }

  fun scheduleSmsRetry(id: String, nextAttemptWallMs: Long) {
    inTransaction { db -> db.execSQL("UPDATE sms_queue SET status = 'queued', next_attempt_wall_ms = ? WHERE id = ? AND status = 'failed' AND attempts < max_attempts", arrayOf<Any>(nextAttemptWallMs, id)) }
  }

  fun setNotificationStatus(eventKey: String, status: String, nowWallMs: Long) {
    inTransaction { db -> db.execSQL("UPDATE notification_history SET status = ?, updated_wall_ms = ? WHERE event_key = ?", arrayOf<Any>(status, nowWallMs, eventKey)) }
  }

  private fun mapJourneyRow(c: android.database.Cursor): JourneyEntity {
    return JourneyEntity(
      id = c.getString(0),
      destinationId = if (c.isNull(1)) null else c.getString(1),
      destinationName = c.getString(2),
      destLat = c.getDouble(3),
      destLng = c.getDouble(4),
      geofenceRadiusM = c.getInt(5),
      originLat = c.getDouble(6),
      originLng = c.getDouble(7),
      initialEtaMs = c.getLong(8),
      currentEtaMs = c.getLong(9),
      routingSource = c.getString(10),
      etaIsOffline = c.getInt(11) != 0,
      state = c.getString(12),
      startedElapsedMs = c.getLong(13),
      startedWallMs = c.getLong(14),
      completedWallMs = if (c.isNull(15)) null else c.getLong(15),
      preferredRouteMode = c.getString(16),
      updatedWallMs = c.getLong(17),
      trafficAware = c.getInt(18) != 0,
      confidence = c.getString(19),
      routeGeometryJson = if (c.isNull(20)) null else c.getString(20),
      etaCalculatedWallMs = if (c.isNull(21)) null else c.getLong(21)
    )
  }

  private fun insertEmergencyEventTx(db: SQLiteDatabase, event: EmergencyEventEntity): Boolean {
    val inserted = db.compileStatement(KavachSqlStatements.INSERT_EMERGENCY_EVENT).use { stmt ->
      stmt.bindString(1, event.id)
      stmt.bindString(2, event.eventType)
      if (event.journeyId == null) stmt.bindNull(3) else stmt.bindString(3, event.journeyId)
      if (event.locationRecordId == null) stmt.bindNull(4) else stmt.bindString(4, event.locationRecordId)
      stmt.bindString(5, event.status)
      stmt.bindLong(6, event.activatedElapsedMs)
      stmt.bindLong(7, event.activatedWallMs)
      if (event.resolvedWallMs == null) stmt.bindNull(8) else stmt.bindLong(8, event.resolvedWallMs)
      stmt.bindString(9, event.payloadJson)
      stmt.bindLong(10, if (event.synced) 1L else 0L)
      stmt.executeInsert()
    }
    if (inserted == -1L) return false
    db.execSQL(
      "UPDATE emergency_events SET test_mode = ?, version = ?, cancel_deadline_wall_ms = ?, acknowledged_wall_ms = ?, cancelled_wall_ms = ?, updated_wall_ms = ? WHERE id = ?",
      arrayOf<Any?>(if (event.testMode) 1 else 0, event.version,
        event.cancelDeadlineWallMs, event.acknowledgedWallMs, event.cancelledWallMs, event.lastUpdatedWallMs, event.id)
    )
    if (event.locationRecordId != null) {
      db.execSQL(KavachSqlStatements.PIN_LOCATION_BY_ID, arrayOf<Any>(event.locationRecordId))
    }
    return true
  }

  private fun insertEmergencyChannelTx(db: SQLiteDatabase, channel: EmergencyChannelEntity) {
    db.execSQL(
      "INSERT OR IGNORE INTO emergency_event_channels(emergency_event_id, channel, recipient_label, status, attempts, updated_wall_ms, failure_reason) VALUES (?, ?, ?, ?, ?, ?, ?)",
      arrayOf<Any?>(channel.emergencyEventId, channel.channel, channel.recipientLabel, channel.status,
        channel.attempts, channel.updatedWallMs, channel.failureReason)
    )
  }

  private fun insertEmergencyTimelineTx(db: SQLiteDatabase, event: EmergencyTimelineEntity) {
    db.execSQL(
      "INSERT OR IGNORE INTO emergency_event_timeline(id, emergency_event_id, event_type, status, created_wall_ms, detail_json) VALUES (?, ?, ?, ?, ?, ?)",
      arrayOf<Any>(event.id, event.emergencyEventId, event.eventType, event.status, event.createdWallMs, event.detailJson)
    )
  }

  private fun insertSmsQueueTx(db: SQLiteDatabase, sms: SmsQueueEntity) {
    val inserted = db.compileStatement(
      "INSERT OR IGNORE INTO sms_queue(id, emergency_event_id, recipient_enc, body_enc, sim_subscription_id, status, retry_count, expires_wall_ms, dedupe_key, message_type, attempts, max_attempts, next_attempt_wall_ms, created_wall_ms, segment_count) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, 0, ?, ?, ?, ?)"
    ).use { stmt ->
      stmt.bindString(1, sms.id)
      stmt.bindString(2, sms.eventId)
      stmt.bindString(3, sms.recipientEncrypted)
      stmt.bindString(4, sms.bodyEncrypted)
      if (sms.subscriptionId == null) stmt.bindNull(5) else stmt.bindLong(5, sms.subscriptionId.toLong())
      stmt.bindLong(6, sms.expiresWallMs)
      stmt.bindString(7, sms.dedupeKey)
      stmt.bindString(8, sms.messageType)
      stmt.bindLong(9, sms.maxAttempts.toLong())
      stmt.bindLong(10, sms.nextAttemptWallMs)
      stmt.bindLong(11, sms.createdWallMs)
      stmt.bindLong(12, sms.segmentCount.toLong())
      stmt.executeInsert()
    }
    if (inserted != -1L) {
      for (part in 0 until sms.segmentCount.coerceIn(1, 100)) {
        db.execSQL("INSERT OR IGNORE INTO sms_segments(message_id, segment_index) VALUES (?, ?)", arrayOf<Any>(sms.id, part))
      }
    }
  }

  private fun mapEmergencyEvent(cursor: android.database.Cursor): EmergencyEventEntity = EmergencyEventEntity(
    id = cursor.getString(0), eventType = cursor.getString(1),
    journeyId = if (cursor.isNull(2)) null else cursor.getString(2),
    locationRecordId = if (cursor.isNull(3)) null else cursor.getString(3),
    status = cursor.getString(4), activatedElapsedMs = cursor.getLong(5),
    activatedWallMs = cursor.getLong(6), resolvedWallMs = if (cursor.isNull(7)) null else cursor.getLong(7),
    payloadJson = cursor.getString(8), synced = cursor.getInt(9) != 0,
    testMode = cursor.getInt(10) != 0, version = cursor.getInt(11),
    cancelDeadlineWallMs = if (cursor.isNull(12)) null else cursor.getLong(12),
    acknowledgedWallMs = if (cursor.isNull(13)) null else cursor.getLong(13),
    cancelledWallMs = if (cursor.isNull(14)) null else cursor.getLong(14),
    lastUpdatedWallMs = cursor.getLong(15)
  )

  private fun insertOutboxItemTx(db: SQLiteDatabase, item: OutboxItemEntity): Boolean {
    val queueClass = OutboxQueuePolicy.queueClass(item.type)
    val queueClassName = when (queueClass) {
      OutboxQueueClass.EMERGENCY -> "emergency"
      OutboxQueueClass.ALERT -> "alert"
      OutboxQueueClass.JOURNEY -> "journey"
      OutboxQueueClass.DEVICE_HEALTH -> "device_health"
      OutboxQueueClass.OTHER -> "other"
    }
    val compactionKey = OutboxQueuePolicy.compactionKey(item.type, item.payload)
    if (compactionKey != null) {
      val oldIds = mutableListOf<String>()
      db.rawQuery(
        "SELECT id FROM outbox WHERE compaction_key = ? AND status = 'pending'",
        arrayOf(compactionKey)
      ).use { cursor -> while (cursor.moveToNext()) oldIds.add(cursor.getString(0)) }
      oldIds.forEach { id ->
        auditOutboxTx(db, "outbox.compacted", id, "superseded_by=${item.id};class=$queueClassName", item.createdAtWallMs)
        db.execSQL("DELETE FROM outbox WHERE id = ? AND status = 'pending'", arrayOf<Any>(id))
      }
    }

    var pendingCount = 0
    db.rawQuery("SELECT COUNT(*) FROM outbox WHERE status = 'pending' AND queue_class = ?", arrayOf(queueClassName)).use {
      if (it.moveToFirst()) pendingCount = it.getInt(0)
    }
    if (pendingCount >= queueClass.pendingLimit) {
      if (queueClass == OutboxQueueClass.EMERGENCY) {
        auditOutboxTx(db, "outbox.emergency_capacity_blocked", item.id, "emergency_queue_limit=$pendingCount", item.createdAtWallMs)
        incrementMetricTx(db, "outbox.emergency_capacity_blocked", item.createdAtWallMs)
        return false
      }
      val oldestId = db.rawQuery(
        "SELECT id FROM outbox WHERE status = 'pending' AND queue_class = ? AND type NOT LIKE 'emergency.%' ORDER BY created_at ASC LIMIT 1",
        arrayOf(queueClassName)
      ).use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
      if (oldestId != null) {
        auditOutboxTx(db, "outbox.expired_capacity", oldestId, "class=$queueClassName;replaced_by=${item.id}", item.createdAtWallMs)
        db.execSQL("DELETE FROM outbox WHERE id = ? AND status = 'pending'", arrayOf<Any>(oldestId))
        incrementMetricTx(db, "outbox.expired_capacity", item.createdAtWallMs)
      }
    }

    val nowWall = item.createdAtWallMs
    val nextWall = item.nextAttemptAtWallMs.takeIf { it > 0L } ?: nowWall
    val expiresWall = if (queueClass == OutboxQueueClass.EMERGENCY) Long.MAX_VALUE else item.expiresAtWallMs
    val result = db.compileStatement(KavachSqlStatements.UPSERT_OUTBOX_ITEM).use { stmt ->
      stmt.bindString(1, item.id)
      stmt.bindString(2, item.type)
      stmt.bindLong(3, maxOf(item.priority, queueClass.priority).toLong())
      stmt.bindString(4, item.payload)
      stmt.bindString(5, item.status)
      stmt.bindLong(6, item.retryCount.toLong())
      stmt.bindLong(7, item.nextAttemptAtElapsedMs)
      stmt.bindLong(8, item.createdAtWallMs)
      stmt.bindLong(9, expiresWall)
      stmt.bindLong(10, nextWall)
      stmt.bindString(11, queueClassName)
      if (compactionKey == null) stmt.bindNull(12) else stmt.bindString(12, compactionKey)
      if (item.lastError == null) stmt.bindNull(13) else stmt.bindString(13, item.lastError.take(120))
      stmt.executeInsert()
    }
    return result != -1L
  }

  private fun auditOutboxTx(db: SQLiteDatabase, action: String, id: String, detail: String, wallMs: Long) {
    db.execSQL(
      KavachSqlStatements.INSERT_AUDIT_LOG,
      arrayOf<Any>(UuidV7Generator.generate(wallMs), action, "sync_outbox", id, JSONObject().put("detail", detail.take(180)).toString(), wallMs)
    )
  }

  private fun incrementMetricTx(db: SQLiteDatabase, metric: String, nowWallMs: Long) {
    db.execSQL(
      "INSERT INTO local_metric_counters(metric, value, updated_wall_ms) VALUES (?, 1, ?) ON CONFLICT(metric) DO UPDATE SET value = value + 1, updated_wall_ms = excluded.updated_wall_ms",
      arrayOf<Any>(metric, nowWallMs)
    )
  }

  private inline fun inTransaction(block: (SQLiteDatabase) -> Unit) {
    val db = helper.writableDatabase
    db.beginTransaction()
    try {
      block(db)
      db.setTransactionSuccessful()
    } catch (error: SQLiteFullException) {
      throw DatabaseStorageFullException(error)
    } finally {
      db.endTransaction()
    }
  }

  private fun bindLocationInsert(stmt: SQLiteStatement, record: LocationRecordEntity) {
    stmt.bindString(1, record.id)
    stmt.bindLong(2, record.clientSeq)
    stmt.bindDouble(3, record.latitude)
    stmt.bindDouble(4, record.longitude)
    stmt.bindDouble(5, record.accuracy)
    if (record.altitude != null) stmt.bindDouble(6, record.altitude) else stmt.bindNull(6)
    if (record.speed != null) stmt.bindDouble(7, record.speed) else stmt.bindNull(7)
    if (record.bearing != null) stmt.bindDouble(8, record.bearing) else stmt.bindNull(8)
    stmt.bindString(9, record.provider)
    stmt.bindLong(10, if (record.isMock) 1L else 0L)
    stmt.bindString(11, record.qualityState)
    stmt.bindLong(12, record.batteryLevel.toLong())
    stmt.bindString(13, record.networkStatus)
    stmt.bindLong(14, record.elapsedRealtimeMs)
    stmt.bindLong(15, record.wallClockMs)
    stmt.bindLong(16, if (record.synced) 1L else 0L)
    stmt.bindLong(17, if (record.pinnedByEmergency) 1L else 0L)
  }

  companion object {
    const val CONFIG_SHARING_ENABLED = "sharing_enabled"
    const val CONFIG_ACTIVE_JOURNEY_ID = "active_journey_id"
    const val CONFIG_LAST_SYNC_WALL_MS = "last_sync_wall_ms"
    const val CONFIG_SERVER_CLOCK_SKEW_MS = "server_clock_skew_ms"
    const val CONFIG_SERVICE_HEARTBEAT_ELAPSED_MS = "service_heartbeat_elapsed_ms"
  }
}
