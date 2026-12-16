package com.kavach.core.notification

import org.json.JSONObject
import java.util.Locale
import kotlin.math.max

/** Evidence-backed context only. A missed ETA is never described as danger or a confirmed emergency. */
data class NotificationContext(
  val destination: String,
  val delayMinutes: Long,
  val lastLocation: String,
  val locationAge: String,
  val accuracy: String,
  val gpsStatus: String,
  val networkStatus: String,
  val eventId: String
) {
  fun toJson(): String = JSONObject().apply {
    put("destination", destination)
    put("delayMinutes", delayMinutes)
    put("lastLocation", lastLocation)
    put("locationAge", locationAge)
    put("accuracy", accuracy)
    put("gpsStatus", gpsStatus)
    put("networkStatus", networkStatus)
    put("eventId", eventId)
  }.toString()
}

object NotificationMessages {
  private val english = mapOf(
    "journey_started" to "Journey started",
    "first_notification" to "Journey delay check-in",
    "reminder" to "Journey reminder",
    "final_escalation" to "Final journey update",
    "sos_activated" to "SOS activated by user",
    "location_unavailable" to "Location unavailable",
    "battery_critical" to "Battery critically low",
    "journey_completed" to "Journey completed",
    "need_assistance" to "User requested assistance"
  )
  private val hindi = mapOf(
    "journey_started" to "यात्रा शुरू हुई",
    "first_notification" to "यात्रा में देरी: कुशलक्षेम पूछताछ",
    "reminder" to "यात्रा अनुस्मारक",
    "final_escalation" to "यात्रा की अंतिम सूचना",
    "sos_activated" to "उपयोगकर्ता ने SOS सक्रिय किया",
    "location_unavailable" to "स्थान उपलब्ध नहीं",
    "battery_critical" to "बैटरी बहुत कम है",
    "journey_completed" to "यात्रा पूरी हुई",
    "need_assistance" to "उपयोगकर्ता ने सहायता मांगी"
  )

  fun title(event: String, language: String = "en"): String =
    (if (language.lowercase(Locale.ROOT).startsWith("hi")) hindi else english)[event] ?: "KAVACH update"

  fun factualBody(event: String, context: NotificationContext, language: String = "en"): String {
    val delay = max(0L, context.delayMinutes)
    val loc = if (context.lastLocation == "unavailable") "Location unavailable" else "Last known location ${context.lastLocation}"
    val details = "$loc (${context.locationAge}); accuracy ${context.accuracy}; GPS ${context.gpsStatus}; network ${context.networkStatus}."
    val eventText = when (event) {
      "first_notification" -> "ETA for ${context.destination} was exceeded by about $delay min. This is a delay update, not confirmation of danger."
      "reminder" -> "No primary-user response has been recorded for the delayed journey to ${context.destination} (about $delay min past ETA)."
      "final_escalation" -> "The journey to ${context.destination} remains unacknowledged, about $delay min past ETA. This does not confirm an emergency."
      "journey_started" -> "Journey started to ${context.destination}."
      "journey_completed" -> "Journey to ${context.destination} was marked arrived by the primary user."
      "sos_activated" -> "The primary user manually activated SOS for journey to ${context.destination}."
      "need_assistance" -> "The primary user requested assistance for the journey to ${context.destination}."
      "location_unavailable" -> "A journey update for ${context.destination}; no current location fix is available."
      "battery_critical" -> "Device battery is critically low during journey to ${context.destination}."
      else -> "KAVACH journey update for ${context.destination}."
    }
    val hindiEnabled = language.lowercase(Locale.ROOT).startsWith("hi")
    val fullDetails = if (hindiEnabled) "अंतिम स्थान: ${context.lastLocation} (${context.locationAge}); सटीकता ${context.accuracy}; GPS ${context.gpsStatus}; नेटवर्क ${context.networkStatus}." else details
    val fullEvent = if (hindiEnabled) "${title(event, language)}: ${context.destination}, अनुमानित देरी $delay मिनट। यह देरी की सूचना है, खतरे की पुष्टि नहीं।" else eventText
    return "$fullEvent $fullDetails Event ${context.eventId}."
  }
}
