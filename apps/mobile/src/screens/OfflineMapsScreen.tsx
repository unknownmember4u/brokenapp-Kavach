import type { OfflinePack, OfflinePackStatus } from "@maplibre/maplibre-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import KavachCore from "../../modules/kavach-core";
import { resolvePrivateMapStyle } from "../map/mapStyles";
import {
  deleteOfflinePack,
  downloadOfflineRegionPack,
  formatMegabytes,
  listOfflinePacks,
  OFFLINE_REGIONS,
  P19_DEFAULT_MAX_PACK_BYTES,
  type OfflineRegionDefinition
} from "../map/offlinePacks";

interface OfflineMapsScreenProps {
  offlineMode: boolean;
  onToggleOfflineMode: () => void;
  onBack: () => void;
}

export function OfflineMapsScreen({
  offlineMode,
  onToggleOfflineMode,
  onBack
}: OfflineMapsScreenProps) {
  const [selectedRegion, setSelectedRegion] = useState<OfflineRegionDefinition>(
    OFFLINE_REGIONS[0] as OfflineRegionDefinition
  );
  const [packs, setPacks] = useState<OfflinePack[]>([]);
  const [statuses, setStatuses] = useState<Record<string, OfflinePackStatus>>({});
  const [message, setMessage] = useState<string | null>(null);

  const refreshPacks = useCallback(async () => {
    try {
      const existing = await listOfflinePacks();
      setPacks(existing);
      const nextStatuses: Record<string, OfflinePackStatus> = {};
      for (const p of existing) {
        nextStatuses[p.id] = await p.status();
      }
      setStatuses(nextStatuses);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to list offline packs");
    }
  }, []);

  useEffect(() => {
    void refreshPacks();
  }, [refreshPacks]);

  const handleDownload = async () => {
    setMessage(null);
    const session = KavachCore.getSessionStatus();
    if (!session.baseUrl) {
      setMessage(
        "Configure private server URL & sign in before downloading regional vector tiles."
      );
      return;
    }

    const styleUrl = resolvePrivateMapStyle(session.baseUrl, "day", false);
    if (typeof styleUrl !== "string") return;

    try {
      const pack = await downloadOfflineRegionPack(
        selectedRegion,
        styleUrl,
        (updatedPack, status) => {
          setStatuses((prev) => ({ ...prev, [updatedPack.id]: status }));
          if (status.completedTileSize > P19_DEFAULT_MAX_PACK_BYTES) {
            void updatedPack.pause();
            setMessage("Download paused: pack exceeded P-19 150 MB default cap.");
          }
        },
        (_pack, error) => {
          setMessage(`Download error: ${error.message}`);
        }
      );
      setPacks((prev) => [...prev, pack]);
      setMessage(`Started offline download for ${selectedRegion.name}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to start offline pack download");
    }
  };

  const handlePause = async (pack: OfflinePack) => {
    await pack.pause();
    await refreshPacks();
  };

  const handleResume = async (pack: OfflinePack) => {
    await pack.resume();
    await refreshPacks();
  };

  const handleDelete = async (packId: string) => {
    await deleteOfflinePack(packId);
    setMessage("Offline map pack deleted.");
    await refreshPacks();
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Offline Map Packs</Text>
        <Pressable style={styles.backBtn} onPress={onBack}>
          <Text style={styles.backText}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>
          Select Home Region (P-19 Cap: {formatMegabytes(P19_DEFAULT_MAX_PACK_BYTES)})
        </Text>
        {OFFLINE_REGIONS.map((region) => {
          const active = region.id === selectedRegion.id;
          return (
            <Pressable
              key={region.id}
              testID={`region-option-${region.id}`}
              style={[styles.regionRow, active && styles.regionRowActive]}
              onPress={() => setSelectedRegion(region)}
            >
              <Text style={styles.regionName}>
                {active ? "[x] " : "[ ] "}
                {region.name}
              </Text>
              <Text style={styles.regionMeta}>
                Est. {formatMegabytes(region.estimatedBytes)} · Zoom {region.minZoom}–
                {region.maxZoom}
              </Text>
            </Pressable>
          );
        })}

        <Pressable
          testID="download-offline-pack-btn"
          style={styles.primaryBtn}
          onPress={() => void handleDownload()}
        >
          <Text style={styles.primaryBtnText}>Download Selected Region</Text>
        </Pressable>

        <Pressable
          testID="airplane-offline-test-btn"
          style={styles.secondaryBtn}
          onPress={onToggleOfflineMode}
        >
          <Text style={styles.secondaryBtnText}>
            {offlineMode ? "Airplane Offline Mode: ON" : "Test Airplane / Offline Rendering"}
          </Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Downloaded Packs ({packs.length})</Text>
        {packs.length === 0 ? (
          <Text style={styles.regionMeta}>No offline region packs downloaded yet.</Text>
        ) : (
          packs.map((pack) => {
            const st = statuses[pack.id];
            const pct = st ? Math.round(st.percentage) : 0;
            const sizeLabel = st ? formatMegabytes(st.completedTileSize) : "0.0 MB";
            const regionLabel =
              typeof pack.metadata["name"] === "string" ? pack.metadata["name"] : pack.id;

            return (
              <View key={pack.id} style={styles.packItem}>
                <Text style={styles.regionName}>{regionLabel}</Text>
                <Text style={styles.regionMeta}>
                  State: {st?.state ?? "unknown"} · {pct}% · {sizeLabel}
                </Text>
                <View style={styles.packActions}>
                  <Pressable
                    testID={`pause-pack-${pack.id}`}
                    style={styles.smallBtn}
                    onPress={() => void handlePause(pack)}
                  >
                    <Text style={styles.smallBtnText}>Pause</Text>
                  </Pressable>
                  <Pressable
                    testID={`resume-pack-${pack.id}`}
                    style={styles.smallBtn}
                    onPress={() => void handleResume(pack)}
                  >
                    <Text style={styles.smallBtnText}>Resume</Text>
                  </Pressable>
                  <Pressable
                    testID={`delete-pack-${pack.id}`}
                    style={[styles.smallBtn, styles.deleteBtn]}
                    onPress={() => void handleDelete(pack.id)}
                  >
                    <Text style={styles.deleteBtnText}>Delete</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 19, fontWeight: "700", color: "#0f172a" },
  backBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8
  },
  backText: { color: "#0f172a", fontWeight: "600", fontSize: 12 },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 8
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  regionRow: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc"
  },
  regionRowActive: { borderColor: "#047857", backgroundColor: "#ecfdf5" },
  regionName: { fontSize: 13, fontWeight: "700", color: "#0f172a" },
  regionMeta: { fontSize: 12, color: "#475569" },
  primaryBtn: {
    backgroundColor: "#0f172a",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center"
  },
  primaryBtnText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  secondaryBtn: {
    backgroundColor: "#e2e8f0",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center"
  },
  secondaryBtnText: { color: "#0f172a", fontWeight: "600", fontSize: 12 },
  message: { fontSize: 12, color: "#0369a1", fontWeight: "600" },
  packItem: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 4
  },
  packActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  smallBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6
  },
  smallBtnText: { fontSize: 11, fontWeight: "600", color: "#0f172a" },
  deleteBtn: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: "#dc2626" },
  deleteBtnText: { fontSize: 11, fontWeight: "600", color: "#b91c1c" }
});
