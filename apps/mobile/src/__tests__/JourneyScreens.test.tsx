import renderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import KavachCore, { type NativeCoreStateSnapshot } from "../../modules/kavach-core";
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
  let activeJourney: NativeCoreStateSnapshot["activeJourney"] = null;
  let activeJourneyProgress: NativeCoreStateSnapshot["activeJourneyProgress"] = null;

  const baseSnapshot = (): NativeCoreStateSnapshot => ({
    sharingEnabled: true,
    serviceRunning: true,
    qualityState: "HIGH_CONFIDENCE",
    schedulerMode: "WALKING",
    activeProvider: "fused",
    latestLocation: {
      id: "01900000-0000-7000-8000-000000000001",
      clientSeq: 1,
      latitude: 28.6139,
      longitude: 77.209,
      accuracy: 8,
      altitude: 215,
      speed: 1.2,
      bearing: 90,
      provider: "fused",
      isMock: false,
      qualityState: "HIGH_CONFIDENCE",
      batteryLevel: 88,
      networkStatus: "online_wifi",
      elapsedRealtimeMs: 120000,
      wallClockMs: Date.now(),
      synced: true
    },
    health: {
      batteryLevel: 88,
      isCharging: false,
      gpsState: "enabled",
      fineLocationGranted: true,
      coarseLocationGranted: true,
      backgroundLocationGranted: true,
      notificationsGranted: true,
      smsGranted: true,
      batteryOptimizationIgnored: true,
      connectivityState: "online_wifi",
      lastFixWallMs: Date.now(),
      lastFixElapsedMs: 120000,
      lastSyncWallMs: Date.now(),
      serviceRunning: true,
      serviceHeartbeatElapsedMs: 120000,
      recordedWallMs: Date.now(),
      warnings: []
    },
    recentRecoveryEvents: [],
    activeJourney,
    activeJourneyProgress
  });

  return {
    __esModule: true,
    default: {
      ping: jest.fn(() => ({
        ok: true,
        pong: "kavach-core",
        version: "0.2.0",
        elapsedRealtimeMs: 12345
      })),
      isOnboardingCompleted: jest.fn(() => true),
      getCurrentState: jest.fn(() => baseSnapshot()),
      setLocationSharingEnabled: jest.fn(() => baseSnapshot()),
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
      listSavedDestinations: jest.fn(() => [
        {
          id: "dest-home",
          name: "Home",
          address: "Sector 15",
          latitude: 28.6304,
          longitude: 77.2177,
          geofenceRadiusM: 150,
          preferredRouteMode: "driving" as const,
          updatedAtMs: 1700000000000,
          category: "home" as const,
          isDefault: true
        }
      ]),
      saveDestination: jest.fn((input) => ({
        id: input.id ?? "dest-custom",
        name: input.name,
        address: input.address ?? null,
        latitude: input.latitude,
        longitude: input.longitude,
        geofenceRadiusM: input.geofenceRadiusM ?? 150,
        preferredRouteMode: input.preferredRouteMode ?? "driving",
        updatedAtMs: 1700000000000,
        category: input.category ?? "custom",
        isDefault: Boolean(input.isDefault)
      })),
      deleteDestination: jest.fn(() => true),
      listRecentDestinations: jest.fn(() => []),
      estimateOfflineRoute: jest.fn(() => {
        const nowWall = Date.now();
        return {
          distanceMeters: 2500,
          durationSeconds: 300,
          estimatedArrivalWallMs: nowWall + 300_000,
          routingSource: "offline_straight_line_approx",
          routingMode: "offline" as const,
          etaIsOffline: true,
          isCached: false,
          trafficAware: false,
          confidence: "low" as const,
          calculatedAtWallMs: nowWall,
          geometry: [
            [77.209, 28.6139],
            [77.2177, 28.6304]
          ],
          disclaimer: "Offline straight-line estimate"
        };
      }),
      estimateRoute: jest.fn(async () => {
        const nowWall = Date.now();
        return {
          distanceMeters: 2500,
          durationSeconds: 300,
          estimatedArrivalWallMs: nowWall + 300_000,
          routingSource: "offline_straight_line_approx",
          routingMode: "offline" as const,
          etaIsOffline: true,
          isCached: false,
          trafficAware: false,
          confidence: "low" as const,
          calculatedAtWallMs: nowWall,
          geometry: [
            [77.209, 28.6139],
            [77.2177, 28.6304]
          ],
          disclaimer: "Offline straight-line estimate"
        };
      }),
      startJourney: jest.fn((input) => {
        activeJourney = {
          id: "01900000-0000-7000-8000-000000000099",
          destinationId: input.destinationId ?? null,
          destinationName: input.destinationName,
          destLat: input.destLat,
          destLng: input.destLng,
          geofenceRadiusM: input.geofenceRadiusM ?? 150,
          originLat: input.originLat,
          originLng: input.originLng,
          initialEtaMs: Date.now() + 300_000,
          currentEtaMs: Date.now() + 300_000,
          routingSource: "offline_straight_line_approx",
          etaIsOffline: true,
          state: "active",
          startedElapsedMs: 120000,
          startedWallMs: Date.now(),
          completedWallMs: null,
          preferredRouteMode: input.preferredRouteMode ?? "driving",
          updatedWallMs: Date.now()
        };
        activeJourneyProgress = {
          journeyId: activeJourney.id,
          distanceRemainingM: 2500,
          routeProgress: 0,
          movementState: "WALKING",
          qualityState: "HIGH_CONFIDENCE",
          connectivityState: "online_wifi",
          updatedElapsedMs: 120000,
          updatedWallMs: Date.now()
        };
        return baseSnapshot();
      }),
      extendJourneyEta: jest.fn(() => {
        if (activeJourney) {
          activeJourney = { ...activeJourney, currentEtaMs: activeJourney.currentEtaMs + 900_000 };
        }
        return baseSnapshot();
      }),
      confirmJourneyArrival: jest.fn(() => {
        activeJourney = null;
        activeJourneyProgress = null;
        return baseSnapshot();
      }),
      cancelJourney: jest.fn(() => {
        activeJourney = null;
        activeJourneyProgress = null;
        return baseSnapshot();
      }),
      getEscalationStatus: jest.fn(() => ({
        stage: 0,
        journeyId: activeJourney?.id ?? null,
        deadlineWallMs: Date.now() + 180_000,
        contactAcknowledged: false,
        response: null,
        timing: { firstAfterEtaMs: 180_000, reminderAfterMs: 300_000, finalAfterMs: 300_000 },
        warnings: []
      })),
      configureEscalationTiming: jest.fn((timing) => ({ timing, warnings: [] })),
      listNotificationHistory: jest.fn(() => []),
      listSmsQueueHistory: jest.fn(() => []),
      previewSmsSegments: jest.fn(() => ({
        encoding: "GSM-7",
        segments: 1,
        units: 90,
        singlePartCapacity: 160,
        multipartCapacity: 153
      })),
      getSmsPlatformStatus: jest.fn(() => ({
        simState: "ready",
        smsCapable: true,
        smsPermissionGranted: true,
        phoneStatePermissionGranted: true,
        signalLevel: 4,
        selectionRequired: false,
        selectedSubscriptionId: null,
        subscriptions: []
      })),
      respondToEscalation: jest.fn((_journeyId, response) => {
        if (response === "extend_eta" && activeJourney) {
          activeJourney = { ...activeJourney, currentEtaMs: activeJourney.currentEtaMs + 900_000 };
        }
        if (response === "arrived") {
          activeJourney = null;
          activeJourneyProgress = null;
        }
        return {
          accepted: true,
          stage: response === "extend_eta" ? 0 : 4,
          response,
          deadlineWallMs: null
        };
      }),
      openExactAlarmSettings: jest.fn(() => true),
      openTrustedContactDialer: jest.fn(() => true),
      open112Dialer: jest.fn(() => true),
      setSmsSubscriptionId: jest.fn(() => true),
      retryPendingSms: jest.fn(() => true),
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

describe("Phase 4 mobile journey setup and active journey screens", () => {
  it("sets up and starts a journey without departure time input and controls active journey actions", async () => {
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(<App />);
    });
    if (!tree) throw new Error("Render failed");

    // Navigate from Home dashboard to Journey Setup
    await pressTestId(tree, "open-journey-setup-btn");

    // Verify zero departure-time inputs exist and offline ETA source is clearly shown
    expect(() => tree?.root.findByProps({ testID: "departure-time-input" })).toThrow();
    const searchInput = tree.root.findByProps({ testID: "destination-search-input" });
    const nameInput = tree.root.findByProps({ testID: "destination-name-input" });
    expect(String(searchInput.props["placeholder"] ?? "").toLowerCase()).not.toContain("departure");
    expect(String(nameInput.props["placeholder"] ?? "").toLowerCase()).not.toContain("departure");

    const etaSourceLabel = tree.root.findByProps({ testID: "eta-source-label" });
    expect((etaSourceLabel.props["children"] as unknown[]).join("")).toContain(
      "offline_straight_line_approx"
    );

    // Select Home suggestion and Start Journey
    await pressTestId(tree, "suggestion-home");
    await pressTestId(tree, "start-journey-btn");
    expect(KavachCore.startJourney).toHaveBeenCalledTimes(1);

    // Active Journey screen should display destination, distance, and action buttons
    const destText = tree.root.findByProps({ testID: "active-journey-destination" });
    expect(destText.props["children"]).toBe("Home");

    const distText = tree.root.findByProps({ testID: "active-journey-distance" });
    expect(distText.props["children"]).toBe("2.50 km remaining");

    await pressTestId(tree, "extend-eta-btn");
    expect(KavachCore.respondToEscalation).toHaveBeenCalledWith(
      "01900000-0000-7000-8000-000000000099",
      "extend_eta"
    );

    await pressTestId(tree, "confirm-arrival-btn");
    expect(KavachCore.respondToEscalation).toHaveBeenCalledWith(
      "01900000-0000-7000-8000-000000000099",
      "arrived"
    );
  });
});
