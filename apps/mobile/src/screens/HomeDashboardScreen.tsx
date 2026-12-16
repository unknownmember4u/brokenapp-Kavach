import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { NativeCoreStateSnapshot } from "../../modules/kavach-core";

interface HomeDashboardScreenProps {
  snapshot: NativeCoreStateSnapshot;
  onToggleSharing: (enabled: boolean) => void;
  onOpenJourneySetup: () => void;
  onOpenActiveJourney: () => void;
  onOpenLiveMap: () => void;
  onOpenOfflineMaps: () => void;
  onOpenSos: () => void;
  onOpenEmergencyHistory: () => void;
  onOpenDiagnostics: () => void;
  onOpenMapSpike: () => void;
  onRevisitOnboarding: () => void;
}

export function HomeDashboardScreen({
  snapshot,
  onToggleSharing,
  onOpenJourneySetup,
  onOpenActiveJourney,
  onOpenLiveMap,
  onOpenOfflineMaps,
  onOpenSos,
  onOpenEmergencyHistory,
  onOpenDiagnostics,
  onOpenMapSpike,
  onRevisitOnboarding
}: HomeDashboardScreenProps) {
  const [confirmDisableStep, setConfirmDisableStep] = useState(false);

  const handleEnableSharing = () => {
    setConfirmDisableStep(false);
    onToggleSharing(true);
  };

  const handleFirstDisableTap = () => {
    setConfirmDisableStep(true);
  };

  const handleConfirmDisableTap = () => {
    setConfirmDisableStep(false);
    onToggleSharing(false);
  };

  const fix = snapshot.latestLocation;
  const indicatorTitle = snapshot.sharingEnabled
    ? snapshot.serviceRunning
      ? "SHARING ACTIVE (Native Foreground Service)"
      : "SHARING ENABLED — SERVICE STOPPED (Check Diagnostics)"
    : "SHARING PAUSED";

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View
        testID="sharing-indicator-banner"
        style={[
          styles.banner,
          snapshot.sharingEnabled
            ? snapshot.serviceRunning
              ? styles.bannerActive
              : styles.bannerDegraded
            : styles.bannerPaused
        ]}
      >
        <Text style={styles.bannerTitle}>{indicatorTitle}</Text>
        <Text style={styles.bannerSub}>
          Scheduler: {snapshot.schedulerMode} · Provider: {snapshot.activeProvider} · Quality:{" "}
          {snapshot.qualityState}
        </Text>
      </View>

      <Pressable testID="open-sos-btn" style={styles.sosBtn} onPress={onOpenSos}>
        <Text style={styles.sosBtnText}>SOS / Emergency</Text>
        <Text style={styles.sosBtnSub}>Hold-to-activate on next screen. No auto-dial.</Text>
      </Pressable>

      {!snapshot.sharingEnabled ? (
        <Pressable
          testID="enable-sharing-btn"
          style={styles.startBtn}
          onPress={handleEnableSharing}
        >
          <Text style={styles.btnText}>Start Location Sharing</Text>
        </Pressable>
      ) : !confirmDisableStep ? (
        <Pressable
          testID="disable-sharing-step1-btn"
          style={styles.pauseBtn}
          onPress={handleFirstDisableTap}
        >
          <Text style={styles.btnText}>Pause Location Sharing (Tap 1 of 2)</Text>
        </Pressable>
      ) : (
        <View style={styles.confirmRow}>
          <Pressable
            testID="disable-sharing-step2-btn"
            style={[styles.confirmBtn, styles.confirmStopBtn]}
            onPress={handleConfirmDisableTap}
          >
            <Text style={styles.btnText}>Confirm Stop Sharing (Tap 2)</Text>
          </Pressable>
          <Pressable
            testID="cancel-disable-btn"
            style={[styles.confirmBtn, styles.keepSharingBtn]}
            onPress={() => setConfirmDisableStep(false)}
          >
            <Text style={styles.secondaryBtnText}>Keep Sharing</Text>
          </Pressable>
        </View>
      )}

      <View testID="home-journey-summary-card" style={styles.card}>
        <Text style={styles.cardTitle}>Journey Summary</Text>
        {snapshot.activeJourney ? (
          <>
            <Text style={styles.value}>
              {snapshot.activeJourney.destinationName} ({snapshot.activeJourney.state.toUpperCase()}
              )
            </Text>
            <Text style={styles.meta}>
              ETA:{" "}
              {new Date(snapshot.activeJourney.currentEtaMs).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit"
              })}{" "}
              · {snapshot.activeJourney.etaIsOffline ? "Offline Approx ETA" : "Online Route ETA"} (
              {(snapshot.activeJourney.confidence ?? "low").toUpperCase()}
              {snapshot.activeJourney.trafficAware ? ", Live Traffic" : ""})
              {snapshot.activeJourneyProgress
                ? ` · ${Math.round(snapshot.activeJourneyProgress.distanceRemainingM)} m left`
                : ""}
            </Text>
            <Pressable
              testID="open-active-journey-btn"
              style={styles.navBtn}
              onPress={onOpenActiveJourney}
            >
              <Text style={styles.navBtnText}>Open Active Journey</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.meta}>No active journey right now.</Text>
            <Pressable
              testID="open-journey-setup-btn"
              style={styles.navBtn}
              onPress={onOpenJourneySetup}
            >
              <Text style={styles.navBtnText}>Start Destination Journey</Text>
            </Pressable>
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Latest Local Fix (SQLite-Persisted)</Text>
        {fix ? (
          <>
            <Text style={styles.value}>
              {fix.latitude.toFixed(6)}, {fix.longitude.toFixed(6)}
            </Text>
            <Text style={styles.meta}>
              Accuracy: ±{Math.round(fix.accuracy)} m · Quality: {fix.qualityState}
              {fix.isMock ? " · MOCK LOCATION DETECTED" : ""}
            </Text>
            <Text style={styles.meta}>
              Provider: {fix.provider} · Seq #{fix.clientSeq} · Synced: {String(fix.synced)}
            </Text>
          </>
        ) : (
          <Text style={styles.meta}>
            No location fix recorded yet ({snapshot.qualityState}). Start sharing to acquire GPS
            fixes locally.
          </Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Device Summary</Text>
        <Text style={styles.meta}>
          Battery: {snapshot.health.batteryLevel}% (
          {snapshot.health.isCharging ? "Charging" : "Discharging"}) · GPS:{" "}
          {snapshot.health.gpsState}
        </Text>
        <Text style={styles.meta}>
          Network (OS state only): {snapshot.health.connectivityState} · Warnings:{" "}
          {snapshot.health.warnings.length}
        </Text>
      </View>

      <View style={styles.navRow}>
        <Pressable testID="open-live-map-btn" style={styles.navBtn} onPress={onOpenLiveMap}>
          <Text style={styles.navBtnText}>Live Map</Text>
        </Pressable>
        <Pressable testID="open-offline-maps-btn" style={styles.navBtn} onPress={onOpenOfflineMaps}>
          <Text style={styles.navBtnText}>Offline Maps</Text>
        </Pressable>
      </View>

      <View style={styles.navRow}>
        <Pressable
          testID="open-emergency-history-btn"
          style={styles.navBtn}
          onPress={onOpenEmergencyHistory}
        >
          <Text style={styles.navBtnText}>Emergency History</Text>
        </Pressable>
        <Pressable style={styles.navBtn} onPress={onOpenDiagnostics}>
          <Text style={styles.navBtnText}>Diagnostics</Text>
        </Pressable>
      </View>

      <View style={styles.navRow}>
        {typeof __DEV__ === "boolean" && __DEV__ ? (
          <Pressable style={styles.navBtn} onPress={onOpenMapSpike}>
            <Text style={styles.navBtnText}>Map Spike</Text>
          </Pressable>
        ) : null}
        <Pressable style={styles.navBtn} onPress={onRevisitOnboarding}>
          <Text style={styles.navBtnText}>Permissions</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  banner: { padding: 14, borderRadius: 10, borderWidth: 1, gap: 4 },
  bannerActive: { backgroundColor: "#ecfdf5", borderColor: "#059669" },
  bannerDegraded: { backgroundColor: "#fffbeb", borderColor: "#d97706" },
  bannerPaused: { backgroundColor: "#f1f5f9", borderColor: "#64748b" },
  bannerTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  bannerSub: { fontSize: 12, color: "#334155" },
  sosBtn: {
    backgroundColor: "#b91c1c",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
    gap: 2
  },
  sosBtnText: { color: "#fff", fontWeight: "800", fontSize: 16 },
  sosBtnSub: { color: "#fecaca", fontSize: 11 },
  startBtn: {
    backgroundColor: "#047857",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center"
  },
  pauseBtn: {
    backgroundColor: "#b45309",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center"
  },
  confirmRow: { flexDirection: "row", gap: 8 },
  confirmBtn: { flex: 1, paddingVertical: 14, borderRadius: 10, alignItems: "center" },
  confirmStopBtn: { backgroundColor: "#b91c1c" },
  keepSharingBtn: { backgroundColor: "#e2e8f0" },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
  secondaryBtnText: { color: "#0f172a", fontWeight: "700", fontSize: 14 },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 4
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  value: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
  meta: { fontSize: 12, color: "#475569", lineHeight: 17 },
  navRow: { flexDirection: "row", gap: 8 },
  navBtn: {
    flex: 1,
    backgroundColor: "#0f172a",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center"
  },
  navBtnText: { color: "#ffffff", fontWeight: "600", fontSize: 13 }
});
