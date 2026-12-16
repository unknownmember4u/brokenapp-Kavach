import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore, {
  type NativeCoreStateSnapshot,
  type NativeDataIntegrityReport,
  type NativeLocalMetricsSummary,
  type StorageBenchmarkReport
} from "../../modules/kavach-core";

interface DiagnosticsScreenProps {
  snapshot: NativeCoreStateSnapshot;
  onRefresh: () => void;
  onBack: () => void;
}

function formatConnectivityLabel(connectivityState: string): string {
  switch (connectivityState) {
    case "online_wifi":
      return "Online (Wi-Fi)";
    case "online_cellular":
      return "Online (Cellular)";
    case "online_backend_unreachable":
      return "Online (Backend Unreachable)";
    case "captive_portal":
      return "Captive Portal Login Required";
    case "offline":
      return "Offline";
    default:
      return "Unknown";
  }
}

export function DiagnosticsScreen({ snapshot, onRefresh, onBack }: DiagnosticsScreenProps) {
  const [benchReport, setBenchReport] = useState<StorageBenchmarkReport | null>(null);
  const [integrityReport, setIntegrityReport] = useState<NativeDataIntegrityReport | null>(null);
  const [metricsSummary, setMetricsSummary] = useState<NativeLocalMetricsSummary>(() =>
    KavachCore.getLocalMetricsSummary()
  );
  const { health } = snapshot;

  const handleBenchmark = () => {
    const result = KavachCore.runStorageBenchmark(1000);
    setBenchReport(result);
  };

  const handleIntegrityCheck = () => {
    setIntegrityReport(KavachCore.runDataIntegrityCheck());
    setMetricsSummary(KavachCore.getLocalMetricsSummary());
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Native Core Diagnostics</Text>
        <Pressable style={styles.smallBtn} onPress={onBack}>
          <Text style={styles.smallBtnText}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Device Health & Permissions</Text>
        <Text style={styles.line}>
          Battery: {health.batteryLevel}% ({health.isCharging ? "Charging" : "On Battery"})
        </Text>
        <Text style={styles.line}>GPS Hardware: {health.gpsState}</Text>
        <Text style={styles.line}>
          Fine Location: {health.fineLocationGranted ? "Granted" : "Denied"} · Coarse:{" "}
          {health.coarseLocationGranted ? "Granted" : "Denied"}
        </Text>
        <Text style={styles.line}>
          Background Location: {health.backgroundLocationGranted ? "Granted" : "Denied"}
        </Text>
        <Text style={styles.line}>
          Notifications: {health.notificationsGranted ? "Granted" : "Denied"} · SMS:{" "}
          {health.smsGranted ? "Granted" : "Not Granted"}
        </Text>
        <Text style={styles.line}>
          Battery Optimization Exempt: {health.batteryOptimizationIgnored ? "Yes" : "No (OEM risk)"}
        </Text>
        <Text style={styles.line}>
          Connectivity: {formatConnectivityLabel(health.connectivityState)} (
          {health.connectivityState})
        </Text>
        <Text style={styles.line}>
          Service Running: {String(health.serviceRunning)} · Heartbeat:{" "}
          {health.serviceHeartbeatElapsedMs ?? "none"}
        </Text>
        <Text style={styles.line}>
          Last Fix (wall ms): {health.lastFixWallMs ?? "none"} · Last Successful Sync:{" "}
          {health.lastSyncWallMs
            ? new Date(health.lastSyncWallMs).toLocaleTimeString()
            : "never synced"}
        </Text>
        <Text style={styles.warningText}>
          Warnings: {health.warnings.length > 0 ? health.warnings.join(", ") : "None"}
        </Text>

        <View style={styles.buttonRow}>
          <Pressable style={styles.actionBtn} onPress={onRefresh}>
            <Text style={styles.actionBtnText}>Refresh State</Text>
          </Pressable>
          <Pressable style={styles.actionBtn} onPress={() => KavachCore.openAppSettings()}>
            <Text style={styles.actionBtnText}>App Settings</Text>
          </Pressable>
          <Pressable
            style={styles.actionBtn}
            onPress={() => KavachCore.openBatteryOptimizationSettings()}
          >
            <Text style={styles.actionBtnText}>Battery Settings</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>SQLite AES-GCM Storage Benchmark (ADR-0005 / P-16)</Text>
        <Pressable
          testID="run-storage-benchmark-btn"
          style={styles.actionBtn}
          onPress={handleBenchmark}
        >
          <Text style={styles.actionBtnText}>Run 1,000-Insert Benchmark</Text>
        </Pressable>
        {benchReport ? (
          <View style={styles.benchBox}>
            <Text style={styles.line}>
              Plain WAL: p50={benchReport.plainWal.p50Ms}ms, p95={benchReport.plainWal.p95Ms}ms
            </Text>
            <Text style={styles.line}>
              Keystore AES-GCM WAL: p50={benchReport.keystoreAesGcmWal.p50Ms}ms, p95=
              {benchReport.keystoreAesGcmWal.p95Ms}ms (P-16 target ≤ {benchReport.p16TargetP95Ms}ms)
            </Text>
            <Text style={styles.line}>Decision: {benchReport.selectedStrategy}</Text>
          </View>
        ) : (
          <Text style={styles.line}>
            Tap above on the real device to record P-16 insert timings.
          </Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>SQLite Integrity & Privacy-Preserving Local Metrics</Text>
        <Pressable
          testID="run-integrity-check-btn"
          style={styles.actionBtn}
          onPress={handleIntegrityCheck}
        >
          <Text style={styles.actionBtnText}>Run SQLite Integrity Check</Text>
        </Pressable>
        {integrityReport ? (
          <Text style={styles.line}>
            Integrity:{" "}
            {integrityReport.healthy
              ? "Healthy (quick_check ok)"
              : `Recovered (${integrityReport.issues.join(", ")})`}{" "}
            · Preserved emergency records: {integrityReport.preservedEmergencyCount}
          </Text>
        ) : null}
        <Text style={styles.line}>
          Location Accepted: {metricsSummary.counters["location.accepted"] ?? 0} · Rejected:{" "}
          {metricsSummary.counters["location.rejected"] ?? 0}
        </Text>
        <Text style={styles.line}>
          Sync Success: {metricsSummary.counters["sync.success"] ?? 0} · Failures:{" "}
          {metricsSummary.counters["sync.failures"] ?? 0} · Duplicates:{" "}
          {metricsSummary.counters["sync.duplicate_events"] ?? 0}
        </Text>
        <Text style={styles.line}>
          SMS Sent: {metricsSummary.counters["sms.sent"] ?? 0} · Failed:{" "}
          {metricsSummary.counters["sms.failed"] ?? 0} · False Delays:{" "}
          {metricsSummary.counters["journey.false_delays"] ?? 0} · Recoveries:{" "}
          {metricsSummary.counters["service.recovery_attempts"] ?? 0}
        </Text>
        <Text style={styles.line}>
          Latest Accuracy (m):{" "}
          {metricsSummary.latestSamples["location.accuracy_m"] != null
            ? Math.round(metricsSummary.latestSamples["location.accuracy_m"])
            : "n/a"}{" "}
          · Freshness (ms):{" "}
          {metricsSummary.latestSamples["location.freshness_ms"] != null
            ? Math.round(metricsSummary.latestSamples["location.freshness_ms"])
            : "n/a"}{" "}
          · ETA Error (s):{" "}
          {metricsSummary.latestSamples["eta.error_s"] != null
            ? Math.round(metricsSummary.latestSamples["eta.error_s"])
            : "n/a"}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Recent Native Recovery Events</Text>
        {snapshot.recentRecoveryEvents.length === 0 ? (
          <Text style={styles.line}>
            No boot, update, or watchdog recovery events recorded yet.
          </Text>
        ) : (
          snapshot.recentRecoveryEvents.map((ev) => (
            <Text key={ev.id} style={styles.line}>
              [{ev.triggerSource}] {ev.outcome} — {ev.detail}
            </Text>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Background Limitation Notice</Text>
        <Text style={styles.line}>
          Android does not guarantee continuous background execution after user force-stop,
          permission revocation, or aggressive OEM battery freezes (such as Realme UI App Quick
          Freeze). KAVACH surfaces these limitations honestly rather than masking stopped services.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 20, fontWeight: "700", color: "#0f172a" },
  smallBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8
  },
  smallBtnText: { color: "#0f172a", fontWeight: "600", fontSize: 13 },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 6
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  line: { fontSize: 12, color: "#334155", lineHeight: 17 },
  warningText: { fontSize: 12, color: "#92400e", fontWeight: "600" },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  actionBtn: {
    backgroundColor: "#0f172a",
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 8
  },
  actionBtnText: { color: "#ffffff", fontWeight: "600", fontSize: 12 },
  benchBox: { gap: 3, marginTop: 4 }
});
