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
  TransformRequestManager: { addHeader: jest.fn(), removeHeader: jest.fn() }
}));

type EmergencySnapshot = {
  id: string;
  eventType: string;
  status: string;
  testMode: boolean;
  activatedWallMs: number;
  cancelDeadlineWallMs: number;
  acknowledgedWallMs: number | null;
  cancelledWallMs: number | null;
  resolvedWallMs: number | null;
  updatedWallMs: number;
  locationRecordId: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  locationWallMs: number | null;
  payloadJson: string;
  channels: Array<{
    channel: string;
    recipientLabel: string;
    status: string;
    attempts: number;
    updatedWallMs: number;
    failureReason: string | null;
  }>;
  timeline: Array<{
    id: string;
    eventType: string;
    status: string;
    createdWallMs: number;
    detailJson: string;
  }>;
};

jest.mock("../../modules/kavach-core", () => {
  let activeEmergency: EmergencySnapshot | null = null;
  let history: EmergencySnapshot[] = [];
  let holdDurationMs = 2000;
  let testRecipients: Array<{ id: string; phone: string; createdWallMs: number }> = [];
  let seq = 0;
  const now = () => Date.now();

  const makeEvent = (testMode: boolean): EmergencySnapshot => {
    seq += 1;
    const t = now();
    return {
      id: `emg-${seq}`,
      eventType: "sos",
      status: "active",
      testMode,
      activatedWallMs: t,
      cancelDeadlineWallMs: t + 5000,
      acknowledgedWallMs: null,
      cancelledWallMs: null,
      resolvedWallMs: null,
      updatedWallMs: t,
      locationRecordId: "loc-1",
      latitude: 28.6139,
      longitude: 77.209,
      accuracyM: 12,
      locationWallMs: t - 2000,
      payloadJson: "{}",
      channels: [
        {
          channel: "sms",
          recipientLabel: testMode ? "test-recipient" : "trusted-contact",
          status: "queued",
          attempts: 0,
          updatedWallMs: t,
          failureReason: null
        }
      ],
      timeline: [
        {
          id: `tl-${seq}`,
          eventType: "activated",
          status: "active",
          createdWallMs: t,
          detailJson: "{}"
        }
      ]
    };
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
      isOnboardingCompleted: jest.fn(() => true),
      getCurrentState: jest.fn(() => ({
        sharingEnabled: true,
        serviceRunning: true,
        qualityState: "HIGH_CONFIDENCE",
        schedulerMode: "WALKING",
        activeProvider: "fused",
        latestLocation: null,
        health: {
          batteryLevel: 80,
          isCharging: false,
          gpsState: "enabled",
          fineLocationGranted: true,
          coarseLocationGranted: true,
          backgroundLocationGranted: true,
          notificationsGranted: true,
          smsGranted: true,
          batteryOptimizationIgnored: true,
          connectivityState: "online_wifi",
          lastFixWallMs: now(),
          lastFixElapsedMs: 1000,
          lastSyncWallMs: null,
          serviceRunning: true,
          serviceHeartbeatElapsedMs: 1000,
          recordedWallMs: now(),
          warnings: []
        },
        recentRecoveryEvents: [],
        activeJourney: null,
        activeJourneyProgress: null
      })),
      setLocationSharingEnabled: jest.fn((enabled: boolean) => ({ sharingEnabled: enabled })),
      subscribeToStateUpdates: jest.fn(() => () => {}),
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
      getSosConfiguration: jest.fn(() => ({ holdDurationMs })),
      setSosHoldDurationMs: jest.fn((ms: number) => {
        holdDurationMs = ms;
        return { holdDurationMs };
      }),
      getSosPreflight: jest.fn(() => ({
        locationAvailable: true,
        locationIsCurrent: false,
        latitude: 28.6139,
        longitude: 77.209,
        accuracyM: 120,
        locationAgeMs: 90000,
        smsCapable: true,
        simReady: true,
        internetAvailable: false,
        trustedContactAvailable: true,
        testRecipientCount: testRecipients.length,
        warnings: ["Location is stale", "Internet unavailable"]
      })),
      activateSos: jest.fn((testMode: boolean) => {
        activeEmergency = makeEvent(testMode);
        history = [activeEmergency, ...history];
        return activeEmergency;
      }),
      getActiveEmergency: jest.fn(() => activeEmergency),
      getEmergencyHistory: jest.fn(() => history),
      cancelEmergency: jest.fn((id: string) => {
        if (!activeEmergency || activeEmergency.id !== id) return null;
        const updated = {
          ...activeEmergency,
          status: "cancelled" as const,
          cancelledWallMs: now(),
          updatedWallMs: now()
        };
        activeEmergency = updated;
        history = history.map((h) => (h.id === id ? updated : h));
        return updated;
      }),
      resolveEmergency: jest.fn((id: string) => {
        const found = history.find((h) => h.id === id);
        if (!found) return null;
        const next = { ...found, status: "resolved", resolvedWallMs: now(), updatedWallMs: now() };
        if (activeEmergency?.id === id) activeEmergency = next;
        history = history.map((h) => (h.id === id ? next : h));
        return next;
      }),
      acknowledgeEmergency: jest.fn((id: string) => {
        const found = history.find((h) => h.id === id);
        if (!found) return null;
        const next = { ...found, acknowledgedWallMs: now(), updatedWallMs: now() };
        history = history.map((h) => (h.id === id ? next : h));
        return next;
      }),
      saveSosTestRecipient: jest.fn((phone: string) => {
        testRecipients = [
          ...testRecipients,
          { id: `r-${testRecipients.length + 1}`, phone, createdWallMs: now() }
        ];
        return testRecipients;
      }),
      listSosTestRecipients: jest.fn(() => testRecipients),
      removeSosTestRecipient: jest.fn((id: string) => {
        testRecipients = testRecipients.filter((r) => r.id !== id);
        return testRecipients;
      }),
      openTrustedContactDialer: jest.fn(() => true),
      open112Dialer: jest.fn(() => true),
      __resetSosMockState: () => {
        activeEmergency = null;
        history = [];
        holdDurationMs = 2000;
        testRecipients = [];
        seq = 0;
      }
    }
  };
});

