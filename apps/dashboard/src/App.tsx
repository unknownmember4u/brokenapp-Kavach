import { lazy, Suspense, useState } from "react";
import { describeLocationFreshness } from "./locationStatus.js";

const LazyMapPanel = lazy(() => import("./MapPanel.js"));

export function App() {
  const [showMap, setShowMap] = useState(false);
  const status = describeLocationFreshness(null, null);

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
      <header style={{ borderBottom: "1px solid #e2e8f0", paddingBottom: "1rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.5rem" }}>KAVACH Trusted Contact Dashboard</h1>
        <p style={{ margin: "0.25rem 0 0", color: "#475569" }}>
          Presence Beyond Distance · Authenticated Private Session
        </p>
      </header>

      <section
        style={{ marginTop: "1rem", padding: "1rem", background: "#f8fafc", borderRadius: 8 }}
      >
        <strong>Status:</strong> <span>{status.badgeText}</span>
        <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", color: "#64748b" }}>
          Stale, low-confidence, and unavailable states are always shown explicitly. MapLibre GL JS
          is lazy-loaded to keep initial dashboard bundle size under budget.
        </p>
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
    </main>
  );
}
