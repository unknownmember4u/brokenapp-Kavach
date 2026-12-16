package com.kavach.core.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import android.os.Looper
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority

/**
 * Primary location source backed by Google Play Services FusedLocationProviderClient.
 */
class FusedLocationSource(
  private val context: Context,
  private val client: FusedLocationProviderClient =
    LocationServices.getFusedLocationProviderClient(context.applicationContext)
) : LocationSource {

  override val providerName: String = "fused"
  private var callback: LocationCallback? = null

  override fun isAvailable(): Boolean {
    return try {
      val status = GoogleApiAvailability.getInstance()
        .isGooglePlayServicesAvailable(context.applicationContext)
      status == ConnectionResult.SUCCESS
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

    if (!isAvailable()) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "PLAY_SERVICES_UNAVAILABLE",
          message = "Google Play Services is unavailable on this device",
          recoverableByFallback = true
        )
      )
      return
    }

    stopUpdates()

    val priority = when (config.priority) {
      LocationPriority.HIGH_ACCURACY -> Priority.PRIORITY_HIGH_ACCURACY
      LocationPriority.BALANCED_POWER_ACCURACY -> Priority.PRIORITY_BALANCED_POWER_ACCURACY
      LocationPriority.LOW_POWER -> Priority.PRIORITY_LOW_POWER
    }

    val request = LocationRequest.Builder(priority, config.intervalMs)
      .setMinUpdateIntervalMillis(config.minUpdateIntervalMs)
      .setMinUpdateDistanceMeters(config.minUpdateDistanceMeters)
      .setMaxUpdateDelayMillis(config.maxWaitMs)
      .build()

    val newCallback = object : LocationCallback() {
      override fun onLocationResult(result: LocationResult) {
        val loc = result.lastLocation ?: return
        onFix(loc.toRawLocationFix(defaultProvider = providerName))
      }
    }
    callback = newCallback

    try {
      client.requestLocationUpdates(request, newCallback, Looper.getMainLooper())
        .addOnFailureListener { err ->
          onError(
            LocationSourceError(
              provider = providerName,
              code = "FUSED_REQUEST_FAILED",
              message = err.message ?: "FusedLocationProviderClient request failed",
              recoverableByFallback = true
            )
          )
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
    } catch (t: Throwable) {
      onError(
        LocationSourceError(
          provider = providerName,
          code = "FUSED_EXCEPTION",
          message = t.message ?: "Fused location error",
          recoverableByFallback = true
        )
      )
    }
  }

  override fun stopUpdates() {
    val active = callback ?: return
    callback = null
    try {
      client.removeLocationUpdates(active)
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

internal fun Location.toRawLocationFix(defaultProvider: String): RawLocationFix {
  val mockFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    isMock
  } else {
    @Suppress("DEPRECATION")
    isFromMockProvider
  }
  return RawLocationFix(
    latitude = latitude,
    longitude = longitude,
    accuracyMeters = if (hasAccuracy()) accuracy else 9999f,
    altitudeMeters = if (hasAltitude()) altitude else null,
    speedMps = if (hasSpeed()) speed else null,
    bearingDegrees = if (hasBearing()) bearing else null,
    provider = provider ?: defaultProvider,
    isMock = mockFlag,
    elapsedRealtimeMs = elapsedRealtimeNanos / 1_000_000L,
    wallClockMs = time
  )
}
