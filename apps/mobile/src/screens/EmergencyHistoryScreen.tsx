import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore from "../../modules/kavach-core";
import type { NativeEmergencySnapshot } from "./SosScreen";

type KavachCoreHistoryApi = typeof KavachCore & {
  getEmergencyHistory?: (limit?: number) => NativeEmergencySnapshot[];
};

const Core = KavachCore as KavachCoreHistoryApi;

interface EmergencyHistoryScreenProps {
  onOpenEmergency: (id: string) => void;
  onBack: () => void;
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

export function EmergencyHistoryScreen({ onOpenEmergency, onBack }: EmergencyHistoryScreenProps) {
  const [items, setItems] = useState<NativeEmergencySnapshot[]>([]);

  const refresh = useCallback(() => {
    try {
      setItems(Core.getEmergencyHistory?.(50) ?? []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Emergency history</Text>
          <Text style={styles.subtitle}>Local emergency records on this device.</Text>
        </View>
        <Pressable style={styles.smallBtn} onPress={onBack}>
          <Text style={styles.smallBtnText}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.meta}>
          Local emergency history retained at least 90 days after sync; unsynced events are never
          removed.
        </Text>
        <Pressable
          style={styles.secondaryBtn}
          onPress={refresh}
          testID="refresh-emergency-history-btn"
        >
          <Text style={styles.secondaryBtnText}>Refresh</Text>
        </Pressable>
      </View>

      {items.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>No emergency events</Text>
          <Text style={styles.meta}>SOS activations and test drills will appear here.</Text>
        </View>
      ) : (
        items.map((item) => (
          <Pressable
            key={item.id}
            testID={`emergency-history-item-${item.id}`}
            style={[styles.card, item.testMode ? styles.testCard : undefined]}
            onPress={() => onOpenEmergency(item.id)}
          >
            <Text style={styles.cardTitle}>
              {item.testMode ? "TEST " : ""}
              {item.status.toUpperCase()}
            </Text>
            <Text style={styles.meta}>Event: {item.id}</Text>
            <Text style={styles.meta}>Activated: {fmtTime(item.activatedWallMs)}</Text>
            <Text style={styles.meta}>
              Accuracy:{" "}
              {item.accuracyM != null ? `±${Math.round(item.accuracyM)} m` : "unavailable"}
            </Text>
            <Text style={styles.meta}>
              Location:{" "}
              {item.latitude != null && item.longitude != null
                ? `${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`
                : "unavailable"}
            </Text>
            <Text style={styles.linkText}>Open details</Text>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    alignItems: "flex-start"
  },
  title: { fontSize: 24, fontWeight: "700", color: "#0f172a" },
  subtitle: { fontSize: 13, color: "#475569", marginTop: 4 },
  smallBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8
  },
  smallBtnText: { color: "#0f172a", fontWeight: "600", fontSize: 13 },
  card: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 6
  },
  testCard: { borderColor: "#d97706", backgroundColor: "#fffbeb" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  meta: { fontSize: 12, color: "#475569", lineHeight: 17 },
  secondaryBtn: {
    backgroundColor: "#e2e8f0",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 4
  },
  secondaryBtnText: { color: "#0f172a", fontWeight: "700", fontSize: 13 },
  linkText: { color: "#1d4ed8", fontWeight: "700", fontSize: 12, marginTop: 4 }
});
