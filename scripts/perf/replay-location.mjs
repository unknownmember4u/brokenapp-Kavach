#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { evaluateRecordedTripEta } from "../../internal/eta/dist/index.js";
import {
  assertDebugReplayAllowed,
  buildReplayTrajectory,
  parseGpxTrack,
  parseNmeaSentences
} from "../../internal/location/dist/replay.js";

assertDebugReplayAllowed();

const args = process.argv.slice(2);
const evaluateEta = args.includes("--evaluate-eta");
const positional = args.filter((a) => a !== "--evaluate-eta");
const inputPath = positional[0];
const noiseMeters = Number(positional[1] ?? "5");

if (!inputPath) {
  process.stderr.write(
    "Usage: node scripts/perf/replay-location.mjs [--evaluate-eta] <track.gpx|track.nmea> [noiseMeters]\n"
  );
  process.exit(1);
}

const raw = readFileSync(path.resolve(inputPath), "utf8");
const waypoints = inputPath.toLowerCase().endsWith(".gpx")
  ? parseGpxTrack(raw)
  : parseNmeaSentences(raw);

const records = buildReplayTrajectory(waypoints, {
  noiseMeters: Number.isFinite(noiseMeters) ? noiseMeters : 5,
  jumpIndices: waypoints.length > 6 ? [4] : [],
  dropoutIndices: waypoints.length > 8 ? [6] : [],
  accuracyOverrides: waypoints.length > 4 ? { 2: 75 } : {}
});

if (evaluateEta) {
  const dest = waypoints[waypoints.length - 1];
  if (!dest) {
    process.stderr.write("No waypoints found in track\n");
    process.exit(1);
  }
  const routeGeometry = waypoints.map((w) => [w.longitude, w.latitude]);
  const etaReport = evaluateRecordedTripEta({
    fixes: records.map((r, idx) => ({
      latitude: r.latitude,
      longitude: r.longitude,
      accuracy: r.accuracy,
      speed: r.speed,
      recordedAt: r.recordedAt,
      isOnline: idx % 3 !== 2
    })),
    destinationLatitude: dest.latitude,
    destinationLongitude: dest.longitude,
    routeGeometry,
    mode: "driving"
  });
  process.stdout.write(`${JSON.stringify({ count: records.length, etaReport }, null, 2)}\n`);
} else {
  process.stdout.write(`${JSON.stringify({ count: records.length, records }, null, 2)}\n`);
}
