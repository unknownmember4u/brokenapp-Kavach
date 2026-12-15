package com.kavach.core.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Android SQLiteOpenHelper for kavach-core.
 * All writes to local SQLite flow through the native Kotlin layer.
 */
class KavachSqliteOpenHelper(
  context: Context,
  dbName: String = DEFAULT_DB_NAME
) : SQLiteOpenHelper(context, dbName, null, KavachSchemaMigrations.CURRENT_VERSION) {

  override fun onConfigure(db: SQLiteDatabase) {
    super.onConfigure(db)
    db.enableWriteAheadLogging()
    db.setForeignKeyConstraintsEnabled(true)
  }

  override fun onCreate(db: SQLiteDatabase) {
    applyRange(db, 0, KavachSchemaMigrations.CURRENT_VERSION)
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    applyRange(db, oldVersion, newVersion)
  }

  private fun applyRange(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    val pending = KavachSchemaMigrations.migrationsForUpgrade(oldVersion, newVersion)
    for (migration in pending) {
      db.beginTransaction()
      try {
        for (sql in migration.statements) {
          db.execSQL(sql)
        }
        db.execSQL(
          "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at_ms) VALUES (?, ?, ?)",
          arrayOf<Any>(migration.version, migration.name, System.currentTimeMillis())
        )
        db.setTransactionSuccessful()
      } finally {
        db.endTransaction()
      }
    }
  }

  companion object {
    const val DEFAULT_DB_NAME = "kavach_core.db"
  }
}

