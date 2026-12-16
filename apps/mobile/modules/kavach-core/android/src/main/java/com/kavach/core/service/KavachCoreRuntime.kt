package com.kavach.core.service

import android.content.Context
import android.os.SystemClock
import com.kavach.core.auth.NativeTokenStore
import com.kavach.core.db.JourneyEntity
import com.kavach.core.db.JourneyProgressEntity
import com.kavach.core.db.KavachDatabaseDao
import com.kavach.core.db.KavachSqliteOpenHelper
import com.kavach.core.db.LocationRecordEntity
import com.kavach.core.eta.CachedRoutingProvider
import com.kavach.core.eta.DaoRouteCacheBackend
import com.kavach.core.eta.HttpBackendOnlineRoutingProvider
import com.kavach.core.eta.RoutingCoordinator
import com.kavach.core.health.DeviceHealthCollector
import com.kavach.core.health.DeviceHealthState
import com.kavach.core.journey.JourneyGeofenceHelper
import com.kavach.core.journey.JourneyMonitor
import com.kavach.core.journey.JourneyRecoveryManager
import com.kavach.core.location.AdaptiveScheduler
import com.kavach.core.location.LocationQualityPipeline
import com.kavach.core.location.LocationQualityState
import com.kavach.core.location.ProcessedLocation
import com.kavach.core.location.SchedulerMode
import com.kavach.core.notification.EscalationManager
import com.kavach.core.notification.SafetyNotifications
import com.kavach.core.routing.OfflineDistanceRoutingProvider
import com.kavach.core.sync.DaoSyncOutboxStore
import com.kavach.core.sync.HttpSyncTransport
import com.kavach.core.sync.SyncEngine
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean

data class CoreRuntimeStateSnapshot(
  val sharingEnabled: Boolean,
  val serviceRunning: Boolean,
  val qualityState: LocationQualityState,
  val schedulerMode: SchedulerMode,
  val activeProvider: String,
  val latestLocation: LocationRecordEntity?,
  val health: DeviceHealthState,
  val recentRecoveryEvents: List<com.kavach.core.db.RecoveryEventEntity>,
  val activeJourney: JourneyEntity? = null,
  val activeJourneyProgress: JourneyProgressEntity? = null,
  val activeEmergency: com.kavach.core.db.EmergencyEventSnapshot? = null
)

/**
 * Pure Kotlin UI event throttler enforcing:
 * - Zero events emitted when activeListenerCount == 0
 * - Maximum 1 UI update per minIntervalMs (1000 ms = 1 Hz)
 */
class UiEventThrottler(
  private val minIntervalMs: Long = 1_000L
) {
  private var listenerCount: Int = 0
  private var lastEmittedElapsedMs: Long = Long.MIN_VALUE

  @Synchronized
  fun setListenerCount(count: Int) {
    listenerCount = count.coerceAtLeast(0)
  }

  @Synchronized
  fun getListenerCount(): Int = listenerCount

  @Synchronized
  fun shouldEmit(nowElapsedMs: Long): Boolean {
    if (listenerCount <= 0) return false
    if (lastEmittedElapsedMs == Long.MIN_VALUE || (nowElapsedMs - lastEmittedElapsedMs) >= minIntervalMs) {
      lastEmittedElapsedMs = nowElapsedMs
      return true
    }
    return false
  }
}

/**
 * Singleton process coordinator owned by Kotlin (kavach-core).
 * Works with zero JS/Hermes runtime initialized during background service or boot recovery.
 */
