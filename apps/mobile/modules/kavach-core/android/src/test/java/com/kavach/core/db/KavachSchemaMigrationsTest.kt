package com.kavach.core.db

import java.sql.Connection
import java.sql.DriverManager
import org.junit.Assert.assertEquals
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
  fun appliesAllMigrationsAndIsIdempotent() {
    DriverManager.getConnection("jdbc:sqlite::memory:").use { conn ->
      applyMigrations(conn, KavachSchemaMigrations.CURRENT_VERSION)
      // Roll forward a second time to verify idempotency
      applyMigrations(conn, KavachSchemaMigrations.CURRENT_VERSION)

      val tables = mutableSetOf<String>()
      conn.createStatement().use { stmt ->
        stmt.executeQuery(
          "SELECT name FROM sqlite_master WHERE type = 'table'"
        ).use { rs ->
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
        "journeys",
        "journey_events",
        "location_records",
        "outbox",
        "sms_queue",
        "emergency_events",
        "escalation_state",
        "route_cache",
        "local_audit_log",
        "map_pack_manifest"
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
}

