import {
  classifyLocationDisplayStatus,
  createAccuracyCircleGeoJson,
  DisplayLocationSmoother
} from "@kavach/shared-types";
import { Camera, GeoJSONSource, Layer, Map, type CameraRef } from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import KavachCore, { type NativeCoreStateSnapshot } from "../../modules/kavach-core";
import { configurePrivateTileAuth, resolvePrivateMapStyle, type MapTheme } from "../map/mapStyles";

interface LiveLocationScreenProps {
  snapshot: NativeCoreStateSnapshot;
  offlineMode: boolean;
  onToggleOfflineMode: () => void;
  onOpenOfflinePacks: () => void;
  onBack: () => void;
}

export function LiveLocationScreen({
  snapshot,
  offlineMode,
  onToggleOfflineMode,
  onOpenOfflinePacks,
  onBack
}: LiveLocationScreenProps) {
  const [theme, setTheme] = useState<MapTheme>("day");
  const [followUser, setFollowUser] = useState(true);
  const [firstFrameMs, setFirstFrameMs] = useState<number | null>(null);
  const [destinationNotice, setDestinationNotice] = useState<string | null>(null);
  const mountTimeRef = useRef<number>(Date.now());
  const cameraRef = useRef<CameraRef | null>(null);
  const smootherRef = useRef<DisplayLocationSmoother>(new DisplayLocationSmoother());

  const sessionStatus = KavachCore.getSessionStatus();
  const tileAuthHeader = KavachCore.getTileAuthHeader();

  useEffect(() => {
    configurePrivateTileAuth(sessionStatus.baseUrl, offlineMode ? null : tileAuthHeader);
  }, [sessionStatus.baseUrl, tileAuthHeader, offlineMode]);

  const fix = snapshot.latestLocation;
  const ageMs = fix ? Math.max(0, Date.now() - fix.wallClockMs) : null;

  const displayStatus = classifyLocationDisplayStatus({
    ageMs,
    accuracyMeters: fix ? fix.accuracy : null,
    isPermissionGranted:
      snapshot.health.fineLocationGranted || snapshot.health.coarseLocationGranted,
    isGpsAvailable: snapshot.health.gpsState === "enabled",
    isMock: fix?.isMock ?? false
  });

  // Display-only smoothing; raw fix in snapshot.latestLocation is never mutated.
  const smoothed = useMemo(() => {
    if (!fix) {
      smootherRef.current.reset();
      return null;
    }
    return smootherRef.current.update(
      {
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyMeters: fix.accuracy,
        bearingDegrees: fix.bearing,
        observedAtMs: fix.wallClockMs
      },
      displayStatus.status === "STALE"
    );
  }, [fix, displayStatus.status]);

  const centerLng = smoothed?.longitude ?? 77.209;
  const centerLat = smoothed?.latitude ?? 28.6139;

  useEffect(() => {
    if (followUser && smoothed && displayStatus.status !== "STALE") {
      cameraRef.current?.easeTo({
        center: [smoothed.longitude, smoothed.latitude],
        duration: 400
      });
    }
  }, [followUser, smoothed, displayStatus.status]);

  const markerFeatureCollection = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: smoothed
        ? [
            {
              type: "Feature" as const,
              geometry: {
                type: "Point" as const,
                coordinates: [smoothed.longitude, smoothed.latitude]
              },
              properties: {
                headingLabel:
                  smoothed.bearingDegrees !== null
                    ? `${Math.round(smoothed.bearingDegrees)}°`
                    : "●",
                status: displayStatus.status
              }
            }
          ]
        : []
    }),
    [smoothed, displayStatus.status]
  );

  const accuracyFeatureCollection = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: smoothed
        ? [
            createAccuracyCircleGeoJson(
              smoothed.longitude,
              smoothed.latitude,
              smoothed.accuracyMeters
            )
          ]
        : []
    }),
    [smoothed]
  );

  const mapStyle = useMemo(
    () => resolvePrivateMapStyle(sessionStatus.baseUrl, theme, offlineMode),
    [sessionStatus.baseUrl, theme, offlineMode]
  );

  const speedKmh =
    fix?.speed !== null && fix?.speed !== undefined ? `${(fix.speed * 3.6).toFixed(1)} km/h` : "—";
  const headingText =
    fix?.bearing !== null && fix?.bearing !== undefined ? `${Math.round(fix.bearing)}°` : "—";
  const lastUpdatedText = fix ? `${Math.round((ageMs ?? 0) / 1000)}s ago` : "Never";

  const statusBannerStyle =
    displayStatus.status === "LIVE"
      ? styles.badgeLive
      : displayStatus.status === "DELAYED"
        ? styles.badgeDelayed
        : displayStatus.status === "STALE"
          ? styles.badgeStale
          : styles.badgeUnavailable;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Live Location</Text>
        <View style={styles.headerActions}>
          <Pressable
            testID="toggle-theme-btn"
            style={styles.chipBtn}
            onPress={() => setTheme((prev) => (prev === "day" ? "lowlight" : "day"))}
          >
            <Text style={styles.chipText}>{theme === "day" ? "Low-Light" : "Day"}</Text>
          </Pressable>
          <Pressable
            testID="toggle-offline-map-btn"
            style={styles.chipBtn}
            onPress={onToggleOfflineMode}
          >
            <Text style={styles.chipText}>{offlineMode ? "Offline On" : "Online Tiles"}</Text>
          </Pressable>
          <Pressable style={styles.chipBtn} onPress={onBack}>
            <Text style={styles.chipText}>Back</Text>
          </Pressable>
        </View>
      </View>

      <View testID="live-status-banner" style={[styles.statusBanner, statusBannerStyle]}>
        <Text testID="live-status-title" style={styles.statusTitle}>
          {displayStatus.label}
        </Text>
        {displayStatus.warningText ? (
          <Text testID="live-status-warning" style={styles.statusWarning}>
            {displayStatus.warningText}
          </Text>
        ) : null}
      </View>

      <View style={styles.mapFrame}>
        <Map
          style={styles.map}
          mapStyle={mapStyle}
          compass={false}
          logo={false}
          attribution={false}
          touchPitch={false}
          onDidFinishRenderingFrameFully={() => {
            if (firstFrameMs === null) {
              setFirstFrameMs(Date.now() - mountTimeRef.current);
            }
          }}
        >
          <Camera
            ref={cameraRef}
            initialViewState={{ center: [centerLng, centerLat], zoom: 14, pitch: 0 }}
            minZoom={4}
            maxZoom={18}
          />
          <GeoJSONSource id="kavach-accuracy-src" data={accuracyFeatureCollection}>
            <Layer
              id="kavach-accuracy-fill"
              type="fill"
              paint={{
                "fill-color":
                  displayStatus.status === "LIVE"
                    ? "rgba(37, 99, 235, 0.16)"
                    : "rgba(217, 119, 6, 0.16)",
                "fill-outline-color": displayStatus.status === "LIVE" ? "#2563eb" : "#d97706"
              }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="kavach-marker-src" data={markerFeatureCollection}>
            <Layer
              id="kavach-marker-dot"
              type="circle"
              paint={{
                "circle-radius": 8,
                "circle-color": displayStatus.status === "LIVE" ? "#047857" : "#b45309",
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2
              }}
            />
            <Layer
              id="kavach-marker-heading"
              type="symbol"
              layout={{
                "text-field": ["get", "headingLabel"],
                "text-size": 11,
                "text-offset": [0, -1.6]
              }}
              paint={{
                "text-color": theme === "lowlight" ? "#f8fafc" : "#0f172a"
              }}
            />
          </GeoJSONSource>
        </Map>

        <View style={styles.attributionOverlay}>
          <Text testID="osm-attribution" style={styles.attributionText}>
            © OpenStreetMap contributors
          </Text>
        </View>
      </View>

      <View style={styles.telemetryCard}>
        <Text style={styles.telemetryLine}>
          GPS: {snapshot.qualityState} ({displayStatus.accuracyClass}) · Accuracy:{" "}
          {fix ? `±${Math.round(fix.accuracy)} m` : "—"} · Heading: {headingText}
        </Text>
        <Text style={styles.telemetryLine}>
          Speed: {speedKmh} · Updated: {lastUpdatedText} · First frame:{" "}
          {firstFrameMs !== null ? `${firstFrameMs} ms` : "—"}
        </Text>
        <Text style={styles.telemetryLine}>
          Battery: {snapshot.health.batteryLevel}% (
          {snapshot.health.isCharging ? "Charging" : "Bat"}) · Network:{" "}
          {snapshot.health.connectivityState}
        </Text>
        <View style={styles.footerBtns}>
          <Pressable style={styles.footerBtn} onPress={() => setFollowUser((prev) => !prev)}>
            <Text style={styles.footerBtnText}>{followUser ? "Following" : "Recenter"}</Text>
          </Pressable>
          <Pressable style={styles.footerBtn} onPress={onOpenOfflinePacks}>
            <Text style={styles.footerBtnText}>Offline Packs</Text>
          </Pressable>
          <Pressable
            testID="destination-ready-btn"
            style={styles.destinationBtn}
            onPress={() =>
              setDestinationNotice("Destination selection & ETA engine open in Phase 4.")
            }
          >
            <Text style={styles.footerBtnText}>Set Destination (Phase 4)</Text>
          </Pressable>
        </View>
        {destinationNotice ? <Text style={styles.noticeText}>{destinationNotice}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 12, gap: 8, backgroundColor: "#f8fafc" },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  headerActions: { flexDirection: "row", gap: 6 },
  chipBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6
  },
  chipText: { fontSize: 12, fontWeight: "600", color: "#0f172a" },
  statusBanner: { padding: 10, borderRadius: 8, borderWidth: 1 },
  badgeLive: { backgroundColor: "#ecfdf5", borderColor: "#059669" },
  badgeDelayed: { backgroundColor: "#fffbeb", borderColor: "#d97706" },
  badgeStale: { backgroundColor: "#fef2f2", borderColor: "#dc2626" },
  badgeUnavailable: { backgroundColor: "#f1f5f9", borderColor: "#64748b" },
  statusTitle: { fontSize: 13, fontWeight: "700", color: "#0f172a" },
  statusWarning: { fontSize: 11, color: "#7c2d12", marginTop: 2 },
  mapFrame: {
    flex: 1,
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    position: "relative"
  },
  map: { flex: 1 },
  attributionOverlay: {
    position: "absolute",
    bottom: 6,
    left: 6,
    backgroundColor: "rgba(255,255,255,0.85)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4
  },
  attributionText: { fontSize: 10, color: "#0f172a", fontWeight: "600" },
  telemetryCard: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 4
  },
  telemetryLine: { fontSize: 12, color: "#334155" },
  footerBtns: { flexDirection: "row", gap: 6, marginTop: 4 },
  footerBtn: {
    flex: 1,
    backgroundColor: "#0f172a",
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: "center"
  },
  destinationBtn: {
    flex: 1.3,
    backgroundColor: "#0369a1",
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: "center"
  },
  footerBtnText: { color: "#ffffff", fontSize: 11, fontWeight: "700" },
  noticeText: { fontSize: 11, color: "#0369a1", marginTop: 2 }
});