function press(tree: ReactTestRenderer, testID: string) {
  const node = tree.root.findByProps({ testID });
  const handler = node.props["onPress"] as (() => void) | undefined;
  expect(typeof handler).toBe("function");
  act(() => {
    handler?.();
  });
}

function pressIn(tree: ReactTestRenderer, testID: string) {
  const node = tree.root.findByProps({ testID });
  const handler = node.props["onPressIn"] as (() => void) | undefined;
  expect(typeof handler).toBe("function");
  act(() => {
    handler?.();
  });
}

function pressOut(tree: ReactTestRenderer, testID: string) {
  const node = tree.root.findByProps({ testID });
  const handler = node.props["onPressOut"] as (() => void) | undefined;
  expect(typeof handler).toBe("function");
  act(() => {
    handler?.();
  });
}

function findAllNodes(
  tree: ReactTestRenderer,
  predicate: (node: ReactTestInstance) => boolean
): ReactTestInstance[] {
  const root = tree.root as unknown as {
    findAll: (p: (node: ReactTestInstance) => boolean) => ReactTestInstance[];
  };
  return root.findAll(predicate);
}

function findText(tree: ReactTestRenderer, text: string): boolean {
  return (
    findAllNodes(tree, (n) => {
      const ch: unknown = n.props?.["children"];
      if (typeof ch === "string") return ch.includes(text);
      if (Array.isArray(ch)) return ch.join("").includes(text);
      return false;
    }).length > 0
  );
}

const CoreMock = KavachCore as typeof KavachCore & {
  activateSos: jest.Mock;
  cancelEmergency: jest.Mock;
  __resetSosMockState?: () => void;
};

