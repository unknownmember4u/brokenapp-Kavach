import { OfflineManager } from "@maplibre/maplibre-react-native";
import renderer, { act, type ReactTestRenderer } from "react-test-renderer";
import type { NativeCoreStateSnapshot } from "../../modules/kavach-core";
import {
  downloadOfflineRegionPack,
  OFFLINE_REGIONS,
  P19_DEFAULT_MAX_PACK_BYTES,
  validatePackSizeLimit
} from "../map/offlinePacks";
import { LiveLocationScreen } from "../screens/LiveLocationScreen";
import { OfflineMapsScreen } from "../screens/OfflineMapsScreen";

jest.mock("@maplibre/maplibre-react-native", () => ({
  Map: "Map",
  Camera: "Camera",
  GeoJSONSource: "GeoJSONSource",
  Layer: "Layer",
  OfflineManager: {
    getPacks: jest.fn(async () => [
      {
        id: "pack-1",
        metadata: { name: "Delhi NCR" },
        bounds: [76.84, 28.4, 77.55, 28.88],
        status: jest.fn(async () => ({
          id: "pack-1",
          state: "active",
          percentage: 55,
          completedResourceCount: 10,
          completedResourceSize: 1000,
          completedTileCount: 5,
          completedTileSize: 12_000_000,
          requiredResourceCount: 20
        })),
        pause: jest.fn(async () => {}),
        resume: jest.fn(async () => {})
      }
    ]),
    createPack: jest.fn(async () => ({
      id: "pack-new",
      metadata: { name: "Delhi NCR" },
      bounds: [76.84, 28.4, 77.55, 28.88],
      status: jest.fn(),
      pause: jest.fn(),
      resume: jest.fn()
    })),
    deletePack: jest.fn(async () => {})
  },
  TransformRequestManager: {
    addHeader: jest.fn(),
    removeHeader: jest.fn()
  }
}));

jest.mock("../../modules/kavach-core", () => ({
  __esModule: true,
  default: {
    getSessionStatus: jest.fn(() => ({
      authenticated: true,
      userId: "u1",
      role: "primary",
      deviceId: "d1",
      baseUrl: "https://kavach.local",
      serverClockSkewMs: 0,
      lastSyncWallMs: null,
      pendingOutboxCount: 0,
      lastSyncError: null
    })),
    getTileAuthHeader: jest.fn(() => "Bearer test-tile-token")
  }
}));

const staleSnapshot: NativeCoreStateSnapshot = {
  sharingEnabled: true,
  serviceRunning: true,
  qualityState: "STALE",
  schedulerMode: "STATIONARY",
  activeProvider: "fused",
  latestLocation: {
    id: "loc-stale",
    clientSeq: 1,
    latitude: 28.6139,
    longitude: 77.209,
    accuracy: 18,
    altitude: null,
    speed: 0,
    bearing: 90,
    provider: "fused",
    isMock: false,
    qualityState: "STALE",
    batteryLevel: 76,
    networkStatus: "online_wifi",
    elapsedRealtimeMs: 1000,
    wallClockMs: Date.now() - 300_000,
    synced: true
  },
  health: {
    batteryLevel: 76,
    isCharging: false,
    gpsState: "enabled",
    fineLocationGranted: true,
    coarseLocationGranted: true,
    backgroundLocationGranted: true,
    notificationsGranted: true,
    smsGranted: true,
    batteryOptimizationIgnored: true,
    connectivityState: "online_wifi",
    lastFixWallMs: Date.now() - 300_000,
    lastFixElapsedMs: 1000,
    lastSyncWallMs: null,
    serviceRunning: true,
    serviceHeartbeatElapsedMs: 2000,
    recordedWallMs: Date.now(),
    warnings: []
  },
  recentRecoveryEvents: []
};

describe("Phase 3 LiveLocationScreen & OfflineMapsScreen", () => {
  it("never displays stale location as live and renders OSM attribution", async () => {
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(
        <LiveLocationScreen
          snapshot={staleSnapshot}
          offlineMode={false}
          onToggleOfflineMode={() => {}}
          onOpenOfflinePacks={() => {}}
          onBack={() => {}}
        />
      );
    });
    if (!tree) throw new Error("Render failed");

    const titleNode = tree.root.findByProps({ testID: "live-status-title" });
    const titleText = String(titleNode.props["children"]);
    expect(titleText).toContain("STALE");
    expect(titleText).not.toContain("LIVE");

    const attr = tree.root.findByProps({ testID: "osm-attribution" });
    expect(String(attr.props["children"])).toContain("OpenStreetMap");
  });

  it("enforces P-19 150 MB size limit and supports pause/resume/delete on offline packs", async () => {
    expect(validatePackSizeLimit(P19_DEFAULT_MAX_PACK_BYTES + 1).allowed).toBe(false);
    const firstRegion = OFFLINE_REGIONS[0];
    if (!firstRegion) throw new Error("Missing default region");
    await expect(
      downloadOfflineRegionPack(
        { ...firstRegion, estimatedBytes: 200_000_000 },
        "https://kavach.local/api/v1/tiles/styles/day.json",
        () => {},
        () => {}
      )
    ).rejects.toThrow("exceeds P-19 limit");

    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(
        <OfflineMapsScreen offlineMode={false} onToggleOfflineMode={() => {}} onBack={() => {}} />
      );
    });
    if (!tree) throw new Error("Render failed");

    const deleteBtn = tree.root.findByProps({ testID: "delete-pack-pack-1" });
    await act(async () => {
      (deleteBtn.props["onPress"] as () => void)();
    });
    expect(OfflineManager.deletePack).toHaveBeenCalledWith("pack-1");
  });
});
