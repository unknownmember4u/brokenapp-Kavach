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

export interface NativeCoreStateSnapshot {
  sharingEnabled: boolean;
  serviceRunning: boolean;
  qualityState: LocationQualityState;
  schedulerMode: SchedulerModeName;
  activeProvider: string;
  latestLocation: NativeLocationRecord | null;
  health: NativeDeviceHealth;
  recentRecoveryEvents: NativeRecoveryEvent[];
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

  subscribeToStateUpdates(listener: (snapshot: NativeCoreStateSnapshot) => void): () => void {
    if (nativeModule && typeof nativeModule.addListener === "function") {
      const subscription = nativeModule.addListener("onStateUpdate", listener);
      return () => subscription.remove();
    }
    return () => {};
  }
};

export default KavachCore;
