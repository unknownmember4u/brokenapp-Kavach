import type { LocationQualityState, NetworkStatus } from "@kavach/shared-types";
import { requireOptionalNativeModule } from "expo-modules-core";

export interface NativeSubscription {
  remove: () => void;
}

export interface KavachPingResult {
  ok: boolean;
  pong: string;
  version: string;
  elapsedRealtimeMs: number;
}

export interface KavachCoreStatus {
  moduleName: string;
  version: string;
  elapsedRealtimeMs: number;
  jsEngineRequiredForSafety: boolean;
  activeListenerCount: number;
}

export type SchedulerModeName = "STATIONARY" | "WALKING" | "VEHICLE" | "SOS" | "LOW_BATTERY";

export interface NativeLocationRecord {
  id: string;
  clientSeq: number;
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  bearing: number | null;
  provider: string;
  isMock: boolean;
  qualityState: LocationQualityState;
  batteryLevel: number;
  networkStatus: NetworkStatus;
  elapsedRealtimeMs: number;
  wallClockMs: number;
  synced: boolean;
}

export interface NativeDeviceHealth {
  batteryLevel: number;
  isCharging: boolean;
  gpsState: "enabled" | "disabled" | "permission_denied";
  fineLocationGranted: boolean;
  coarseLocationGranted: boolean;
  backgroundLocationGranted: boolean;
  notificationsGranted: boolean;
  smsGranted: boolean;
  batteryOptimizationIgnored: boolean;
  connectivityState: NetworkStatus;
  lastFixWallMs: number | null;
  lastFixElapsedMs: number | null;
  lastSyncWallMs: number | null;
  serviceRunning: boolean;
  serviceHeartbeatElapsedMs: number | null;
  recordedWallMs: number;
  warnings: string[];
}

export interface NativeRecoveryEvent {
  id: string;
  triggerSource: string;
  restoredSharingEnabled: boolean;
  restoredJourneyId: string | null;
  outcome: string;
  detail: string;
  elapsedRealtimeMs: number;
  wallClockMs: number;
}

export interface NativeSavedDestination {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  preferredRouteMode: "walking" | "driving" | "transit";
  updatedAtMs: number;
  category: "home" | "college" | "work" | "custom";
  isDefault: boolean;
}

export interface NativeRecentDestination {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  preferredRouteMode: "walking" | "driving" | "transit";
  lastUsedWallMs: number;
}

export interface NativeRouteEstimate {
  distanceMeters: number;
  durationSeconds: number;
  estimatedArrivalWallMs: number;
  routingSource: string;
  routingMode: "online" | "cached" | "offline";
  etaIsOffline: boolean;
  isCached: boolean;
  trafficAware: boolean;
  confidence: "high" | "medium" | "low";
  calculatedAtWallMs: number;
  geometry: Array<[number, number]>;
  disclaimer: string;
}

export type NativeJourneyState =
  | "draft"
  | "active"
  | "in_progress"
  | "delayed"
  | "arrived"
  | "cancelled"
  | "expired"
  | "interrupted";

export interface NativeJourney {
  id: string;
  destinationId: string | null;
  destinationName: string;
  destLat: number;
  destLng: number;
  geofenceRadiusM: number;
  originLat: number;
  originLng: number;
  initialEtaMs: number;
  currentEtaMs: number;
  routingSource: string;
  etaIsOffline: boolean;
  state: NativeJourneyState;
  startedElapsedMs: number;
  startedWallMs: number;
  completedWallMs: number | null;
  preferredRouteMode: "walking" | "driving" | "transit";
  updatedWallMs: number;
  trafficAware?: boolean;
  confidence?: "high" | "medium" | "low";
  routeGeometry?: Array<[number, number]>;
  etaCalculatedWallMs?: number | null;
}

export interface NativeJourneyProgress {
  journeyId: string;
  distanceRemainingM: number;
  routeProgress: number;
  movementState: string;
  qualityState: string;
  connectivityState: string;
  updatedElapsedMs: number;
  updatedWallMs: number;
}

