package com.kavach.core

import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Local Expo Modules API native core for KAVACH.
 * Phase 0 skeleton exposing ping() and getCoreStatus(); Phase 1+ adds
 * FusedLocationProviderClient, SQLite persistence, outbox sync, journey state
 * machine, escalation alarms, SMS, and SOS handling.
 */
class KavachCoreModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KavachCore")

    Function("ping") {
      mapOf(
        "ok" to true,
        "pong" to "kavach-core",
        "version" to "0.1.0",
        "elapsedRealtimeMs" to SystemClock.elapsedRealtime().toDouble()
      )
    }

    Function("getCoreStatus") {
      mapOf(
        "moduleName" to "kavach-core",
        "version" to "0.1.0",
        "elapsedRealtimeMs" to SystemClock.elapsedRealtime().toDouble(),
        "jsEngineRequiredForSafety" to false
      )
    }
  }
}
