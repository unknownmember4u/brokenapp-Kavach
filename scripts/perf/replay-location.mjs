#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  assertDebugReplayAllowed,
  buildReplayTrajectory,
  parseGpxTrack,
  parseNmeaSentences
} from "../../internal/location/dist/replay.js";

assertDebugReplayAllowed();

const inputPath = process.argv[2];
const noiseMeters = Number(process.argv[3] ?? "5");
if (!inputPath) {
  process.stderr.write(
    "Usage: node scripts/perf/replay-location.mjs <track.gpx|track.nmea> [noiseMeters]\n"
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

process.stdout.write(`${JSON.stringify({ count: records.length, records }, null, 2)}\n`);
