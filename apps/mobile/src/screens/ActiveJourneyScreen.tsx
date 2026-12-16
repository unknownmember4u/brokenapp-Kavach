import {
  classifyLocationDisplayStatus,
  createAccuracyCircleGeoJson,
  snapCoordinateToRouteForDisplay
} from "@kavach/shared-types";
import { Camera, GeoJSONSource, Layer, Map } from "@maplibre/maplibre-react-native";
import { useEffect, useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore, { type NativeCoreStateSnapshot } from "../../modules/kavach-core";
import { configurePrivateTileAuth, resolvePrivateMapStyle } from "../map/mapStyles";

interface ActiveJourneyScreenProps {
  snapshot: NativeCoreStateSnapshot;
  offlineMode: boolean;
  onSnapshotUpdated: (next: NativeCoreStateSnapshot) => void;
  onStartNewJourney: () => void;
  onBack: () => void;
}

export function ActiveJourneyScreen({
  snapshot,
  offlineMode,
  onSnapshotUpdated,
  onStartNewJourney,
  onBack
}: ActiveJourneyScreenProps) {
  const journey = snapshot.activeJourney;
  const progress = snapshot.activeJourneyProgress;
  const fix = snapshot.latestLocation;

  const sessionStatus = KavachCore.getSessionStatus();
  const authHeader = KavachCore.getTileAuthHeader();

  useEffect(() => {
    configurePrivateTileAuth(sessionStatus.baseUrl, offlineMode ? null : authHeader);
  }, [sessionStatus.baseUrl, authHeader, offlineMode]);

  const mapStyle = useMemo(
    () => resolvePrivateMapStyle(sessionStatus.baseUrl, "day", offlineMode),
    [sessionStatus.baseUrl, offlineMode]
  );

  const destinationGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: journey
        ? [
            {
              type: "Feature" as const,
              geometry: {
                type: "Point" as const,
                coordinates: [journey.destLng, journey.destLat]
              },
              properties: { label: journey.destinationName }
            }
          ]
        : []
    }),
    [journey]
  );

  const geofenceGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: journey
        ? [createAccuracyCircleGeoJson(journey.destLng, journey.destLat, journey.geofenceRadiusM)]
        : []
    }),
    [journey]
  );

  const routeCoords = useMemo(
    () =>
      journey?.routeGeometry && journey.routeGeometry.length >= 2
        ? journey.routeGeometry
        : journey
          ? ([
              [fix?.longitude ?? journey.originLng, fix?.latitude ?? journey.originLat],
              [journey.destLng, journey.destLat]
            ] as Array<[number, number]>)
          : [],
    [journey, fix]
  );

  const fixDisplayStatus = classifyLocationDisplayStatus({
    ageMs: fix ? Math.max(0, Date.now() - fix.wallClockMs) : null,
    accuracyMeters: fix ? fix.accuracy : null,
    isPermissionGranted:
      snapshot.health.fineLocationGranted || snapshot.health.coarseLocationGranted,
    isGpsAvailable: snapshot.health.gpsState === "enabled",
    isMock: fix?.isMock ?? false
  });

  const displayedMarker = useMemo(() => {
    if (!fix) return null;
    return snapCoordinateToRouteForDisplay({
      longitude: fix.longitude,
      latitude: fix.latitude,
      displayStatus: fixDisplayStatus.status,
      isMock: fix.isMock,
      route: routeCoords
    });
  }, [fix, fixDisplayStatus.status, routeCoords]);

  const userGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: displayedMarker
        ? [
            {
              type: "Feature" as const,
              geometry: {
                type: "Point" as const,
                coordinates: [displayedMarker.longitude, displayedMarker.latitude]
              },
              properties: { snapped: displayedMarker.snapped }
            }
          ]
        : []
    }),
    [displayedMarker]
  );

  const guideLineGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features:
        journey && routeCoords.length >= 2
          ? [
              {
                type: "Feature" as const,
                geometry: {
                  type: "LineString" as const,
                  coordinates: routeCoords
                },
                properties: {}
              }
            ]
          : []
    }),
    [journey, routeCoords]
  );

  if (!journey) {
    return (
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>Active Journey</Text>
          <Pressable style={styles.chipBtn} onPress={onBack}>
            <Text style={styles.chipText}>Back</Text>
          </Pressable>
        </View>
        <View style={styles.card}>
          <Text style={styles.value}>No Active Journey</Text>
          <Text style={styles.meta}>
            Start a new destination-based journey whenever you set out.
          </Text>
          <Pressable
            testID="empty-start-journey-btn"
            style={styles.primaryBtn}
            onPress={onStartNewJourney}
          >
            <Text style={styles.btnText}>Setup New Journey</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const etaText = new Date(journey.currentEtaMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
  const distRemainingText = progress
    ? progress.distanceRemainingM >= 1000
      ? `${(progress.distanceRemainingM / 1000).toFixed(2)} km remaining`
      : `${Math.round(progress.distanceRemainingM)} m remaining`
    : "Calculating distance remaining...";

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Active Journey</Text>
        <Pressable testID="active-journey-back-btn" style={styles.chipBtn} onPress={onBack}>
          <Text style={styles.chipText}>Home</Text>
        </Pressable>
      </View>

      <View testID="journey-state-banner" style={styles.banner}>
        <Text testID="active-journey-destination" style={styles.destTitle}>
          {journey.destinationName}
        </Text>
        <Text testID="active-journey-state" style={styles.stateBadge}>
          State: {journey.state.toUpperCase()} · ETA {etaText}
        </Text>
        <Text style={styles.etaMeta}>
          ETA Source: {journey.routingSource}{" "}
          {journey.etaIsOffline ? "(Offline Approximate)" : "(Online)"} ·{" "}
          {journey.trafficAware ? "Live Traffic" : "No Live Traffic"} · Confidence:{" "}
          {(journey.confidence ?? "low").toUpperCase()}
        </Text>
        <Text style={styles.etaMeta}>
          Updated:{" "}
          {new Date(journey.etaCalculatedWallMs ?? journey.updatedWallMs).toLocaleTimeString()}
          {displayedMarker?.snapped ? " · Display-only route snap" : ""}
        </Text>
      </View>

      <View style={styles.mapFrame}>
        <Map
          style={styles.map}
          mapStyle={mapStyle}
          compass={false}
          logo={false}
          attribution={false}
        >
          <Camera
            initialViewState={{
              center: [journey.destLng, journey.destLat],
              zoom: 13,
              pitch: 0
            }}
          />
          <GeoJSONSource id="journey-guide-line" data={guideLineGeoJson}>
            <Layer
              id="journey-guide-line-layer"
              type="line"
              paint={
                journey.routeGeometry && journey.routeGeometry.length > 2
                  ? { "line-color": "#2563eb", "line-width": 4 }
                  : { "line-color": "#2563eb", "line-width": 2, "line-dasharray": [2, 2] }
              }
            />
          </GeoJSONSource>
          <GeoJSONSource id="journey-geofence-src" data={geofenceGeoJson}>
            <Layer
              id="journey-geofence-layer"
              type="fill"
              paint={{ "fill-color": "#059669", "fill-opacity": 0.16 }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="journey-dest-src" data={destinationGeoJson}>
            <Layer
              id="journey-dest-layer"
              type="circle"
              paint={{
                "circle-radius": 9,
                "circle-color": "#dc2626",
                "circle-stroke-width": 2,
                "circle-stroke-color": "#ffffff"
              }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="journey-user-src" data={userGeoJson}>
            <Layer
              id="journey-user-layer"
              type="circle"
              paint={{
                "circle-radius": 7,
                "circle-color": "#2563eb",
                "circle-stroke-width": 2,
                "circle-stroke-color": "#ffffff"
              }}
            />
          </GeoJSONSource>
        </Map>
        <Text style={styles.attrText}>© OpenStreetMap contributors</Text>
      </View>

      <View style={styles.card}>
        <Text testID="active-journey-distance" style={styles.value}>
          {distRemainingText}
        </Text>
        <Text style={styles.meta}>
          Progress: {progress ? `${Math.round(progress.routeProgress * 100)}%` : "0%"} · Geofence:{" "}
          {journey.geofenceRadiusM} m · Mode: {journey.preferredRouteMode}
        </Text>
        <Text style={styles.meta}>
          GPS Quality: {snapshot.qualityState} · Scheduler: {snapshot.schedulerMode} · Net:{" "}
          {snapshot.health.connectivityState}
        </Text>
      </View>

      <View style={styles.actionsGrid}>
        <Pressable
          testID="extend-eta-btn"
          style={[styles.actionBtn, styles.extendBtn]}
          onPress={() => {
            const next = KavachCore.extendJourneyEta(journey.id, 15);
            if (next) onSnapshotUpdated(next);
          }}
        >
          <Text style={styles.btnText}>Extend ETA (+15m)</Text>
        </Pressable>

        <Pressable
          testID="confirm-arrival-btn"
          style={[styles.actionBtn, styles.arriveBtn]}
          onPress={() => {
            const next = KavachCore.confirmJourneyArrival(journey.id);
            if (next) onSnapshotUpdated(next);
          }}
        >
          <Text style={styles.btnText}>I&apos;ve Arrived</Text>
        </Pressable>

        <Pressable
          testID="cancel-journey-btn"
          style={[styles.actionBtn, styles.cancelBtn]}
          onPress={() => {
            const next = KavachCore.cancelJourney(journey.id);
            if (next) onSnapshotUpdated(next);
          }}
        >
          <Text style={styles.btnText}>Cancel Journey</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  chipBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6
  },
  chipText: { fontSize: 12, fontWeight: "600", color: "#0f172a" },
  banner: {
    backgroundColor: "#eff6ff",
    borderColor: "#2563eb",
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4
  },
  destTitle: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
  stateBadge: { fontSize: 13, fontWeight: "700", color: "#1d4ed8" },
  etaMeta: { fontSize: 11, color: "#334155" },
  mapFrame: {
    height: 220,
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff"
  },
  map: { flex: 1 },
  attrText: { fontSize: 10, color: "#64748b", padding: 4 },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 6
  },
  value: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  meta: { fontSize: 12, color: "#475569" },
  actionsGrid: { gap: 8 },
  actionBtn: { paddingVertical: 13, borderRadius: 10, alignItems: "center" },
  primaryBtn: {
    backgroundColor: "#047857",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center"
  },
  extendBtn: { backgroundColor: "#d97706" },
  arriveBtn: { backgroundColor: "#047857" },
  cancelBtn: { backgroundColor: "#b91c1c" },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 14 }
});
