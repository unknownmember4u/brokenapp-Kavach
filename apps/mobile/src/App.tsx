import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { SafeAreaView, StyleSheet, Text, View } from "react-native";
import KavachCore, { type NativeCoreStateSnapshot } from "../modules/kavach-core";
import { ActiveJourneyScreen } from "./screens/ActiveJourneyScreen";
import { DiagnosticsScreen } from "./screens/DiagnosticsScreen";
import { EmergencyHistoryScreen } from "./screens/EmergencyHistoryScreen";
import { EmergencyScreen } from "./screens/EmergencyScreen";
import { HomeDashboardScreen } from "./screens/HomeDashboardScreen";
import { JourneySetupScreen } from "./screens/JourneySetupScreen";
import { LiveLocationScreen } from "./screens/LiveLocationScreen";
import { MapFeasibilityScreen } from "./screens/MapFeasibilityScreen";
import { OfflineMapsScreen } from "./screens/OfflineMapsScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { SosScreen } from "./screens/SosScreen";

type ScreenRoute =
  | "onboarding"
  | "home"
  | "journey_setup"
  | "active_journey"
  | "live_map"
  | "offline_maps"
  | "diagnostics"
  | "map_spike"
  | "sos"
  | "emergency_history"
  | "emergency";

export function App() {
  const pingResult = KavachCore.ping();
  const [route, setRoute] = useState<ScreenRoute>(() =>
    KavachCore.isOnboardingCompleted() ? "home" : "onboarding"
  );
  const [offlineMapMode, setOfflineMapMode] = useState(false);
  const [selectedEmergencyId, setSelectedEmergencyId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<NativeCoreStateSnapshot>(() =>
    KavachCore.getCurrentState()
  );

  const refreshState = useCallback(() => {
    setSnapshot(KavachCore.getCurrentState());
  }, []);

  useEffect(() => {
    const envBase = process.env["EXPO_PUBLIC_API_BASE_URL"];
    if (envBase && envBase.startsWith("https://")) {
      const current = KavachCore.getSessionStatus();
      if (!current.baseUrl) {
        KavachCore.configureApiBaseUrl(envBase);
      }
    }
    const unsubscribe = KavachCore.subscribeToStateUpdates((next) => {
      setSnapshot(next);
    });
    return unsubscribe;
  }, []);

  const handleToggleSharing = useCallback((enabled: boolean) => {
    const next = KavachCore.setLocationSharingEnabled(enabled);
    setSnapshot(next);
  }, []);

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />
      <View style={styles.topStrip}>
        <Text testID="kavach-ping-output" style={styles.pingText}>
          {pingResult.ok ? "PONG" : "UNAVAILABLE"} · {pingResult.pong} v{pingResult.version} (
          {Math.round(pingResult.elapsedRealtimeMs)} ms monotonic)
        </Text>
      </View>

      {route === "onboarding" ? (
        <OnboardingScreen
          onComplete={() => {
            refreshState();
            setRoute("home");
          }}
        />
      ) : route === "journey_setup" ? (
        <JourneySetupScreen
          snapshot={snapshot}
          offlineMode={offlineMapMode}
          onJourneyStarted={(next) => {
            setSnapshot(next);
            setRoute("active_journey");
          }}
          onBack={() => setRoute("home")}
        />
      ) : route === "active_journey" ? (
        <ActiveJourneyScreen
          snapshot={snapshot}
          offlineMode={offlineMapMode}
          onSnapshotUpdated={(next) => setSnapshot(next)}
          onStartNewJourney={() => setRoute("journey_setup")}
          onBack={() => setRoute("home")}
        />
      ) : route === "live_map" ? (
        <LiveLocationScreen
          snapshot={snapshot}
          offlineMode={offlineMapMode}
          onToggleOfflineMode={() => setOfflineMapMode((prev) => !prev)}
          onOpenOfflinePacks={() => setRoute("offline_maps")}
          onBack={() => setRoute("home")}
        />
      ) : route === "offline_maps" ? (
        <OfflineMapsScreen
          offlineMode={offlineMapMode}
          onToggleOfflineMode={() => setOfflineMapMode((prev) => !prev)}
          onBack={() => setRoute("home")}
        />
      ) : route === "diagnostics" ? (
        <DiagnosticsScreen
          snapshot={snapshot}
          onRefresh={refreshState}
          onBack={() => setRoute("home")}
        />
      ) : route === "map_spike" && typeof __DEV__ === "boolean" && __DEV__ ? (
        <MapFeasibilityScreen snapshot={snapshot} onBack={() => setRoute("home")} />
      ) : route === "sos" ? (
        <SosScreen
          onOpenEmergency={(id) => {
            setSelectedEmergencyId(id);
            setRoute("emergency");
          }}
          onOpenHistory={() => setRoute("emergency_history")}
          onBack={() => setRoute("home")}
        />
      ) : route === "emergency_history" ? (
        <EmergencyHistoryScreen
          onOpenEmergency={(id) => {
            setSelectedEmergencyId(id);
            setRoute("emergency");
          }}
          onBack={() => setRoute("home")}
        />
      ) : route === "emergency" ? (
        <EmergencyScreen emergencyId={selectedEmergencyId} onBack={() => setRoute("home")} />
      ) : (
        <HomeDashboardScreen
          snapshot={snapshot}
          onToggleSharing={handleToggleSharing}
          onOpenJourneySetup={() => {
            refreshState();
            setRoute("journey_setup");
          }}
          onOpenActiveJourney={() => {
            refreshState();
            setRoute("active_journey");
          }}
          onOpenLiveMap={() => {
            refreshState();
            setRoute("live_map");
          }}
          onOpenOfflineMaps={() => setRoute("offline_maps")}
          onOpenSos={() => {
            refreshState();
            setRoute("sos");
          }}
          onOpenEmergencyHistory={() => {
            refreshState();
            setRoute("emergency_history");
          }}
          onOpenDiagnostics={() => {
            refreshState();
            setRoute("diagnostics");
          }}
          onOpenMapSpike={() => setRoute("map_spike")}
          onRevisitOnboarding={() => setRoute("onboarding")}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f8fafc" },
  topStrip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#e2e8f0",
    borderBottomWidth: 1,
    borderBottomColor: "#cbd5e1"
  },
  pingText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#334155"
  }
});
