import renderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import KavachCore from "../../modules/kavach-core";
import { App } from "../App";

jest.mock("@maplibre/maplibre-react-native", () => ({
  Map: "Map",
  Camera: "Camera",
  GeoJSONSource: "GeoJSONSource",
  Layer: "Layer",
  OfflineManager: {
    getPacks: jest.fn(async () => []),
    createPack: jest.fn(),
    deletePack: jest.fn()
  },
  TransformRequestManager: {
    addHeader: jest.fn(),
    removeHeader: jest.fn()
  }
}));

jest.mock("../../modules/kavach-core", () => {
  let onboarded = false;
  let current = {
    sharingEnabled: false,
    serviceRunning: false,
    qualityState: "UNAVAILABLE" as const,
    schedulerMode: "STATIONARY" as const,
    activeProvider: "none",
    latestLocation: null,
    health: {
      batteryLevel: 82,
      isCharging: false,
      gpsState: "enabled" as const,
      fineLocationGranted: true,
      coarseLocationGranted: true,
      backgroundLocationGranted: true,
      notificationsGranted: true,
      smsGranted: false,
      batteryOptimizationIgnored: false,
      connectivityState: "offline" as const,
      lastFixWallMs: null,
      lastFixElapsedMs: null,
      lastSyncWallMs: null,
      serviceRunning: false,
      serviceHeartbeatElapsedMs: null,
      recordedWallMs: 1700000000000,
      warnings: ["BATTERY_OPTIMIZATION_ACTIVE"]
    },
    recentRecoveryEvents: []
  };

  return {
    __esModule: true,
    default: {
      ping: jest.fn(() => ({
        ok: true,
        pong: "kavach-core",
        version: "0.2.0",
        elapsedRealtimeMs: 12345
      })),
      getCoreStatus: jest.fn(() => ({
        moduleName: "kavach-core",
        version: "0.2.0",
        elapsedRealtimeMs: 12345,
        jsEngineRequiredForSafety: false,
        activeListenerCount: 1
      })),
      isOnboardingCompleted: jest.fn(() => onboarded),
      recordOnboardingConsent: jest.fn((accepted: boolean) => {
        onboarded = accepted;
        return true;
      }),
      getCurrentState: jest.fn(() => current),
      setLocationSharingEnabled: jest.fn((enabled: boolean) => {
        current = { ...current, sharingEnabled: enabled, serviceRunning: enabled };
        return current;
      }),
      getSessionStatus: jest.fn(() => ({
        authenticated: false,
        userId: null,
        role: null,
        deviceId: null,
        baseUrl: null,
        serverClockSkewMs: 0,
        lastSyncWallMs: null,
        pendingOutboxCount: 0,
        lastSyncError: null
      })),
      getTileAuthHeader: jest.fn(() => null),
      runStorageBenchmark: jest.fn(() => null),
      openAppSettings: jest.fn(() => true),
      openBatteryOptimizationSettings: jest.fn(() => true),
      subscribeToStateUpdates: jest.fn(() => () => {})
    }
  };
});

async function pressTestId(tree: ReactTestRenderer, testID: string): Promise<void> {
  const node: ReactTestInstance = tree.root.findByProps({ testID });
  const handler = node.props["onPress"] as (() => void) | undefined;
  expect(typeof handler).toBe("function");
  await act(async () => {
    handler?.();
  });
}

describe("KAVACH mobile Phase 1 app", () => {
  it("renders ping strip, completes onboarding consent, and enforces two-tap sharing disable", async () => {
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(<App />);
    });
    if (!tree) throw new Error("Tree failed to render");

    expect(KavachCore.ping).toHaveBeenCalled();
    const pingText = tree.root.findByProps({ testID: "kavach-ping-output" });
    expect((pingText.props["children"] as unknown[]).join("")).toContain(
      "PONG · kavach-core v0.2.0"
    );

    await pressTestId(tree, "consent-checkbox");
    await pressTestId(tree, "complete-onboarding-btn");
    expect(KavachCore.recordOnboardingConsent).toHaveBeenCalledWith(true);

    await pressTestId(tree, "enable-sharing-btn");
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenCalledWith(true);

    // Tap 1 of 2 does NOT disable yet
    await pressTestId(tree, "disable-sharing-step1-btn");
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenCalledTimes(1);

    // Tap 2 of 2 confirms disable
    await pressTestId(tree, "disable-sharing-step2-btn");
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenLastCalledWith(false);
  });
});
