import { describe, expect, it } from "vitest";
import { describeLocationFreshness } from "../locationStatus.js";
import { isTabHidden } from "../MapPanel.js";

describe("@kavach/dashboard honest location freshness & visibility", () => {
  it("reports unavailable when age or accuracy is missing", () => {
    const status = describeLocationFreshness(null, null);
    expect(status.state).toBe("UNAVAILABLE");
    expect(status.displayStatus).toBe("UNAVAILABLE");
    expect(status.isLive).toBe(false);
  });

  it("marks delayed and stale fixes honestly and never marks stale as live", () => {
    const delayed = describeLocationFreshness(45, 8);
    expect(delayed.displayStatus).toBe("DELAYED");
    expect(delayed.isLive).toBe(false);

    const stale = describeLocationFreshness(185, 6);
    expect(stale.state).toBe("STALE");
    expect(stale.displayStatus).toBe("STALE");
    expect(stale.isLive).toBe(false);
    expect(stale.badgeText).toContain("185s");
  });

  it("distinguishes HIGH_CONFIDENCE, ACCEPTABLE, and LOW_CONFIDENCE by accuracy", () => {
    expect(describeLocationFreshness(4, 12).state).toBe("HIGH_CONFIDENCE");
    expect(describeLocationFreshness(4, 35).state).toBe("ACCEPTABLE");
    expect(describeLocationFreshness(4, 90).state).toBe("LOW_CONFIDENCE");
    expect(describeLocationFreshness(4, 90).isLive).toBe(false);
  });

  it("pauses rendering when tab visibility reports hidden", () => {
    expect(isTabHidden({ hidden: true })).toBe(true);
    expect(isTabHidden({ hidden: false })).toBe(false);
  });
});
