import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import KavachCore from "../../modules/kavach-core";

export interface NativeSosChannelStatus {
  channel: string;
  recipientLabel: string;
  status: string;
  attempts: number;
  updatedWallMs: number;
  failureReason: string | null;
}

export interface NativeEmergencyTimelineEntry {
  id: string;
  eventType: string;
  status: string;
  createdWallMs: number;
  detailJson: string;
}

export interface NativeEmergencySnapshot {
  id: string;
  eventType: string;
  status: string;
  testMode: boolean;
  activatedWallMs: number;
  cancelDeadlineWallMs: number;
  acknowledgedWallMs: number | null;
  cancelledWallMs: number | null;
  resolvedWallMs: number | null;
  updatedWallMs: number;
  locationRecordId: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  locationWallMs: number | null;
  payloadJson: string;
  channels: NativeSosChannelStatus[];
  timeline: NativeEmergencyTimelineEntry[];
}

export interface NativeSosPreflight {
  locationAvailable: boolean;
  locationIsCurrent: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  locationAgeMs: number | null;
  smsCapable: boolean;
  simReady: boolean;
  internetAvailable: boolean;
  trustedContactAvailable: boolean;
  testRecipientCount: number;
  warnings: string[];
}

export interface NativeSosConfiguration {
  holdDurationMs: number;
}

export interface NativeSosTestRecipient {
  id: string;
  phone: string;
  createdWallMs: number;
}

type KavachCoreSosApi = typeof KavachCore & {
  getSosConfiguration?: () => NativeSosConfiguration;
  setSosHoldDurationMs?: (ms: number) => NativeSosConfiguration;
  getSosPreflight?: () => NativeSosPreflight;
  activateSos?: (testMode: boolean) => NativeEmergencySnapshot;
  getActiveEmergency?: () => NativeEmergencySnapshot | null;
  cancelEmergency?: (id: string) => NativeEmergencySnapshot | null;
  saveSosTestRecipient?: (phone: string) => NativeSosTestRecipient[];
  listSosTestRecipients?: () => NativeSosTestRecipient[];
  removeSosTestRecipient?: (id: string) => NativeSosTestRecipient[];
};

const Core = KavachCore as KavachCoreSosApi;

interface SosScreenProps {
  onOpenEmergency: (id: string) => void;
  onOpenHistory: () => void;
  onBack: () => void;
}

const HOLD_OPTIONS = [1000, 2000, 3000] as const;

function nowMs(): number {
  return Date.now();
}

function clampHold(ms: number): number {
  if (ms <= 1000) return 1000;
  if (ms >= 3000) return 3000;
  return 2000;
}

function fmtAge(ageMs: number | null): string {
  if (ageMs == null) return "unknown age";
  if (ageMs < 1000) return "just now";
  const s = Math.round(ageMs / 1000);
  if (s < 120) return `${s}s ago`;
  return `${Math.round(s / 60)}m ago`;
}

function tryHaptic(kind: "start" | "tick" | "activate" | "cancel"): void {
  try {
    // Optional native haptic bridge if present at runtime; no dependency added.
    const g = globalThis as {
      __KAVACH_HAPTICS__?: {
        notificationAsync?: (type: unknown) => Promise<void>;
        impactAsync?: (style: unknown) => Promise<void>;
      };
    };
    const haptics = g.__KAVACH_HAPTICS__;
    if (!haptics) return;
    if (kind === "activate") {
      void haptics.notificationAsync?.("warning");
      return;
    }
    if (kind === "cancel") {
      void haptics.notificationAsync?.("success");
      return;
    }
    void haptics.impactAsync?.(kind === "start" ? "medium" : "light");
  } catch {
    // no-op
  }
}

