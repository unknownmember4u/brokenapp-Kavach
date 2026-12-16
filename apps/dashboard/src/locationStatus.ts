import {
  classifyLocationDisplayStatus,
  type LocationDisplayStatus,
  type LocationQualityState
} from "@kavach/shared-types";

export interface HonestLocationStatus {
  state: LocationQualityState;
  displayStatus: LocationDisplayStatus;
  badgeText: string;
  warningText: string | null;
  isLive: boolean;
}

export function describeLocationFreshness(
  ageSeconds: number | null,
  accuracyMeters: number | null,
  isMock = false
): HonestLocationStatus {
  const ageMs = ageSeconds !== null ? ageSeconds * 1000 : null;
  const classified = classifyLocationDisplayStatus({
    ageMs,
    accuracyMeters,
    isMock
  });

  if (classified.status === "UNAVAILABLE") {
    return {
      state: "UNAVAILABLE",
      displayStatus: "UNAVAILABLE",
      badgeText: "Location unavailable — awaiting primary device fix",
      warningText: classified.warningText,
      isLive: false
    };
  }

  if (classified.status === "STALE") {
    return {
      state: "STALE",
      displayStatus: "STALE",
      badgeText: `STALE · ${Math.round(ageSeconds ?? 0)}s old`,
      warningText: classified.warningText,
      isLive: false
    };
  }

  if (classified.status === "DELAYED") {
    return {
      state: "ACCEPTABLE",
      displayStatus: "DELAYED",
      badgeText: `DELAYED · ${Math.round(ageSeconds ?? 0)}s ago (±${Math.round(accuracyMeters ?? 0)}m)`,
      warningText: classified.warningText,
      isLive: false
    };
  }

  if ((accuracyMeters ?? 0) <= 25) {
    return {
      state: "HIGH_CONFIDENCE",
      displayStatus: "LIVE",
      badgeText: `LIVE · ±${Math.round(accuracyMeters ?? 0)}m`,
      warningText: classified.warningText,
      isLive: true
    };
  }

  if ((accuracyMeters ?? 0) <= 50) {
    return {
      state: "ACCEPTABLE",
      displayStatus: "LIVE",
      badgeText: `LIVE (Approximate) · ±${Math.round(accuracyMeters ?? 0)}m`,
      warningText: classified.warningText,
      isLive: true
    };
  }

  return {
    state: "LOW_CONFIDENCE",
    displayStatus: "LIVE",
    badgeText: `Low GPS confidence · ±${Math.round(accuracyMeters ?? 0)}m`,
    warningText: classified.warningText,
    isLive: false
  };
}