class KavachCoreRuntime private constructor(
  private val appContext: Context
) {
  val dbHelper = KavachSqliteOpenHelper(appContext)
  val dao = KavachDatabaseDao(dbHelper)
  val tokenStore = NativeTokenStore(appContext)
  val syncTransport = HttpSyncTransport()
  val outboxStore = DaoSyncOutboxStore(dao)
  val syncEngine = SyncEngine(tokenStore, outboxStore, syncTransport)
  val healthCollector = DeviceHealthCollector(appContext, dao)
  val pipeline = LocationQualityPipeline(phase1SyncDisabled = false)
  val scheduler = AdaptiveScheduler()
  val throttler = UiEventThrottler(minIntervalMs = 1_000L)
  val routingProvider = OfflineDistanceRoutingProvider()
  val cachedRoutingProvider = CachedRoutingProvider(DaoRouteCacheBackend(dao))
  val onlineRouteClient = HttpBackendOnlineRoutingProvider(tokenStore)
  val routingCoordinator = RoutingCoordinator(
    onlineClient = onlineRouteClient,
    cachedProvider = cachedRoutingProvider,
    offlineProvider = routingProvider
  )
  val journeyMonitor = JourneyMonitor(dao, routingCoordinator = routingCoordinator)
  val journeyRecoveryManager = JourneyRecoveryManager(dao, journeyMonitor)
  val geofenceHelper = JourneyGeofenceHelper(appContext)
  val safetyNotifications = SafetyNotifications(appContext)
  val escalationManager = EscalationManager(appContext, dao, safetyNotifications)
  val sosManager = com.kavach.core.notification.SosManager(appContext, dao)

  private val serviceRunning = AtomicBoolean(false)
  private val listeners = CopyOnWriteArraySet<(CoreRuntimeStateSnapshot) -> Unit>()

  @Volatile
  var activeProviderName: String = "none"

  @Volatile
  var lastProcessedLocation: ProcessedLocation? = null

  fun isServiceRunning(): Boolean = serviceRunning.get()

  fun setServiceRunning(running: Boolean) {
    serviceRunning.set(running)
  }

  fun addListener(listener: (CoreRuntimeStateSnapshot) -> Unit) {
    listeners.add(listener)
    throttler.setListenerCount(listeners.size)
  }

  fun removeListener(listener: (CoreRuntimeStateSnapshot) -> Unit) {
    listeners.remove(listener)
    throttler.setListenerCount(listeners.size)
  }

  fun clearListeners() {
    listeners.clear()
    throttler.setListenerCount(0)
  }

  fun emitIfAllowed(force: Boolean = false) {
    val nowElapsed = SystemClock.elapsedRealtime()
    if (throttler.getListenerCount() <= 0) return
    if (!force && !throttler.shouldEmit(nowElapsed)) return
    val snapshot = buildSnapshot()
    for (listener in listeners) {
      listener(snapshot)
    }
  }

  fun buildSnapshot(): CoreRuntimeStateSnapshot {
    val sharing = dao.isLocationSharingEnabled()
    val running = serviceRunning.get()
    val health = healthCollector.collect(running)
    val quality = pipeline.evaluateCurrentState(
      nowElapsedMs = SystemClock.elapsedRealtime(),
      hasLocationPermission = health.fineLocationGranted || health.coarseLocationGranted,
      gpsEnabled = health.gpsState == "enabled"
    )
    val activeJourney = dao.getActiveJourney()
    val activeProgress = activeJourney?.let { dao.getJourneyProgress(it.id) }
    val activeEmergency = dao.getActiveEmergency()
    return CoreRuntimeStateSnapshot(
      sharingEnabled = sharing,
      serviceRunning = running,
      qualityState = quality,
      schedulerMode = scheduler.currentMode,
      activeProvider = activeProviderName,
      latestLocation = dao.getLatestLocationRecord(),
      health = health,
      recentRecoveryEvents = dao.getRecentRecoveryEvents(10),
      activeJourney = activeJourney,
      activeJourneyProgress = activeProgress,
      activeEmergency = activeEmergency
    )
  }

  companion object {
    @Volatile
    private var instance: KavachCoreRuntime? = null

    fun getInstance(context: Context): KavachCoreRuntime {
      return instance ?: synchronized(this) {
        instance ?: KavachCoreRuntime(context.applicationContext).also { instance = it }
      }
    }
  }
}
