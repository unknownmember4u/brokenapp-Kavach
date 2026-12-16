import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore from "../../modules/kavach-core";
import {
  requestBackgroundLocationPermission,
  requestForegroundLocationPermission,
  requestNotificationPermission,
  requestSmsAndSimPermissions
} from "../permissions/androidPermissions";

interface OnboardingScreenProps {
  onComplete: () => void;
}

export function OnboardingScreen({ onComplete }: OnboardingScreenProps) {
  const [stepMessage, setStepMessage] = useState<string>(
    "Grant permissions step-by-step. KAVACH works offline locally and collects zero hidden audio, camera, or third-party analytics."
  );
  const [consentChecked, setConsentChecked] = useState(false);

  const handleForeground = async () => {
    const res = await requestForegroundLocationPermission();
    setStepMessage(res.guidance);
  };

  const handleBackground = async () => {
    const res = await requestBackgroundLocationPermission();
    setStepMessage(res.guidance);
  };

  const handleNotifications = async () => {
    const res = await requestNotificationPermission();
    setStepMessage(res.guidance);
  };

  const handleSmsPermissions = async () => {
    const res = await requestSmsAndSimPermissions();
    if (res.granted) KavachCore.retryPendingSms();
    setStepMessage(res.guidance);
  };

  const handleFinish = () => {
    if (!consentChecked) {
      setStepMessage("Please confirm explicit location-sharing consent before continuing.");
      return;
    }
    KavachCore.recordOnboardingConsent(true);
    onComplete();
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Welcome to KAVACH</Text>
      <Text style={styles.subtitle}>Presence Beyond Distance · Explicit Consent Setup</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Privacy & Native Core Guarantee</Text>
        <Text style={styles.bodyText}>
          • Tracking is always visible via a persistent notification and can be paused in two taps.
        </Text>
        <Text style={styles.bodyText}>
          • Location, SQLite storage, and recovery run natively in Kotlin without requiring the JS
          engine in the background.
        </Text>
        <Text style={styles.bodyText}>
          • Phase 1 operates offline locally and generates zero network traffic.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Permission Setup</Text>
        <Pressable style={styles.actionButton} onPress={() => void handleForeground()}>
          <Text style={styles.actionButtonText}>1. Grant Foreground Location</Text>
        </Pressable>
        <Pressable style={styles.actionButton} onPress={() => void handleBackground()}>
          <Text style={styles.actionButtonText}>2. Grant Background Location (All the Time)</Text>
        </Pressable>
        <Pressable style={styles.actionButton} onPress={() => void handleNotifications()}>
          <Text style={styles.actionButtonText}>3. Grant Notification Permission</Text>
        </Pressable>
        <Pressable style={styles.actionButton} onPress={() => void handleSmsPermissions()}>
          <Text style={styles.actionButtonText}>4. Enable SMS and SIM Status (Optional)</Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => KavachCore.openExactAlarmSettings()}
        >
          <Text style={styles.secondaryButtonText}>5. Review Exact Alarm Access (Optional)</Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => KavachCore.openBatteryOptimizationSettings()}
        >
          <Text style={styles.secondaryButtonText}>6. Exempt Battery Optimization (Realme UI)</Text>
        </Pressable>
        <Text testID="onboarding-status-message" style={styles.statusText}>
          {stepMessage}
        </Text>
      </View>

      <View style={styles.warningCard}>
        <Text style={styles.warningTitle}>Honest Android Background Limitations</Text>
        <Text style={styles.warningText}>
          Android and OEM skins (including Realme UI App Quick Freeze / Power Saver) do not
          guarantee indefinite background execution. If you force-stop KAVACH, revoke permissions,
          or power off the device, tracking stops until reopened or permitted by the OS.
        </Text>
      </View>

      <Pressable
        testID="consent-checkbox"
        style={styles.consentRow}
        onPress={() => setConsentChecked((prev) => !prev)}
      >
        <Text style={styles.consentText}>
          [{consentChecked ? "x" : " "}] I understand KAVACH&apos;s permissions and OS background
          limitations and explicitly consent to local location tracking.
        </Text>
      </Pressable>

      <Pressable
        testID="complete-onboarding-btn"
        style={[styles.primaryButton, !consentChecked && styles.primaryButtonDisabled]}
        onPress={handleFinish}
      >
        <Text style={styles.primaryButtonText}>Continue to Home Dashboard</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  title: { fontSize: 24, fontWeight: "700", color: "#0f172a" },
  subtitle: { fontSize: 13, color: "#475569" },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 8
  },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  bodyText: { fontSize: 13, color: "#334155", lineHeight: 18 },
  actionButton: {
    backgroundColor: "#0f172a",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8
  },
  actionButtonText: { color: "#ffffff", fontWeight: "600", fontSize: 13 },
  secondaryButton: {
    backgroundColor: "#e2e8f0",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8
  },
  secondaryButtonText: { color: "#0f172a", fontWeight: "600", fontSize: 13 },
  statusText: { fontSize: 12, color: "#1e293b", marginTop: 4 },
  warningCard: {
    backgroundColor: "#fffbeb",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#f59e0b",
    gap: 4
  },
  warningTitle: { fontSize: 13, fontWeight: "700", color: "#92400e" },
  warningText: { fontSize: 12, color: "#78350f", lineHeight: 17 },
  consentRow: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#f1f5f9",
    borderWidth: 1,
    borderColor: "#94a3b8"
  },
  consentText: { fontSize: 13, color: "#0f172a" },
  primaryButton: {
    backgroundColor: "#047857",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center"
  },
  primaryButtonDisabled: { backgroundColor: "#94a3b8" },
  primaryButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 15 }
});
