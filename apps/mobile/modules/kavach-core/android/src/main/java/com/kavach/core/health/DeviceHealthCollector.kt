package com.kavach.core.health

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import com.kavach.core.db.DeviceHealthEntity
import com.kavach.core.db.KavachDatabaseDao
import java.util.UUID

/**
 * Read-only OS device health collector. Generates zero network traffic.
 */
class DeviceHealthCollector(
  private val context: Context,
  private val dao: KavachDatabaseDao
) {
  fun collect(serviceRunning: Boolean): DeviceHealthState {
    val appCtx = context.applicationContext
    val nowWall = System.currentTimeMillis()
    val nowElapsed = SystemClock.elapsedRealtime()

    val (batteryLevel, isCharging) = readBattery(appCtx)
    val fineGranted = isGranted(appCtx, Manifest.permission.ACCESS_FINE_LOCATION)
    val coarseGranted = isGranted(appCtx, Manifest.permission.ACCESS_COARSE_LOCATION)
    val bgGranted = isGranted(appCtx, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    val notificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      isGranted(appCtx, Manifest.permission.POST_NOTIFICATIONS)
    } else {
      true
    }
    val smsGranted = isGranted(appCtx, Manifest.permission.SEND_SMS)

    val gpsState = readGpsState(appCtx, fineGranted || coarseGranted)
    val batteryOptIgnored = readBatteryOptimizationIgnored(appCtx)
    val connectivityState = readConnectivityState(appCtx)

    val latestFix = dao.getLatestLocationRecord()
    val lastSyncWall = dao.getLastSyncWallMs()
    val heartbeatElapsed = dao.getServiceHeartbeatElapsedMs()
    val sharingEnabled = dao.isLocationSharingEnabled()

    val warnings = DeviceHealthEvaluator.evaluateWarnings(
      batteryLevel = batteryLevel,
      isCharging = isCharging,
      gpsState = gpsState,
      fineLocationGranted = fineGranted,
      coarseLocationGranted = coarseGranted,
      backgroundLocationGranted = bgGranted,
      notificationsGranted = notificationsGranted,
      batteryOptimizationIgnored = batteryOptIgnored,
      serviceRunning = serviceRunning,
      sharingEnabled = sharingEnabled,
      lastFixElapsedMs = latestFix?.elapsedRealtimeMs,
      nowElapsedMs = nowElapsed
    )

    return DeviceHealthState(
      batteryLevel = batteryLevel,
      isCharging = isCharging,
      gpsState = gpsState,
      fineLocationGranted = fineGranted,
      coarseLocationGranted = coarseGranted,
      backgroundLocationGranted = bgGranted,
      notificationsGranted = notificationsGranted,
      smsGranted = smsGranted,
      batteryOptimizationIgnored = batteryOptIgnored,
      connectivityState = connectivityState,
      lastFixWallMs = latestFix?.wallClockMs,
      lastFixElapsedMs = latestFix?.elapsedRealtimeMs,
      lastSyncWallMs = lastSyncWall,
      serviceRunning = serviceRunning,
      serviceHeartbeatElapsedMs = heartbeatElapsed,
      recordedWallMs = nowWall,
      warnings = warnings
    )
  }

  fun collectAndPersist(serviceRunning: Boolean): DeviceHealthState {
    val state = collect(serviceRunning)
    dao.insertDeviceHealthSnapshot(
      DeviceHealthEntity(
        id = UUID.randomUUID().toString(),
        batteryLevel = state.batteryLevel,
        isCharging = state.isCharging,
        gpsState = state.gpsState,
        fineLocationGranted = state.fineLocationGranted,
        backgroundLocationGranted = state.backgroundLocationGranted,
        notificationsGranted = state.notificationsGranted,
        smsGranted = state.smsGranted,
        batteryOptIgnored = state.batteryOptimizationIgnored,
        connectivityState = state.connectivityState,
        lastFixWallMs = state.lastFixWallMs,
        lastSyncWallMs = state.lastSyncWallMs,
        serviceRunning = state.serviceRunning,
        serviceHeartbeatElapsedMs = state.serviceHeartbeatElapsedMs,
        recordedWallMs = state.recordedWallMs
      )
    )
    return state
  }

  private fun readBattery(ctx: Context): Pair<Int, Boolean> {
    val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val sticky = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val levelFromIntent = sticky?.let { intent ->
      val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
      val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
      if (level >= 0 && scale > 0) (level * 100) / scale else -1
    } ?: -1
    val pct = levelFromIntent.takeIf { it in 0..100 }
      ?: bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)?.coerceIn(0, 100)
      ?: 100
    val status = sticky?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
      status == BatteryManager.BATTERY_STATUS_FULL
    return pct to charging
  }

  private fun readGpsState(ctx: Context, hasPermission: Boolean): String {
    if (!hasPermission) return "permission_denied"
    val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return "disabled"
    return try {
      val enabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        lm.isLocationEnabled
      } else {
        lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
      }
      if (enabled) "enabled" else "disabled"
    } catch (_: Throwable) {
      "disabled"
    }
  }

  private fun readBatteryOptimizationIgnored(ctx: Context): Boolean {
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return try {
      pm.isIgnoringBatteryOptimizations(ctx.packageName)
    } catch (_: Throwable) {
      false
    }
  }

  private fun readConnectivityState(ctx: Context): String {
    val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return "unknown"
    return try {
      val active = cm.activeNetwork ?: return "offline"
      val caps = cm.getNetworkCapabilities(active) ?: return "offline"
      val isCaptivePortal = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL)
      val hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      val isValidated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
      val isWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
      val isCellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
      val circuitOpen = isCircuitBreakerCurrentlyOpen()

      classifyConnectivity(
        hasNetwork = true,
        hasInternet = hasInternet,
        isCaptivePortal = isCaptivePortal,
        isValidated = isValidated,
        isWifi = isWifi,
        isCellular = isCellular,
        circuitBreakerOpen = circuitOpen
      )
    } catch (_: Throwable) {
      "unknown"
    }
  }

  private fun isCircuitBreakerCurrentlyOpen(): Boolean {
    val raw = dao.getConfigValue("sync_circuit_breaker") ?: return false
    val parts = raw.split(':')
    val openUntilElapsed = parts.getOrNull(1)?.toLongOrNull() ?: 0L
    return openUntilElapsed > SystemClock.elapsedRealtime()
  }

  private fun isGranted(ctx: Context, permission: String): Boolean {
    return ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
  }

  companion object {
    /**
     * Pure classifier distinguishing all Phase 8 connectivity states:
     * offline, captive_portal, online_backend_unreachable, online_wifi, online_cellular.
     */
    fun classifyConnectivity(
      hasNetwork: Boolean,
      hasInternet: Boolean,
      isCaptivePortal: Boolean,
      isValidated: Boolean,
      isWifi: Boolean,
      isCellular: Boolean,
      circuitBreakerOpen: Boolean
    ): String {
      if (!hasNetwork || !hasInternet) return "offline"
      if (isCaptivePortal) return "captive_portal"
      if (circuitBreakerOpen || !isValidated) return "online_backend_unreachable"
      return when {
        isWifi -> "online_wifi"
        isCellular -> "online_cellular"
        else -> "online_wifi"
      }
    }
  }
}