describe("Phase 7 SOS UI", () => {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  let now = 1000000;

  beforeEach(() => {
    CoreMock.__resetSosMockState?.();
    jest.useFakeTimers();
    now = 1000000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      return setTimeout(() => {
        now += 100;
        cb(now);
      }, 16) as unknown as number;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>)) as typeof cancelAnimationFrame;
    CoreMock.activateSos.mockClear();
    CoreMock.cancelEmergency.mockClear();
    (KavachCore.open112Dialer as jest.Mock).mockClear();
  });

  afterEach(() => {
    (Date.now as unknown as jest.Mock).mockRestore?.();
    jest.useRealTimers();
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  });

  async function renderApp(): Promise<ReactTestRenderer> {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<App />);
    });
    return tree;
  }

  it("hold below duration does not activate SOS", async () => {
    const tree = await renderApp();
    press(tree, "open-sos-btn");

    pressIn(tree, "sos-hold-button");
    // advance less than 2s (each RAF frame advances Date.now by 100ms; 100ms timer ~= 6 frames ~= 600ms elapsed)
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    pressOut(tree, "sos-hold-button");

    expect(CoreMock.activateSos).not.toHaveBeenCalled();
    expect(findText(tree, "Hold for 2 seconds")).toBe(true);
  });

  it("full hold activates SOS once and shows emergency screen", async () => {
    const tree = await renderApp();
    press(tree, "open-sos-btn");

    pressIn(tree, "sos-hold-button");
    await act(async () => {
      jest.advanceTimersByTime(500); // 500ms timer => ~31 frames * 100ms = 3100ms elapsed >= 2000ms
    });

    expect(CoreMock.activateSos).toHaveBeenCalledTimes(1);
    expect(CoreMock.activateSos).toHaveBeenCalledWith(false);
    // After activation, app navigates to emergency screen
    expect(findText(tree, "Emergency")).toBe(true);
    expect(findText(tree, "ACTIVE")).toBe(true);
  });

  it("TEST SOS calls activateSos(true) and shows test label", async () => {
    const tree = await renderApp();
    press(tree, "open-sos-btn");

    // add a test recipient (uses sample + save)
    press(tree, "test-recipient-sample");
    press(tree, "test-recipient-add");
    press(tree, "test-sos-button");

    expect(CoreMock.activateSos).toHaveBeenCalledWith(true);
    expect(findText(tree, "TEST")).toBe(true);
  });

  it("cancel within window calls cancelEmergency", async () => {
    const tree = await renderApp();
    press(tree, "open-sos-btn");

    pressIn(tree, "sos-hold-button");
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    // Now on emergency screen as active; cancel is available
    const cancelNode = tree.root.findByProps({ testID: "emergency-cancel-btn" });
    await act(async () => {
      (cancelNode.props["onPress"] as () => void)();
    });

    expect(CoreMock.cancelEmergency).toHaveBeenCalled();
    expect(findText(tree, "CANCELLED")).toBe(true);
  });

  it("preflight warnings render and emergency screen does not auto-dial 112", async () => {
    const tree = await renderApp();
    press(tree, "open-sos-btn");

    expect(findText(tree, "Location is stale")).toBe(true);
    expect(findText(tree, "Internet unavailable")).toBe(true);
    expect(KavachCore.open112Dialer).not.toHaveBeenCalled();

    // activate then open emergency and ensure no auto dial
    press(tree, "test-recipient-sample");
    press(tree, "test-recipient-add");
    press(tree, "test-sos-button");
    expect(KavachCore.open112Dialer).not.toHaveBeenCalled();

    // explicit tap dials
    const dialBtn = tree.root.findByProps({ testID: "call-112-btn" });
    await act(async () => {
      (dialBtn.props["onPress"] as () => void)();
    });
    expect(KavachCore.open112Dialer).toHaveBeenCalledTimes(1);
  });

  it("history renders terminal states", async () => {
    const tree = await renderApp();
    // create and resolve an event through UI
    press(tree, "open-sos-btn");
    press(tree, "test-recipient-sample");
    press(tree, "test-recipient-add");
    press(tree, "test-sos-button");
    // resolve on emergency screen
    const resolveBtn = tree.root.findByProps({ testID: "emergency-resolve-btn" });
    await act(async () => {
      (resolveBtn.props["onPress"] as () => void)();
    });
    expect(findText(tree, "RESOLVED")).toBe(true);

    // Back to home then open history
    // Emergency screen has a Back button (no testID) - find by text
    let cur: ReactTestInstance | undefined = findAllNodes(
      tree,
      (n) => (n.props?.["children"] as unknown) === "Back"
    )[0];
    while (cur && typeof cur.props?.["onPress"] !== "function") {
      cur = (cur as unknown as { parent?: ReactTestInstance }).parent;
    }
    const back = cur as ReactTestInstance;
    act(() => {
      (back.props["onPress"] as () => void)();
    });
    press(tree, "open-emergency-history-btn");
    expect(findText(tree, "RESOLVED")).toBe(true);
    expect(findText(tree, "TEST")).toBe(true);
  });
});
