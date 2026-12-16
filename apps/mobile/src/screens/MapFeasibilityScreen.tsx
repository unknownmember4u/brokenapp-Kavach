import {
  Camera,
  CircleLayer,
  MapView,
  ShapeSource,
  SymbolLayer
} from "@maplibre/maplibre-react-native";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativeCoreStateSnapshot } from "../../modules/kavach-core";

interface MapFeasibilityScreenProps {
  snapshot: NativeCoreStateSnapshot;
  onBack: () => void;
}

// 100% offline minimal inline MapLibre style (zero network requests in Phase 1)
const OFFLINE_SPIKE_STYLE = JSON.stringify({
  version: 8,
  name: "kavach-phase1-offline-spike",
  sources: {},
  layers: [
    {
      id: "background",
      type: "background",
      paint: {
        "background-color": "#e2e8f0"
      }
    }
  ]
});

export function MapFeasibilityScreen({ snapshot, onBack }: MapFeasibilityScreenProps) {
  const mountTimeRef = useRef<number>(Date.now());
  const [firstFrameMs, setFirstFrameMs] = useState<number | null>(null);

  const lat = snapshot.latestLocation?.latitude ?? 28.6139;
  const lng = snapshot.latestLocation?.longitude ?? 77.209;
  const accuracy = snapshot.latestLocation?.accuracy ?? 25;

  const markerFeatureCollection = {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [lng, lat]
        },
        properties: {
          label: "कवच · नई दिल्ली · क्ष श्र द्य",
          accuracy
        }
      }
    ]
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>MapLibre Feasibility Spike</Text>
        <Pressable style={styles.backBtn} onPress={onBack}>
          <Text style={styles.backBtnText}>Back</Text>
        </Pressable>
      </View>

      <Text style={styles.meta}>
        Offline inline style (0 network requests) · First frame:{" "}
        {firstFrameMs !== null ? `${firstFrameMs} ms` : "measuring..."} · Quality:{" "}
        {snapshot.qualityState}
      </Text>

      <View style={styles.mapContainer}>
        <MapView
          style={styles.map}
          mapStyle={OFFLINE_SPIKE_STYLE}
          compassEnabled={false}
          logoEnabled={false}
          attributionEnabled={false}
          onDidFinishRenderingFrameFully={() => {
            if (firstFrameMs === null) {
              setFirstFrameMs(Date.now() - mountTimeRef.current);
            }
          }}
        >
          <Camera defaultSettings={{ centerCoordinate: [lng, lat], zoomLevel: 14 }} />
          <ShapeSource id="kavach-spike-source" shape={markerFeatureCollection}>
            <CircleLayer
              id="kavach-spike-accuracy"
              style={{
                circleRadius: Math.min(80, Math.max(12, accuracy)),
                circleColor: "rgba(37, 99, 235, 0.18)",
                circleStrokeColor: "#2563eb",
                circleStrokeWidth: 1.5
              }}
            />
            <CircleLayer
              id="kavach-spike-marker"
              style={{
                circleRadius: 7,
                circleColor: "#0f172a",
                circleStrokeColor: "#ffffff",
                circleStrokeWidth: 2
              }}
            />
            <SymbolLayer
              id="kavach-spike-devanagari-label"
              style={{
                textField: ["get", "label"],
                textSize: 13,
                textOffset: [0, 1.5],
                textColor: "#0f172a"
              }}
            />
          </ShapeSource>
        </MapView>
      </View>

      <Text style={styles.attribution}>
        Map data © OpenStreetMap contributors · Devanagari shaping test: कवच / क्ष / श्र / द्य
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 8, backgroundColor: "#f8fafc" },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  backBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8
  },
  backBtnText: { color: "#0f172a", fontWeight: "600", fontSize: 13 },
  meta: { fontSize: 12, color: "#475569" },
  mapContainer: {
    flex: 1,
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1"
  },
  map: { flex: 1 },
  attribution: { fontSize: 11, color: "#64748b" }
});
