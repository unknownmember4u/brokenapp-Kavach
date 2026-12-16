import { Camera, GeoJSONSource, Layer, Map } from "@maplibre/maplibre-react-native";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativeCoreStateSnapshot } from "../../modules/kavach-core";
import { buildOfflineFallbackStyle } from "../map/mapStyles";

interface MapFeasibilityScreenProps {
  snapshot: NativeCoreStateSnapshot;
  onBack: () => void;
}

const OFFLINE_SPIKE_STYLE = buildOfflineFallbackStyle("day");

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
        <Map
          style={styles.map}
          mapStyle={OFFLINE_SPIKE_STYLE}
          compass={false}
          logo={false}
          attribution={false}
          onDidFinishRenderingFrameFully={() => {
            if (firstFrameMs === null) {
              setFirstFrameMs(Date.now() - mountTimeRef.current);
            }
          }}
        >
          <Camera initialViewState={{ center: [lng, lat], zoom: 14 }} />
          <GeoJSONSource id="kavach-spike-source" data={markerFeatureCollection}>
            <Layer
              id="kavach-spike-accuracy"
              type="circle"
              paint={{
                "circle-radius": Math.min(80, Math.max(12, accuracy)),
                "circle-color": "rgba(37, 99, 235, 0.18)",
                "circle-stroke-color": "#2563eb",
                "circle-stroke-width": 1.5
              }}
            />
            <Layer
              id="kavach-spike-marker"
              type="circle"
              paint={{
                "circle-radius": 7,
                "circle-color": "#0f172a",
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2
              }}
            />
            <Layer
              id="kavach-spike-devanagari-label"
              type="symbol"
              layout={{
                "text-field": ["get", "label"],
                "text-size": 13,
                "text-offset": [0, 1.5]
              }}
              paint={{
                "text-color": "#0f172a"
              }}
            />
          </GeoJSONSource>
        </Map>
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