export function SosScreen({ onOpenEmergency, onOpenHistory, onBack }: SosScreenProps) {
  const [holdDurationMs, setHoldDurationMs] = useState<number>(2000);
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [preflight, setPreflight] = useState<NativeSosPreflight | null>(null);
  const [activeEmergency, setActiveEmergency] = useState<NativeEmergencySnapshot | null>(null);
  const [testRecipients, setTestRecipients] = useState<NativeSosTestRecipient[]>([]);
  const [testPhone, setTestPhone] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [cancelWindowMsLeft, setCancelWindowMsLeft] = useState<number>(0);

  const holdStartRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const activatedRef = useRef(false);
  const lastTickRef = useRef(0);

  const refresh = useCallback(() => {
    try {
      const config = Core.getSosConfiguration?.();
      if (config?.holdDurationMs) setHoldDurationMs(clampHold(config.holdDurationMs));
    } catch {
      // keep default
    }
    try {
      setPreflight(Core.getSosPreflight?.() ?? null);
    } catch {
      setPreflight(null);
    }
    try {
      setActiveEmergency(Core.getActiveEmergency?.() ?? null);
    } catch {
      setActiveEmergency(null);
    }
    try {
      setTestRecipients(Core.listSosTestRecipients?.() ?? []);
    } catch {
      setTestRecipients([]);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!activeEmergency || activeEmergency.status !== "active") {
      setCancelWindowMsLeft(0);
      return;
    }
    const update = () => {
      const left = Math.max(0, activeEmergency.cancelDeadlineWallMs - nowMs());
      setCancelWindowMsLeft(left);
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [activeEmergency]);

  const stopHold = useCallback((resetProgress: boolean) => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    holdStartRef.current = null;
    setHolding(false);
    if (resetProgress) setProgress(0);
  }, []);

  const activate = useCallback(
    (testMode: boolean) => {
      if (!testMode && activatedRef.current) return;
      activatedRef.current = true;
      tryHaptic("activate");
      try {
        const snapshot = Core.activateSos?.(testMode);
        if (snapshot) {
          setActiveEmergency(snapshot);
          setMessage(
            testMode
              ? "TEST SOS recorded locally. No emergency services were contacted."
              : "SOS activated locally. Use manual actions on the emergency screen if you need to call."
          );
          onOpenEmergency(snapshot.id);
        } else {
          setMessage("SOS native bridge unavailable. No emergency action was taken.");
        }
      } catch (e) {
        setMessage(`SOS activation failed: ${String(e)}`);
      } finally {
        setProgress(100);
        stopHold(false);
        setTimeout(() => {
          activatedRef.current = false;
          setProgress(0);
        }, 400);
      }
    },
    [onOpenEmergency, stopHold]
  );

  const tick = useCallback(() => {
    const start = holdStartRef.current;
    if (start == null) return;
    const elapsed = nowMs() - start;
    const pct = Math.min(100, (elapsed / holdDurationMs) * 100);
    setProgress(pct);
    if (pct - lastTickRef.current >= 20) {
      lastTickRef.current = pct;
      tryHaptic("tick");
    }
    if (elapsed >= holdDurationMs) {
      activate(false);
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [activate, holdDurationMs]);

  const onPressIn = useCallback(() => {
    if (activeEmergency?.status === "active") {
      setMessage("An SOS is already active. Cancel or resolve it before starting another.");
      return;
    }
    activatedRef.current = false;
    lastTickRef.current = 0;
    holdStartRef.current = nowMs();
    setHolding(true);
    setProgress(0);
    tryHaptic("start");
    try {
      void AccessibilityInfo.announceForAccessibility?.("SOS hold started");
    } catch {
      // no-op
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [activeEmergency, tick]);

  const onPressOut = useCallback(() => {
    if (holdStartRef.current == null) return;
    const elapsed = nowMs() - holdStartRef.current;
    if (elapsed < holdDurationMs) {
      setMessage(`Hold for ${Math.round(holdDurationMs / 1000)} seconds to activate SOS.`);
      stopHold(true);
    }
  }, [holdDurationMs, stopHold]);

  useEffect(() => () => stopHold(true), [stopHold]);

  const handleHoldDurationChange = useCallback((ms: number) => {
    const clamped = clampHold(ms);
    setHoldDurationMs(clamped);
    try {
      Core.setSosHoldDurationMs?.(clamped);
    } catch {
      // local state still updated
    }
  }, []);

  const handleCancel = useCallback(() => {
    if (!activeEmergency) return;
    if (cancelWindowMsLeft <= 0) {
      setMessage("Cancellation window closed; contact primary user to resolve.");
      return;
    }
    try {
      const next = Core.cancelEmergency?.(activeEmergency.id);
      if (next) {
        setActiveEmergency(next);
        setMessage("SOS cancelled locally. No emergency services were contacted by this app.");
        tryHaptic("cancel");
        refresh();
      } else {
        setMessage("Unable to cancel SOS. It may already be closed.");
      }
    } catch (e) {
      setMessage(`Cancel failed: ${String(e)}`);
    }
  }, [activeEmergency, cancelWindowMsLeft, refresh]);

  const handleAddTestRecipient = useCallback(() => {
    const phone = testPhone.trim();
    if (!phone) return;
    try {
      const list = Core.saveSosTestRecipient?.(phone) ?? testRecipients;
      setTestRecipients(list);
      setTestPhone("");
      setMessage("Test recipient saved locally. Test SOS will target test recipients only.");
      refresh();
    } catch (e) {
      setMessage(`Could not save test recipient: ${String(e)}`);
    }
  }, [refresh, testPhone, testRecipients]);

  const handleRemoveTestRecipient = useCallback(
    (id: string) => {
      try {
        const list = Core.removeSosTestRecipient?.(id) ?? testRecipients.filter((r) => r.id !== id);
        setTestRecipients(list);
        refresh();
      } catch (e) {
        setMessage(`Could not remove test recipient: ${String(e)}`);
      }
    },
    [refresh, testRecipients]
  );

  const preflightRows = useMemo(() => {
    if (!preflight) return ["Preflight unavailable. Native SOS bridge not ready."];
    const locLabel = !preflight.locationAvailable
      ? "Location: unavailable"
      : `Location: ${preflight.locationIsCurrent ? "current" : "last known"} (${preflight.latitude?.toFixed(5) ?? "?"}, ${preflight.longitude?.toFixed(5) ?? "?"}) ±${preflight.accuracyM != null ? Math.round(preflight.accuracyM) : "?"}m, ${fmtAge(preflight.locationAgeMs)}`;
    return [
      locLabel,
      `SMS/SIM: ${preflight.smsCapable ? (preflight.simReady ? "SMS capable, SIM ready" : "SMS capable, SIM not ready") : "SMS unavailable"}`,
      `Internet: ${preflight.internetAvailable ? "available" : "unavailable (offline path may be used)"}`,
      `Trusted contact: ${preflight.trustedContactAvailable ? "configured" : "not configured"}`,
      `Test recipients: ${preflight.testRecipientCount}`
    ];
  }, [preflight]);

  const activeIsTest = activeEmergency?.testMode === true;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>SOS</Text>
          <Text style={styles.subtitle}>
            Hold to activate. Manual calls happen only when you tap them.
          </Text>
        </View>
        <Pressable style={styles.smallBtn} onPress={onBack}>
          <Text style={styles.smallBtnText}>Back</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Hold duration</Text>
        <View style={styles.segmentRow}>
          {HOLD_OPTIONS.map((ms) => {
            const selected = holdDurationMs === ms;
            return (
              <Pressable
                key={ms}
                testID={`sos-hold-${ms}`}
                accessibilityRole="button"
                accessibilityLabel={`Set SOS hold duration to ${ms / 1000} seconds`}
                style={[styles.segment, selected && styles.segmentSelected]}
                onPress={() => handleHoldDurationChange(ms)}
              >
                <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>
                  {ms / 1000}s
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Real SOS</Text>
        <Text style={styles.meta}>
          Activates local emergency recording. This does NOT auto-dial emergency services.
        </Text>
        <Pressable
          testID="sos-hold-button"
          accessibilityRole="button"
          accessibilityLabel={`Activate SOS, hold for ${Math.round(holdDurationMs / 1000)} seconds`}
          accessibilityHint="Press and hold until the progress reaches 100 percent"
          style={[styles.sosButton, holding && styles.sosButtonHolding]}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
        >
          <Text style={styles.sosButtonText}>{holding ? "HOLDING..." : "HOLD FOR SOS"}</Text>
          <Text style={styles.sosButtonSub}>{Math.round(progress)}%</Text>
        </Pressable>
        <View style={styles.progressTrack} testID="sos-progress-track">
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
      </View>

      <View style={[styles.card, styles.testCard]}>
        <Text style={styles.cardTitle}>TEST SOS — DRILL ONLY</Text>
        <Text style={styles.testWarning}>
          WILL NOT CALL EMERGENCY SERVICES. Test actions use test recipients only.
        </Text>
        <Text style={styles.meta}>
          Test recipient count: {testRecipients.length}. Add at least one test recipient before
          running a drill.
        </Text>
        <View style={styles.inputRow}>
          <Pressable
            testID="test-recipient-add"
            style={styles.secondaryBtn}
            accessibilityRole="button"
            accessibilityLabel="Add test recipient phone number"
            onPress={handleAddTestRecipient}
          >
            <Text style={styles.secondaryBtnText}>Save test recipient</Text>
          </Pressable>
        </View>
        <TextInput
          testID="test-recipient-input"
          accessibilityLabel="Test recipient phone number field"
          style={styles.textInput}
          value={testPhone}
          onChangeText={setTestPhone}
          placeholder="+15550001111"
          keyboardType="phone-pad"
        />
        <View style={styles.inputRow}>
          <Pressable
            style={styles.tinyBtn}
            onPress={() => setTestPhone("+15550001111")}
            testID="test-recipient-sample"
          >
            <Text style={styles.tinyBtnText}>Set sample</Text>
          </Pressable>
          <Pressable style={styles.tinyBtn} onPress={() => setTestPhone("")}>
            <Text style={styles.tinyBtnText}>Clear</Text>
          </Pressable>
        </View>
        {testRecipients.map((r) => (
          <View key={r.id} style={styles.recipientRow}>
            <Text style={styles.meta}>{r.phone}</Text>
            <Pressable
              testID={`remove-test-recipient-${r.id}`}
              onPress={() => handleRemoveTestRecipient(r.id)}
            >
              <Text style={styles.removeText}>Remove</Text>
            </Pressable>
          </View>
        ))}
        <Pressable
          testID="test-sos-button"
          accessibilityRole="button"
          accessibilityLabel="Activate test SOS. Drill only. Will not call emergency services."
          style={[styles.testSosButton, testRecipients.length === 0 && styles.disabledBtn]}
          disabled={testRecipients.length === 0}
          onPress={() => activate(true)}
        >
          <Text style={styles.testSosButtonText}>TEST SOS — DRILL ONLY</Text>
        </Pressable>
      </View>

      {activeEmergency ? (
        <View style={[styles.card, activeIsTest ? styles.testCard : styles.activeCard]}>
          <Text style={styles.cardTitle}>{activeIsTest ? "Active TEST SOS" : "Active SOS"}</Text>
          <Text style={styles.meta}>
            Status: {activeEmergency.status} · Event: {activeEmergency.id}
          </Text>
          <Text style={styles.meta}>
            Cancel window:{" "}
            {cancelWindowMsLeft > 0 ? `${Math.ceil(cancelWindowMsLeft / 1000)}s left` : "closed"}
          </Text>
          {cancelWindowMsLeft > 0 ? (
            <Pressable
              testID="cancel-sos-button"
              accessibilityRole="button"
              accessibilityLabel="Cancel SOS"
              style={styles.cancelBtn}
              onPress={handleCancel}
            >
              <Text style={styles.cancelBtnText}>
                Cancel SOS ({Math.ceil(cancelWindowMsLeft / 1000)}s)
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.warningText}>
              Cancellation window closed; contact primary user to resolve.
            </Text>
          )}
          <Pressable
            style={styles.secondaryBtn}
            onPress={() => onOpenEmergency(activeEmergency.id)}
            testID="open-active-emergency-btn"
          >
            <Text style={styles.secondaryBtnText}>Open emergency details</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Preflight</Text>
        {preflightRows.map((row) => (
          <Text key={row} style={styles.meta}>
            {row}
          </Text>
        ))}
        {preflight?.warnings?.length ? (
          <View style={styles.warningBox}>
            {preflight.warnings.map((w) => (
              <Text key={w} style={styles.warningText}>
                Warning: {w}
              </Text>
            ))}
          </View>
        ) : null}
        <Pressable style={styles.secondaryBtn} onPress={refresh} testID="refresh-sos-preflight">
          <Text style={styles.secondaryBtnText}>Refresh preflight</Text>
        </Pressable>
      </View>

      <Pressable style={styles.navBtn} onPress={onOpenHistory} testID="open-emergency-history-btn">
        <Text style={styles.navBtnText}>Emergency history</Text>
      </Pressable>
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
  meta: { fontSize: 12, color: "#475569", lineHeight: 17 },
  message: {
    fontSize: 13,
    color: "#0f172a",
    backgroundColor: "#e0f2fe",
    padding: 10,
    borderRadius: 8
  },
  segmentRow: { flexDirection: "row", gap: 8 },
  segment: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#e2e8f0",
    alignItems: "center"
  },
  segmentSelected: { backgroundColor: "#0f172a" },
  segmentText: { color: "#0f172a", fontWeight: "700" },
  segmentTextSelected: { color: "#fff" },
  sosButton: {
    backgroundColor: "#b91c1c",
    paddingVertical: 24,
    borderRadius: 14,
    alignItems: "center"
  },
  sosButtonHolding: { backgroundColor: "#7f1d1d" },
  sosButtonText: { color: "#fff", fontWeight: "800", fontSize: 20 },
  sosButtonSub: { color: "#fecaca", marginTop: 6, fontWeight: "700" },
  progressTrack: { height: 10, backgroundColor: "#e2e8f0", borderRadius: 999, overflow: "hidden" },
  progressFill: { height: 10, backgroundColor: "#dc2626" },
  testWarning: { color: "#92400e", fontWeight: "700", fontSize: 12 },
  testSosButton: {
    backgroundColor: "#d97706",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center"
  },
  testSosButtonText: { color: "#fff", fontWeight: "800", fontSize: 14 },
  disabledBtn: { opacity: 0.45 },
  cancelBtn: {
    backgroundColor: "#fff",
    borderWidth: 2,
    borderColor: "#dc2626",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center"
  },
  cancelBtnText: { color: "#dc2626", fontWeight: "800" },
  warningBox: { gap: 4 },
  warningText: { fontSize: 12, color: "#92400e" },
  secondaryBtn: {
    backgroundColor: "#e2e8f0",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center"
  },
  secondaryBtnText: { color: "#0f172a", fontWeight: "700", fontSize: 13 },
  navBtn: {
    backgroundColor: "#0f172a",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center"
  },
  navBtnText: { color: "#fff", fontWeight: "700" },
  inputRow: { flexDirection: "row", gap: 8 },
  textInput: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#f8fafc",
    color: "#0f172a"
  },
  tinyBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8
  },
  tinyBtnText: { color: "#0f172a", fontSize: 12, fontWeight: "600" },
  recipientRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  removeText: { color: "#b91c1c", fontWeight: "600", fontSize: 12 }
});
