import { useEffect, useRef } from "react";

export default function MapPanel() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    let mapInstance: { remove: () => void } | null = null;

    void (async () => {
      const maplibregl = await import("maplibre-gl");
      if (!active || !containerRef.current) {
        return;
      }

      mapInstance = new maplibregl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          sources: {},
          layers: [
            {
              id: "background",
              type: "background",
              paint: { "background-color": "#e2e8f0" }
            }
          ]
        },
        center: [77.209, 28.6139],
        zoom: 11,
        attributionControl: false
      });
    })();

    return () => {
      active = false;
      mapInstance?.remove();
    };
  }, []);

  return (
    <section style={{ marginTop: "1rem" }}>
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: 360,
          borderRadius: 8,
          border: "1px solid #cbd5e1",
          overflow: "hidden"
        }}
      />
      <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "#475569" }}>
        Map data © OpenStreetMap contributors (vector tiles configured in Phase 3)
      </p>
    </section>
  );
}
