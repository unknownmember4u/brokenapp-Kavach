package com.kavach.core.sync

/** Queue classes encode the safety priority order; location rows are sent only after these classes. */
enum class OutboxQueueClass(val priority: Int, val pendingLimit: Int) {
  EMERGENCY(1_000, 256),
  ALERT(800, 500),
  JOURNEY(600, 500),
  DEVICE_HEALTH(400, 100),
  OTHER(300, 100)
}

object OutboxQueuePolicy {
  const val MAX_PENDING_NON_EMERGENCY = 2_000
  const val MAX_BATCH_ITEMS = 25
  const val MAX_LOCATION_BATCH_RECORDS = 50
  const val MAX_ATTEMPTS = 12
  const val BASE_BACKOFF_MS = 5_000L
  const val MAX_BACKOFF_MS = 6 * 60 * 60_000L
  const val CIRCUIT_FAILURE_THRESHOLD = 5
  const val CIRCUIT_OPEN_MS = 60_000L

  fun queueClass(type: String): OutboxQueueClass = when {
    type.startsWith("emergency.") -> OutboxQueueClass.EMERGENCY
    type.startsWith("escalation.") || type.startsWith("alert.") || type == "notification.event" ->
      OutboxQueueClass.ALERT
    type.startsWith("journey.") -> OutboxQueueClass.JOURNEY
    type.startsWith("health.") -> OutboxQueueClass.DEVICE_HEALTH
    else -> OutboxQueueClass.OTHER
  }

  fun isEmergency(type: String): Boolean = queueClass(type) == OutboxQueueClass.EMERGENCY

  /** Only replaceable snapshots/ETA patches can be compacted; lifecycle transitions stay distinct. */
  fun compactionKey(type: String, payload: String): String? {
    if (type == "health.heartbeat") return "health.heartbeat"
    if (type != "journey.patch") return null
    val match = Regex("\\\"path\\\"\\s*:\\s*\\\"(/api/v1/journeys/[0-9a-fA-F-]+)\\\"").find(payload)
    return match?.groupValues?.getOrNull(1)?.let { "journey.patch:$it" }
  }

  fun retryDelayMs(attempt: Int, jitter01: Double): Long {
    val exponent = (attempt - 1).coerceIn(0, 20)
    val raw = (BASE_BACKOFF_MS * (1L shl exponent)).coerceAtMost(MAX_BACKOFF_MS)
    val boundedJitter = jitter01.coerceIn(0.0, 1.0)
    return (raw * (0.5 + boundedJitter * 0.5)).toLong().coerceAtLeast(1_000L)
  }

  fun isPermanentFailure(statusCode: Int): Boolean = statusCode in setOf(400, 404, 410, 422)
}
