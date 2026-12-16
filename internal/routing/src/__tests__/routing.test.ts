import { describe, expect, it, vi } from "vitest";
import {
  GeocoderUnavailableError,
  NOMINATIM_ATTRIBUTION,
  NominatimGeocodingProvider,
  OfflineDistanceRoutingProvider,
  haversineDistanceMeters
} from "../index.js";

describe("@kavach/routing", () => {
  it("computes honest offline straight-line ETA approximation without claiming traffic routing", async () => {
    const provider = new OfflineDistanceRoutingProvider();
    const origin = { latitude: 28.6139, longitude: 77.209 };
    const dest = { latitude: 28.6304, longitude: 77.2177 };

    const straight = haversineDistanceMeters(
      origin.latitude,
      origin.longitude,
      dest.latitude,
      dest.longitude
    );
    const driving = await provider.estimate({
      originLatitude: origin.latitude,
      originLongitude: origin.longitude,
      destinationLatitude: dest.latitude,
      destinationLongitude: dest.longitude,
      mode: "driving",
      now: new Date("2026-12-16T08:00:00.000Z")
    });
    const walking = await provider.estimate({
      originLatitude: origin.latitude,
      originLongitude: origin.longitude,
      destinationLatitude: dest.latitude,
      destinationLongitude: dest.longitude,
      mode: "walking",
      now: new Date("2026-12-16T08:00:00.000Z")
    });

    expect(driving.etaIsOffline).toBe(true);
    expect(driving.confidence).toBe("approximate");
    expect(driving.routingSource).toBe("offline_straight_line_approx");
    expect(driving.distanceMeters).toBe(Math.round(straight * 1.25));
    expect(walking.durationSeconds).toBeGreaterThan(driving.durationSeconds);

    const status = await provider.status();
    expect(status.available).toBe(true);
    expect(status.trafficAware).toBe(false);
  });

  it("caches geocoding responses, enforces Nominatim rate limiting, and adds OSM attribution", async () => {
    let clock = 10_000;
    const sleepCalls: number[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      expect(init?.headers?.["User-Agent"]).toBe("KAVACH-Test/1.0");
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            place_id: 12345,
            name: "Connaught Place",
            display_name: "Connaught Place, New Delhi, India",
            lat: "28.6315",
            lon: "77.2167",
            type: "neighbourhood"
          }
        ]
      };
    });

    const geocoder = new NominatimGeocodingProvider({
      userAgent: "KAVACH-Test/1.0",
      minRequestIntervalMs: 1000,
      nowMs: () => clock,
      sleepMs: async (ms) => {
        sleepCalls.push(ms);
        clock += ms;
      },
      fetchImpl: fetchMock
    });

    const first = await geocoder.search({ query: "Connaught Place" });
    expect(first.cached).toBe(false);
    expect(first.attribution).toBe(NOMINATIM_ATTRIBUTION);
    expect(first.results[0]?.name).toBe("Connaught Place");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Identical query hits cache immediately with zero outbound fetch
    const second = await geocoder.search({ query: "connaught   place" });
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Distinct query 200ms later waits 800ms before hitting Nominatim
    clock += 200;
    const third = await geocoder.search({ query: "India Gate" });
    expect(third.cached).toBe(false);
    expect(sleepCalls).toEqual([800]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws GeocoderUnavailableError cleanly on HTTP errors", async () => {
    const geocoder = new NominatimGeocodingProvider({
      fetchImpl: async () => ({
        ok: false,
        status: 503,
        json: async () => []
      })
    });

    await expect(geocoder.search({ query: "Hauz Khas" })).rejects.toThrow(GeocoderUnavailableError);
  });
});
