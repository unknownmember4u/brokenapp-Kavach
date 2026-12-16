package com.kavach.core.db

/**
 * Bounded storage limits and data retention defaults per PRD Section 8.3 and Addendum A.3 #6.
 * Emergency events and pinned location fixes are never evicted prior to sync and retention expiry.
 */
object KavachRetentionPolicy {
  const val MAX_LOCATION_RECORDS: Int = 5_000
  const val LOCATION_RETENTION_MS: Long = 72L * 60L * 60L * 1000L
  const val EMERGENCY_RETENTION_MS: Long = 90L * 24L * 60L * 60L * 1000L
  const val OUTBOX_MAX_NON_EMERGENCY: Int = 2_000
  const val LOCAL_AUDIT_MAX_ROWS: Int = 1_000
  const val DEVICE_HEALTH_MAX_ROWS: Int = 500
  const val RECOVERY_EVENTS_MAX_ROWS: Int = 200
}
