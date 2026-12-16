package com.kavach.core.service

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import com.kavach.core.db.LocationRecordEntity
import com.kavach.core.db.RecoveryEventEntity
import com.kavach.core.db.UuidV7Generator
import com.kavach.core.sync.SyncWorker
import com.kavach.core.location.FusedLocationSource
import com.kavach.core.location.PlatformLocationSource
import com.kavach.core.location.RawLocationFix
import com.kavach.core.location.ResilientLocationEngine
import com.kavach.core.location.SchedulerInput
import com.kavach.core.location.SignificantMotionMonitor
import com.kavach.core.recovery.LocationWatchdogWorker
import java.util.UUID

/**
 * Persistent foreground location service owned by kavach-core.
 * Never starts the React Native JS engine when running in the background.
 */
class LocationForegroundService : Service() {
  private lateinit var runtime: KavachCoreRuntime
  private lateinit var engine: ResilientLocationEngine
  private lateinit var sigMotion: SignificantMotionMonitor
  private val heartbeatHandler = Handler(Looper.getMainLooper())
  private var significantMotionFlag = false
  private var isForegroundStarted = false

  private val heartbeatRunnable = object : Runnable {
    override fun run() {
      if (!runtime.isServiceRunning()) return
      val nowElapsed = SystemClock.elapsedRealtime()
      runtime.dao.updateServiceHeartbeat(nowElapsed)
      runtime.dao.runRetentionCleanup(System.currentTimeMillis())
      val health = runtime.healthCollector.collectAndPersist(serviceRunning = true)
      val decision = runtime.scheduler.evaluate(
        SchedulerInput(
          speedMps = runtime.lastProcessedLocation?.rawFix?.speedMps,
          qualityState = runtime.pipeline.evaluateCurrentState(
            nowElapsedMs = nowElapsed,
            hasLocationPermission = health.fineLocationGranted || health.coarseLocationGranted,
            gpsEnabled = health.gpsState == "enabled"
          ),
          batteryPercent = health.batteryLevel,
          isCharging = health.isCharging,
          isSosActive = false,
          significantMotionDetected = significantMotionFlag,
          elapsedRealtimeMs = nowElapsed
        )
      )
      significantMotionFlag = false
      if (decision.changed) {
        startLocationUpdates()
      }
      updateNotification("Sharing active · ${decision.mode.name}")
      runtime.emitIfAllowed()
      heartbeatHandler.postDelayed(this, HEARTBEAT_INTERVAL_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    runtime = KavachCoreRuntime.getInstance(this)
    engine = ResilientLocationEngine(
      primarySource = FusedLocationSource(this),
      fallbackSource = PlatformLocationSource(this)
    )
    sigMotion = SignificantMotionMonitor(this)
    ensureNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action

    if (action == ACTION_PAUSE_SHARING) {
      val nowElapsed = SystemClock.elapsedRealtime()
      runtime.dao.setLocationSharingEnabled(false, nowElapsed)
      runtime.dao.insertAuditLog(
        action = "sharing.paused_from_notification",
        resourceType = "location_sharing",
        resourceId = "primary_device",
        metadataJson = "{}",
        wallClockMs = System.currentTimeMillis()
      )
      LocationWatchdogWorker.cancel(this)
      stopSelfCleanly()
      return START_NOT_STICKY
    }

    // Handle START_STICKY restart (intent == null) or explicit start
    val sharingEnabled = runtime.dao.isLocationSharingEnabled()
    if (!sharingEnabled) {
      stopSelfCleanly()
      return START_NOT_STICKY
    }

    val initialNotification = buildNotification("Location sharing active")
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          initialNotification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        )
      } else {
        startForeground(NOTIFICATION_ID, initialNotification)
      }
      isForegroundStarted = true
    } catch (sec: SecurityException) {
      recordRecovery("service_start", "blocked_permission", sec.message ?: "Missing location permission")
      stopSelfCleanly()
      return START_NOT_STICKY
    } catch (t: Throwable) {
      recordRecovery("service_start", "failed", t.message ?: "Unable to start foreground service")
      stopSelfCleanly()
      return START_NOT_STICKY
    }

