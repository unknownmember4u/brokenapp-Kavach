import { classifyHorizontalAccuracy } from "@kavach/shared-types";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";
import KavachCore from "../modules/kavach-core";

export function App() {
  const pingResult = KavachCore.ping();
  const coreStatus = KavachCore.getCoreStatus();
  const sampleQuality = classifyHorizontalAccuracy(12);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <Text style={styles.title}>KAVACH</Text>
      <Text style={styles.subtitle}>Presence Beyond Distance · Phase 0 Foundation</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Native Bridge Ping:</Text>
        <Text testID="kavach-ping-output" style={styles.value}>
          {pingResult.ok ? "PONG" : "UNAVAILABLE"} · {pingResult.pong} v{pingResult.version} (
          {Math.round(pingResult.elapsedRealtimeMs)} ms monotonic)
        </Text>
        <Text style={styles.label}>Native Core Module:</Text>
        <Text style={styles.value}>
          {coreStatus.moduleName} (jsRequired={String(coreStatus.jsEngineRequiredForSafety)})
        </Text>
        <Text style={styles.label}>Sample Accuracy Class:</Text>
        <Text style={styles.value}>{sampleQuality}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f8fafc",
    alignItems: "center",
    justifyContent: "center",
    padding: 24
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#0f172a"
  },
  subtitle: {
    fontSize: 14,
    color: "#475569",
    marginTop: 4,
    marginBottom: 20
  },
  card: {
    width: "100%",
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#cbd5e1"
  },
  label: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 8
  },
  value: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0f172a",
    marginTop: 2
  }
});
