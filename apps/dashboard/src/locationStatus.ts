import type { LocationQualityState } from "@kavach/shared-types";

export interface HonestLocationStatus {
  state: LocationQualityState;
  badgeText: string;
  isLive: boolean;
}

export function describeLocationFreshness(
  ageSeconds: number | null,
  accuracyMeters: number | null
): HonestLocationStatus {
  if (ageSeconds === null || accuracyMeters === null) {
    return {
      state: "UNAVAILABLE",
      badgeText: "Location unavailable — awaiting primary device fix",
      isLive: false
    };
  }

  if (ageSeconds > 120) {
    return {
      state: "STALE",
      badgeText: `Stale location (${Math.round(ageSeconds)}s old)`,
      isLive: false
    };
  }

  if (accuracyMeters <= 25) {
    return {
      state: "HIGH_CONFIDENCE",
      badgeText: `Live · ±${Math.round(accuracyMeters)}m`,
      isLive: true
    };
  }

  if (accuracyMeters <= 50) {
    return {
      state: "ACCEPTABLE",
      badgeText: `Approximate · ±${Math.round(accuracyMeters)}m`,
      isLive: true
    };
  }

  return {
    state: "LOW_CONFIDENCE",
    badgeText: `Low GPS confidence · ±${Math.round(accuracyMeters)}m`,
    isLive: false
  };
}
