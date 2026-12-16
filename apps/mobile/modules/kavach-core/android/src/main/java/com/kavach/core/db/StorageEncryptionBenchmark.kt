package com.kavach.core.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlin.math.ceil

data class StorageBenchmarkMetrics(
  val mode: String,
  val iterations: Int,
  val p50Ms: Double,
  val p95Ms: Double,
  val meanMs: Double,
  val maxMs: Double,
  val passesP16Budget: Boolean
)

data class StorageBenchmarkReport(
  val plainWal: StorageBenchmarkMetrics,
  val keystoreAesGcmWal: StorageBenchmarkMetrics,
  val p16TargetP95Ms: Double,
  val selectedStrategy: String
)

/**
 * Benchmarks Plain SQLite WAL vs Android Keystore AES-256-GCM field-level encryption on device
 * against Addendum A.2 P-16 (<= 10 ms at p95) and ADR-0005.
 */
class StorageEncryptionBenchmark(
  private val context: Context
) {
  fun run(iterations: Int = 1_000): StorageBenchmarkReport {
    val bounded = iterations.coerceIn(50, 2_000)
    val dbName = "kavach_storage_bench.db"
    context.deleteDatabase(dbName)

    val helper = object : SQLiteOpenHelper(context.applicationContext, dbName, null, 1) {
      override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
      }

      override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
          """
          CREATE TABLE bench_rows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            sensitive_blob TEXT NOT NULL,
            ts_ms INTEGER NOT NULL
          )
          """.trimIndent()
        )
      }

      override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }

    try {
      val db = helper.writableDatabase
      val plainSamples = DoubleArray(bounded)
      val cipherSamples = DoubleArray(bounded)
      val cipher = KeystoreFieldCipher()
      val sampleSensitive = "{\"phone\":\"+919876543210\",\"note\":\"Home geofence\"}"

      val insertSql = "INSERT INTO bench_rows (lat, lng, sensitive_blob, ts_ms) VALUES (?, ?, ?, ?)"
      db.compileStatement(insertSql).use { stmt ->
        for (i in 0 until bounded) {
          val startNs = System.nanoTime()
          db.beginTransaction()
          try {
            stmt.clearBindings()
            stmt.bindDouble(1, 28.6139 + i * 0.00001)
            stmt.bindDouble(2, 77.2090 + i * 0.00001)
            stmt.bindString(3, sampleSensitive)
            stmt.bindLong(4, System.currentTimeMillis())
            stmt.executeInsert()
            db.setTransactionSuccessful()
          } finally {
            db.endTransaction()
          }
          plainSamples[i] = (System.nanoTime() - startNs) / 1_000_000.0
        }

        for (i in 0 until bounded) {
          val startNs = System.nanoTime()
          val encrypted = cipher.encrypt(sampleSensitive)
          db.beginTransaction()
          try {
            stmt.clearBindings()
            stmt.bindDouble(1, 28.6139 + i * 0.00001)
            stmt.bindDouble(2, 77.2090 + i * 0.00001)
            stmt.bindString(3, encrypted)
            stmt.bindLong(4, System.currentTimeMillis())
            stmt.executeInsert()
            db.setTransactionSuccessful()
          } finally {
            db.endTransaction()
          }
          cipherSamples[i] = (System.nanoTime() - startNs) / 1_000_000.0
        }
      }

      val plainMetrics = summarize("plain_wal", plainSamples)
      val aesMetrics = summarize("keystore_aes_gcm_wal", cipherSamples)
      return StorageBenchmarkReport(
        plainWal = plainMetrics,
        keystoreAesGcmWal = aesMetrics,
        p16TargetP95Ms = P16_TARGET_MS,
        selectedStrategy = if (aesMetrics.passesP16Budget) {
          "AndroidKeyStore-AES-256-GCM field-level encryption (WAL)"
        } else {
          "Requires SQLCipher vs batched AES-GCM evaluation on device"
        }
      )
    } finally {
      helper.close()
      context.deleteDatabase(dbName)
    }
  }

  private fun summarize(mode: String, raw: DoubleArray): StorageBenchmarkMetrics {
    val sorted = raw.sortedArray()
    val p50 = sorted[sorted.size / 2]
    val p95Index = (ceil(sorted.size * 0.95).toInt() - 1).coerceIn(0, sorted.lastIndex)
    val p95 = sorted[p95Index]
    val mean = sorted.average()
    val max = sorted.last()
    return StorageBenchmarkMetrics(
      mode = mode,
      iterations = sorted.size,
      p50Ms = round2(p50),
      p95Ms = round2(p95),
      meanMs = round2(mean),
      maxMs = round2(max),
      passesP16Budget = p95 <= P16_TARGET_MS
    )
  }

  private fun round2(value: Double): Double = kotlin.math.round(value * 100.0) / 100.0

  companion object {
    const val P16_TARGET_MS = 10.0
  }
}
