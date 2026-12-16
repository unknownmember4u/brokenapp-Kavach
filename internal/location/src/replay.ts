import { generateUuidV7, type LocationRecord } from "@kavach/shared-types";

function readNodeEnv(): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.["NODE_ENV"];
}

export interface ReplayWaypoint {
  latitude: number;
  longitude: number;
  altitude: number | null;
  speed: number | null;
  bearing: number | null;
  accuracy: number;
  recordedAt: string;
}

export interface ReplayFaultOptions {
  seed?: number;
  noiseMeters?: number;
  jumpIndices?: number[];
  jumpOffsetDegrees?: number;
  dropoutIndices?: number[];
  accuracyOverrides?: Record<number, number>;
  deviceId?: string;
}

export function assertDebugReplayAllowed(nodeEnv: string | undefined = readNodeEnv()): void {
  if (nodeEnv === "production") {
    throw new Error("GPX/NMEA replay harness is debug-only and disabled in production");
  }
}

export function parseGpxTrack(
  gpxXml: string,
  baseStartMs = Date.UTC(2026, 11, 16, 6, 0, 0)
): ReplayWaypoint[] {
  assertDebugReplayAllowed();
  const points: ReplayWaypoint[] = [];
  const trkptRegex =
    /<trkpt\b[^>]*lat=["']([^"']+)["'][^>]*lon=["']([^"']+)["'][^>]*>([\s\S]*?)<\/trkpt>/gi;

  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = trkptRegex.exec(gpxXml)) !== null) {
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    const inner = match[3] ?? "";
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleMatch = /<ele>([^<]+)<\/ele>/i.exec(inner);
    const timeMatch = /<time>([^<]+)<\/time>/i.exec(inner);
    const speedMatch = /<speed>([^<]+)<\/speed>/i.exec(inner);

    const altitude = eleMatch ? Number(eleMatch[1]) : null;
    const speed = speedMatch ? Number(speedMatch[1]) : null;
    const recordedAt =
      timeMatch && Number.isFinite(Date.parse(timeMatch[1] ?? ""))
        ? new Date(Date.parse(timeMatch[1] ?? "")).toISOString()
        : new Date(baseStartMs + idx * 3000).toISOString();

    points.push({
      latitude: lat,
      longitude: lon,
      altitude: altitude !== null && Number.isFinite(altitude) ? altitude : null,
      speed: speed !== null && Number.isFinite(speed) ? speed : null,
      bearing: null,
      accuracy: 8,
      recordedAt
    });
    idx += 1;
  }

  return points;
}

function nmeaCoordToDecimal(raw: string, hemisphere: string): number | null {
  if (!raw || !hemisphere) return null;
  const val = Number(raw);
  if (!Number.isFinite(val)) return null;
  const degDigits = hemisphere === "N" || hemisphere === "S" ? 2 : 3;
  const deg = Number(raw.slice(0, degDigits));
  const min = Number(raw.slice(degDigits));
  if (!Number.isFinite(deg) || !Number.isFinite(min)) return null;
  const decimal = deg + min / 60;
  return hemisphere === "S" || hemisphere === "W" ? -decimal : decimal;
}

export function parseNmeaSentences(
  nmeaText: string,
  baseStartMs = Date.UTC(2026, 11, 16, 6, 0, 0)
): ReplayWaypoint[] {
  assertDebugReplayAllowed();
  const points: ReplayWaypoint[] = [];
  const lines = nmeaText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("$"));

  let idx = 0;
  for (const line of lines) {
    const body = line.split("*")[0] ?? "";
    const parts = body.split(",");
    const sentence = parts[0] ?? "";

    if (sentence.endsWith("GGA") && parts.length >= 10) {
      const lat = nmeaCoordToDecimal(parts[2] ?? "", parts[3] ?? "");
      const lon = nmeaCoordToDecimal(parts[4] ?? "", parts[5] ?? "");
      const fixQuality = Number(parts[6] ?? "0");
      const hdop = Number(parts[8] ?? "1.5");
      const alt = Number(parts[9] ?? "");
      if (lat !== null && lon !== null && fixQuality > 0) {
        points.push({
          latitude: lat,
          longitude: lon,
          altitude: Number.isFinite(alt) ? alt : null,
          speed: null,
          bearing: null,
          accuracy: Number.isFinite(hdop) ? Math.max(4, hdop * 5) : 10,
          recordedAt: new Date(baseStartMs + idx * 3000).toISOString()
        });
        idx += 1;
      }
    } else if (sentence.endsWith("RMC") && parts.length >= 9) {
      const status = parts[2];
      const lat = nmeaCoordToDecimal(parts[3] ?? "", parts[4] ?? "");
      const lon = nmeaCoordToDecimal(parts[5] ?? "", parts[6] ?? "");
      const knots = Number(parts[7] ?? "0");
      const course = Number(parts[8] ?? "");
      if (status === "A" && lat !== null && lon !== null) {
        points.push({
          latitude: lat,
          longitude: lon,
          altitude: null,
          speed: Number.isFinite(knots) ? knots * 0.514444 : null,
          bearing: Number.isFinite(course) && course >= 0 && course <= 360 ? course : null,
          accuracy: 8,
          recordedAt: new Date(baseStartMs + idx * 3000).toISOString()
        });
        idx += 1;
      }
    }
  }

  return points;
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function buildReplayTrajectory(
  waypoints: ReplayWaypoint[],
  options: ReplayFaultOptions = {}
): LocationRecord[] {
  assertDebugReplayAllowed();
  const rand = createPrng(options.seed ?? 42);
  const dropouts = new Set(options.dropoutIndices ?? []);
  const jumps = new Set(options.jumpIndices ?? []);
  const noiseMeters = options.noiseMeters ?? 0;
  const jumpOffset = options.jumpOffsetDegrees ?? 0.45; // ~50 km jump
  const deviceId = options.deviceId ?? "01941234-5678-4000-8000-000000000099";

  const records: LocationRecord[] = [];
  let seq = 1;

  for (let i = 0; i < waypoints.length; i += 1) {
    if (dropouts.has(i)) continue;
    const wp = waypoints[i];
    if (!wp) continue;

    let lat = wp.latitude;
    let lng = wp.longitude;

    if (noiseMeters > 0) {
      const dLat = ((rand() * 2 - 1) * noiseMeters) / 111_320;
      const dLng =
        ((rand() * 2 - 1) * noiseMeters) /
        Math.max(1e-5, 111_320 * Math.cos((lat * Math.PI) / 180));
      lat = Math.max(-90, Math.min(90, lat + dLat));
      lng = Math.max(-180, Math.min(180, lng + dLng));
    }

    if (jumps.has(i)) {
      lat = Math.max(-90, Math.min(90, lat + jumpOffset));
      lng = Math.max(-180, Math.min(180, lng + jumpOffset));
    }

    const accuracy = options.accuracyOverrides?.[i] ?? wp.accuracy;

    records.push({
      id: generateUuidV7(Date.parse(wp.recordedAt) || Date.now()),
      deviceId,
      clientSeq: seq,
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      accuracy,
      altitude: wp.altitude,
      speed: wp.speed,
      bearing: wp.bearing,
      provider: "debug_replay",
      isMock: true,
      batteryLevel: 85,
      networkStatus: "online_wifi",
      recordedAt: wp.recordedAt
    });
    seq += 1;
  }

  return records;
}
