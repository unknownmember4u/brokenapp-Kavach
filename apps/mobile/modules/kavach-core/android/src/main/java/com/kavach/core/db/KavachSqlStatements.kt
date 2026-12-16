package com.kavach.core.db

/**
 * Shared SQL statements for kavach-core DAO and JVM sqlite-jdbc tests so query behavior
 * and retention rules are verified identically on JVM and Android SQLiteOpenHelper.
 */
object KavachSqlStatements {
  const val UPSERT_APP_CONFIG = """
    INSERT INTO app_config (key, value_json, updated_elapsed_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_elapsed_ms = excluded.updated_elapsed_ms
  """

  const val SELECT_APP_CONFIG = "SELECT value_json FROM app_config WHERE key = ? LIMIT 1"

  const val INSERT_LOCATION_RECORD = """
    INSERT OR IGNORE INTO location_records (
      id, client_seq, latitude, longitude, accuracy, altitude, speed, bearing,
      provider, is_mock, quality_state, battery_level, network_status,
      elapsed_realtime_ms, wall_clock_ms, synced, pinned_by_emergency
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val SELECT_LATEST_LOCATION = """
    SELECT id, client_seq, latitude, longitude, accuracy, altitude, speed, bearing,
      provider, is_mock, quality_state, battery_level, network_status,
      elapsed_realtime_ms, wall_clock_ms, synced, pinned_by_emergency
    FROM location_records
    ORDER BY wall_clock_ms DESC, client_seq DESC
    LIMIT 1
  """

  const val SELECT_UNSYNCED_LOCATIONS = """
    SELECT id, client_seq, latitude, longitude, accuracy, altitude, speed, bearing,
      provider, is_mock, quality_state, battery_level, network_status,
      elapsed_realtime_ms, wall_clock_ms, synced, pinned_by_emergency
    FROM location_records
    WHERE synced = 0
    ORDER BY client_seq ASC, wall_clock_ms ASC
    LIMIT ?
  """

  const val COUNT_UNSYNCED_LOCATIONS = """
    SELECT COUNT(*) FROM location_records WHERE synced = 0
  """

  const val UPSERT_OUTBOX_ITEM = """
    INSERT OR IGNORE INTO outbox (
      id, type, priority, payload, status, retry_count, next_attempt_at, created_at, expires_at,
      next_attempt_wall_ms, queue_class, compaction_key, last_error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val SELECT_READY_OUTBOX_ITEMS = """
    SELECT id, type, priority, payload, status, retry_count, next_attempt_at, created_at, expires_at,
      next_attempt_wall_ms, last_error
    FROM outbox
    WHERE status = 'pending'
      AND next_attempt_wall_ms <= ?
      AND (type LIKE 'emergency.%' OR expires_at > ?)
    ORDER BY CASE queue_class
      WHEN 'emergency' THEN 1
      WHEN 'alert' THEN 2
      WHEN 'journey' THEN 3
      WHEN 'device_health' THEN 4
      ELSE 5
    END ASC, priority DESC, created_at ASC
    LIMIT ?
  """

  const val INSERT_EMERGENCY_EVENT = """
    INSERT OR IGNORE INTO emergency_events (
      id, event_type, journey_id, location_record_id, status,
      activated_elapsed_ms, activated_wall_ms, resolved_wall_ms, payload_json, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val PIN_LOCATION_BY_ID = """
    UPDATE location_records SET pinned_by_emergency = 1 WHERE id = ?
  """

  const val INSERT_HEALTH_SNAPSHOT = """
    INSERT OR REPLACE INTO device_health_snapshots (
      id, battery_level, is_charging, gps_state, fine_location_granted,
      background_location_granted, notifications_granted, sms_granted,
      battery_opt_ignored, connectivity_state, last_fix_wall_ms, last_sync_wall_ms,
      service_running, service_heartbeat_elapsed_ms, recorded_wall_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val SELECT_LATEST_HEALTH_SNAPSHOT = """
    SELECT id, battery_level, is_charging, gps_state, fine_location_granted,
      background_location_granted, notifications_granted, sms_granted,
      battery_opt_ignored, connectivity_state, last_fix_wall_ms, last_sync_wall_ms,
      service_running, service_heartbeat_elapsed_ms, recorded_wall_ms
    FROM device_health_snapshots
    ORDER BY recorded_wall_ms DESC
    LIMIT 1
  """

  const val INSERT_RECOVERY_EVENT = """
    INSERT OR IGNORE INTO recovery_events (
      id, trigger_source, restored_sharing_enabled, restored_journey_id,
      outcome, detail, elapsed_realtime_ms, wall_clock_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val INSERT_AUDIT_LOG = """
    INSERT OR IGNORE INTO local_audit_log (
      id, action, resource_type, resource_id, metadata_json, wall_clock_ms
    ) VALUES (?, ?, ?, ?, ?, ?)
  """

  // Retention cleanup SQL: never evicts pinned_by_emergency = 1 or unsynced emergency_events.
  const val DELETE_EXPIRED_SYNCED_LOCATIONS = """
    DELETE FROM location_records
    WHERE pinned_by_emergency = 0
      AND synced = 1
      AND wall_clock_ms < ?
  """

  const val DELETE_EXCESS_LOCATIONS = """
    DELETE FROM location_records
    WHERE pinned_by_emergency = 0
      AND id NOT IN (
        SELECT id FROM location_records
        ORDER BY wall_clock_ms DESC, client_seq DESC
        LIMIT ?
      )
  """

  const val DELETE_EXPIRED_SYNCED_EMERGENCIES = """
    DELETE FROM emergency_events
    WHERE synced = 1
      AND activated_wall_ms < ?
  """

  const val DELETE_EXCESS_AUDIT_LOGS = """
    DELETE FROM local_audit_log
    WHERE id NOT IN (
      SELECT id FROM local_audit_log
      ORDER BY wall_clock_ms DESC
      LIMIT ?
    )
  """

  const val DELETE_EXCESS_HEALTH_SNAPSHOTS = """
    DELETE FROM device_health_snapshots
    WHERE id NOT IN (
      SELECT id FROM device_health_snapshots
      ORDER BY recorded_wall_ms DESC
      LIMIT ?
    )
  """

  const val DELETE_EXCESS_RECOVERY_EVENTS = """
    DELETE FROM recovery_events
    WHERE id NOT IN (
      SELECT id FROM recovery_events
      ORDER BY wall_clock_ms DESC
      LIMIT ?
    )
  """

  const val UPSERT_SAVED_DESTINATION = """
    INSERT INTO saved_destinations (
      id, name, address, latitude, longitude, geofence_radius_m,
      preferred_route_mode, updated_at_ms, category, is_default
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      address = excluded.address,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      geofence_radius_m = excluded.geofence_radius_m,
      preferred_route_mode = excluded.preferred_route_mode,
      updated_at_ms = excluded.updated_at_ms,
      category = excluded.category,
      is_default = excluded.is_default
  """

  const val UPSERT_RECENT_DESTINATION = """
    INSERT INTO recent_destinations (
      id, name, address, latitude, longitude, geofence_radius_m,
      preferred_route_mode, last_used_wall_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      address = excluded.address,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      geofence_radius_m = excluded.geofence_radius_m,
      preferred_route_mode = excluded.preferred_route_mode,
      last_used_wall_ms = excluded.last_used_wall_ms
  """

  const val DELETE_EXCESS_RECENT_DESTINATIONS = """
    DELETE FROM recent_destinations
    WHERE id NOT IN (
      SELECT id FROM recent_destinations
      ORDER BY last_used_wall_ms DESC
      LIMIT 25
    )
  """

  const val INSERT_JOURNEY = """
    INSERT INTO journeys (
      id, destination_id, destination_name, dest_lat, dest_lng, geofence_radius_m,
      origin_lat, origin_lng, initial_eta_ms, current_eta_ms, routing_source,
      eta_is_offline, state, started_elapsed_ms, started_wall_ms, completed_wall_ms,
      preferred_route_mode, updated_wall_ms, traffic_aware, confidence,
      route_geometry_json, eta_calculated_wall_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  """

  const val UPSERT_ROUTE_CACHE = """
    INSERT INTO route_cache (
      cache_key, origin_lat, origin_lng, dest_lat, dest_lng, polyline_enc,
      duration_s, distance_m, cached_wall_ms, expires_wall_ms, mode,
      routing_source, traffic_aware, confidence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      polyline_enc = excluded.polyline_enc,
      duration_s = excluded.duration_s,
      distance_m = excluded.distance_m,
      cached_wall_ms = excluded.cached_wall_ms,
      expires_wall_ms = excluded.expires_wall_ms,
      routing_source = excluded.routing_source,
      traffic_aware = excluded.traffic_aware,
      confidence = excluded.confidence
  """

  const val DELETE_EXPIRED_AND_EXCESS_ROUTE_CACHE = """
    DELETE FROM route_cache
    WHERE expires_wall_ms <= ?
      OR cache_key NOT IN (
        SELECT cache_key FROM route_cache
        ORDER BY cached_wall_ms DESC
        LIMIT 100
      )
  """

  const val INSERT_JOURNEY_EVENT = """
    INSERT OR IGNORE INTO journey_events (
      id, journey_id, event_type, payload_json, created_elapsed_ms, created_wall_ms, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  """

  const val UPSERT_JOURNEY_PROGRESS = """
    INSERT INTO journey_progress (
      journey_id, distance_remaining_m, route_progress, movement_state,
      quality_state, connectivity_state, updated_elapsed_ms, updated_wall_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(journey_id) DO UPDATE SET
      distance_remaining_m = excluded.distance_remaining_m,
      route_progress = excluded.route_progress,
      movement_state = excluded.movement_state,
      quality_state = excluded.quality_state,
      connectivity_state = excluded.connectivity_state,
      updated_elapsed_ms = excluded.updated_elapsed_ms,
      updated_wall_ms = excluded.updated_wall_ms
  """
}