export interface NativeCoreStateSnapshot {
  sharingEnabled: boolean;
  serviceRunning: boolean;
  qualityState: LocationQualityState;
  schedulerMode: SchedulerModeName;
  activeProvider: string;
  latestLocation: NativeLocationRecord | null;
  health: NativeDeviceHealth;
  recentRecoveryEvents: NativeRecoveryEvent[];
  activeJourney?: NativeJourney | null;
  activeJourneyProgress?: NativeJourneyProgress | null;
}

export interface NativeNotificationHistoryItem {
  id: string;
  eventKey: string;
  journeyId: string | null;
  eventType: string;
  channel: string;
  title: string;
  body: string;
  status: string;
  contextJson: string;
  createdWallMs: number;
  updatedWallMs: number;
}

export interface NativeEscalationTiming {
  firstAfterEtaMs: number;
  reminderAfterMs: number;
  finalAfterMs: number;
}

export interface NativeEscalationStatus {
  stage: number;
  journeyId: string | null;
  deadlineWallMs: number | null;
  contactAcknowledged: boolean;
  response: string | null;
  timing: NativeEscalationTiming;
  warnings: string[];
}

export interface NativeSmsSegmentEstimate {
  encoding: "GSM-7" | "UCS-2";
  segments: number;
  units: number;
  singlePartCapacity: number;
  multipartCapacity: number;
}

export interface NativeSmsQueueItem {
  id: string;
  messageType: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  segmentCount: number;
  failureReason: string | null;
  createdWallMs: number;
  deliveredWallMs: number | null;
}

export interface NativeSmsPlatformStatus {
  simState: string;
  smsCapable: boolean;
  smsPermissionGranted: boolean;
  phoneStatePermissionGranted: boolean;
  signalLevel: number | null;
  selectionRequired: boolean;
  selectedSubscriptionId: number | null;
  subscriptions: Array<{ subscriptionId: number; label: string }>;
}

export interface NativeSessionStatus {
  authenticated: boolean;
  userId: string | null;
  role: "primary" | "trusted_contact" | null;
  deviceId: string | null;
  baseUrl: string | null;
  serverClockSkewMs: number;
  lastSyncWallMs: number | null;
  pendingOutboxCount: number;
  lastSyncError: string | null;
}

export interface NativeLocalMetricsSummary {
  counters: Record<string, number>;
  latestSamples: Record<string, number>;
  integrityEventCount: number;
  lastIntegrityEventType: string | null;
}

export interface NativeDataIntegrityReport {
  healthy: boolean;
  issues: string[];
  recovered: boolean;
  preservedEmergencyCount: number;
}

export interface StorageBenchmarkMetrics {
  mode: string;
  iterations: number;
  p50Ms: number;
  p95Ms: number;
  meanMs: number;
  maxMs: number;
  passesP16Budget: boolean;
}

export interface StorageBenchmarkReport {
  p16TargetP95Ms: number;
  selectedStrategy: string;
  plainWal: StorageBenchmarkMetrics;
  keystoreAesGcmWal: StorageBenchmarkMetrics;
}

