import { describe, expect, it } from "vitest";
import { describeLocationFreshness } from "../locationStatus.js";

describe("@kavach/dashboard honest location freshness", () => {
  it("reports unavailable when age or accuracy is missing", () => {
    const status = describeLocationFreshness(null, null);
    expect(status.state).toBe("UNAVAILABLE");
    expect(status.isLive).toBe(false);
  });

  it("marks aged fixes as STALE and never live", () => {
    const status = describeLocationFreshness(185, 6);
    expect(status.state).toBe("STALE");
    expect(status.isLive).toBe(false);
    expect(status.badgeText).toContain("185s");
  });

  it("distinguishes HIGH_CONFIDENCE, ACCEPTABLE, and LOW_CONFIDENCE by accuracy", () => {
    expect(describeLocationFreshness(4, 12).state).toBe("HIGH_CONFIDENCE");
    expect(describeLocationFreshness(4, 35).state).toBe("ACCEPTABLE");
    expect(describeLocationFreshness(4, 90).state).toBe("LOW_CONFIDENCE");
    expect(describeLocationFreshness(4, 90).isLive).toBe(false);
  });
});
