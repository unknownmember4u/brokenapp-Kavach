import type { TrustedContactSummary } from "@kavach/shared-types";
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
  const [locationError, setLocationError] = useState<string | null>(null);
  const [streamActive, setStreamActive] = useState(false);
  const [showMap, setShowMap] = useState(false);

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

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
      } else {
        setLatestLocation(null);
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
      return;
    }

    const activeContact = contacts.find((c) => c.status === "active");
    if (!activeContact) return;

    const controller = new AbortController();
    streamAbortRef.current = controller;

    void (async () => {
      try {
        const current = client.getSession();
        if (!current) return;
        const response = await fetch(
          `/api/v1/stream?subjectUserId=${encodeURIComponent(activeContact.primaryUserId)}`,
          {
            headers: { Authorization: `Bearer ${current.accessToken}` },
            cache: "no-store",
            signal: controller.signal
          }
        );
        if (!response.ok || !response.body) {
          setStreamActive(false);
          return;
        }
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
            const eventLine = frame.split("\n").find((l) => l.startsWith("event:"));
            const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
            const eventName = eventLine?.slice("event:".length).trim();
            const rawData = dataLine?.slice("data:".length).trim();
            if (eventName === "location.updated" && rawData) {
              setLatestLocation(JSON.parse(rawData) as LatestLocationView);
              setLocationError(null);
            } else if (eventName === "revoked") {
              setLatestLocation(null);
              setLocationError("Access revoked by primary user");
              setStreamActive(false);
              await refreshContactsAndLocation();
              return;
            }
          }
        }
      } catch {
        // Ignore abort errors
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
  };

  const locSummary = latestLocation ? formatLocationSummary(latestLocation) : null;
  const freshness = describeLocationFreshness(
    locSummary ? locSummary.ageSeconds : null,
    latestLocation ? latestLocation.accuracy : null
  );
  const activeContact = contacts.find((c) => c.status === "active") ?? null;
  const pendingContact = contacts.find((c) => c.status === "pending") ?? null;

  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 720,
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
              <strong>Role:</strong> {session.role} · <strong>Device:</strong>{" "}
              {session.deviceId ?? "unregistered"}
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
                <p style={{ margin: "0 0 0.5rem", fontSize: "0.875rem", color: "#475569" }}>
                  Scopes: location={String(activeContact.permissionScope.liveLocation)}, journey=
                  {String(activeContact.permissionScope.journeyStatus)}, emergency=
                  {String(activeContact.permissionScope.emergencyAlerts)}, health=
                  {String(activeContact.permissionScope.deviceHealth)}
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
                <label style={{ display: "grid", gap: "0.25rem" }}>
                  <span>Invitation ID (blank if pasting full kavach://pair QR URI)</span>
                  <input
                    type="text"
                    value={invitationId}
                    onChange={(e) => setInvitationId(e.target.value)}
                    placeholder="019..."
                    style={{ padding: "0.45rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem" }}>
                  <span>Manual Pairing Code or QR Payload</span>
                  <input
                    type="text"
                    value={pairingCode}
                    onChange={(e) => setPairingCode(e.target.value)}
                    required
                    placeholder="ABCD-EFGH or kavach://pair?..."
                    style={{ padding: "0.45rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                  />
                </label>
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
                <dt style={{ fontWeight: 600 }}>Accuracy</dt>
                <dd style={{ margin: 0 }}>{locSummary.accuracyLabel}</dd>
                <dt style={{ fontWeight: 600 }}>Recorded At</dt>
                <dd style={{ margin: 0 }}>{latestLocation.recordedAt}</dd>
                <dt style={{ fontWeight: 600 }}>Received At</dt>
                <dd style={{ margin: 0 }}>{latestLocation.receivedAt}</dd>
                <dt style={{ fontWeight: 600 }}>Battery / Network</dt>
                <dd style={{ margin: 0 }}>
                  {latestLocation.batteryLevel}% · {latestLocation.networkStatus}
                </dd>
                {latestLocation.isMock ? (
                  <>
                    <dt style={{ fontWeight: 600, color: "#b91c1c" }}>Mock Warning</dt>
                    <dd style={{ margin: 0, color: "#b91c1c" }}>
                      Reported as mock location by device
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : (
              <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", color: "#64748b" }}>
                {locationError ?? "No authorized live location available."}
              </p>
            )}
          </section>

          <div style={{ marginTop: "1rem" }}>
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
          </div>

          {showMap ? (
            <Suspense fallback={<p style={{ marginTop: "1rem" }}>Loading map engine…</p>}>
              <LazyMapPanel />
            </Suspense>
          ) : null}
        </>
      )}
    </main>
  );
}
