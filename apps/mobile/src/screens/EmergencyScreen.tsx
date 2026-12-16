import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore from "../../modules/kavach-core";
import type { NativeEmergencySnapshot } from "./SosScreen";

type KavachCoreEmergencyApi = typeof KavachCore & {
  getActiveEmergency?: () => NativeEmergencySnapshot | null;
  getEmergencyHistory?: (limit?: number) => NativeEmergencySnapshot[];
  cancelEmergency?: (id: string) => NativeEmergencySnapshot | null;
  resolveEmergency?: (id: string) => NativeEmergencySnapshot | null;
  acknowledgeEmergency?: (id: string) => NativeEmergencySnapshot | null;
  openTrustedContactDialer?: () => boolean;
  open112Dialer?: () => boolean;
};

const Core = KavachCore as KavachCoreEmergencyApi;

interface EmergencyScreenProps {
  emergencyId: string | null;
  contactMode?: boolean;
  onBack: () => void;
}

function fmtTime(ms: number | null | undefined): string {
  if (!ms) return "n/a";
  return new Date(ms).toLocaleString();
}

function statusLabel(snapshot: NativeEmergencySnapshot): string {
  const base = snapshot.status.toUpperCase();
  return snapshot.testMode ? `${base} (TEST DRILL)` : base;
}

function loadSnapshot(emergencyId: string | null): NativeEmergencySnapshot | null {
  if (emergencyId) {
    const history = Core.getEmergencyHistory?.(200) ?? [];
    const found = history.find((item) => item.id === emergencyId);
    if (found) return found;
  }
  return Core.getActiveEmergency?.() ?? null;
}

