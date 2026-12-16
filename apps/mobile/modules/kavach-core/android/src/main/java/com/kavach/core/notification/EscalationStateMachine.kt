package com.kavach.core.notification

/** Persisted progression: stage 0 monitor, 1 first alert, 2 reminder, 3 final, 4 user response. */
data class EscalationState(
  val journeyId: String,
  val stage: Int,
  val etaWallMs: Long,
  val deadlineWallMs: Long?,
  val contactAcknowledged: Boolean = false,
  val responseKey: String? = null,
  val response: String? = null,
  val updatedWallMs: Long = etaWallMs
)

data class EscalationTiming(
  val firstAfterEtaMs: Long = DEFAULT_FIRST_AFTER_ETA_MS,
  val reminderAfterMs: Long = DEFAULT_REMINDER_AFTER_MS,
  val finalAfterMs: Long = DEFAULT_FINAL_AFTER_MS
) {
  init {
    require(firstAfterEtaMs in MIN_INTERVAL_MS..MAX_INTERVAL_MS)
    require(reminderAfterMs in MIN_INTERVAL_MS..MAX_INTERVAL_MS)
    require(finalAfterMs in MIN_INTERVAL_MS..MAX_INTERVAL_MS)
  }

  companion object {
    const val DEFAULT_FIRST_AFTER_ETA_MS = 3 * 60_000L
    const val DEFAULT_REMINDER_AFTER_MS = 5 * 60_000L
    const val DEFAULT_FINAL_AFTER_MS = 5 * 60_000L
    const val MIN_INTERVAL_MS = 30_000L
    const val MAX_INTERVAL_MS = 24 * 60 * 60_000L
  }
}

data class EscalationTransition(val next: EscalationState, val event: String)

object EscalationStateMachine {
  fun monitoring(journeyId: String, etaWallMs: Long, timing: EscalationTiming, nowWallMs: Long): EscalationState =
    EscalationState(
      journeyId = journeyId,
      stage = 0,
      etaWallMs = etaWallMs,
      deadlineWallMs = etaWallMs + timing.firstAfterEtaMs,
      updatedWallMs = nowWallMs
    )

  /** A single transition per invocation prevents catch-up bursts after a long sleep or reboot. */
  fun advanceDue(state: EscalationState, nowWallMs: Long, timing: EscalationTiming): EscalationTransition? {
    if (state.stage !in 0..2 || state.deadlineWallMs == null || nowWallMs < state.deadlineWallMs) {
      return null
    }
    val nextStage = state.stage + 1
    val followingDeadline = when (nextStage) {
      1 -> maxOf(state.deadlineWallMs + timing.reminderAfterMs, nowWallMs + timing.reminderAfterMs)
      2 -> maxOf(state.deadlineWallMs + timing.finalAfterMs, nowWallMs + timing.finalAfterMs)
      else -> null
    }
    return EscalationTransition(
      next = state.copy(stage = nextStage, deadlineWallMs = followingDeadline, updatedWallMs = nowWallMs),
      event = when (nextStage) {
        1 -> "first_notification"
        2 -> "reminder"
        else -> "final_escalation"
      }
    )
  }

  fun respond(state: EscalationState, responseKey: String, response: String, nowWallMs: Long): EscalationState {
    require(responseKey.isNotBlank())
    require(response in setOf("safe", "extend_eta", "arrived", "need_assistance", "activate_sos"))
    if (state.stage == 4) return state
    return state.copy(
      stage = 4,
      deadlineWallMs = null,
      responseKey = responseKey,
      response = response,
      updatedWallMs = nowWallMs
    )
  }

  fun acknowledgeContact(state: EscalationState, nowWallMs: Long): EscalationState =
    state.copy(contactAcknowledged = true, updatedWallMs = nowWallMs)

  /** An ETA change starts a fresh grace period; it never creates an immediate alert. */
  fun onEtaChanged(
    state: EscalationState,
    etaWallMs: Long,
    timing: EscalationTiming,
    nowWallMs: Long
  ): EscalationState = monitoring(state.journeyId, etaWallMs, timing, nowWallMs)
}

/** SMS alphabet and concatenation rules per GSM 03.38 / Android SMS segment behavior. */
data class SmsSegmentEstimate(val encoding: String, val segments: Int, val units: Int, val singlePartCapacity: Int, val multipartCapacity: Int)

object SmsSegmentCounter {
  private val gsmBasic = (
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ " +
      "!\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿" +
      "abcdefghijklmnopqrstuvwxyzäöñüà"
  ).toSet()
  private val gsmExtension = setOf('\u000c', '^', '{', '}', '\\', '[', '~', ']', '|', '€')

  fun estimate(text: String): SmsSegmentEstimate {
    var gsmUnits = 0
    var isGsm = true
    for (char in text) {
      when {
        char in gsmBasic -> gsmUnits += 1
        char in gsmExtension -> gsmUnits += 2
        else -> {
          isGsm = false
          break
        }
      }
    }
    if (isGsm) {
      val cap = if (gsmUnits <= 160) 160 else 153
      return SmsSegmentEstimate("GSM-7", maxOf(1, (gsmUnits + cap - 1) / cap), gsmUnits, 160, 153)
    }

    // Android/3GPP counts UTF-16 code units for UCS-2, including both halves of a surrogate pair.
    val units = text.length
    val capacity = if (units <= 70) 70 else 67
    return SmsSegmentEstimate("UCS-2", maxOf(1, (units + capacity - 1) / capacity), units, 70, 67)
  }
}
