package com.kavach.core.db

/**
 * Versioned SQL-first local SQLite schema migrations owned exclusively by kavach-core.
 * Pure Kotlin definitions allow deterministic JVM verification via SQLite JDBC as well as
 * Android SQLiteOpenHelper execution on device.
 */
data class SchemaMigration(
  val version: Int,
  val name: String,
  val statements: List<String>
)

object KavachSchemaMigrations {
  const val CURRENT_VERSION: Int = 7

  val migrations: List<SchemaMigration> = listOf(
    SchemaMigration(
      version = 1,
      name = "0001_initial_kavach_core_schema",
      statements = listOf(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS app_config (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_elapsed_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS trusted_contact_meta (
          id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          phone_number_enc TEXT NOT NULL,
          permission_scope_json TEXT NOT NULL,
          status TEXT NOT NULL,
          synced_at_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS saved_destinations (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          address TEXT,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          geofence_radius_m INTEGER NOT NULL DEFAULT 100,
          preferred_route_mode TEXT NOT NULL DEFAULT 'driving',
          updated_at_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS journeys (
          id TEXT PRIMARY KEY,
          destination_id TEXT,
          destination_name TEXT NOT NULL,
          dest_lat REAL NOT NULL,
          dest_lng REAL NOT NULL,
          geofence_radius_m INTEGER NOT NULL,
          origin_lat REAL NOT NULL,
          origin_lng REAL NOT NULL,
          initial_eta_ms INTEGER NOT NULL,
          current_eta_ms INTEGER NOT NULL,
          routing_source TEXT NOT NULL,
          eta_is_offline INTEGER NOT NULL,
          state TEXT NOT NULL,
          started_elapsed_ms INTEGER NOT NULL,
          started_wall_ms INTEGER NOT NULL,
          completed_wall_ms INTEGER
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS journey_events (
          id TEXT PRIMARY KEY,
          journey_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_elapsed_ms INTEGER NOT NULL,
          created_wall_ms INTEGER NOT NULL,
          synced INTEGER NOT NULL DEFAULT 0
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_journey_events_journey
          ON journey_events(journey_id, created_wall_ms DESC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS location_records (
          id TEXT PRIMARY KEY,
          client_seq INTEGER NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          accuracy REAL NOT NULL,
          altitude REAL,
          speed REAL,
          bearing REAL,
          provider TEXT NOT NULL,
          is_mock INTEGER NOT NULL DEFAULT 0,
          quality_state TEXT NOT NULL,
          battery_level INTEGER NOT NULL,
          network_status TEXT NOT NULL,
          elapsed_realtime_ms INTEGER NOT NULL,
          wall_clock_ms INTEGER NOT NULL,
          synced INTEGER NOT NULL DEFAULT 0,
          pinned_by_emergency INTEGER NOT NULL DEFAULT 0
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_location_records_time
          ON location_records(wall_clock_ms DESC)
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_location_records_unsynced
          ON location_records(synced, client_seq ASC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS outbox (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          priority INTEGER NOT NULL DEFAULT 0,
          payload TEXT NOT NULL,
          status TEXT NOT NULL,
          retry_count INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_outbox_pending
          ON outbox(status, priority DESC, next_attempt_at ASC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS sms_queue (
          id TEXT PRIMARY KEY,
          emergency_event_id TEXT NOT NULL,
          recipient_enc TEXT NOT NULL,
          body_enc TEXT NOT NULL,
          sim_subscription_id INTEGER,
          status TEXT NOT NULL,
          retry_count INTEGER NOT NULL DEFAULT 0,
          last_attempt_elapsed_ms INTEGER,
          delivered_wall_ms INTEGER,
          expires_wall_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS emergency_events (
          id TEXT PRIMARY KEY,
          event_type TEXT NOT NULL,
          journey_id TEXT,
          location_record_id TEXT,
          status TEXT NOT NULL,
          activated_elapsed_ms INTEGER NOT NULL,
          activated_wall_ms INTEGER NOT NULL,
          resolved_wall_ms INTEGER,
          payload_json TEXT NOT NULL,
          synced INTEGER NOT NULL DEFAULT 0
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS escalation_state (
          id TEXT PRIMARY KEY,
          journey_id TEXT NOT NULL,
          stage INTEGER NOT NULL,
          next_trigger_elapsed_ms INTEGER,
          last_notified_elapsed_ms INTEGER,
          acknowledged_at_wall_ms INTEGER
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS route_cache (
          cache_key TEXT PRIMARY KEY,
          origin_lat REAL NOT NULL,
          origin_lng REAL NOT NULL,
          dest_lat REAL NOT NULL,
          dest_lng REAL NOT NULL,
          polyline_enc TEXT NOT NULL,
          duration_s INTEGER NOT NULL,
          distance_m INTEGER NOT NULL,
          cached_wall_ms INTEGER NOT NULL,
          expires_wall_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS local_audit_log (
          id TEXT PRIMARY KEY,
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          metadata_json TEXT NOT NULL,
          wall_clock_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_local_audit_log_time
          ON local_audit_log(wall_clock_ms DESC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS map_pack_manifest (
          pack_id TEXT PRIMARY KEY,
          region_name TEXT NOT NULL,
          format TEXT NOT NULL,
          version TEXT NOT NULL,
          bytes_total INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          status TEXT NOT NULL,
          updated_wall_ms INTEGER NOT NULL
        )
        """.trimIndent()
      )
    ),
    SchemaMigration(
      version = 2,
      name = "0002_phase1_health_and_recovery",
      statements = listOf(
        """
        CREATE TABLE IF NOT EXISTS device_health_snapshots (
          id TEXT PRIMARY KEY,
          battery_level INTEGER NOT NULL,
          is_charging INTEGER NOT NULL,
          gps_state TEXT NOT NULL,
          fine_location_granted INTEGER NOT NULL,
          background_location_granted INTEGER NOT NULL,
          notifications_granted INTEGER NOT NULL,
          sms_granted INTEGER NOT NULL,
          battery_opt_ignored INTEGER NOT NULL,
          connectivity_state TEXT NOT NULL,
          last_fix_wall_ms INTEGER,
          last_sync_wall_ms INTEGER,
          service_running INTEGER NOT NULL,
          service_heartbeat_elapsed_ms INTEGER,
          recorded_wall_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_device_health_snapshots_time
          ON device_health_snapshots(recorded_wall_ms DESC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS recovery_events (
          id TEXT PRIMARY KEY,
          trigger_source TEXT NOT NULL,
          restored_sharing_enabled INTEGER NOT NULL,
          restored_journey_id TEXT,
          outcome TEXT NOT NULL,
          detail TEXT NOT NULL,
          elapsed_realtime_ms INTEGER NOT NULL,
          wall_clock_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_recovery_events_time
          ON recovery_events(wall_clock_ms DESC)
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_location_records_retention
          ON location_records(pinned_by_emergency, synced, wall_clock_ms DESC)
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_emergency_events_retention
          ON emergency_events(synced, activated_wall_ms DESC)
        """.trimIndent()
      )
    ),
    SchemaMigration(
      version = 3,
      name = "0003_phase4_journeys_and_destinations",
      statements = listOf(
        """
        ALTER TABLE saved_destinations ADD COLUMN category TEXT NOT NULL DEFAULT 'custom'
        """.trimIndent(),
        """
        ALTER TABLE saved_destinations ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS recent_destinations (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          address TEXT,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          geofence_radius_m INTEGER NOT NULL DEFAULT 100,
          preferred_route_mode TEXT NOT NULL DEFAULT 'driving',
          last_used_wall_ms INTEGER NOT NULL
        )
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_recent_destinations_used
          ON recent_destinations(last_used_wall_ms DESC)
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN preferred_route_mode TEXT NOT NULL DEFAULT 'driving'
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN updated_wall_ms INTEGER NOT NULL DEFAULT 0
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_journeys_state
          ON journeys(state, started_wall_ms DESC)
        """.trimIndent(),
        """
        CREATE TABLE IF NOT EXISTS journey_progress (
          journey_id TEXT PRIMARY KEY,
          distance_remaining_m REAL NOT NULL,
          route_progress REAL NOT NULL,
          movement_state TEXT NOT NULL,
          quality_state TEXT NOT NULL,
          connectivity_state TEXT NOT NULL,
          updated_elapsed_ms INTEGER NOT NULL,
          updated_wall_ms INTEGER NOT NULL
        )
        """.trimIndent()
      )
    ),
    SchemaMigration(
      version = 4,
      name = "0004_phase5_route_cache_and_eta",
      statements = listOf(
        """
        ALTER TABLE route_cache ADD COLUMN mode TEXT NOT NULL DEFAULT 'driving'
        """.trimIndent(),
        """
        ALTER TABLE route_cache ADD COLUMN routing_source TEXT NOT NULL DEFAULT 'cached_route'
        """.trimIndent(),
        """
        ALTER TABLE route_cache ADD COLUMN traffic_aware INTEGER NOT NULL DEFAULT 0
        """.trimIndent(),
        """
        ALTER TABLE route_cache ADD COLUMN confidence TEXT NOT NULL DEFAULT 'medium'
        """.trimIndent(),
        """
        CREATE INDEX IF NOT EXISTS idx_route_cache_expires
          ON route_cache(expires_wall_ms)
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN traffic_aware INTEGER NOT NULL DEFAULT 0
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN confidence TEXT NOT NULL DEFAULT 'low'
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN route_geometry_json TEXT
        """.trimIndent(),
        """
        ALTER TABLE journeys ADD COLUMN eta_calculated_wall_ms INTEGER
        """.trimIndent()
      )
    ),
    SchemaMigration(
      version = 5,
      name = "0005_phase6_notifications_sms_escalation",
      statements = listOf(
        "ALTER TABLE escalation_state ADD COLUMN eta_wall_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE escalation_state ADD COLUMN deadline_wall_ms INTEGER",
        "ALTER TABLE escalation_state ADD COLUMN contact_acknowledged INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE escalation_state ADD COLUMN response_key TEXT",
        "ALTER TABLE escalation_state ADD COLUMN response TEXT",
        "ALTER TABLE escalation_state ADD COLUMN updated_wall_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE escalation_state ADD COLUMN first_after_eta_ms INTEGER NOT NULL DEFAULT 180000",
        "ALTER TABLE escalation_state ADD COLUMN reminder_after_ms INTEGER NOT NULL DEFAULT 300000",
        "ALTER TABLE escalation_state ADD COLUMN final_after_ms INTEGER NOT NULL DEFAULT 300000",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_escalation_state_journey ON escalation_state(journey_id)",
        "ALTER TABLE sms_queue ADD COLUMN dedupe_key TEXT",
        "ALTER TABLE sms_queue ADD COLUMN message_type TEXT NOT NULL DEFAULT 'custom'",
        "ALTER TABLE sms_queue ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE sms_queue ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3",
        "ALTER TABLE sms_queue ADD COLUMN next_attempt_wall_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE sms_queue ADD COLUMN created_wall_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE sms_queue ADD COLUMN segment_count INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE sms_queue ADD COLUMN failure_reason TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_sms_queue_dedupe ON sms_queue(dedupe_key) WHERE dedupe_key IS NOT NULL",
        "CREATE TABLE IF NOT EXISTS sms_segments (message_id TEXT NOT NULL, segment_index INTEGER NOT NULL, sent_status TEXT NOT NULL DEFAULT 'queued', delivery_status TEXT NOT NULL DEFAULT 'pending', PRIMARY KEY(message_id, segment_index))",
        "CREATE TABLE IF NOT EXISTS notification_history (id TEXT PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, journey_id TEXT, event_type TEXT NOT NULL, channel TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, context_json TEXT NOT NULL, created_wall_ms INTEGER NOT NULL, updated_wall_ms INTEGER NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_notification_history_time ON notification_history(created_wall_ms DESC)",
        "CREATE TABLE IF NOT EXISTS escalation_responses (id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, response_key TEXT NOT NULL UNIQUE, response TEXT NOT NULL, created_wall_ms INTEGER NOT NULL, payload_json TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_escalation_responses_journey ON escalation_responses(journey_id, created_wall_ms DESC)"
      )
    ),
    SchemaMigration(
      version = 6,
      name = "0006_phase8_unified_sync_reliability",
      statements = listOf(
        "ALTER TABLE outbox ADD COLUMN next_attempt_wall_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE outbox ADD COLUMN queue_class TEXT NOT NULL DEFAULT 'other'",
        "ALTER TABLE outbox ADD COLUMN compaction_key TEXT",
        "ALTER TABLE outbox ADD COLUMN last_error TEXT",
        "UPDATE outbox SET next_attempt_wall_ms = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE next_attempt_wall_ms = 0",
        "UPDATE outbox SET queue_class = CASE WHEN type LIKE 'emergency.%' THEN 'emergency' WHEN type LIKE 'escalation.%' OR type LIKE 'alert.%' OR type = 'notification.event' THEN 'alert' WHEN type LIKE 'journey.%' THEN 'journey' WHEN type LIKE 'health.%' THEN 'device_health' ELSE 'other' END",
        "CREATE INDEX IF NOT EXISTS idx_outbox_priority_ready ON outbox(status, queue_class, priority DESC, next_attempt_wall_ms, created_at)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_compaction_key ON outbox(compaction_key) WHERE compaction_key IS NOT NULL AND status = 'pending'",
        "CREATE TABLE IF NOT EXISTS local_metric_counters (metric TEXT PRIMARY KEY, value INTEGER NOT NULL DEFAULT 0, updated_wall_ms INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS local_metric_samples (id TEXT PRIMARY KEY, metric TEXT NOT NULL, value REAL NOT NULL, recorded_wall_ms INTEGER NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_local_metric_samples_time ON local_metric_samples(metric, recorded_wall_ms DESC)",
        "CREATE TABLE IF NOT EXISTS data_integrity_events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, detail TEXT NOT NULL, recorded_wall_ms INTEGER NOT NULL)"
      )
    ),
    SchemaMigration(
      version = 7,
      name = "0007_phase7_emergency_sos_lifecycle",
      statements = listOf(
        "ALTER TABLE emergency_events ADD COLUMN test_mode INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE emergency_events ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE emergency_events ADD COLUMN cancel_deadline_wall_ms INTEGER",
        "ALTER TABLE emergency_events ADD COLUMN acknowledged_wall_ms INTEGER",
        "ALTER TABLE emergency_events ADD COLUMN cancelled_wall_ms INTEGER",
        "ALTER TABLE emergency_events ADD COLUMN updated_wall_ms INTEGER NOT NULL DEFAULT 0",
        "CREATE INDEX IF NOT EXISTS idx_emergency_active ON emergency_events(status, activated_wall_ms DESC)",
        "CREATE TABLE IF NOT EXISTS emergency_event_channels (emergency_event_id TEXT NOT NULL, channel TEXT NOT NULL, recipient_label TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, updated_wall_ms INTEGER NOT NULL, failure_reason TEXT, PRIMARY KEY(emergency_event_id, channel, recipient_label))",
        "CREATE INDEX IF NOT EXISTS idx_emergency_channels_event ON emergency_event_channels(emergency_event_id, updated_wall_ms DESC)",
        "CREATE TABLE IF NOT EXISTS emergency_event_timeline (id TEXT PRIMARY KEY, emergency_event_id TEXT NOT NULL, event_type TEXT NOT NULL, status TEXT NOT NULL, created_wall_ms INTEGER NOT NULL, detail_json TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_emergency_timeline_event ON emergency_event_timeline(emergency_event_id, created_wall_ms ASC)",
        "CREATE TABLE IF NOT EXISTS sos_test_recipients (id TEXT PRIMARY KEY, phone_number_enc TEXT NOT NULL, created_wall_ms INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1)",
        "CREATE INDEX IF NOT EXISTS idx_sos_test_recipients_enabled ON sos_test_recipients(enabled, created_wall_ms DESC)"
      )
    )
  )

  fun migrationsForUpgrade(oldVersion: Int, newVersion: Int): List<SchemaMigration> {
    if (newVersion <= oldVersion) return emptyList()
    return migrations.filter { it.version in (oldVersion + 1)..newVersion }.sortedBy { it.version }
  }
}
