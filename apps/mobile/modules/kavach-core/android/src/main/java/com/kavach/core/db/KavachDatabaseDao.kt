package com.kavach.core.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteStatement
import java.util.UUID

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
  val synced: Boolean = false
)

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
  val expiresAtWallMs: Long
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

  fun enqueueOutboxItem(item: OutboxItemEntity) {
    inTransaction { db ->
      db.execSQL(
        KavachSqlStatements.UPSERT_OUTBOX_ITEM,
        arrayOf<Any>(
          item.id,
          item.type,
          item.priority,
          item.payload,
          item.status,
          item.retryCount,
          item.nextAttemptAtElapsedMs,
          item.createdAtWallMs,
          item.expiresAtWallMs
        )
      )
    }
  }

  fun getReadyOutboxItems(nowElapsedMs: Long, nowWallMs: Long, limit: Int = 50): List<OutboxItemEntity> {
    val db = helper.readableDatabase
    val items = mutableListOf<OutboxItemEntity>()
    db.rawQuery(
      KavachSqlStatements.SELECT_READY_OUTBOX_ITEMS,
      arrayOf(nowElapsedMs.toString(), nowWallMs.toString(), limit.coerceIn(1, 100).toString())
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
            expiresAtWallMs = c.getLong(8)
          )
        )
      }
    }
    return items
  }

  fun markOutboxRetry(id: String, nextRetryCount: Int, nextAttemptAtElapsedMs: Long) {
    inTransaction { db ->
      db.execSQL(
        "UPDATE outbox SET retry_count = ?, next_attempt_at = ? WHERE id = ?",
        arrayOf<Any>(nextRetryCount, nextAttemptAtElapsedMs, id)
      )
    }
  }

  fun markOutboxStatus(id: String, status: String) {
    inTransaction { db ->
      db.execSQL("UPDATE outbox SET status = ? WHERE id = ?", arrayOf<Any>(status, id))
    }
  }

  fun insertEmergencyEventAndPinLocation(event: EmergencyEventEntity) {
    inTransaction { db ->
      db.compileStatement(KavachSqlStatements.INSERT_EMERGENCY_EVENT).use { stmt ->
        stmt.bindString(1, event.id)
        stmt.bindString(2, event.eventType)
        if (event.journeyId != null) stmt.bindString(3, event.journeyId) else stmt.bindNull(3)
        if (event.locationRecordId != null) {
          stmt.bindString(4, event.locationRecordId)
        } else {
          stmt.bindNull(4)
        }
        stmt.bindString(5, event.status)
        stmt.bindLong(6, event.activatedElapsedMs)
        stmt.bindLong(7, event.activatedWallMs)
        if (event.resolvedWallMs != null) {
          stmt.bindLong(8, event.resolvedWallMs)
        } else {
          stmt.bindNull(8)
        }
        stmt.bindString(9, event.payloadJson)
        stmt.bindLong(10, if (event.synced) 1L else 0L)
        stmt.executeInsert()
      }
      if (event.locationRecordId != null) {
        db.execSQL(KavachSqlStatements.PIN_LOCATION_BY_ID, arrayOf<Any>(event.locationRecordId))
      }
    }
  }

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

      db.execSQL(
        KavachSqlStatements.UPSERT_OUTBOX_ITEM,
        arrayOf<Any>(
          outboxItem.id,
          outboxItem.type,
          outboxItem.priority,
          outboxItem.payload,
          outboxItem.status,
          outboxItem.retryCount,
          outboxItem.nextAttemptAtElapsedMs,
          outboxItem.createdAtWallMs,
          outboxItem.expiresAtWallMs
        )
      )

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
        db.execSQL(
          KavachSqlStatements.UPSERT_OUTBOX_ITEM,
          arrayOf<Any>(
            outboxItem.id,
            outboxItem.type,
            outboxItem.priority,
            outboxItem.payload,
            outboxItem.status,
            outboxItem.retryCount,
            outboxItem.nextAttemptAtElapsedMs,
            outboxItem.createdAtWallMs,
            outboxItem.expiresAtWallMs
          )
        )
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
        db.execSQL(
          KavachSqlStatements.UPSERT_OUTBOX_ITEM,
          arrayOf<Any>(
            outboxItem.id,
            outboxItem.type,
            outboxItem.priority,
            outboxItem.payload,
            outboxItem.status,
            outboxItem.retryCount,
            outboxItem.nextAttemptAtElapsedMs,
            outboxItem.createdAtWallMs,
            outboxItem.expiresAtWallMs
          )
        )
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

  private inline fun inTransaction(block: (SQLiteDatabase) -> Unit) {
    val db = helper.writableDatabase
    db.beginTransaction()
    try {
      block(db)
      db.setTransactionSuccessful()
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