interface KavachCoreNativeModule {
  ping(): KavachPingResult;
  getCoreStatus(): KavachCoreStatus;
  getCurrentState(): NativeCoreStateSnapshot;
  isOnboardingCompleted(): boolean;
  recordOnboardingConsent(accepted: boolean): boolean;
  setLocationSharingEnabled(enabled: boolean): NativeCoreStateSnapshot;
  runStorageBenchmark(iterations: number): StorageBenchmarkReport;
  openAppSettings(): boolean;
  openBatteryOptimizationSettings(): boolean;
  configureApiBaseUrl?(baseUrl: string): boolean;
  getSessionStatus?(): NativeSessionStatus;
  getTileAuthHeader?(): string | null;
  loginNative?(
    phoneNumber: string,
    password: string,
    deviceName: string
  ): Promise<NativeSessionStatus>;
  logoutNative?(): Promise<NativeSessionStatus>;
  triggerSyncNow?(): Promise<NativeSessionStatus>;
  listSavedDestinations?(): NativeSavedDestination[];
  saveDestination?(
    id: string | null,
    name: string,
    address: string | null,
    latitude: number,
    longitude: number,
    geofenceRadiusM: number,
    preferredRouteMode: "walking" | "driving" | "transit",
    category: "home" | "college" | "work" | "custom",
    isDefault: boolean
  ): NativeSavedDestination;
  deleteDestination?(id: string): boolean;
  listRecentDestinations?(): NativeRecentDestination[];
  estimateOfflineRoute?(
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number,
    mode: "walking" | "driving" | "transit"
  ): NativeRouteEstimate;
  estimateRoute?(
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number,
    mode: "walking" | "driving" | "transit",
    allowOnline: boolean
  ): Promise<NativeRouteEstimate>;
  startJourney?(
    destinationId: string | null,
    destinationName: string,
    destLat: number,
    destLng: number,
    geofenceRadiusM: number,
    originLat: number,
    originLng: number,
    preferredRouteMode: "walking" | "driving" | "transit"
  ): NativeCoreStateSnapshot;
  extendJourneyEta?(journeyId: string, extendMinutes: number): NativeCoreStateSnapshot;
  confirmJourneyArrival?(journeyId: string): NativeCoreStateSnapshot;
  cancelJourney?(journeyId: string): NativeCoreStateSnapshot;
  configureEscalationTiming?(
    firstAfterEtaMs: number,
    reminderAfterMs: number,
    finalAfterMs: number
  ): Pick<NativeEscalationStatus, "timing" | "warnings">;
  getEscalationStatus?(): NativeEscalationStatus;
  respondToEscalation?(
    journeyId: string,
    response: string
  ): { accepted: boolean; stage: number; response: string | null; deadlineWallMs: number | null };
  listNotificationHistory?(): NativeNotificationHistoryItem[];
  previewSmsSegments?(eventType: string): NativeSmsSegmentEstimate | null;
  estimateSmsSegments?(body: string): NativeSmsSegmentEstimate;
  getSmsPlatformStatus?(): NativeSmsPlatformStatus;
  retryPendingSms?(): boolean;
  setSmsSubscriptionId?(subscriptionId: number | null): boolean;
  listSmsQueueHistory?(): NativeSmsQueueItem[];
  openTrustedContactDialer?(): boolean;
  open112Dialer?(): boolean;
  openExactAlarmSettings?(): boolean;
  getLocalMetricsSummary?(): NativeLocalMetricsSummary;
  runDataIntegrityCheck?(): NativeDataIntegrityReport;
  pruneNonEmergencyForLowStorage?(): number;
  addListener?(
    eventName: "onStateUpdate",
    listener: (snapshot: NativeCoreStateSnapshot) => void
  ): NativeSubscription;
}

const nativeModule = requireOptionalNativeModule<KavachCoreNativeModule>("KavachCore");

export function createUnavailableState(): NativeCoreStateSnapshot {
  return {
    sharingEnabled: false,
    serviceRunning: false,
    qualityState: "UNAVAILABLE",
    schedulerMode: "STATIONARY",
    activeProvider: "none",
    latestLocation: null,
    health: {
      batteryLevel: 100,
      isCharging: false,
      gpsState: "disabled",
      fineLocationGranted: false,
      coarseLocationGranted: false,
      backgroundLocationGranted: false,
      notificationsGranted: false,
      smsGranted: false,
      batteryOptimizationIgnored: false,
      connectivityState: "unknown",
      lastFixWallMs: null,
      lastFixElapsedMs: null,
      lastSyncWallMs: null,
      serviceRunning: false,
      serviceHeartbeatElapsedMs: null,
      recordedWallMs: Date.now(),
      warnings: ["KAVACH_CORE_UNAVAILABLE"]
    },
    recentRecoveryEvents: []
  };
}

