import renderer, { act, type ReactTestRenderer } from "react-test-renderer";
import KavachCore, { type NativeCoreStateSnapshot } from "../../modules/kavach-core";
import { App } from "../App";

const mockSnapshot: NativeCoreStateSnapshot = {
  sharingEnabled: false,
  serviceRunning: false,
  qualityState: "UNAVAILABLE",
  schedulerMode: "STATIONARY",
  activeProvider: "none",
  latestLocation: null,
  health: {
    batteryLevel: 82,
    isCharging: false,
    gpsState: "enabled",
    fineLocationGranted: true,
    coarseLocationGranted: true,
    backgroundLocationGranted: true,
    notificationsGranted: true,
    smsGranted: false,
    batteryOptimizationIgnored: false,
    connectivityState: "offline",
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

jest.mock("@maplibre/maplibre-react-native", () => ({
  MapView: "MapView",
  Camera: "Camera",
  ShapeSource: "ShapeSource",
  CircleLayer: "CircleLayer",
  SymbolLayer: "SymbolLayer"
}));

jest.mock("../../modules/kavach-core", () => {
  let onboarded = false;
  let current = { ...mockSnapshot };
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
      runStorageBenchmark: jest.fn(() => null),
      openAppSettings: jest.fn(() => true),
      openBatteryOptimizationSettings: jest.fn(() => true),
      subscribeToStateUpdates: jest.fn(() => () => {})
    }
  };
});

describe("KAVACH mobile Phase 1 app", () => {
  it("renders ping strip, completes onboarding consent, and enforces two-tap sharing disable", async () => {
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(<App />);
    });

    expect(KavachCore.ping).toHaveBeenCalled();
    const pingText = tree?.root.findByProps({ testID: "kavach-ping-output" });
    expect(pingText?.props.children.join("")).toContain("PONG · kavach-core v0.2.0");

    // Must check consent before completing onboarding
    const consentBox = tree?.root.findByProps({ testID: "consent-checkbox" });
    await act(async () => {
      consentBox?.props.onPress();
    });

    const completeBtn = tree?.root.findByProps({ testID: "complete-onboarding-btn" });
    await act(async () => {
      completeBtn?.props.onPress();
    });

    expect(KavachCore.recordOnboardingConsent).toHaveBeenCalledWith(true);

    // Enable sharing
    const enableBtn = tree?.root.findByProps({ testID: "enable-sharing-btn" });
    await act(async () => {
      enableBtn?.props.onPress();
    });
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenCalledWith(true);

    // Tap 1 of 2 does NOT disable yet
    const step1Btn = tree?.root.findByProps({ testID: "disable-sharing-step1-btn" });
    await act(async () => {
      step1Btn?.props.onPress();
    });
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenCalledTimes(1);

    // Tap 2 of 2 confirms disable
    const step2Btn = tree?.root.findByProps({ testID: "disable-sharing-step2-btn" });
    await act(async () => {
      step2Btn?.props.onPress();
    });
    expect(KavachCore.setLocationSharingEnabled).toHaveBeenLastCalledWith(false);
  });
});
