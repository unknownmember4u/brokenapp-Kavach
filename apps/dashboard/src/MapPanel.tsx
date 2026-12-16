import {
  createAccuracyCircleGeoJson,
  DisplayLocationSmoother,
  snapCoordinateToRouteForDisplay,
  type JourneySummary,
  type LocationDisplayStatus
} from "@kavach/shared-types";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { LatestLocationView } from "./apiClient.js";

export type DashboardMapTheme = "day" | "lowlight";

export interface MapPanelProps {
  location: LatestLocationView | null;
  activeJourney?: JourneySummary | null;
  displayStatus: LocationDisplayStatus;
  accessToken: string | null;
  theme: DashboardMapTheme;
}

export function isTabHidden(
  doc: Pick<Document, "hidden"> | undefined = typeof document !== "undefined" ? document : undefined
): boolean {
  return Boolean(doc?.hidden);
}

function buildFallbackStyle(theme: DashboardMapTheme) {
  return {
    version: 8 as const,
    sources: {},
    layers: [
      {
        id: "background",
        type: "background" as const,
        paint: {
          "background-color": theme === "lowlight" ? "#0f172a" : "#e2e8f0"
        }
      }
    ]
  };
}

export default function MapPanel({
  location,
  activeJourney = null,
  displayStatus,
  accessToken,
  theme
}: MapPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const smootherRef = useRef(new DisplayLocationSmoother());
  const [renderPaused, setRenderPaused] = useState<boolean>(() => isTabHidden());
  const [mapReady, setMapReady] = useState(false);

  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;

  useEffect(() => {
    const onVisibilityChange = () => {
      const hidden = isTabHidden();
      setRenderPaused(hidden);
      if (!hidden && mapRef.current) {
        mapRef.current.resize();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    let active = true;
    let instance: MapLibreMap | null = null;

    void (async () => {
      const maplibregl = await import("maplibre-gl");
      if (!active || !containerRef.current) return;

      const styleTarget = accessTokenRef.current
        ? `/api/v1/tiles/styles/${theme}.json`
        : buildFallbackStyle(theme);

      instance = new maplibregl.Map({
        container: containerRef.current,
        style: styleTarget,
        center: [77.209, 28.6139],
        zoom: 13,
        attributionControl: false,
        transformRequest: (url) => {
          const isSameOriginTile =
            url.startsWith("/api/v1/tiles/") ||
            (typeof window !== "undefined" &&
              url.startsWith(`${window.location.origin}/api/v1/tiles/`));

          if (!isSameOriginTile) {
            return { url };
          }
          const token = accessTokenRef.current;
          return token ? { url, headers: { Authorization: `Bearer ${token}` } } : { url };
        }
      });

      instance.on("error", () => {
        // If private vector style is not provisioned yet on disk, fall back cleanly without crashing
        if (instance && typeof styleTarget === "string") {
          instance.setStyle(buildFallbackStyle(theme));
        }
      });

      instance.on("load", () => {
        if (!active || !instance) return;

        if (!instance.getSource("kavach-accuracy-source")) {
          instance.addSource("kavach-accuracy-source", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] }
          });
          instance.addLayer({
            id: "kavach-accuracy-layer",
            type: "fill",
            source: "kavach-accuracy-source",
            paint: {
              "fill-color": "rgba(37, 99, 235, 0.18)",
              "fill-outline-color": "#2563eb"
            }
          });
        }

        if (!instance.getSource("kavach-marker-source")) {
          instance.addSource("kavach-marker-source", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] }
          });
          instance.addLayer({
            id: "kavach-marker-layer",
            type: "circle",
            source: "kavach-marker-source",
            paint: {
              "circle-radius": 8,
              "circle-color": "#047857",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2
            }
          });
        }

        if (!instance.getSource("kavach-destination-source")) {
          instance.addSource("kavach-destination-source", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] }
          });
          instance.addLayer({
            id: "kavach-destination-geofence-layer",
            type: "fill",
            source: "kavach-destination-source",
            filter: ["==", ["geometry-type"], "Polygon"],
            paint: {
              "fill-color": "rgba(5, 150, 105, 0.14)",
              "fill-outline-color": "#059669"
            }
          });
          instance.addLayer({
            id: "kavach-destination-pin-layer",
            type: "circle",
            source: "kavach-destination-source",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 8,
              "circle-color": "#dc2626",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2
            }
          });
          instance.addLayer({
            id: "kavach-destination-route-layer",
            type: "line",
            source: "kavach-destination-source",
            filter: ["==", ["geometry-type"], "LineString"],
            paint: {
              "line-color": "#2563eb",
              "line-width": 3,
              "line-opacity": 0.85
            }
          });
        }

        setMapReady(true);
      });

      mapRef.current = instance;
    })();

    return () => {
      active = false;
      setMapReady(false);
      mapRef.current = null;
      instance?.remove();
    };
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || renderPaused) return;

    const markerSource = map.getSource("kavach-marker-source") as GeoJSONSource | undefined;
    const accuracySource = map.getSource("kavach-accuracy-source") as GeoJSONSource | undefined;
    if (!markerSource || !accuracySource) return;

    if (!location) {
      smootherRef.current.reset();
      markerSource.setData({ type: "FeatureCollection", features: [] });
      accuracySource.setData({ type: "FeatureCollection", features: [] });
      return;
    }

    const smoothed = smootherRef.current.update(
      {
        latitude: location.latitude,
        longitude: location.longitude,
        accuracyMeters: location.accuracy,
        bearingDegrees: location.bearing,
        observedAtMs: Date.parse(location.recordedAt) || Date.now()
      },
      displayStatus === "STALE"
    );

    const snappedDisplay = snapCoordinateToRouteForDisplay({
      longitude: smoothed.longitude,
      latitude: smoothed.latitude,
      displayStatus,
      isMock: location.isMock,
      route: activeJourney?.routeGeometry ?? []
    });

    markerSource.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [snappedDisplay.longitude, snappedDisplay.latitude]
          },
          properties: {
            status: displayStatus,
            snapped: snappedDisplay.snapped
          }
        }
      ]
    });

    accuracySource.setData({
      type: "FeatureCollection",
      features: [
        createAccuracyCircleGeoJson(smoothed.longitude, smoothed.latitude, smoothed.accuracyMeters)
      ]
    });

    if (displayStatus !== "STALE") {
      map.easeTo({ center: [smoothed.longitude, smoothed.latitude], duration: 400 });
    }
  }, [location, activeJourney, displayStatus, mapReady, renderPaused]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || renderPaused) return;

    const destSource = map.getSource("kavach-destination-source") as GeoJSONSource | undefined;
    if (!destSource) return;

    if (!activeJourney) {
      destSource.setData({ type: "FeatureCollection", features: [] });
      return;
    }

    const routeCoords =
      activeJourney.routeGeometry && activeJourney.routeGeometry.length >= 2
        ? activeJourney.routeGeometry
        : [
            [activeJourney.originLongitude, activeJourney.originLatitude] as [number, number],
            [activeJourney.destinationLongitude, activeJourney.destinationLatitude] as [
              number,
              number
            ]
          ];

    destSource.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: routeCoords
          },
          properties: {
            etaIsOffline: activeJourney.etaIsOffline,
            trafficAware: activeJourney.trafficAware ?? false
          }
        },
        createAccuracyCircleGeoJson(
          activeJourney.destinationLongitude,
          activeJourney.destinationLatitude,
          activeJourney.geofenceRadiusM
        ),
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [activeJourney.destinationLongitude, activeJourney.destinationLatitude]
          },
          properties: {
            destinationName: activeJourney.destinationName,
            state: activeJourney.state
          }
        }
      ]
    });
  }, [activeJourney, mapReady, renderPaused]);

  return (
    <section style={{ marginTop: "1rem" }}>
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: 360,
          borderRadius: 8,
          border: "1px solid #cbd5e1",
          overflow: "hidden"
        }}
      />
      <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "#475569" }}>
        Map data © OpenStreetMap contributors ·{" "}
        {renderPaused ? "Rendering paused while tab is hidden" : `Theme: ${theme}`}
      </p>
    </section>
  );
}