export function EmergencyScreen({ emergencyId, contactMode, onBack }: EmergencyScreenProps) {
  const [snapshot, setSnapshot] = useState<NativeEmergencySnapshot | null>(() =>
    loadSnapshot(emergencyId)
  );
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setSnapshot(loadSnapshot(emergencyId));
  }, [emergencyId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const isActive = snapshot?.status === "active";
  const isTest = snapshot?.testMode === true;

  const runAction = (label: string, fn: () => NativeEmergencySnapshot | null | undefined) => {
    try {
      const next = fn();
      if (next) {
        setSnapshot(next);
        setMessage(`${label} updated.`);
      } else {
        setMessage(`${label} unavailable. Native bridge may be missing or event not found.`);
      }
    } catch (e) {
      setMessage(`${label} failed: ${String(e)}`);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Emergency</Text>
          <Text style={styles.subtitle}>Manual call actions only. No auto-dial.</Text>
        </View>
        <Pressable style={styles.smallBtn} onPress={onBack}>
          <Text style={styles.smallBtnText}>Back</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      {!snapshot ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>No emergency selected</Text>
          <Text style={styles.meta}>Activate SOS or open an item from emergency history.</Text>
        </View>
      ) : (
        <>
          <View
            style={[
              styles.card,
              isTest ? styles.testCard : isActive ? styles.activeCard : styles.card
            ]}
          >
            <Text style={styles.cardTitle}>{statusLabel(snapshot)}</Text>
            <Text style={styles.meta}>Event ID: {snapshot.id}</Text>
            <Text style={styles.meta}>Type: {snapshot.eventType}</Text>
            <Text style={styles.meta}>Activated: {fmtTime(snapshot.activatedWallMs)}</Text>
            <Text style={styles.meta}>
              Cancel deadline: {fmtTime(snapshot.cancelDeadlineWallMs)}
            </Text>
            <Text style={styles.meta}>Acknowledged: {fmtTime(snapshot.acknowledgedWallMs)}</Text>
            <Text style={styles.meta}>Cancelled: {fmtTime(snapshot.cancelledWallMs)}</Text>
            <Text style={styles.meta}>Resolved: {fmtTime(snapshot.resolvedWallMs)}</Text>
            {isTest ? (
              <Text style={styles.testWarning}>
                TEST DRILL — no emergency services were contacted by this flow.
              </Text>
            ) : null}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Location (current or last known)</Text>
            {snapshot.latitude != null && snapshot.longitude != null ? (
              <>
                <Text style={styles.value}>
                  {snapshot.latitude.toFixed(6)}, {snapshot.longitude.toFixed(6)}
                </Text>
                <Text style={styles.meta}>
                  Accuracy:{" "}
                  {snapshot.accuracyM != null ? `±${Math.round(snapshot.accuracyM)} m` : "unknown"}
                </Text>
                <Text style={styles.meta}>Location time: {fmtTime(snapshot.locationWallMs)}</Text>
                <Text style={styles.meta}>
                  Location record: {snapshot.locationRecordId ?? "none"}
                </Text>
              </>
            ) : (
              <Text style={styles.meta}>
                Location unavailable. Native layer stored no fix for this event.
              </Text>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Channel timeline</Text>
            {snapshot.channels?.length ? (
              snapshot.channels.map((ch, idx) => (
                <View key={`${ch.channel}-${idx}`} style={styles.timelineItem}>
                  <Text style={styles.timelineTitle}>
                    {ch.channel} → {ch.recipientLabel}
                  </Text>
                  <Text style={styles.meta}>
                    Status: {ch.status} · Attempts: {ch.attempts}
                  </Text>
                  <Text style={styles.meta}>Updated: {fmtTime(ch.updatedWallMs)}</Text>
                  {ch.failureReason ? (
                    <Text style={styles.warningText}>Reason: {ch.failureReason}</Text>
                  ) : null}
                </View>
              ))
            ) : (
              <Text style={styles.meta}>No channel status reported yet.</Text>
            )}
            {snapshot.timeline?.length ? (
              <View style={styles.timelineBlock}>
                <Text style={styles.subheading}>Event timeline</Text>
                {snapshot.timeline.map((t) => (
                  <View key={t.id} style={styles.timelineItem}>
                    <Text style={styles.timelineTitle}>{t.eventType}</Text>
                    <Text style={styles.meta}>
                      {t.status} · {fmtTime(t.createdWallMs)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Manual actions</Text>
            <Text style={styles.meta}>
              These open the dialer only when you explicitly tap them.
            </Text>
            <Pressable
              testID="call-trusted-contact-btn"
              style={styles.secondaryBtn}
              onPress={() => {
                const ok = Core.openTrustedContactDialer?.();
                setMessage(
                  ok
                    ? "Trusted contact dialer opened. This app cannot confirm the call was placed."
                    : "Trusted contact dialer unavailable."
                );
              }}
            >
              <Text style={styles.secondaryBtnText}>Call trusted contact (manual dialer)</Text>
            </Pressable>
            <Pressable
              testID="call-112-btn"
              style={styles.dangerBtn}
              onPress={() => {
                const ok = Core.open112Dialer?.();
                setMessage(
                  ok
                    ? "112 dialer opened. This app cannot confirm the call was placed."
                    : "112 dialer unavailable."
                );
              }}
            >
              <Text style={styles.dangerBtnText}>Call 112 (manual dialer only)</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Event controls</Text>
            {isActive ? (
              <Pressable
                testID="emergency-cancel-btn"
                style={styles.secondaryBtn}
                onPress={() => runAction("Cancel", () => Core.cancelEmergency?.(snapshot.id))}
              >
                <Text style={styles.secondaryBtnText}>Cancel emergency</Text>
              </Pressable>
            ) : null}
            {isActive ? (
              <Pressable
                testID="emergency-resolve-btn"
                style={styles.secondaryBtn}
                onPress={() => runAction("Resolve", () => Core.resolveEmergency?.(snapshot.id))}
              >
                <Text style={styles.secondaryBtnText}>Resolve emergency</Text>
              </Pressable>
            ) : null}
            {contactMode && isActive ? (
              <Pressable
                testID="emergency-ack-btn"
                style={styles.secondaryBtn}
                onPress={() =>
                  runAction("Acknowledge", () => Core.acknowledgeEmergency?.(snapshot.id))
                }
              >
                <Text style={styles.secondaryBtnText}>Acknowledge (trusted contact)</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.smallAction} onPress={refresh} testID="refresh-emergency-btn">
              <Text style={styles.smallActionText}>Refresh</Text>
            </Pressable>
          </View>
        </>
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
    gap: 8
  },
  activeCard: { borderColor: "#dc2626", backgroundColor: "#fef2f2" },
  testCard: { borderColor: "#d97706", backgroundColor: "#fffbeb" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  subheading: { fontSize: 13, fontWeight: "700", color: "#0f172a", marginTop: 4 },
  meta: { fontSize: 12, color: "#475569", lineHeight: 17 },
  value: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
  message: {
    fontSize: 13,
    color: "#0f172a",
    backgroundColor: "#e0f2fe",
    padding: 10,
    borderRadius: 8
  },
  warningText: { fontSize: 12, color: "#92400e" },
  testWarning: { fontSize: 12, color: "#92400e", fontWeight: "700" },
  timelineBlock: { gap: 6, marginTop: 4 },
  timelineItem: { paddingVertical: 4, borderTopWidth: 1, borderTopColor: "#e2e8f0" },
  timelineTitle: { fontSize: 12, fontWeight: "700", color: "#0f172a" },
  secondaryBtn: {
    backgroundColor: "#e2e8f0",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center"
  },
  secondaryBtnText: { color: "#0f172a", fontWeight: "700", fontSize: 13 },
  dangerBtn: {
    backgroundColor: "#7f1d1d",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center"
  },
  dangerBtnText: { color: "#fff", fontWeight: "800", fontSize: 13 },
  smallAction: { alignSelf: "flex-start", paddingVertical: 6 },
  smallActionText: { color: "#334155", fontWeight: "600" }
});
