import type {
  DeviceHealthSnapshot,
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
  type DashboardSession,
  type LatestLocationView
} from "./apiClient.js";
import { describeLocationFreshness } from "./locationStatus.js";
import type { DashboardMapTheme } from "./MapPanel.js";

const LazyMapPanel = lazy(() => import("./MapPanel.js"));

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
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
  const [latestHealth, setLatestHealth] = useState<DeviceHealthSnapshot | null>(null);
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
      } else {
        setLatestLocation(null);
        setLatestJourney(null);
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
              } else if (eventName === "presence.updated" && rawData) {
                setPresence(JSON.parse(rawData) as PresenceSnapshot);
              } else if (eventName === "journey.updated" && rawData) {
                const parsed = JSON.parse(rawData) as JourneySummary;
                if (parsed && typeof parsed.id === "string") {
                  setLatestJourney(parsed);
                }
              } else if (eventName === "revoked") {
                setLatestLocation(null);
                setLatestJourney(null);
                setLatestHealth(null);
                setPresence(null);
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
  };

  const locSummary = latestLocation ? formatLocationSummary(latestLocation) : null;
  const freshness = describeLocationFreshness(
    locSummary ? locSummary.ageSeconds : null,
    latestLocation ? latestLocation.accuracy : null,
    latestLocation?.isMock ?? false
  );
  const activeContact = contacts.find((c) => c.status === "active") ?? null;
  const pendingContact = contacts.find((c) => c.status === "pending") ?? null;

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
              <h3 style={{ margin: "0 0 0.35rem", fontSize: "1rem" }}>
                Emergency Status (Phase 7)
              </h3>
              <p style={{ margin: 0, fontSize: "0.85rem", color: "#475569" }}>
                No active SOS or delay escalation events.
              </p>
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
