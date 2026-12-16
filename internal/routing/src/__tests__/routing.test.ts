import { describe, expect, it, vi } from "vitest";
import {
  CachedRoutingProvider,
  CommercialTrafficRoutingProvider,
  GeocoderUnavailableError,
  MemoryRouteCacheStore,
  NOMINATIM_ATTRIBUTION,
  NominatimGeocodingProvider,
  OfflineDistanceRoutingProvider,
  RoutingCoordinator,
  ValhallaRoutingProvider,
  decodePolyline,
  encodePolyline,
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
    expect(driving.isCached).toBe(false);
    expect(driving.trafficAware).toBe(false);
    expect(driving.routingMode).toBe("offline");
    expect(driving.confidence).toBe("low");
    expect(driving.routingSource).toBe("offline_straight_line_approx");
    expect(driving.distanceMeters).toBe(Math.round(straight * 1.25));
    expect(driving.geometry).toHaveLength(2);
    expect(walking.durationSeconds).toBeGreaterThan(driving.durationSeconds);

    const status = await provider.status();
    expect(status.available).toBe(true);
    expect(status.trafficAware).toBe(false);
  });

  it("coordinates Commercial Traffic -> Valhalla -> Cached -> Offline fallback transparently", async () => {
    const cache = new MemoryRouteCacheStore();
    const shape = encodePolyline(
      [
        [77.209, 28.6139],
        [77.214, 28.622],
        [77.2177, 28.6304]
      ],
      6
    );
    expect(decodePolyline(shape, 6)).toHaveLength(3);

    let valhallaFails = false;
    const valhalla = new ValhallaRoutingProvider({
      baseUrl: "http://valhalla.local:8002",
      fetchImpl: async () => {
        if (valhallaFails) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            trip: {
              summary: { length: 2.6, time: 360 },
              legs: [{ shape, summary: { length: 2.6, time: 360 } }]
            }
          })
        };
      }
    });

    const traffic = new CommercialTrafficRoutingProvider({
      baseUrl: "https://api.tomtom.invalid",
      apiKey: "server-only-secret-key",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          routes: [
            {
              summary: {
                lengthInMeters: 2650,
                travelTimeInSeconds: 420,
                trafficDelayInSeconds: 60
              },
              legs: [
                {
                  points: [
                    { latitude: 28.6139, longitude: 77.209 },
                    { latitude: 28.6304, longitude: 77.2177 }
                  ]
                }
              ]
            }
          ]
        })
      })
    });

    // Commercial traffic enabled -> returns trafficAware: true and caches result
    const coordWithTraffic = new RoutingCoordinator({
      commercialTraffic: traffic,
      selfHostedValhalla: valhalla,
      routeCache: cache
    });
    const req = {
      originLatitude: 28.6139,
      originLongitude: 77.209,
      destinationLatitude: 28.6304,
      destinationLongitude: 77.2177,
      mode: "driving" as const,
      now: new Date("2026-12-16T08:00:00.000Z")
    };
    const rTraffic = await coordWithTraffic.estimate(req);
    expect(rTraffic.routingMode).toBe("online");
    expect(rTraffic.trafficAware).toBe(true);
    expect(rTraffic.confidence).toBe("high");
    expect(rTraffic.isCached).toBe(false);

    // Valhalla-only coordinator (free flow -> trafficAware: false)
    const coordValhalla = new RoutingCoordinator({
      selfHostedValhalla: valhalla,
      routeCache: cache
    });
    const rValhalla = await coordValhalla.estimate(req);
    expect(rValhalla.routingSource).toBe("valhalla_self_hosted");
    expect(rValhalla.routingMode).toBe("online");
    expect(rValhalla.trafficAware).toBe(false);
    expect(rValhalla.geometry).toHaveLength(3);

    // When Valhalla fails, coordinator falls back cleanly to CachedRoutingProvider (not trafficAware)
    valhallaFails = true;
    const rCached = await coordValhalla.estimate(req);
    expect(rCached.routingMode).toBe("cached");
    expect(rCached.isCached).toBe(true);
    expect(rCached.etaIsOffline).toBe(true);
    expect(rCached.trafficAware).toBe(false);
    expect(rCached.confidence).toBe("medium");

    // When cache misses (`bypassCache`), coordinator falls back to OfflineDistanceRoutingProvider
    const rOffline = await coordValhalla.estimate({ ...req, bypassCache: true });
    expect(rOffline.routingMode).toBe("offline");
    expect(rOffline.routingSource).toBe("offline_straight_line_approx");
    expect(rOffline.confidence).toBe("low");

    // Provider status never exposes API keys
    const status = await coordWithTraffic.status();
    expect(JSON.stringify(status)).not.toContain("server-only-secret-key");
    expect(status.providers?.some((p) => p.kind === "commercial_traffic")).toBe(true);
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

    const second = await geocoder.search({ query: "connaught   place" });
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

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
    expect(CachedRoutingProvider).toBeDefined();
  });
});
