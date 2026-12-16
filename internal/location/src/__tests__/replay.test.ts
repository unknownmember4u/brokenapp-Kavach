import { afterEach, describe, expect, it } from "vitest";
import { buildReplayTrajectory, parseGpxTrack, parseNmeaSentences } from "../replay.js";

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk><trkseg>
    <trkpt lat="28.613900" lon="77.209000"><ele>216</ele><time>2026-12-16T06:00:00.000Z</time></trkpt>
    <trkpt lat="28.614200" lon="77.209300"><ele>217</ele><time>2026-12-16T06:00:05.000Z</time></trkpt>
    <trkpt lat="28.614500" lon="77.209600"><ele>218</ele><time>2026-12-16T06:00:10.000Z</time></trkpt>
    <trkpt lat="28.614800" lon="77.209900"><ele>219</ele><time>2026-12-16T06:00:15.000Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

const SAMPLE_NMEA = `
$GPGGA,060000.00,2836.8340,N,07712.5400,E,1,08,1.2,216.0,M,,,,*00
$GPRMC,060005.00,A,2836.8500,N,07712.5600,E,10.0,090.0,161226,,,A*00
`;

describe("@kavach/location debug replay harness", () => {
  const prevEnv = process.env["NODE_ENV"];

  afterEach(() => {
    process.env["NODE_ENV"] = prevEnv;
  });

  it("parses GPX and NMEA tracks and injects noise, jumps, dropouts, and accuracy overrides", () => {
    process.env["NODE_ENV"] = "test";
    const gpxPoints = parseGpxTrack(SAMPLE_GPX);
    expect(gpxPoints).toHaveLength(4);

    const nmeaPoints = parseNmeaSentences(SAMPLE_NMEA);
    expect(nmeaPoints).toHaveLength(2);
    expect(nmeaPoints[0]?.latitude).toBeCloseTo(28.6139, 3);
    expect(nmeaPoints[1]?.speed).toBeCloseTo(5.144, 2);

    const replayed = buildReplayTrajectory(gpxPoints, {
      seed: 7,
      noiseMeters: 15,
      jumpIndices: [1],
      dropoutIndices: [2],
      accuracyOverrides: { 3: 88 }
    });

    expect(replayed).toHaveLength(3);
    expect(replayed[1]?.latitude).toBeGreaterThan(29.0); // Jump injected
    expect(replayed[2]?.accuracy).toBe(88); // Accuracy override applied
    expect(replayed[0]?.isMock).toBe(true);
  });

  it("refuses to run in production mode", () => {
    process.env["NODE_ENV"] = "production";
    expect(() => parseGpxTrack(SAMPLE_GPX)).toThrow("disabled in production");
  });
});
