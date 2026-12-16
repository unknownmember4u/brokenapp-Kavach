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
  const val CURRENT_VERSION: Int = 4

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
    )
  )

  fun migrationsForUpgrade(oldVersion: Int, newVersion: Int): List<SchemaMigration> {
    if (newVersion <= oldVersion) return emptyList()
    return migrations.filter { it.version in (oldVersion + 1)..newVersion }.sortedBy { it.version }
  }
}
