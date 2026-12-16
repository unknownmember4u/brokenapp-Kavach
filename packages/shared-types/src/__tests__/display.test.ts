import { describe, expect, it } from "vitest";
import {
  classifyLocationDisplayStatus,
  createAccuracyCircleGeoJson,
  DisplayLocationSmoother,
  haversineDistanceMeters
} from "../index.js";

describe("@kavach/shared-types display & geometry", () => {
  it("classifies LIVE, DELAYED, STALE, and UNAVAILABLE honestly", () => {
    expect(classifyLocationDisplayStatus({ ageMs: null, accuracyMeters: null }).status).toBe(
      "UNAVAILABLE"
    );
    expect(
      classifyLocationDisplayStatus({
        ageMs: 3_000,
        accuracyMeters: 10,
        isPermissionGranted: false
      }).status
    ).toBe("UNAVAILABLE");

    const live = classifyLocationDisplayStatus({ ageMs: 4_000, accuracyMeters: 12 });
    expect(live.status).toBe("LIVE");
    expect(live.isLive).toBe(true);

    const delayed = classifyLocationDisplayStatus({ ageMs: 45_000, accuracyMeters: 12 });
    expect(delayed.status).toBe("DELAYED");
    expect(delayed.isLive).toBe(false);

    const stale = classifyLocationDisplayStatus({ ageMs: 180_000, accuracyMeters: 6 });
    expect(stale.status).toBe("STALE");
    expect(stale.isLive).toBe(false);
    expect(stale.label).not.toContain("LIVE");
  });

  it("smooths coordinates for display without mutating raw input and skips smoothing when stale", () => {
    const smoother = new DisplayLocationSmoother();
    const raw1 = {
      latitude: 28.6139,
      longitude: 77.209,
      accuracyMeters: 10,
      bearingDegrees: 90,
      observedAtMs: 1_000
    };
    const raw2 = {
      latitude: 28.6149,
      longitude: 77.21,
      accuracyMeters: 40,
      bearingDegrees: 110,
      observedAtMs: 5_000
    };

    const p1 = smoother.update(raw1, false);
    expect(p1.isSmoothed).toBe(false);

    const p2 = smoother.update(raw2, false);
    expect(p2.isSmoothed).toBe(true);
    expect(p2.latitude).toBeGreaterThan(raw1.latitude);
    expect(p2.latitude).toBeLessThan(raw2.latitude);
    // Raw object remains untouched
    expect(raw2.latitude).toBe(28.6149);

    // Stale fix is never smoothed/animated
    const stalePoint = smoother.update({ ...raw2, latitude: 28.62, observedAtMs: 200_000 }, true);
    expect(stalePoint.isSmoothed).toBe(false);
    expect(stalePoint.latitude).toBe(28.62);
  });

  it("builds a closed geodesic accuracy circle polygon at the requested radius", () => {
    const circle = createAccuracyCircleGeoJson(77.209, 28.6139, 50, 32);
    const ring = circle.geometry.coordinates[0];
    expect(ring.length).toBe(33);
    expect(ring[0]).toEqual(ring[32]);

    const firstVertex = ring[0];
    if (!firstVertex) throw new Error("Missing circle vertex");
    const dist = haversineDistanceMeters(28.6139, 77.209, firstVertex[1], firstVertex[0]);
    expect(dist).toBeGreaterThan(48);
    expect(dist).toBeLessThan(52);
  });
});
