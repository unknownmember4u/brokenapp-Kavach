import type {
  DeviceHealthSnapshot,
  HeartbeatStatusSnapshot,
  JourneySummary,
  PresenceSnapshot,
  TrustedContactSummary
} from "@kavach/shared-types";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DashboardApiError,
  formatLocationSummary,
  KavachDashboardClient,
  parsePairingInput,
  type DashboardEmergencyEvent,
  type DashboardNotification,
  type DashboardSession,
  type LatestLocationView
} from "./apiClient.js";
import { describeLocationFreshness } from "./locationStatus.js";
import type { DashboardMapTheme } from "./MapPanel.js";

const LazyMapPanel = lazy(() => import("./MapPanel.js"));

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

function decodeVapidKey(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function App() {
  const client = useMemo(() => new KavachDashboardClient(), []);
  const [session, setSession] = useState<DashboardSession | null>(null);
  const [phoneNumber, setPhoneNumber] = useState("+91");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [contacts, setContacts] = useState<TrustedContactSummary[]>([]);
  const [invitationId, setInvitationId] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [pairingMessage, setPairingMessage] = useState<string | null>(null);

  const [latestLocation, setLatestLocation] = useState<LatestLocationView | null>(null);
  const [latestJourney, setLatestJourney] = useState<JourneySummary | null>(null);
  const [notificationHistory, setNotificationHistory] = useState<DashboardNotification[]>([]);
  const [notificationActionMessage, setNotificationActionMessage] = useState<string | null>(null);
  const [emergencyEvents, setEmergencyEvents] = useState<DashboardEmergencyEvent[]>([]);
  const [emergencyActionMessage, setEmergencyActionMessage] = useState<string | null>(null);
  const [latestHealth, setLatestHealth] = useState<DeviceHealthSnapshot | null>(null);
  const [heartbeatStatus, setHeartbeatStatus] = useState<HeartbeatStatusSnapshot | null>(null);
  const [presence, setPresence] = useState<PresenceSnapshot | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [streamActive, setStreamActive] = useState(false);
  const [streamStatus, setStreamStatus] = useState<"disconnected" | "connected" | "reconnecting">(
    "disconnected"
  );
  const [showMap, setShowMap] = useState(false);
  const [mapTheme, setMapTheme] = useState<DashboardMapTheme>("day");

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const lastEventIdRef = useRef<string | null>(null);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
  }, []);

  const refreshContactsAndLocation = useCallback(async () => {
    try {
      const list = await client.listContacts();
      setContacts(list);
      const active = list.find((c) => c.status === "active");
      if (active) {
        try {
          const loc = await client.getLatestLocation(active.primaryUserId);
          setLatestLocation(loc);
          setLocationError(null);
        } catch (err) {
          if (err instanceof DashboardApiError && err.status === 404) {
            setLatestLocation(null);
            setLocationError("No location recorded yet within retention window");
          } else if (err instanceof Error) {
            setLocationError(err.message);
          }
        }
        try {
          const journey = await client.getActiveJourney(active.primaryUserId);
          setLatestJourney(journey);
        } catch {
          setLatestJourney(null);
        }
        try {
          setNotificationHistory(await client.getNotificationHistory(active.primaryUserId));
        } catch {
          setNotificationHistory([]);
        }
        try {
          setEmergencyEvents(await client.listEmergencies(active.primaryUserId));
        } catch {
          setEmergencyEvents([]);
        }
        try {
          setHeartbeatStatus(await client.getHeartbeatStatus(active.primaryUserId));
        } catch {
          setHeartbeatStatus(null);
        }
      } else {
        setLatestLocation(null);
        setLatestJourney(null);
        setNotificationHistory([]);
        setEmergencyEvents([]);
        setHeartbeatStatus(null);
      }
    } catch (err) {
      if (err instanceof DashboardApiError && err.status === 401) {
        setSession(null);
      }
    }
  }, [client]);

  useEffect(() => {
    if (!session) return;
    void refreshContactsAndLocation();
  }, [session, refreshContactsAndLocation]);

  useEffect(() => {
    if (!session || !streamActive) {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setStreamStatus("disconnected");
      return;
    }

    const activeContact = contacts.find((c) => c.status === "active");
    if (!activeContact) return;

    const controller = new AbortController();
    streamAbortRef.current = controller;

    void (async () => {
      let attempt = 0;
      while (!controller.signal.aborted) {
        try {
          const current = client.getSession();
          if (!current) return;
          const headers: Record<string, string> = {
            Authorization: `Bearer ${current.accessToken}`
          };
          if (lastEventIdRef.current) {
            headers["Last-Event-ID"] = lastEventIdRef.current;
          }

          const response = await fetch(
            `/api/v1/stream?subjectUserId=${encodeURIComponent(activeContact.primaryUserId)}`,
            {
              headers,
              cache: "no-store",
              signal: controller.signal
            }
          );
          if (response.status === 401 || response.status === 403) {
            setStreamActive(false);
            setStreamStatus("disconnected");
            return;
          }
          if (!response.ok || !response.body) {
            throw new Error(`Stream status ${response.status}`);
          }

          attempt = 0;
          setStreamStatus("connected");
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split("\n\n");
            buffer = frames.pop() ?? "";
            for (const frame of frames) {
              const idLine = frame.split("\n").find((l) => l.startsWith("id:"));
              const eventLine = frame.split("\n").find((l) => l.startsWith("event:"));
              const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
              const eventId = idLine?.slice("id:".length).trim();
              if (eventId) lastEventIdRef.current = eventId;

              const eventName = eventLine?.slice("event:".length).trim();
              const rawData = dataLine?.slice("data:".length).trim();
              if (eventName === "location.updated" && rawData) {
                setLatestLocation(JSON.parse(rawData) as LatestLocationView);
                setLocationError(null);
              } else if (eventName === "health.updated" && rawData) {
                setLatestHealth(JSON.parse(rawData) as DeviceHealthSnapshot);
                void client
                  .getHeartbeatStatus(activeContact.primaryUserId)
                  .then(setHeartbeatStatus)
                  .catch(() => {});
              } else if (eventName === "presence.updated" && rawData) {
                setPresence(JSON.parse(rawData) as PresenceSnapshot);
              } else if (eventName === "journey.updated" && rawData) {
                const parsed = JSON.parse(rawData) as JourneySummary;
                if (parsed && typeof parsed.id === "string") {
                  setLatestJourney(parsed);
                }
              } else if (eventName === "notification.updated") {
                void client
                  .getNotificationHistory(activeContact.primaryUserId)
                  .then(setNotificationHistory)
                  .catch(() => {});
                void client
                  .getHeartbeatStatus(activeContact.primaryUserId)
                  .then(setHeartbeatStatus)
                  .catch(() => {});
              } else if (eventName === "emergency.updated") {
                void client
                  .listEmergencies(activeContact.primaryUserId)
                  .then(setEmergencyEvents)
                  .catch(() => {});
              } else if (eventName === "revoked") {
                setLatestLocation(null);
                setLatestJourney(null);
                setLatestHealth(null);
                setPresence(null);
                setEmergencyEvents([]);
                setLocationError("Access revoked by primary user");
                setStreamActive(false);
                setStreamStatus("disconnected");
                await refreshContactsAndLocation();
                return;
              }
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }

        if (controller.signal.aborted) return;
        setStreamStatus("reconnecting");
        attempt += 1;
        const backoffMs = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4));
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    })();

    return () => {
      controller.abort();
    };
  }, [session, streamActive, contacts, client, refreshContactsAndLocation]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoading(true);
    try {
      const loggedIn = await client.login(phoneNumber, password);
      setPassword("");
      setSession(loggedIn);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const handleAcceptPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingMessage(null);
    try {
      const parsed = parsePairingInput(pairingCode, invitationId);
      const summary = await client.acceptPairing(parsed.invitationId, parsed.invitationCode);
      setPairingCode("");
      setInvitationId("");
      setPairingMessage(
        summary.status === "pending"
          ? "Accepted — waiting for primary user confirmation on their phone."
          : `Pairing status: ${summary.status}`
      );
      await refreshContactsAndLocation();
    } catch (err) {
      setPairingMessage(err instanceof Error ? err.message : "Failed to accept pairing");
    }
  };

  const handleEnableWebPush = async () => {
    setNotificationActionMessage(null);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error("This browser does not support Web Push.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted")
        throw new Error("Browser notification permission was not granted.");
      const publicKey = await client.getWebPushPublicKey();
      if (!publicKey) throw new Error("Web Push is not configured on the private backend.");
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(publicKey)
        }));
      const data = subscription.toJSON();
      const p256dh = data.keys?.p256dh;
      const auth = data.keys?.auth;
      if (!subscription.endpoint || !p256dh || !auth)
        throw new Error("Browser returned an incomplete Web Push subscription.");
      await client.saveWebPushSubscription({
        endpoint: subscription.endpoint,
        keys: { p256dh, auth }
      });
      setNotificationActionMessage("Web Push is enabled for this trusted-contact device.");
    } catch (error) {
      setNotificationActionMessage(
        error instanceof Error ? error.message : "Unable to enable Web Push."
      );
    }
  };

  const handleAcknowledgeContact = async () => {
    if (!activeContact || !latestJourney) return;
    try {
      await client.acknowledgeContactReminders(activeContact.primaryUserId, latestJourney.id);
      setNotificationActionMessage(
        "Contact reminders acknowledged. This does not mark the primary user safe."
      );
      await refreshContactsAndLocation();
    } catch (error) {
      setNotificationActionMessage(
        error instanceof Error ? error.message : "Acknowledgement failed."
      );
    }
  };

  const handleAcknowledgeEmergency = async (eventId: string) => {
    setEmergencyActionMessage(null);
    try {
      const updated = await client.acknowledgeEmergency(eventId);
      setEmergencyEvents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEmergencyActionMessage(
        "Emergency acknowledged. The primary user has been notified by the system."
      );
      if (activeContact) {
        void client
          .listEmergencies(activeContact.primaryUserId)
          .then(setEmergencyEvents)
          .catch(() => {});
      }
    } catch (error) {
      setEmergencyActionMessage(
        error instanceof Error ? error.message : "Emergency acknowledgement failed."
      );
    }
  };

  const handleResolveEmergency = async (eventId: string) => {
    setEmergencyActionMessage(null);
    try {
      const updated = await client.resolveEmergency(eventId);
      setEmergencyEvents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEmergencyActionMessage("Emergency marked resolved.");
      if (activeContact) {
        void client
          .listEmergencies(activeContact.primaryUserId)
          .then(setEmergencyEvents)
          .catch(() => {});
      }
    } catch (error) {
      setEmergencyActionMessage(
        error instanceof Error ? error.message : "Emergency resolve failed."
      );
    }
  };

  const handleLogout = async () => {
    streamAbortRef.current?.abort();
    setStreamActive(false);
    await client.logout();
    setSession(null);
    setContacts([]);
    setLatestLocation(null);
    setLatestJourney(null);
    setLatestHealth(null);
    setPresence(null);
    setEmergencyEvents([]);
    setEmergencyActionMessage(null);
  };

  const locSummary = latestLocation ? formatLocationSummary(latestLocation) : null;
  const freshness = describeLocationFreshness(
    locSummary ? locSummary.ageSeconds : null,
    latestLocation ? latestLocation.accuracy : null,
    latestLocation?.isMock ?? false
  );
  const activeContact = contacts.find((c) => c.status === "active") ?? null;
  const pendingContact = contacts.find((c) => c.status === "pending") ?? null;
  const sortedEmergencies = [...emergencyEvents].sort(
    (a, b) => Date.parse(b.activatedAt) - Date.parse(a.activatedAt)
  );
  const urgentEmergency =
    sortedEmergencies.find(
      (event) => event.status === "active" || event.status === "acknowledged"
    ) ?? null;
  const emergencyCoords = urgentEmergency
    ? {
        lat:
          typeof urgentEmergency.payload["latitude"] === "number"
            ? urgentEmergency.payload["latitude"]
            : null,
        lon:
          typeof urgentEmergency.payload["longitude"] === "number"
            ? urgentEmergency.payload["longitude"]
            : null,
        accuracy:
          typeof urgentEmergency.payload["accuracyMeters"] === "number"
            ? urgentEmergency.payload["accuracyMeters"]
            : null
      }
    : null;

  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 780,
        margin: "0 auto",
        padding: "1.5rem",
        color: "#0f172a"
      }}
    >
      <header
        style={{
          borderBottom: "1px solid #e2e8f0",
          paddingBottom: "1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1rem"
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: "1.5rem" }}>KAVACH Trusted Contact Dashboard</h1>
          <p style={{ margin: "0.25rem 0 0", color: "#475569" }}>
            Presence Beyond Distance · Authenticated Private Session
          </p>
        </div>
        {installPrompt ? (
          <button
            type="button"
            onClick={() => void installPrompt.prompt()}
            style={{
              padding: "0.5rem 0.75rem",
              borderRadius: 6,
              border: "1px solid #0284c7",
              background: "#e0f2fe",
              color: "#0369a1",
              cursor: "pointer"
            }}
          >
            Install PWA
          </button>
        ) : null}
      </header>

      {!session ? (
        <section
          style={{
            marginTop: "1.25rem",
            padding: "1.25rem",
            background: "#f8fafc",
            borderRadius: 8
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: "1.125rem" }}>Sign In (Provisioned Account Only)</h2>
          <form onSubmit={(e) => void handleLogin(e)} style={{ display: "grid", gap: "0.75rem" }}>
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Phone Number (E.164)</span>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                required
                placeholder="+919876543210"
                style={{ padding: "0.5rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem" }}>
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{ padding: "0.5rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
            </label>
            {authError ? (
              <p role="alert" style={{ margin: 0, color: "#b91c1c" }}>
                {authError}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={loading}
              style={{
                padding: "0.6rem 1rem",
                borderRadius: 6,
                border: "none",
                background: "#0f172a",
                color: "#ffffff",
                cursor: "pointer"
              }}
            >
              {loading ? "Signing in…" : "Sign In"}
            </button>
          </form>
        </section>
      ) : (
        <>
          <section
            style={{
              marginTop: "1rem",
              padding: "0.75rem 1rem",
              background: "#f1f5f9",
              borderRadius: 8,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center"
            }}
          >
            <div style={{ fontSize: "0.875rem" }}>
              <strong>Role:</strong> {session.role} · <strong>Stream:</strong> {streamStatus}
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              style={{
                padding: "0.4rem 0.75rem",
                borderRadius: 6,
                border: "1px solid #94a3b8",
                background: "#ffffff",
                cursor: "pointer"
              }}
            >
              Logout
            </button>
          </section>

          {urgentEmergency ? (
            <section
              aria-label="Active emergency"
              style={{
                marginTop: "1rem",
                padding: "1rem",
                borderRadius: 8,
                border: "2px solid #dc2626",
                background: "#fef2f2",
                color: "#7f1d1d"
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "1rem",
                  flexWrap: "wrap"
                }}
              >
                <div>
                  <p style={{ margin: 0, fontWeight: 800, fontSize: "1rem" }}>
                    {urgentEmergency.testMode ? "TEST SOS (Not a real emergency)" : "EMERGENCY SOS"}
                  </p>
                  <p style={{ margin: "0.25rem 0 0", fontSize: "0.9rem" }}>
                    Status:{" "}
                    <strong style={{ textTransform: "uppercase" }}>{urgentEmergency.status}</strong>{" "}
                    · Activated: {new Date(urgentEmergency.activatedAt).toLocaleString()}
                  </p>
                  <p style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
                    Event: {urgentEmergency.eventType.replace(/_/g, " ")} · ID: {urgentEmergency.id}
                  </p>
                </div>
                <div style={{ fontSize: "0.8rem", color: "#991b1b", maxWidth: 320 }}>
                  <strong>Important:</strong> 112 escalation is handled by the primary device when
                  configured. This dashboard is for awareness and manual coordination only.
                </div>
              </div>

              <div
                style={{
                  marginTop: "0.75rem",
                  display: "grid",
                  gap: "0.35rem",
                  fontSize: "0.9rem"
                }}
              >
                <div>
                  <strong>Location:</strong>{" "}
                  {emergencyCoords?.lat != null && emergencyCoords?.lon != null
                    ? `${emergencyCoords.lat.toFixed(6)}, ${emergencyCoords.lon.toFixed(6)}`
                    : "Coordinates unavailable"}
                  {emergencyCoords?.accuracy != null
                    ? ` (±${Math.round(emergencyCoords.accuracy)}m)`
                    : ""}
                </div>
                <div>
                  <strong>Location age/freshness:</strong>{" "}
                  {(() => {
                    const recordedAt =
                      typeof urgentEmergency.payload["recordedAt"] === "string"
                        ? urgentEmergency.payload["recordedAt"]
                        : null;
                    if (!recordedAt) return "Unknown (no recordedAt in payload)";
                    const ageSeconds = Math.max(
                      0,
                      Math.round((Date.now() - Date.parse(recordedAt)) / 1000)
                    );
                    const f = describeLocationFreshness(
                      ageSeconds,
                      emergencyCoords?.accuracy ?? null,
                      false
                    );
                    return `${f.badgeText}${f.warningText ? ` — ${f.warningText}` : ""}`;
                  })()}
                </div>
                <div>
                  <strong>Battery / Network:</strong>{" "}
                  {typeof urgentEmergency.payload["batteryLevel"] === "number"
                    ? `${urgentEmergency.payload["batteryLevel"]}%`
                    : latestHealth?.batteryLevel != null
                      ? `${latestHealth.batteryLevel}%`
                      : "Unknown"}
                  {" · "}
                  {typeof urgentEmergency.payload["networkStatus"] === "string"
                    ? urgentEmergency.payload["networkStatus"]
                    : (latestHealth?.networkStatus ?? "Unknown")}
                </div>
                {emergencyCoords?.lat != null && emergencyCoords?.lon != null ? (
                  <div>
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${emergencyCoords.lat}&mlon=${emergencyCoords.lon}#map=17/${emergencyCoords.lat}/${emergencyCoords.lon}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "#991b1b", fontWeight: 600 }}
                    >
                      Open location in OpenStreetMap
                    </a>
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  marginTop: "0.75rem",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  alignItems: "center"
                }}
              >
                {urgentEmergency.status === "active" ? (
                  <button
                    type="button"
                    onClick={() => void handleAcknowledgeEmergency(urgentEmergency.id)}
                    style={{
                      padding: "0.5rem 0.8rem",
                      borderRadius: 6,
                      border: "1px solid #991b1b",
                      background: "#991b1b",
                      color: "#fff",
                      cursor: "pointer"
                    }}
                  >
                    Acknowledge emergency
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleResolveEmergency(urgentEmergency.id)}
                  style={{
                    padding: "0.5rem 0.8rem",
                    borderRadius: 6,
                    border: "1px solid #166534",
                    background: "#f0fdf4",
                    color: "#166534",
                    cursor: "pointer"
                  }}
                >
                  Mark resolved
                </button>
                <a
                  href="tel:"
                  style={{
                    padding: "0.5rem 0.8rem",
                    borderRadius: 6,
                    border: "1px solid #7f1d1d",
                    background: "#fff",
                    color: "#7f1d1d",
                    textDecoration: "none"
                  }}
                >
                  Call primary (manual)
                </a>
                <a
                  href="tel:"
                  style={{
                    padding: "0.5rem 0.8rem",
                    borderRadius: 6,
                    border: "1px solid #7f1d1d",
                    background: "#fff",
                    color: "#7f1d1d",
                    textDecoration: "none"
                  }}
                >
                  Call trusted contact (manual)
                </a>
              </div>
              <p style={{ margin: "0.5rem 0 0", fontSize: "0.78rem", color: "#7f1d1d" }}>
                Calls are manual only. No auto-dial. Use your phone/dialer after confirming the
                number.
              </p>

              <div style={{ marginTop: "0.75rem" }}>
                <strong style={{ fontSize: "0.9rem" }}>Event & channel timeline</strong>
                <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem", fontSize: "0.8rem" }}>
                  {urgentEmergency.timeline.length > 0 ? (
                    urgentEmergency.timeline
                      .slice()
                      .reverse()
                      .slice(0, 12)
                      .map((entry) => (
                        <li key={entry.id}>
                          {new Date(entry.createdAt).toLocaleString()} — {entry.type}
                          {entry.status ? ` (${entry.status})` : ""}
                          {entry.actorUserId ? ` · actor ${entry.actorUserId.slice(0, 8)}` : ""}
                        </li>
                      ))
                  ) : (
                    <li>No timeline entries yet.</li>
                  )}
                </ul>
                {urgentEmergency.channels.length > 0 ? (
                  <div style={{ marginTop: "0.5rem", fontSize: "0.8rem" }}>
                    <strong>Channels:</strong>
                    <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
                      {urgentEmergency.channels.map((ch) => (
                        <li key={ch.id}>
                          {ch.channel} → {ch.recipient} · {ch.status} · attempts {ch.attempts}
                          {ch.failureReason ? ` · ${ch.failureReason}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
              {emergencyActionMessage ? (
                <p role="status" style={{ margin: "0.6rem 0 0", fontSize: "0.85rem" }}>
                  {emergencyActionMessage}
                </p>
              ) : null}
            </section>
          ) : sortedEmergencies[0] &&
            (sortedEmergencies[0].status === "cancelled" ||
              sortedEmergencies[0].status === "resolved") ? (
            <section
              aria-label="Latest emergency status"
              style={{
                marginTop: "1rem",
                padding: "1rem",
                borderRadius: 8,
                border: "1px solid #86efac",
                background: "#f0fdf4",
                color: "#166534"
              }}
            >
              <p style={{ margin: 0, fontWeight: 700 }}>
                {sortedEmergencies[0].testMode ? "TEST SOS " : "Emergency "}{" "}
                {sortedEmergencies[0].status}
              </p>
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
                Activated: {new Date(sortedEmergencies[0].activatedAt).toLocaleString()}
                {sortedEmergencies[0].cancelledAt
                  ? ` · Cancelled: ${new Date(sortedEmergencies[0].cancelledAt).toLocaleString()}`
                  : ""}
                {sortedEmergencies[0].resolvedAt
                  ? ` · Resolved: ${new Date(sortedEmergencies[0].resolvedAt).toLocaleString()}`
                  : ""}
              </p>
              {emergencyActionMessage ? (
                <p role="status" style={{ margin: "0.5rem 0 0", fontSize: "0.85rem" }}>
                  {emergencyActionMessage}
                </p>
              ) : null}
            </section>
          ) : null}

          <section
            style={{ marginTop: "1rem", padding: "1rem", background: "#f8fafc", borderRadius: 8 }}
          >
            <h2 style={{ marginTop: 0, fontSize: "1.125rem" }}>Trusted Contact Pairing</h2>
            {activeContact ? (
              <div>
                <p style={{ margin: "0 0 0.5rem" }}>
                  <strong>Status:</strong> Active ({activeContact.relationship})
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void client.revokeContact(activeContact.id).then(refreshContactsAndLocation)
                  }
                  style={{
                    padding: "0.4rem 0.75rem",
                    borderRadius: 6,
                    border: "1px solid #dc2626",
                    background: "#fef2f2",
                    color: "#b91c1c",
                    cursor: "pointer"
                  }}
                >
                  Revoke Pairing
                </button>
              </div>
            ) : pendingContact ? (
              <p style={{ margin: 0, color: "#b45309" }}>
                Pairing accepted — awaiting explicit confirmation from the primary user.
              </p>
            ) : (
              <form
                onSubmit={(e) => void handleAcceptPairing(e)}
                style={{ display: "grid", gap: "0.6rem" }}
              >
                <input
                  type="text"
                  value={invitationId}
                  onChange={(e) => setInvitationId(e.target.value)}
                  placeholder="Invitation ID (blank for kavach://pair QR URI)"
                  style={{ padding: "0.45rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <input
                  type="text"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value)}
                  required
                  placeholder="Manual Code or kavach://pair?..."
                  style={{ padding: "0.45rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <button
                  type="submit"
                  style={{
                    padding: "0.5rem 0.9rem",
                    borderRadius: 6,
                    border: "none",
                    background: "#0f172a",
                    color: "#ffffff",
                    cursor: "pointer"
                  }}
                >
                  Accept Pairing Invitation
                </button>
              </form>
            )}
            {pairingMessage ? (
              <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", color: "#0369a1" }}>
                {pairingMessage}
              </p>
            ) : null}
          </section>

          <section
            style={{ marginTop: "1rem", padding: "1rem", background: "#f8fafc", borderRadius: 8 }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem"
              }}
            >
              <h2 style={{ margin: 0, fontSize: "1.125rem" }}>Latest Authorized Location</h2>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={() => void refreshContactsAndLocation()}
                  style={{
                    padding: "0.35rem 0.7rem",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    cursor: "pointer"
                  }}
                >
                  Refresh
                </button>
                {activeContact ? (
                  <button
                    type="button"
                    onClick={() => setStreamActive((prev) => !prev)}
                    style={{
                      padding: "0.35rem 0.7rem",
                      borderRadius: 6,
                      border: "1px solid #0f172a",
                      background: streamActive ? "#0284c7" : "#ffffff",
                      color: streamActive ? "#ffffff" : "#0f172a",
                      cursor: "pointer"
                    }}
                  >
                    {streamActive ? "Live Stream On" : "Start Live Stream"}
                  </button>
                ) : null}
              </div>
            </div>

            <p style={{ margin: "0.75rem 0 0.25rem" }}>
              <strong>Freshness:</strong> <span>{freshness.badgeText}</span>
            </p>
            {freshness.warningText ? (
              <p style={{ margin: "0.25rem 0", fontSize: "0.85rem", color: "#b45309" }}>
                {freshness.warningText}
              </p>
            ) : null}
            {heartbeatStatus?.overdue ? (
              <p
                role="alert"
                style={{
                  margin: "0.35rem 0",
                  padding: "0.55rem 0.75rem",
                  borderRadius: 6,
                  border: "1px solid #d97706",
                  background: "#fffbeb",
                  color: "#92400e",
                  fontSize: "0.85rem"
                }}
              >
                <strong>Missing Heartbeat:</strong> {heartbeatStatus.statusNote}
              </p>
            ) : null}

            {latestLocation && locSummary ? (
              <dl
                style={{
                  margin: "0.5rem 0 0",
                  display: "grid",
                  gridTemplateColumns: "auto 1fr",
                  gap: "0.35rem 1rem",
                  fontSize: "0.9rem"
                }}
              >
                <dt style={{ fontWeight: 600 }}>Coordinates</dt>
                <dd style={{ margin: 0 }}>{locSummary.coordsText}</dd>
                <dt style={{ fontWeight: 600 }}>Accuracy / GPS</dt>
                <dd style={{ margin: 0 }}>
                  {locSummary.accuracyLabel} · {freshness.state}
                </dd>
                <dt style={{ fontWeight: 600 }}>Battery / Network</dt>
                <dd style={{ margin: 0 }}>
                  {latestHealth?.batteryLevel ?? latestLocation.batteryLevel}% ·{" "}
                  {latestHealth?.networkStatus ?? latestLocation.networkStatus}
                </dd>
                <dt style={{ fontWeight: 600 }}>Presence</dt>
                <dd style={{ margin: 0 }}>{presence ? presence.status : "awaiting stream"}</dd>
                <dt style={{ fontWeight: 600 }}>Recorded / Received</dt>
                <dd style={{ margin: 0 }}>
                  {latestLocation.recordedAt} / {latestLocation.receivedAt}
                </dd>
              </dl>
            ) : (
              <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", color: "#64748b" }}>
                {locationError ?? "No authorized live location available."}
              </p>
            )}
          </section>

          <section
            style={{ marginTop: "1rem", padding: "1rem", background: "#f8fafc", borderRadius: 8 }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: "0.75rem",
                alignItems: "baseline",
                flexWrap: "wrap"
              }}
            >
              <h2 style={{ margin: 0, fontSize: "1.125rem" }}>Emergency history</h2>
              <span style={{ fontSize: "0.78rem", color: "#475569" }}>
                Retained at least 90 days after sync
              </span>
            </div>
            {sortedEmergencies.length > 0 ? (
              <div style={{ marginTop: "0.75rem", display: "grid", gap: "0.5rem" }}>
                {sortedEmergencies.map((event) => {
                  const terminal = event.status === "cancelled" || event.status === "resolved";
                  return (
                    <article
                      key={event.id}
                      style={{
                        padding: "0.75rem",
                        borderRadius: 6,
                        border: terminal ? "1px solid #cbd5e1" : "1px solid #fecaca",
                        background: terminal ? "#ffffff" : "#fff7f7"
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          flexWrap: "wrap"
                        }}
                      >
                        <strong style={{ color: terminal ? "#0f172a" : "#991b1b" }}>
                          {event.testMode ? "TEST SOS" : "SOS"} ·{" "}
                          {event.eventType.replace(/_/g, " ")}
                        </strong>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            textTransform: "uppercase",
                            fontWeight: 700,
                            color: terminal ? "#475569" : "#b91c1c"
                          }}
                        >
                          {event.status}
                        </span>
                      </div>
                      <div style={{ marginTop: "0.25rem", fontSize: "0.8rem", color: "#334155" }}>
                        Activated: {new Date(event.activatedAt).toLocaleString()}
                        {event.cancelledAt
                          ? ` · Cancelled: ${new Date(event.cancelledAt).toLocaleString()}`
                          : ""}
                        {event.resolvedAt
                          ? ` · Resolved: ${new Date(event.resolvedAt).toLocaleString()}`
                          : ""}
                      </div>
                      <div style={{ marginTop: "0.2rem", fontSize: "0.8rem", color: "#475569" }}>
                        Accuracy:{" "}
                        {typeof event.payload["accuracyMeters"] === "number"
                          ? `±${Math.round(event.payload["accuracyMeters"])}m`
                          : "unknown"}{" "}
                        · Test: {event.testMode ? "yes" : "no"}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p style={{ margin: "0.6rem 0 0", fontSize: "0.875rem", color: "#64748b" }}>
                No emergency events recorded for this contact.
              </p>
            )}
            {emergencyActionMessage &&
            !urgentEmergency &&
            !(
              sortedEmergencies[0] &&
              (sortedEmergencies[0].status === "cancelled" ||
                sortedEmergencies[0].status === "resolved")
            ) ? (
              <p role="status" style={{ margin: "0.6rem 0 0", fontSize: "0.85rem" }}>
                {emergencyActionMessage}
              </p>
            ) : null}
          </section>

          <section
            style={{
              marginTop: "1rem",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "0.75rem"
            }}
          >
            <div style={{ padding: "0.9rem", background: "#f8fafc", borderRadius: 8 }}>
              <h3 style={{ margin: "0 0 0.35rem", fontSize: "1rem" }}>Journey Status</h3>
              {latestJourney ? (
                <div
                  style={{ fontSize: "0.85rem", color: "#0f172a", display: "grid", gap: "0.25rem" }}
                >
                  <p style={{ margin: 0 }}>
                    <strong>{latestJourney.destinationName}</strong> ·{" "}
                    <span style={{ textTransform: "uppercase", fontWeight: 700 }}>
                      {latestJourney.state}
                    </span>
                  </p>
                  <p style={{ margin: 0, color: "#334155" }}>
                    ETA: {new Date(latestJourney.currentEta).toLocaleTimeString()} ·{" "}
                    {latestJourney.etaIsOffline ? "Offline Approx" : "Online"} ·{" "}
                    {latestJourney.trafficAware ? "Live Traffic" : "No Live Traffic"} · Confidence:{" "}
                    {(latestJourney.confidence ?? "low").toUpperCase()}
                  </p>
                  <p style={{ margin: 0, color: "#64748b", fontSize: "0.78rem" }}>
                    Source: {latestJourney.routingSource} · Calc:{" "}
                    {new Date(
                      latestJourney.etaCalculatedAt ?? latestJourney.startedAt
                    ).toLocaleTimeString()}{" "}
                    · Geofence: {latestJourney.geofenceRadiusM}m
                  </p>
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: "0.85rem", color: "#475569" }}>
                  No active journey right now.
                </p>
              )}
            </div>
            <div style={{ padding: "0.9rem", background: "#f8fafc", borderRadius: 8 }}>
              <h3 style={{ margin: "0 0 0.35rem", fontSize: "1rem" }}>Notification History</h3>
              <div
                style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.5rem" }}
              >
                <button
                  type="button"
                  onClick={() => void handleEnableWebPush()}
                  style={{ padding: "0.4rem 0.65rem" }}
                >
                  Enable Web Push on this device
                </button>
                {latestJourney ? (
                  <button
                    type="button"
                    onClick={() => void handleAcknowledgeContact()}
                    style={{ padding: "0.4rem 0.65rem" }}
                  >
                    Acknowledge contact reminders
                  </button>
                ) : null}
              </div>
              <p style={{ margin: "0 0 0.5rem", fontSize: "0.78rem", color: "#475569" }}>
                Contact acknowledgement suppresses future contact reminders; it does not mark the
                primary user safe.
              </p>
              {notificationActionMessage ? (
                <p role="status" style={{ margin: "0 0 0.5rem", fontSize: "0.8rem" }}>
                  {notificationActionMessage}
                </p>
              ) : null}
              {notificationHistory.length > 0 ? (
                notificationHistory.slice(0, 8).map((item) => {
                  const title =
                    typeof item.payload["title"] === "string"
                      ? item.payload["title"]
                      : item.eventType;
                  const body =
                    typeof item.payload["body"] === "string"
                      ? item.payload["body"]
                      : "Context is available in the event record.";
                  return (
                    <article
                      key={item.eventKey}
                      style={{
                        borderTop: "1px solid #cbd5e1",
                        padding: "0.45rem 0",
                        fontSize: "0.8rem"
                      }}
                    >
                      <strong>{title}</strong> · {item.status} ·{" "}
                      {new Date(item.createdAt).toLocaleString()}
                      <p style={{ margin: "0.2rem 0", color: "#475569" }}>{body}</p>
                      {item.failureReason ? (
                        <span style={{ color: "#b91c1c" }}>
                          Delivery note: {item.failureReason}
                        </span>
                      ) : null}
                    </article>
                  );
                })
              ) : (
                <p style={{ margin: 0, fontSize: "0.85rem", color: "#475569" }}>
                  No notification events recorded.
                </p>
              )}
            </div>
          </section>

          <div style={{ marginTop: "1rem", display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={() => setShowMap((prev) => !prev)}
              style={{
                padding: "0.6rem 1rem",
                borderRadius: 6,
                border: "1px solid #0f172a",
                background: "#0f172a",
                color: "#ffffff",
                cursor: "pointer"
              }}
            >
              {showMap ? "Hide Map" : "Load Live Map (MapLibre GL JS)"}
            </button>
            {showMap ? (
              <button
                type="button"
                onClick={() => setMapTheme((prev) => (prev === "day" ? "lowlight" : "day"))}
                style={{
                  padding: "0.6rem 1rem",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: "pointer"
                }}
              >
                Theme: {mapTheme === "day" ? "Day" : "Low-Light"}
              </button>
            ) : null}
          </div>

          {showMap ? (
            <Suspense fallback={<p style={{ marginTop: "1rem" }}>Loading map engine…</p>}>
              <LazyMapPanel
                location={latestLocation}
                activeJourney={latestJourney}
                displayStatus={freshness.displayStatus}
                accessToken={session.accessToken}
                theme={mapTheme}
              />
            </Suspense>
          ) : null}
        </>
      )}
    </main>
  );
}
