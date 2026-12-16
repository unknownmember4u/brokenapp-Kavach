import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { SafeAreaView, StyleSheet, Text, View } from "react-native";
import KavachCore, { type NativeCoreStateSnapshot } from "../modules/kavach-core";
import { DiagnosticsScreen } from "./screens/DiagnosticsScreen";
import { HomeDashboardScreen } from "./screens/HomeDashboardScreen";
import { LiveLocationScreen } from "./screens/LiveLocationScreen";
import { MapFeasibilityScreen } from "./screens/MapFeasibilityScreen";
import { OfflineMapsScreen } from "./screens/OfflineMapsScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";

type ScreenRoute =
  "onboarding" | "home" | "live_map" | "offline_maps" | "diagnostics" | "map_spike";

export function App() {
  const pingResult = KavachCore.ping();
  const [route, setRoute] = useState<ScreenRoute>(() =>
    KavachCore.isOnboardingCompleted() ? "home" : "onboarding"
  );
  const [offlineMapMode, setOfflineMapMode] = useState(false);
  const [snapshot, setSnapshot] = useState<NativeCoreStateSnapshot>(() =>
    KavachCore.getCurrentState()
  );

  const refreshState = useCallback(() => {
    setSnapshot(KavachCore.getCurrentState());
  }, []);

  useEffect(() => {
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
      ) : route === "map_spike" ? (
        <MapFeasibilityScreen snapshot={snapshot} onBack={() => setRoute("home")} />
      ) : (
        <HomeDashboardScreen
          snapshot={snapshot}
          onToggleSharing={handleToggleSharing}
          onOpenLiveMap={() => {
            refreshState();
            setRoute("live_map");
          }}
          onOpenOfflineMaps={() => setRoute("offline_maps")}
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
