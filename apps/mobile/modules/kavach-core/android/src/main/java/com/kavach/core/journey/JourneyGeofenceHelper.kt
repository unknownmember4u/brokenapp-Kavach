package com.kavach.core.journey

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import com.kavach.core.service.LocationForegroundService

/**
 * Optional Android GeofencingClient wake-up hint (PRD Section 4.4 / 7.1).
 * Never trusted as arrival authority — multi-observation ArrivalDetector remains authoritative.
 */
class JourneyGeofenceHelper(private val context: Context) {
  @SuppressLint("MissingPermission")
  fun registerDestinationHint(journeyId: String, lat: Double, lng: Double, radiusMeters: Int) {
    val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    val bg = context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    if (!fine || !bg) return

    try {
      val geofence = Geofence.Builder()
        .setRequestId("kavach_dest_$journeyId")
        .setCircularRegion(lat, lng, radiusMeters.toFloat().coerceIn(75f, 1000f))
        .setExpirationDuration(24L * 60L * 60L * 1000L)
        .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER)
        .build()

      val request = GeofencingRequest.Builder()
        .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER)
        .addGeofence(geofence)
        .build()

      val intent = Intent(context.applicationContext, LocationForegroundService::class.java).apply {
        action = LocationForegroundService.ACTION_START_SHARING
      }
      val pending = PendingIntent.getService(
        context.applicationContext,
        4201,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      LocationServices.getGeofencingClient(context.applicationContext)
        .addGeofences(request, pending)
    } catch (_: Throwable) {
      // Optional wake-up hint only; ignore Play Services / OEM geofence limit errors
    }
  }

  fun clearDestinationHint(journeyId: String) {
    try {
      LocationServices.getGeofencingClient(context.applicationContext)
        .removeGeofences(listOf("kavach_dest_$journeyId"))
    } catch (_: Throwable) {
      // Best-effort cleanup
    }
  }
}
