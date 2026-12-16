import { describe, expect, it } from "vitest";
import {
  EtaStabilizer,
  RecalculationPolicy,
  classifyEtaConfidence,
  evaluateRecordedTripEta,
  projectFixOntoRoute,
  snapFixForDisplayOnly
} from "../index.js";

describe("@kavach/eta", () => {
  const sampleRoute: Array<[number, number]> = [
    [77.209, 28.6139],
    [77.214, 28.622],
    [77.2177, 28.6304]
  ];

  it("projects fixes onto route geometry with monotonic forward progress and display-only snapping", () => {
    const p1 = projectFixOntoRoute(28.618, 77.2116, sampleRoute, 0);
    expect(p1.distanceToRouteMeters).toBeLessThan(35);
    expect(p1.routeProgress).toBeGreaterThan(0.1);
    expect(p1.remainingMeters).toBeGreaterThan(500);

    // Accepted HIGH_CONFIDENCE fix near route snaps cleanly for display only
    const snapped = snapFixForDisplayOnly({
      latitude: 28.6181,
      longitude: 77.2116,
      qualityState: "HIGH_CONFIDENCE",
      isMock: false,
      route: sampleRoute
    });
    expect(snapped.snapped).toBe(true);

    // Mock or LOW_CONFIDENCE fix must NOT be snapped
    const unsnappedMock = snapFixForDisplayOnly({
      latitude: 28.6181,
      longitude: 77.2116,
      qualityState: "HIGH_CONFIDENCE",
      isMock: true,
      route: sampleRoute
    });
    expect(unsnappedMock.snapped).toBe(false);

    const unsnappedFar = snapFixForDisplayOnly({
      latitude: 28.618,
      longitude: 77.225,
      qualityState: "HIGH_CONFIDENCE",
      isMock: false,
      route: sampleRoute
    });
    expect(unsnappedFar.snapped).toBe(false);
  });

  it("enforces strict HIGH/MEDIUM/LOW confidence without overclaiming for offline or poor GPS", () => {
    expect(
      classifyEtaConfidence({
        routingMode: "online",
        qualityState: "HIGH_CONFIDENCE",
        accuracyMeters: 10,
        isMock: false,
        deviationMeters: 12,
        etaAgeMs: 15_000
      })
    ).toBe("high");

    expect(
      classifyEtaConfidence({
        routingMode: "offline",
        qualityState: "HIGH_CONFIDENCE",
        accuracyMeters: 8,
        isMock: false,
        deviationMeters: 0,
        etaAgeMs: 0
      })
    ).toBe("low");

    expect(
      classifyEtaConfidence({
        routingMode: "cached",
        qualityState: "ACCEPTABLE",
        accuracyMeters: 25,
        isMock: false,
        deviationMeters: 15,
        etaAgeMs: 10_000
      })
    ).toBe("medium");

    expect(
      classifyEtaConfidence({
        routingMode: "online",
        qualityState: "LOW_CONFIDENCE",
        accuracyMeters: 140,
        isMock: false,
        deviationMeters: 10,
        etaAgeMs: 5_000
      })
    ).toBe("low");
  });

  it("stabilizes ETA against GPS noise jitter and bounds recalculation requests", () => {
    const stabilizer = new EtaStabilizer();
    const baseTime = 1_700_000_000_000;
    const init = stabilizer.stabilize(600, baseTime, true);
    expect(init.durationSeconds).toBe(600);

    // Small +40s jump stays inside deadband
    const jitter = stabilizer.stabilize(640, baseTime + 10_000);
    expect(jitter.durationSeconds).toBe(590);
    expect(jitter.jumpedSuppressed).toBe(true);

    // Single large jump (+250s) held until confirmed by a second consecutive update
    const spike1 = stabilizer.stabilize(850, baseTime + 20_000);
    expect(spike1.durationSeconds).toBe(580);
    expect(spike1.jumpedSuppressed).toBe(true);

    const spike2 = stabilizer.stabilize(840, baseTime + 30_000);
    expect(spike2.durationSeconds).toBe(840);
    expect(spike2.jumpedSuppressed).toBe(false);

    const policy = new RecalculationPolicy(2, 30_000);
    const d1 = policy.evaluate({
      latitude: 28.6139,
      longitude: 77.209,
      deviationMeters: 5,
      nowElapsedMs: 0,
      nowWallMs: baseTime,
      currentEtaWallMs: baseTime + 600_000,
      isOnline: true,
      trafficChanged: false
    });
    expect(d1.allowOnlineRequest).toBe(true);
    policy.recordCalculated({
      latitude: 28.6139,
      longitude: 77.209,
      nowElapsedMs: 0,
      isOnline: true,
      usedOnlineProvider: true
    });

    // Only 5s later with small move -> throttled
    const d2 = policy.evaluate({
      latitude: 28.614,
      longitude: 77.2091,
      deviationMeters: 5,
      nowElapsedMs: 5_000,
      nowWallMs: baseTime + 5_000,
      currentEtaWallMs: baseTime + 600_000,
      isOnline: true,
      trafficChanged: false
    });
    expect(d2.shouldRecalculate).toBe(false);
    expect(d2.allowOnlineRequest).toBe(false);
  });

  it("evaluates recorded trip trajectory ETA error metrics", () => {
    const startMs = Date.UTC(2026, 11, 16, 7, 0, 0);
    const fixes = [
      {
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 8,
        speed: 8.0,
        recordedAt: new Date(startMs).toISOString(),
        isOnline: true
      },
      {
        latitude: 28.618,
        longitude: 77.2116,
        accuracy: 10,
        speed: 8.2,
        recordedAt: new Date(startMs + 60_000).toISOString(),
        isOnline: true
      },
      {
        latitude: 28.622,
        longitude: 77.214,
        accuracy: 12,
        speed: 8.5,
        recordedAt: new Date(startMs + 120_000).toISOString(),
        isOnline: false
      },
      {
        latitude: 28.626,
        longitude: 77.216,
        accuracy: 9,
        speed: 8.1,
        recordedAt: new Date(startMs + 180_000).toISOString(),
        isOnline: true
      },
      {
        latitude: 28.6304,
        longitude: 77.2177,
        accuracy: 8,
        speed: 1.0,
        recordedAt: new Date(startMs + 240_000).toISOString(),
        isOnline: true
      }
    ];

    const report = evaluateRecordedTripEta({
      fixes,
      destinationLatitude: 28.6304,
      destinationLongitude: 77.2177,
      routeGeometry: sampleRoute,
      mode: "driving"
    });
    expect(report.waypointCount).toBe(5);
    expect(report.maeSeconds).toBeLessThan(120);
    expect(report.samples[4]?.absErrorSeconds).toBe(0);
    expect(report.confidenceCounts.high + report.confidenceCounts.low).toBe(5);
  });
});