    runtime.setServiceRunning(true)
    runtime.dao.updateServiceHeartbeat(SystemClock.elapsedRealtime())
    LocationWatchdogWorker.ensureScheduled(this)

    if (intent == null) {
      recordRecovery("service_start_sticky", "restored", "Service restarted by Android OS")
      runtime.journeyRecoveryManager.recover(
        triggerSource = "service_start_sticky",
        nowElapsedMs = SystemClock.elapsedRealtime(),
        nowWallMs = System.currentTimeMillis()
      )
    }

    sigMotion.start {
      significantMotionFlag = true
    }
    startLocationUpdates()

    heartbeatHandler.removeCallbacks(heartbeatRunnable)
    heartbeatHandler.postDelayed(heartbeatRunnable, HEARTBEAT_INTERVAL_MS)
    runtime.emitIfAllowed(force = true)

    return START_STICKY
  }

  override fun onDestroy() {
    heartbeatHandler.removeCallbacks(heartbeatRunnable)
    sigMotion.stop()
    engine.stop()
    runtime.setServiceRunning(false)
    runtime.emitIfAllowed(force = true)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun startLocationUpdates() {
    val config = runtime.scheduler.configForMode(runtime.scheduler.currentMode)
    engine.start(
      config = config,
      onFix = { rawFix -> handleRawFix(rawFix) },
      onError = { error ->
        updateNotification("Location degraded: ${error.code}")
        runtime.emitIfAllowed(force = true)
      }
    )
    runtime.activeProviderName = engine.activeProviderName
  }

  private fun handleRawFix(rawFix: RawLocationFix) {
    val nowElapsed = SystemClock.elapsedRealtime()
    val processed = runtime.pipeline.process(rawFix, nowElapsed)
    runtime.lastProcessedLocation = processed
    runtime.activeProviderName = engine.activeProviderName

    val health = runtime.healthCollector.collect(serviceRunning = true)

    if (processed.shouldPersist) {
      val seq = runtime.dao.nextClientSeq()
      runtime.dao.insertLocationRecord(
        LocationRecordEntity(
          id = UuidV7Generator.generate(processed.rawFix.wallClockMs),
          clientSeq = seq,
          latitude = processed.rawFix.latitude,
          longitude = processed.rawFix.longitude,
          accuracy = processed.rawFix.accuracyMeters.toDouble(),
          altitude = processed.rawFix.altitudeMeters,
          speed = processed.rawFix.speedMps?.toDouble(),
          bearing = processed.rawFix.bearingDegrees?.toDouble(),
          provider = processed.rawFix.provider,
          isMock = processed.rawFix.isMock,
          qualityState = processed.qualityState.name,
          batteryLevel = health.batteryLevel,
          networkStatus = health.connectivityState,
          elapsedRealtimeMs = processed.rawFix.elapsedRealtimeMs,
          wallClockMs = processed.rawFix.wallClockMs,
          synced = false,
          pinnedByEmergency = false
        )
      )
    }

    val previousJourneyState = runtime.dao.getActiveJourney()?.state
    val updatedJourney = runtime.journeyMonitor.onLocationFix(
      fix = processed,
      health = health,
      nowElapsedMs = nowElapsed,
      nowWallMs = rawFix.wallClockMs
    )
    if (updatedJourney != null &&
      updatedJourney.state != previousJourneyState &&
      com.kavach.core.journey.JourneyState.fromWireName(updatedJourney.state).isTerminal
    ) {
      runtime.geofenceHelper.clearDestinationHint(updatedJourney.id)
    }

    if (processed.persistRecord || (updatedJourney != null && updatedJourney.state != previousJourneyState)) {
      if (runtime.tokenStore.getSession() != null) {
        SyncWorker.enqueueImmediateSync(applicationContext)
      }
    }

    val decision = runtime.scheduler.evaluate(
      SchedulerInput(
        speedMps = processed.rawFix.speedMps ?: processed.impliedSpeedMps?.toFloat(),
        qualityState = processed.qualityState,
        batteryPercent = health.batteryLevel,
        isCharging = health.isCharging,
        isSosActive = false,
        significantMotionDetected = significantMotionFlag,
        elapsedRealtimeMs = nowElapsed
      )
    )
    significantMotionFlag = false
    if (decision.changed) {
      startLocationUpdates()
    }

    val accuracyLabel = "±${processed.rawFix.accuracyMeters.toInt()}m (${processed.qualityState.name})"
    updateNotification("Sharing · $accuracyLabel · ${decision.mode.name}")
    runtime.emitIfAllowed()
  }

  private fun stopSelfCleanly() {
    runtime.setServiceRunning(false)
    if (isForegroundStarted) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      isForegroundStarted = false
    }
    stopSelf()
  }

  private fun recordRecovery(source: String, outcome: String, detail: String) {
    runtime.dao.insertRecoveryEvent(
      RecoveryEventEntity(
        id = UUID.randomUUID().toString(),
        triggerSource = source,
        restoredSharingEnabled = runtime.dao.isLocationSharingEnabled(),
        restoredJourneyId = runtime.dao.getActiveJourneyId(),
        outcome = outcome,
        detail = detail,
        elapsedRealtimeMs = SystemClock.elapsedRealtime(),
        wallClockMs = System.currentTimeMillis()
      )
    )
  }

  private fun ensureNotificationChannel() {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "KAVACH Location Sharing",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Persistent indicator while location sharing is active"
      setShowBadge(false)
    }
    nm.createNotificationChannel(channel)
  }

  private fun updateNotification(statusText: String) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    nm.notify(NOTIFICATION_ID, buildNotification(statusText))
  }

  private fun buildNotification(statusText: String): Notification {
    val openIntent = packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(packageName)
    val openPending = PendingIntent.getActivity(
      this,
      101,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val pauseIntent = Intent(this, LocationForegroundService::class.java).apply {
      action = ACTION_PAUSE_SHARING
    }
    val pausePending = PendingIntent.getService(
      this,
      102,
      pauseIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    return Notification.Builder(this, CHANNEL_ID)
      .setContentTitle("KAVACH Sharing Active")
      .setContentText(statusText)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(openPending)
      .addAction(Notification.Action.Builder(null, "Open", openPending).build())
      .addAction(Notification.Action.Builder(null, "Pause", pausePending).build())
      .build()
  }

  companion object {
    const val CHANNEL_ID = "kavach_location_sharing"
    const val NOTIFICATION_ID = 4101
    const val ACTION_START_SHARING = "com.kavach.core.action.START_SHARING"
    const val ACTION_PAUSE_SHARING = "com.kavach.core.action.PAUSE_SHARING"
    private const val HEARTBEAT_INTERVAL_MS = 30_000L

    fun startFromForeground(context: Context): Pair<String, String> {
      val intent = Intent(context.applicationContext, LocationForegroundService::class.java).apply {
        action = ACTION_START_SHARING
      }
      return try {
        context.applicationContext.startForegroundService(intent)
        "started" to "Foreground location service started"
      } catch (t: Throwable) {
        "failed" to (t.message ?: "Unable to start foreground service")
      }
    }

    fun startFromBackground(context: Context): Pair<String, String> {
      val intent = Intent(context.applicationContext, LocationForegroundService::class.java).apply {
        action = ACTION_START_SHARING
      }
      return try {
        context.applicationContext.startForegroundService(intent)
        "restored" to "Foreground location service started from background trigger"
      } catch (e: SecurityException) {
        "blocked_permission" to (e.message ?: "Background location/FGS permission blocked")
      } catch (t: Throwable) {
        if (
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          t is ForegroundServiceStartNotAllowedException
        ) {
          "blocked_os_fgs_restriction" to (t.message ?: "Android 12+ background FGS restriction")
        } else {
          "failed" to (t.message ?: "Failed to restart foreground service")
        }
      }
    }

    fun stop(context: Context) {
      context.applicationContext.stopService(
        Intent(context.applicationContext, LocationForegroundService::class.java)
      )
    }
  }
}
