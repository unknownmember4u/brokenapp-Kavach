package com.kavach.core.notification

/** Pure, monotonic lifecycle rules shared by local recovery and server conflict handling. */
object EmergencyStateMachine {
  private val terminal = setOf("cancelled", "resolved")

  fun transition(current: String, requested: String): String {
    if (current == requested) return current
    if (current in terminal) return current
    return when {
      requested == "cancelled" || requested == "resolved" -> requested
      requested == "acknowledged" && current == "active" -> "acknowledged"
      else -> current
    }
  }

  fun canTransition(current: String, requested: String): Boolean = transition(current, requested) == requested

  fun merge(current: String, incoming: String): String = transition(current, incoming)

  fun channelTransition(current: String, requested: String): String {
    if (current == requested || current == "acknowledged") return current
    if (requested in setOf("created", "queued")) return current
    val rank = mapOf(
      "created" to 0,
      "queued" to 1,
      "sending" to 2,
      "sent" to 3,
      "delivered" to 4,
      "failed" to 4,
      "acknowledged" to 5
    )
    return if ((rank[requested] ?: -1) >= (rank[current] ?: -1)) requested else current
  }
}
