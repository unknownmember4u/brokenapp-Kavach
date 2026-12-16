package com.kavach.core.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper

/**
 * Fallback location source using native Android LocationManager (GPS + Network providers)
 * when Google Play Services FusedLocationProviderClient is unavailable or fails.
 */
class PlatformLocationSource(
  private val context: Context,
  private val locationManager: LocationManager? =
    context.applicationContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
) : LocationSource {

  override val providerName: String = "platform_location_manager"
  private var listener: LocationListener? = null

  override fun isAvailable(): Boolean {
    val lm = locationManager ?: return false
    return try {
      lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
        lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    } catch (_: Throwable) {
      false
    }
  }

  @SuppressLint("MissingPermission")
  override fun startUpdates(
    config: LocationRequestConfig,
    onFix: (RawLocationFix) -> Unit,
    onError: (LocationSourceError) -> Unit
  ) {
    val lm = locationManager
    if (lm == null) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "LOCATION_MANAGER_MISSING",
          message = "Android LocationManager service unavailable",
          recoverableByFallback = false
        )
      )
      return
    }

    if (!hasLocationPermission()) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "PERMISSION_DENIED",
          message = "Location permission is not granted",
          recoverableByFallback = false
        )
      )
      return
    }

    stopUpdates()

    val newListener = object : LocationListener {
      override fun onLocationChanged(location: Location) {
        onFix(location.toRawLocationFix(defaultProvider = providerName))
      }

      @Deprecated("Deprecated in Android API 29")
      override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit

      override fun onProviderEnabled(provider: String) = Unit

      override fun onProviderDisabled(provider: String) {
        if (!isAvailable()) {
          onError(
            LocationSourceError(
              provider = provider,
              code = "PROVIDERS_DISABLED",
              message = "All platform location providers disabled",
              recoverableByFallback = false
            )
          )
        }
      }
    }
    listener = newListener

    var registeredCount = 0
    try {
      if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
        lm.requestLocationUpdates(
          LocationManager.GPS_PROVIDER,
          config.minUpdateIntervalMs,
          config.minUpdateDistanceMeters,
          newListener,
          Looper.getMainLooper()
        )
        registeredCount++
      }
      if (
        config.priority != LocationPriority.HIGH_ACCURACY &&
        lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
      ) {
        lm.requestLocationUpdates(
          LocationManager.NETWORK_PROVIDER,
          config.intervalMs,
          config.minUpdateDistanceMeters,
          newListener,
          Looper.getMainLooper()
        )
        registeredCount++
      } else if (registeredCount == 0 && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
        lm.requestLocationUpdates(
          LocationManager.NETWORK_PROVIDER,
          config.intervalMs,
          config.minUpdateDistanceMeters,
          newListener,
          Looper.getMainLooper()
        )
        registeredCount++
      }
    } catch (sec: SecurityException) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "SECURITY_EXCEPTION",
          message = sec.message ?: "Missing location permission",
          recoverableByFallback = false
        )
      )
      return
    }

    if (registeredCount == 0) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "NO_PROVIDER_ENABLED",
          message = "GPS and Network location providers are disabled",
          recoverableByFallback = false
        )
      )
    }
  }

  override fun stopUpdates() {
    val active = listener ?: return
    listener = null
    try {
      locationManager?.removeUpdates(active)
    } catch (_: Throwable) {
      // Best-effort cleanup
    }
  }

  private fun hasLocationPermission(): Boolean {
    val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    val coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    return fine || coarse
  }
}