const KavachCore = {
  ping(): KavachPingResult {
    if (nativeModule) {
      return nativeModule.ping();
    }
    return {
      ok: false,
      pong: "kavach-core-unavailable",
      version: "0.2.0",
      elapsedRealtimeMs: 0
    };
  },

  getCoreStatus(): KavachCoreStatus {
    if (nativeModule) {
      return nativeModule.getCoreStatus();
    }
    return {
      moduleName: "kavach-core-unavailable",
      version: "0.2.0",
      elapsedRealtimeMs: 0,
      jsEngineRequiredForSafety: false,
      activeListenerCount: 0
    };
  },

  getCurrentState(): NativeCoreStateSnapshot {
    if (nativeModule) {
      return nativeModule.getCurrentState();
    }
    return createUnavailableState();
  },

  isOnboardingCompleted(): boolean {
    return nativeModule ? nativeModule.isOnboardingCompleted() : false;
  },

  recordOnboardingConsent(accepted: boolean): boolean {
    return nativeModule ? nativeModule.recordOnboardingConsent(accepted) : false;
  },

  setLocationSharingEnabled(enabled: boolean): NativeCoreStateSnapshot {
    if (nativeModule) {
      return nativeModule.setLocationSharingEnabled(enabled);
    }
    return createUnavailableState();
  },

  runStorageBenchmark(iterations = 1000): StorageBenchmarkReport | null {
    if (nativeModule) {
      return nativeModule.runStorageBenchmark(iterations);
    }
    return null;
  },

  openAppSettings(): boolean {
    return nativeModule ? nativeModule.openAppSettings() : false;
  },

  openBatteryOptimizationSettings(): boolean {
    return nativeModule ? nativeModule.openBatteryOptimizationSettings() : false;
  },

  configureApiBaseUrl(baseUrl: string): boolean {
    return nativeModule?.configureApiBaseUrl ? nativeModule.configureApiBaseUrl(baseUrl) : false;
  },

  getTileAuthHeader(): string | null {
    return nativeModule?.getTileAuthHeader ? nativeModule.getTileAuthHeader() : null;
  },

  getSessionStatus(): NativeSessionStatus {
    if (nativeModule?.getSessionStatus) {
      return nativeModule.getSessionStatus();
    }
    return {
      authenticated: false,
      userId: null,
      role: null,
      deviceId: null,
      baseUrl: null,
      serverClockSkewMs: 0,
      lastSyncWallMs: null,
      pendingOutboxCount: 0,
      lastSyncError: "KAVACH_CORE_UNAVAILABLE"
    };
  },

  async loginNative(
    phoneNumber: string,
    password: string,
    deviceName: string
  ): Promise<NativeSessionStatus> {
    if (nativeModule?.loginNative) {
      return nativeModule.loginNative(phoneNumber, password, deviceName);
    }
    return this.getSessionStatus();
  },

  async logoutNative(): Promise<NativeSessionStatus> {
    if (nativeModule?.logoutNative) {
      return nativeModule.logoutNative();
    }
    return this.getSessionStatus();
  },

  async triggerSyncNow(): Promise<NativeSessionStatus> {
    if (nativeModule?.triggerSyncNow) {
      return nativeModule.triggerSyncNow();
    }
    return this.getSessionStatus();
  },

  listSavedDestinations(): NativeSavedDestination[] {
    return nativeModule?.listSavedDestinations ? nativeModule.listSavedDestinations() : [];
  },

  saveDestination(input: {
    id?: string | null;
    name: string;
    address?: string | null;
    latitude: number;
    longitude: number;
    geofenceRadiusM?: number;
    preferredRouteMode?: "walking" | "driving" | "transit";
    category?: "home" | "college" | "work" | "custom";
    isDefault?: boolean;
  }): NativeSavedDestination | null {
    if (!nativeModule?.saveDestination) return null;
    return nativeModule.saveDestination(
      input.id ?? null,
      input.name,
      input.address ?? null,
      input.latitude,
      input.longitude,
      input.geofenceRadiusM ?? 150,
      input.preferredRouteMode ?? "driving",
      input.category ?? "custom",
      Boolean(input.isDefault)
    );
  },

  deleteDestination(id: string): boolean {
    return nativeModule?.deleteDestination ? nativeModule.deleteDestination(id) : false;
  },

  listRecentDestinations(): NativeRecentDestination[] {
    return nativeModule?.listRecentDestinations ? nativeModule.listRecentDestinations() : [];
  },

  estimateOfflineRoute(input: {
    originLat: number;
    originLng: number;
    destLat: number;
    destLng: number;
    mode?: "walking" | "driving" | "transit";
  }): NativeRouteEstimate {
    if (nativeModule?.estimateOfflineRoute) {
      return nativeModule.estimateOfflineRoute(
        input.originLat,
        input.originLng,
        input.destLat,
        input.destLng,
        input.mode ?? "driving"
      );
    }
    const rad = Math.PI / 180;
    const dLat = (input.destLat - input.originLat) * rad;
    const dLon = (input.destLng - input.originLng) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(input.originLat * rad) * Math.cos(input.destLat * rad) * Math.sin(dLon / 2) ** 2;
    const straightM = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const approxM = straightM * 1.25;
    const speed = input.mode === "walking" ? 1.35 : input.mode === "transit" ? 5.5 : 8.33;
    const durationSeconds = approxM > 10 ? Math.max(60, Math.round(approxM / speed)) : 0;
    const nowWall = Date.now();
    return {
      distanceMeters: approxM,
      durationSeconds,
      estimatedArrivalWallMs: nowWall + durationSeconds * 1000,
      routingSource: "offline_straight_line_approx",
      routingMode: "offline",
      etaIsOffline: true,
      isCached: false,
      trafficAware: false,
      confidence: "low",
      calculatedAtWallMs: nowWall,
      geometry: [
        [input.originLng, input.originLat],
        [input.destLng, input.destLat]
      ],
      disclaimer:
        "Offline straight-line estimate (x1.25 road factor); no live traffic or road geometry"
    };
  },

  async estimateRoute(input: {
    originLat: number;
    originLng: number;
    destLat: number;
    destLng: number;
    mode?: "walking" | "driving" | "transit";
    allowOnline?: boolean;
  }): Promise<NativeRouteEstimate> {
    if (nativeModule?.estimateRoute) {
      return nativeModule.estimateRoute(
        input.originLat,
        input.originLng,
        input.destLat,
        input.destLng,
        input.mode ?? "driving",
        input.allowOnline ?? true
      );
    }
    return this.estimateOfflineRoute(input);
  },

  startJourney(input: {
    destinationId?: string | null;
    destinationName: string;
    destLat: number;
    destLng: number;
    geofenceRadiusM?: number;
    originLat: number;
    originLng: number;
    preferredRouteMode?: "walking" | "driving" | "transit";
  }): NativeCoreStateSnapshot | null {
    if (!nativeModule?.startJourney) return null;
    return nativeModule.startJourney(
      input.destinationId ?? null,
      input.destinationName,
      input.destLat,
      input.destLng,
      input.geofenceRadiusM ?? 150,
      input.originLat,
      input.originLng,
      input.preferredRouteMode ?? "driving"
    );
  },

  extendJourneyEta(journeyId: string, extendMinutes: number): NativeCoreStateSnapshot | null {
    return nativeModule?.extendJourneyEta
      ? nativeModule.extendJourneyEta(journeyId, extendMinutes)
      : null;
  },

  confirmJourneyArrival(journeyId: string): NativeCoreStateSnapshot | null {
    return nativeModule?.confirmJourneyArrival
      ? nativeModule.confirmJourneyArrival(journeyId)
      : null;
  },

  cancelJourney(journeyId: string): NativeCoreStateSnapshot | null {
    return nativeModule?.cancelJourney ? nativeModule.cancelJourney(journeyId) : null;
  },

  getEscalationStatus(): NativeEscalationStatus {
    return (
      nativeModule?.getEscalationStatus?.() ?? {
        stage: 0,
        journeyId: null,
        deadlineWallMs: null,
        contactAcknowledged: false,
        response: null,
        timing: { firstAfterEtaMs: 180_000, reminderAfterMs: 300_000, finalAfterMs: 300_000 },
        warnings: ["KAVACH_CORE_UNAVAILABLE"]
      }
    );
  },

  configureEscalationTiming(timing: NativeEscalationTiming) {
    return (
      nativeModule?.configureEscalationTiming?.(
        timing.firstAfterEtaMs,
        timing.reminderAfterMs,
        timing.finalAfterMs
      ) ?? { timing, warnings: ["KAVACH_CORE_UNAVAILABLE"] }
    );
  },

  respondToEscalation(journeyId: string, response: string) {
    return (
      nativeModule?.respondToEscalation?.(journeyId, response) ?? {
        accepted: false,
        stage: 0,
        response: null,
        deadlineWallMs: null
      }
    );
  },

  listNotificationHistory(): NativeNotificationHistoryItem[] {
    return nativeModule?.listNotificationHistory?.() ?? [];
  },

  previewSmsSegments(eventType: string): NativeSmsSegmentEstimate | null {
    return nativeModule?.previewSmsSegments?.(eventType) ?? null;
  },

  estimateSmsSegments(body: string): NativeSmsSegmentEstimate | null {
    return nativeModule?.estimateSmsSegments?.(body) ?? null;
  },

  getSmsPlatformStatus(): NativeSmsPlatformStatus {
    return (
      nativeModule?.getSmsPlatformStatus?.() ?? {
        simState: "unknown",
        smsCapable: false,
        smsPermissionGranted: false,
        phoneStatePermissionGranted: false,
        signalLevel: null,
        selectionRequired: false,
        selectedSubscriptionId: null,
        subscriptions: []
      }
    );
  },

  retryPendingSms(): boolean {
    return nativeModule?.retryPendingSms?.() ?? false;
  },

  setSmsSubscriptionId(subscriptionId: number | null): boolean {
    return nativeModule?.setSmsSubscriptionId?.(subscriptionId) ?? false;
  },

  listSmsQueueHistory(): NativeSmsQueueItem[] {
    return nativeModule?.listSmsQueueHistory?.() ?? [];
  },

  openTrustedContactDialer(): boolean {
    return nativeModule?.openTrustedContactDialer?.() ?? false;
  },

  open112Dialer(): boolean {
    return nativeModule?.open112Dialer?.() ?? false;
  },

  openExactAlarmSettings(): boolean {
    return nativeModule?.openExactAlarmSettings?.() ?? false;
  },

  getLocalMetricsSummary(): NativeLocalMetricsSummary {
    return (
      nativeModule?.getLocalMetricsSummary?.() ?? {
        counters: {},
        latestSamples: {},
        integrityEventCount: 0,
        lastIntegrityEventType: null
      }
    );
  },

  runDataIntegrityCheck(): NativeDataIntegrityReport {
    return (
      nativeModule?.runDataIntegrityCheck?.() ?? {
        healthy: true,
        issues: [],
        recovered: false,
        preservedEmergencyCount: 0
      }
    );
  },

  pruneNonEmergencyForLowStorage(): number {
    return nativeModule?.pruneNonEmergencyForLowStorage?.() ?? 0;
  },

  subscribeToStateUpdates(listener: (snapshot: NativeCoreStateSnapshot) => void): () => void {
    if (nativeModule && typeof nativeModule.addListener === "function") {
      const subscription = nativeModule.addListener("onStateUpdate", listener);
      return () => subscription.remove();
    }
    return () => {};
  }
};

export default KavachCore;
