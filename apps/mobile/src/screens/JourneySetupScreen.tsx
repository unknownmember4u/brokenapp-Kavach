import type { DestinationSearchResult, RouteMode } from "@kavach/shared-types";
import { Camera, GeoJSONSource, Layer, Map } from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import KavachCore, {
  type NativeCoreStateSnapshot,
  type NativeRecentDestination,
  type NativeSavedDestination
} from "../../modules/kavach-core";
import { configurePrivateTileAuth, resolvePrivateMapStyle } from "../map/mapStyles";

interface JourneySetupScreenProps {
  snapshot: NativeCoreStateSnapshot;
  offlineMode: boolean;
  onJourneyStarted: (next: NativeCoreStateSnapshot) => void;
  onBack: () => void;
}

const DEFAULT_SUGGESTIONS: Array<{
  category: "home" | "college" | "work";
  label: string;
  mode: RouteMode;
}> = [
  { category: "home", label: "Home", mode: "driving" },
  { category: "college", label: "College", mode: "transit" },
  { category: "work", label: "Work", mode: "driving" }
];

export function JourneySetupScreen({
  snapshot,
  offlineMode,
  onJourneyStarted,
  onBack
}: JourneySetupScreenProps) {
  const [savedDestinations, setSavedDestinations] = useState<NativeSavedDestination[]>(() =>
    KavachCore.listSavedDestinations()
  );
  const [recentDestinations] = useState<NativeRecentDestination[]>(() =>
    KavachCore.listRecentDestinations()
  );

  const originLat = snapshot.latestLocation?.latitude ?? 28.6139;
  const originLng = snapshot.latestLocation?.longitude ?? 77.209;

  const [destName, setDestName] = useState("Home");
  const [destAddress, setDestAddress] = useState("");
  const [destLat, setDestLat] = useState<number>(originLat + 0.015);
  const [destLng, setDestLng] = useState<number>(originLng + 0.015);
  const [selectedDestId, setSelectedDestId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<"home" | "college" | "work" | "custom">(
    "custom"
  );
  const [geofenceRadiusM, setGeofenceRadiusM] = useState<number>(150);
  const [routeMode, setRouteMode] = useState<RouteMode>("driving");
  const [showDropPinMap, setShowDropPinMap] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<DestinationSearchResult[]>([]);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [searchAttribution, setSearchAttribution] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionStatus = KavachCore.getSessionStatus();
  const authHeader = KavachCore.getTileAuthHeader();

  useEffect(() => {
    configurePrivateTileAuth(sessionStatus.baseUrl, offlineMode ? null : authHeader);
  }, [sessionStatus.baseUrl, authHeader, offlineMode]);

  const mapStyle = useMemo(
    () => resolvePrivateMapStyle(sessionStatus.baseUrl, "day", offlineMode),
    [sessionStatus.baseUrl, offlineMode]
  );

  const offlineEstimate = useMemo(
    () =>
      KavachCore.estimateOfflineRoute({
        originLat,
        originLng,
        destLat,
        destLng,
        mode: routeMode
      }),
    [originLat, originLng, destLat, destLng, routeMode]
  );

  const [onlineEstimate, setOnlineEstimate] = useState<ReturnType<
    typeof KavachCore.estimateOfflineRoute
  > | null>(null);

  useEffect(() => {
    let cancelled = false;
    setOnlineEstimate(null);
    if (offlineMode || !sessionStatus.authenticated) {
      return;
    }
    void KavachCore.estimateRoute({
      originLat,
      originLng,
      destLat,
      destLng,
      mode: routeMode,
      allowOnline: true
    })
      .then((res) => {
        if (!cancelled) {
          setOnlineEstimate(res);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [originLat, originLng, destLat, destLng, routeMode, offlineMode, sessionStatus.authenticated]);

  const estimate = onlineEstimate ?? offlineEstimate;

  const handleSelectSaved = (dest: NativeSavedDestination) => {
    setSelectedDestId(dest.id);
    setDestName(dest.name);
    setDestAddress(dest.address ?? "");
    setDestLat(dest.latitude);
    setDestLng(dest.longitude);
    setGeofenceRadiusM(dest.geofenceRadiusM);
    setRouteMode(dest.preferredRouteMode);
    setSelectedCategory(dest.category);
    setErrorMsg(null);
  };

  const handleSelectRecent = (dest: NativeRecentDestination) => {
    setSelectedDestId(null);
    setDestName(dest.name);
    setDestAddress(dest.address ?? "");
    setDestLat(dest.latitude);
    setDestLng(dest.longitude);
    setGeofenceRadiusM(dest.geofenceRadiusM);
    setRouteMode(dest.preferredRouteMode);
    setSelectedCategory("custom");
    setErrorMsg(null);
  };

  const handleSelectDefaultSuggestion = (item: (typeof DEFAULT_SUGGESTIONS)[number]) => {
    const existing = savedDestinations.find((d) => d.category === item.category);
    if (existing) {
      handleSelectSaved(existing);
      return;
    }
    setSelectedDestId(null);
    setSelectedCategory(item.category);
    setDestName(item.label);
    setRouteMode(item.mode);
    setShowDropPinMap(true);
    setSearchStatus(`Pin or search coordinates to save "${item.label}"`);
  };

  const handleUseCurrentLocation = () => {
    if (!snapshot.latestLocation) {
      setErrorMsg("No current GPS fix available yet");
      return;
    }
    setSelectedDestId(null);
    setDestName("Current Spot");
    setDestLat(snapshot.latestLocation.latitude);
    setDestLng(snapshot.latestLocation.longitude);
    setErrorMsg(null);
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchStatus("Enter at least 2 characters to search");
      return;
    }
    if (offlineMode || !sessionStatus.baseUrl || !authHeader) {
      setSearchStatus("Offline or unauthenticated — use Saved, Recent, or Drop-a-Pin");
      return;
    }
    setSearchStatus("Searching via KAVACH geocoder...");
    try {
      const url = `${sessionStatus.baseUrl.replace(/\/+$/, "")}/api/v1/destinations/search?q=${encodeURIComponent(q)}&lat=${originLat}&lng=${originLng}&limit=5`;
      const res = await fetch(url, {
        headers: { Authorization: authHeader }
      });
      if (!res.ok) {
        setSearchStatus(`Geocoder unavailable (HTTP ${res.status}) — use offline pin`);
        return;
      }
      const data = (await res.json()) as {
        results: DestinationSearchResult[];
        attribution: string;
        cached: boolean;
      };
      setSearchResults(data.results);
      setSearchAttribution(data.attribution);
      setSearchStatus(
        data.results.length > 0
          ? `${data.results.length} results (${data.cached ? "cached" : "live"})`
          : "No matches found"
      );
    } catch {
      setSearchStatus("Network unavailable — use Saved, Recent, or Drop-a-Pin");
    }
  };

  const handleSaveDestination = () => {
    const saved = KavachCore.saveDestination({
      id: selectedDestId,
      name: destName.trim() || "Saved Place",
      address: destAddress.trim() || null,
      latitude: destLat,
      longitude: destLng,
      geofenceRadiusM,
      preferredRouteMode: routeMode,
      category: selectedCategory,
      isDefault: selectedCategory !== "custom"
    });
    if (saved) {
      setSelectedDestId(saved.id);
      setSavedDestinations(KavachCore.listSavedDestinations());
    }
  };

  const handleStartJourney = () => {
    if (!destName.trim()) {
      setErrorMsg("Enter a destination name");
      return;
    }
    try {
      const next = KavachCore.startJourney({
        destinationId: selectedDestId,
        destinationName: destName.trim(),
        destLat,
        destLng,
        geofenceRadiusM,
        originLat,
        originLng,
        preferredRouteMode: routeMode
      });
      if (next) {
        onJourneyStarted(next);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to start journey");
    }
  };

  const pinFeatureCollection = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [destLng, destLat]
          },
          properties: { label: destName }
        }
      ]
    }),
    [destLng, destLat, destName]
  );

  const etaFormatted = new Date(estimate.estimatedArrivalWallMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Journey Setup</Text>
        <Pressable testID="journey-setup-back-btn" style={styles.chipBtn} onPress={onBack}>
          <Text style={styles.chipText}>Back</Text>
        </Pressable>
      </View>

      <Text style={styles.note}>
        Journeys start immediately when you tap Start — no manual departure time required.
      </Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Quick Suggestions & Saved Places</Text>
        <View style={styles.chipRow}>
          {DEFAULT_SUGGESTIONS.map((item) => (
            <Pressable
              key={item.category}
              testID={`suggestion-${item.category}`}
              style={[
                styles.chipBtn,
                selectedCategory === item.category ? styles.chipActive : null
              ]}
              onPress={() => handleSelectDefaultSuggestion(item)}
            >
              <Text style={styles.chipText}>{item.label}</Text>
            </Pressable>
          ))}
          <Pressable
            testID="use-current-location-dest-btn"
            style={styles.chipBtn}
            onPress={handleUseCurrentLocation}
          >
            <Text style={styles.chipText}>Current Location</Text>
          </Pressable>
          <Pressable
            testID="toggle-drop-pin-btn"
            style={[styles.chipBtn, showDropPinMap ? styles.chipActive : null]}
            onPress={() => setShowDropPinMap((prev) => !prev)}
          >
            <Text style={styles.chipText}>{showDropPinMap ? "Hide Pin Map" : "Drop a Pin"}</Text>
          </Pressable>
        </View>

        {savedDestinations.length > 0 ? (
          <View style={styles.listBlock}>
            <Text style={styles.subLabel}>Saved</Text>
            {savedDestinations.map((dest) => (
              <Pressable
                key={dest.id}
                testID={`saved-dest-${dest.id}`}
                style={styles.listRow}
                onPress={() => handleSelectSaved(dest)}
              >
                <Text style={styles.listTitle}>{dest.name}</Text>
                <Text style={styles.listMeta}>
                  {dest.latitude.toFixed(4)}, {dest.longitude.toFixed(4)} · {dest.geofenceRadiusM}m
                  · {dest.preferredRouteMode}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {recentDestinations.length > 0 ? (
          <View style={styles.listBlock}>
            <Text style={styles.subLabel}>Recent</Text>
            {recentDestinations.slice(0, 4).map((recent) => (
              <Pressable
                key={recent.id}
                testID={`recent-dest-${recent.id}`}
                style={styles.listRow}
                onPress={() => handleSelectRecent(recent)}
              >
                <Text style={styles.listTitle}>{recent.name}</Text>
                <Text style={styles.listMeta}>
                  {recent.latitude.toFixed(4)}, {recent.longitude.toFixed(4)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Search Destination</Text>
        <View style={styles.searchRow}>
          <TextInput
            testID="destination-search-input"
            style={[styles.input, { flex: 1 }]}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search place or landmark..."
          />
          <Pressable
            testID="destination-search-btn"
            style={styles.searchBtn}
            onPress={handleSearch}
          >
            <Text style={styles.searchBtnText}>Search</Text>
          </Pressable>
        </View>
        {searchStatus ? <Text style={styles.listMeta}>{searchStatus}</Text> : null}
        {searchAttribution ? <Text style={styles.attrText}>{searchAttribution}</Text> : null}
        {searchResults.map((res) => (
          <Pressable
            key={res.placeId}
            testID={`search-result-${res.placeId}`}
            style={styles.listRow}
            onPress={() => {
              setSelectedDestId(null);
              setDestName(res.name);
              setDestAddress(res.displayName);
              setDestLat(res.latitude);
              setDestLng(res.longitude);
              setSelectedCategory("custom");
            }}
          >
            <Text style={styles.listTitle}>{res.name}</Text>
            <Text style={styles.listMeta}>{res.displayName}</Text>
          </Pressable>
        ))}
      </View>

      {showDropPinMap ? (
        <View style={styles.mapFrame}>
          <Text style={styles.subLabel}>Tap map to drop destination pin</Text>
          <Map
            style={styles.map}
            mapStyle={mapStyle}
            compass={false}
            logo={false}
            attribution={false}
            onPress={(event) => {
              const coords = (event as { geometry?: { coordinates?: number[] } }).geometry
                ?.coordinates;
              if (Array.isArray(coords) && coords.length >= 2) {
                setDestLng(Number(coords[0]));
                setDestLat(Number(coords[1]));
              }
            }}
          >
            <Camera initialViewState={{ center: [destLng, destLat], zoom: 13, pitch: 0 }} />
            <GeoJSONSource id="drop-pin-src" data={pinFeatureCollection}>
              <Layer
                id="drop-pin-layer"
                type="circle"
                paint={{
                  "circle-radius": 9,
                  "circle-color": "#dc2626",
                  "circle-stroke-width": 2,
                  "circle-stroke-color": "#ffffff"
                }}
              />
            </GeoJSONSource>
          </Map>
          <Text style={styles.attrText}>© OpenStreetMap contributors</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Destination & Mode</Text>
        <TextInput
          testID="destination-name-input"
          style={styles.input}
          value={destName}
          onChangeText={setDestName}
          placeholder="Destination label"
        />
        <Text style={styles.listMeta}>
          Coordinates: {destLat.toFixed(5)}, {destLng.toFixed(5)}
        </Text>

        <View style={styles.chipRow}>
          {(["driving", "walking", "transit"] as const).map((mode) => (
            <Pressable
              key={mode}
              testID={`mode-${mode}`}
              style={[styles.chipBtn, routeMode === mode ? styles.chipActive : null]}
              onPress={() => setRouteMode(mode)}
            >
              <Text style={styles.chipText}>{mode}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.chipRow}>
          {[100, 150, 300].map((radius) => (
            <Pressable
              key={radius}
              testID={`geofence-${radius}`}
              style={[styles.chipBtn, geofenceRadiusM === radius ? styles.chipActive : null]}
              onPress={() => setGeofenceRadiusM(radius)}
            >
              <Text style={styles.chipText}>Arrive {radius}m</Text>
            </Pressable>
          ))}
          <Pressable
            testID="save-destination-btn"
            style={styles.chipBtn}
            onPress={handleSaveDestination}
          >
            <Text style={styles.chipText}>Save Place</Text>
          </Pressable>
        </View>
      </View>

      <View testID="route-preview-card" style={styles.previewCard}>
        <Text style={styles.sectionTitle}>Route Preview & ETA</Text>
        <Text style={styles.previewMain}>
          ~{(estimate.distanceMeters / 1000).toFixed(2)} km ·{" "}
          {Math.round(estimate.durationSeconds / 60)} min · ETA {etaFormatted}
        </Text>
        <Text testID="eta-source-label" style={styles.etaSource}>
          ETA Source: {estimate.routingSource} ({estimate.routingMode.toUpperCase()} ·{" "}
          {estimate.trafficAware ? "Traffic-Aware" : "No Live Traffic"}) · Confidence:{" "}
          {estimate.confidence.toUpperCase()}
        </Text>
        <Text style={styles.listMeta}>
          Calculated: {new Date(estimate.calculatedAtWallMs).toLocaleTimeString()} ·{" "}
          {estimate.disclaimer}
        </Text>
      </View>

      {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

      <Pressable testID="start-journey-btn" style={styles.startBtn} onPress={handleStartJourney}>
        <Text style={styles.startBtnText}>Start Journey</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  note: { fontSize: 12, color: "#475569" },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    gap: 8
  },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  subLabel: { fontSize: 12, fontWeight: "600", color: "#475569" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chipBtn: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6
  },
  chipActive: { backgroundColor: "#bfdbfe", borderWidth: 1, borderColor: "#2563eb" },
  chipText: { fontSize: 12, fontWeight: "600", color: "#0f172a" },
  listBlock: { gap: 4, marginTop: 4 },
  listRow: {
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: "#f8fafc",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#e2e8f0"
  },
  listTitle: { fontSize: 13, fontWeight: "600", color: "#0f172a" },
  listMeta: { fontSize: 11, color: "#475569" },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: "#ffffff"
  },
  searchBtn: {
    backgroundColor: "#0f172a",
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 6
  },
  searchBtnText: { color: "#ffffff", fontSize: 12, fontWeight: "700" },
  attrText: { fontSize: 10, color: "#64748b" },
  mapFrame: {
    height: 200,
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff",
    padding: 6,
    gap: 4
  },
  map: { flex: 1 },
  previewCard: {
    backgroundColor: "#fffbeb",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#f59e0b",
    gap: 4
  },
  previewMain: { fontSize: 15, fontWeight: "700", color: "#92400e" },
  etaSource: { fontSize: 12, fontWeight: "600", color: "#78350f" },
  errorText: { fontSize: 12, color: "#b91c1c", fontWeight: "600" },
  startBtn: {
    backgroundColor: "#047857",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center"
  },
  startBtnText: { color: "#ffffff", fontSize: 15, fontWeight: "700" }
});
