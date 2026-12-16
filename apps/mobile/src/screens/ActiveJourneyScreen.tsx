import {
  classifyLocationDisplayStatus,
  createAccuracyCircleGeoJson,
  snapCoordinateToRouteForDisplay
} from "@kavach/shared-types";
import { Camera, GeoJSONSource, Layer, Map } from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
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
  const escalation = KavachCore.getEscalationStatus();
  const notificationHistory = KavachCore.listNotificationHistory().filter(
    (item) => item.journeyId === journey?.id
  );
  const smsHistory = KavachCore.listSmsQueueHistory().slice(0, 3);
  const smsPlatform = KavachCore.getSmsPlatformStatus();
  const assistanceSms = KavachCore.previewSmsSegments("need_assistance");
  const sosSms = KavachCore.previewSmsSegments("sos_activated");
  const [firstMinutes, setFirstMinutes] = useState(
    String(escalation.timing.firstAfterEtaMs / 60_000)
  );
  const [reminderMinutes, setReminderMinutes] = useState(
    String(escalation.timing.reminderAfterMs / 60_000)
  );
  const [finalMinutes, setFinalMinutes] = useState(String(escalation.timing.finalAfterMs / 60_000));
  const [timingNotice, setTimingNotice] = useState<string | null>(null);

  const saveEscalationTiming = () => {
    const values = [firstMinutes, reminderMinutes, finalMinutes].map((value) => Number(value));
    if (values.some((value) => !Number.isInteger(value) || value < 1 || value > 1440)) {
      setTimingNotice("Enter whole minutes from 1 to 1440.");
      return;
    }
    const result = KavachCore.configureEscalationTiming({
      firstAfterEtaMs: (values[0] ?? 0) * 60_000,
      reminderAfterMs: (values[1] ?? 0) * 60_000,
      finalAfterMs: (values[2] ?? 0) * 60_000
    });
    setTimingNotice(
      result.warnings.length > 0 ? result.warnings.join(", ") : "Escalation timing saved."
    );
  };

  const respond = (response: string) => {
    if (!journey) return;
    KavachCore.respondToEscalation(journey.id, response);
    onSnapshotUpdated(KavachCore.getCurrentState());
  };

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

      <View style={styles.card}>
        <Text style={styles.value}>Escalation · Stage {escalation.stage}</Text>
        <Text style={styles.meta}>
          {escalation.stage === 4
            ? `Stopped on response: ${escalation.response ?? "response recorded"}`
            : escalation.deadlineWallMs
              ? `Next check: ${new Date(escalation.deadlineWallMs).toLocaleTimeString()}`
              : "Monitoring until the ETA grace period ends."}
        </Text>
        {escalation.contactAcknowledged ? (
          <Text style={styles.meta}>
            Trusted contact acknowledged. This does not mark you safe.
          </Text>
        ) : null}
        <Text style={styles.meta}>Timing configuration (minutes after ETA / prior alert)</Text>
        <View style={styles.timingRow}>
          <Text style={styles.meta}>First</Text>
          <TextInput
            testID="escalation-first-minutes"
            keyboardType="number-pad"
            value={firstMinutes}
            onChangeText={setFirstMinutes}
            style={styles.timingInput}
          />
          <Text style={styles.meta}>Reminder</Text>
          <TextInput
            testID="escalation-reminder-minutes"
            keyboardType="number-pad"
            value={reminderMinutes}
            onChangeText={setReminderMinutes}
            style={styles.timingInput}
          />
          <Text style={styles.meta}>Final</Text>
          <TextInput
            testID="escalation-final-minutes"
            keyboardType="number-pad"
            value={finalMinutes}
            onChangeText={setFinalMinutes}
            style={styles.timingInput}
          />
        </View>
        <Pressable
          testID="save-escalation-timing"
          style={styles.chipBtn}
          onPress={saveEscalationTiming}
        >
          <Text style={styles.chipText}>Save escalation timings</Text>
        </Pressable>
        {timingNotice ? <Text style={styles.meta}>{timingNotice}</Text> : null}
        {escalation.warnings.map((warning) => (
          <Text key={warning} style={styles.warning}>
            {warning.replaceAll("_", " ")}
          </Text>
        ))}
        {escalation.warnings.includes("EXACT_ALARM_UNAVAILABLE_WORKMANAGER_FALLBACK_INEXACT") ? (
          <Pressable style={styles.chipBtn} onPress={() => KavachCore.openExactAlarmSettings()}>
            <Text style={styles.chipText}>Review exact alarm access</Text>
          </Pressable>
        ) : null}
        <Text style={styles.meta}>
          SMS: {smsPlatform.smsPermissionGranted ? "permission granted" : "permission required"} ·
          SIM {smsPlatform.simState} · signal {smsPlatform.signalLevel ?? "unknown"}
          {smsPlatform.selectionRequired ? " · choose a SIM before sending" : ""}
        </Text>
        {smsPlatform.subscriptions.map((subscription) => (
          <Pressable
            key={subscription.subscriptionId}
            style={styles.chipBtn}
            onPress={() => {
              KavachCore.setSmsSubscriptionId(subscription.subscriptionId);
              KavachCore.retryPendingSms();
            }}
          >
            <Text style={styles.chipText}>
              {smsPlatform.selectedSubscriptionId === subscription.subscriptionId
                ? "Selected: "
                : "Use "}
              {subscription.label}
            </Text>
          </Pressable>
        ))}
        {notificationHistory.slice(0, 3).map((item) => (
          <Text key={item.eventKey} style={styles.meta}>
            {item.title} · {item.status} · {new Date(item.createdWallMs).toLocaleTimeString()}
          </Text>
        ))}
        {smsHistory.map((item) => (
          <Text key={item.id} style={styles.meta}>
            SMS {item.messageType}: {item.status} · {item.segmentCount}{" "}
            {item.segmentCount === 1 ? "segment" : "segments"} · {item.attempts}/{item.maxAttempts}{" "}
            attempts
            {item.failureReason ? ` · ${item.failureReason}` : ""}
          </Text>
        ))}
      </View>

      <View style={styles.actionsGrid}>
        <Pressable
          testID="i-am-safe-btn"
          style={[styles.actionBtn, styles.safeBtn]}
          onPress={() => respond("safe")}
        >
          <Text style={styles.btnText}>I&apos;m Safe</Text>
        </Pressable>

        <Pressable
          testID="extend-eta-btn"
          style={[styles.actionBtn, styles.extendBtn]}
          onPress={() => respond("extend_eta")}
        >
          <Text style={styles.btnText}>Extend ETA (+15m)</Text>
        </Pressable>

        <Pressable
          testID="confirm-arrival-btn"
          style={[styles.actionBtn, styles.arriveBtn]}
          onPress={() => respond("arrived")}
        >
          <Text style={styles.btnText}>I&apos;ve Arrived</Text>
        </Pressable>

        <Pressable
          testID="need-assistance-btn"
          style={[styles.actionBtn, styles.assistBtn]}
          onPress={() => respond("need_assistance")}
        >
          <Text style={styles.btnText}>
            Need Assistance{assistanceSms ? ` · SMS ~${assistanceSms.segments} segment(s)` : ""}
          </Text>
        </Pressable>

        <Pressable
          testID="activate-sos-btn"
          style={[styles.actionBtn, styles.sosBtn]}
          onPress={() => respond("activate_sos")}
        >
          <Text style={styles.btnText}>
            Activate SOS{sosSms ? ` · SMS ~${sosSms.segments} segment(s)` : ""}
          </Text>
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

      <View style={styles.card}>
        <Text style={styles.value}>Manual calling</Text>
        <Text style={styles.meta}>
          KAVACH opens the dialer only. You choose whether to place the call; no call is automatic.
        </Text>
        <Pressable
          style={[styles.actionBtn, styles.callBtn]}
          onPress={() => KavachCore.openTrustedContactDialer()}
        >
          <Text style={styles.btnText}>Review trusted contact in dialer</Text>
        </Pressable>
        <Pressable
          style={[styles.actionBtn, styles.cancelBtn]}
          onPress={() => KavachCore.open112Dialer()}
        >
          <Text style={styles.btnText}>Manually dial 112</Text>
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
  warning: { fontSize: 11, color: "#b45309", fontWeight: "600" },
  timingRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  timingInput: {
    minWidth: 48,
    borderWidth: 1,
    borderColor: "#94a3b8",
    borderRadius: 6,
    padding: 5,
    textAlign: "center",
    color: "#0f172a"
  },
  actionsGrid: { gap: 8 },
  safeBtn: { backgroundColor: "#047857" },
  assistBtn: { backgroundColor: "#b45309" },
  sosBtn: { backgroundColor: "#b91c1c" },
  callBtn: { backgroundColor: "#1d4ed8" },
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
