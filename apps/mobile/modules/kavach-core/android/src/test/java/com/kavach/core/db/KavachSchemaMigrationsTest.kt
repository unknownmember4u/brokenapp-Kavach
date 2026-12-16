package com.kavach.core.db

import java.sql.Connection
import java.sql.DriverManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KavachSchemaMigrationsTest {
  private fun applyMigrations(conn: Connection, targetVersion: Int) {
    val currentVersion = conn.createStatement().use { stmt ->
      stmt.executeQuery("PRAGMA user_version").use { rs ->
        if (rs.next()) rs.getInt(1) else 0
      }
    }
    val pending = KavachSchemaMigrations.migrationsForUpgrade(currentVersion, targetVersion)
    for (migration in pending) {
      conn.autoCommit = false
      try {
        conn.createStatement().use { stmt ->
          for (sql in migration.statements) {
            stmt.execute(sql)
          }
        }
        conn.prepareStatement(
          "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at_ms) VALUES (?, ?, ?)"
        ).use { ps ->
          ps.setInt(1, migration.version)
          ps.setString(2, migration.name)
          ps.setLong(3, System.currentTimeMillis())
          ps.executeUpdate()
        }
        conn.createStatement().use { stmt ->
          stmt.execute("PRAGMA user_version = ${migration.version}")
        }
        conn.commit()
      } catch (t: Throwable) {
        conn.rollback()
        throw t
      } finally {
        conn.autoCommit = true
      }
    }
  }

  @Test
  fun appliesAllMigrationsAndUpgradeFromV1IsIdempotent() {
    DriverManager.getConnection("jdbc:sqlite::memory:").use { conn ->
      applyMigrations(conn, 1)
      applyMigrations(conn, KavachSchemaMigrations.CURRENT_VERSION)
      // Roll forward a second time to verify idempotency
      applyMigrations(conn, KavachSchemaMigrations.CURRENT_VERSION)

      val tables = mutableSetOf<String>()
      conn.createStatement().use { stmt ->
        stmt.executeQuery("SELECT name FROM sqlite_master WHERE type = 'table'").use { rs ->
          while (rs.next()) {
            tables.add(rs.getString(1))
          }
        }
      }

      val expectedTables = listOf(
        "schema_migrations",
        "app_config",
        "trusted_contact_meta",
        "saved_destinations",
        "recent_destinations",
        "journeys",
        "journey_events",
        "journey_progress",
        "location_records",
        "outbox",
        "sms_queue",
        "emergency_events",
        "escalation_state",
        "route_cache",
        "local_audit_log",
        "map_pack_manifest",
        "device_health_snapshots",
        "recovery_events",
        "sms_segments",
        "notification_history",
        "escalation_responses"
      )
      for (table in expectedTables) {
        assertTrue("Expected table $table to exist", tables.contains(table))
      }

      val userVersion = conn.createStatement().use { stmt ->
        stmt.executeQuery("PRAGMA user_version").use { rs ->
          if (rs.next()) rs.getInt(1) else -1
        }
      }
      assertEquals(KavachSchemaMigrations.CURRENT_VERSION, userVersion)

      val migrationCount = conn.createStatement().use { stmt ->
        stmt.executeQuery("SELECT COUNT(*) FROM schema_migrations").use { rs ->
          if (rs.next()) rs.getInt(1) else 0
        }
      }
      assertEquals(KavachSchemaMigrations.migrations.size, migrationCount)
    }
  }

  @Test
  fun retentionCleanupPreservesPinnedAndUnsyncedEmergencyRecordsWhilePruningExpiredSynced() {
    DriverManager.getConnection("jdbc:sqlite::memory:").use { conn ->
      applyMigrations(conn, KavachSchemaMigrations.CURRENT_VERSION)

      val nowWall = 1_800_000_000_000L
      val expiredWall = nowWall - KavachRetentionPolicy.LOCATION_RETENTION_MS - 10_000L

      // Insert 1 synced expired non-pinned location (should be deleted)
      conn.prepareStatement(KavachSqlStatements.INSERT_LOCATION_RECORD).use { ps ->
        ps.setString(1, "loc-expired-synced")
        ps.setLong(2, 1L)
        ps.setDouble(3, 28.6)
        ps.setDouble(4, 77.2)
        ps.setDouble(5, 8.0)
        ps.setNull(6, java.sql.Types.REAL)
        ps.setNull(7, java.sql.Types.REAL)
        ps.setNull(8, java.sql.Types.REAL)
        ps.setString(9, "fused")
        ps.setInt(10, 0)
        ps.setString(11, "HIGH_CONFIDENCE")
        ps.setInt(12, 85)
        ps.setString(13, "offline")
        ps.setLong(14, 1000L)
        ps.setLong(15, expiredWall)
        ps.setInt(16, 1) // synced
        ps.setInt(17, 0) // not pinned
        ps.executeUpdate()
      }

      // Insert 1 synced expired location pinned by emergency (must be preserved)
      conn.prepareStatement(KavachSqlStatements.INSERT_LOCATION_RECORD).use { ps ->
        ps.setString(1, "loc-pinned-emergency")
        ps.setLong(2, 2L)
        ps.setDouble(3, 28.61)
        ps.setDouble(4, 77.21)
        ps.setDouble(5, 6.0)
        ps.setNull(6, java.sql.Types.REAL)
        ps.setNull(7, java.sql.Types.REAL)
        ps.setNull(8, java.sql.Types.REAL)
        ps.setString(9, "fused")
        ps.setInt(10, 0)
        ps.setString(11, "HIGH_CONFIDENCE")
        ps.setInt(12, 84)
        ps.setString(13, "offline")
        ps.setLong(14, 2000L)
        ps.setLong(15, expiredWall)
        ps.setInt(16, 1) // synced
        ps.setInt(17, 0) // pinned via statement below
        ps.executeUpdate()
      }

      conn.prepareStatement(KavachSqlStatements.INSERT_EMERGENCY_EVENT).use { ps ->
        ps.setString(1, "emg-unsynced-1")
        ps.setString(2, "sos")
        ps.setNull(3, java.sql.Types.VARCHAR)
        ps.setString(4, "loc-pinned-emergency")
        ps.setString(5, "active")
        ps.setLong(6, 2000L)
        ps.setLong(7, nowWall - KavachRetentionPolicy.EMERGENCY_RETENTION_MS - 10_000L)
        ps.setNull(8, java.sql.Types.INTEGER)
        ps.setString(9, "{}")
        ps.setInt(10, 0) // unsynced
        ps.executeUpdate()
      }
      conn.prepareStatement(KavachSqlStatements.PIN_LOCATION_BY_ID).use { ps ->
        ps.setString(1, "loc-pinned-emergency")
        ps.executeUpdate()
      }

      // Run retention cleanup SQL
      conn.prepareStatement(KavachSqlStatements.DELETE_EXPIRED_SYNCED_LOCATIONS).use { ps ->
        ps.setLong(1, nowWall - KavachRetentionPolicy.LOCATION_RETENTION_MS)
        ps.executeUpdate()
      }
      conn.prepareStatement(KavachSqlStatements.DELETE_EXPIRED_SYNCED_EMERGENCIES).use { ps ->
        ps.setLong(1, nowWall - KavachRetentionPolicy.EMERGENCY_RETENTION_MS)
        ps.executeUpdate()
      }

      val remainingLocations = mutableSetOf<String>()
      conn.createStatement().use { st ->
        st.executeQuery("SELECT id FROM location_records").use { rs ->
          while (rs.next()) remainingLocations.add(rs.getString(1))
        }
      }
      assertFalse(remainingLocations.contains("loc-expired-synced"))
      assertTrue(remainingLocations.contains("loc-pinned-emergency"))

      val remainingEmergencies = mutableSetOf<String>()
      conn.createStatement().use { st ->
        st.executeQuery("SELECT id FROM emergency_events").use { rs ->
          while (rs.next()) remainingEmergencies.add(rs.getString(1))
        }
      }
      assertTrue(remainingEmergencies.contains("emg-unsynced-1"))
    }
  }
}
