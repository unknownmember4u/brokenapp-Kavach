import { describe, expect, it } from "vitest";
import { classifyHorizontalAccuracy, generateUuidV7, isValidUuidV7 } from "../index.js";

describe("@kavach/shared-types", () => {
  it("generates valid RFC 9562 UUIDv7 strings with monotonic prefix", () => {
    const first = generateUuidV7(1_700_000_000_000);
    const second = generateUuidV7(1_700_000_000_100);

    expect(isValidUuidV7(first)).toBe(true);
    expect(isValidUuidV7(second)).toBe(true);
    expect(first < second).toBe(true);
  });

  it("rejects non-v7 UUIDs and malformed identifiers", () => {
    expect(isValidUuidV7("550e8400-e29b-41d4-a716-446655440000")).toBe(false);
    expect(isValidUuidV7("not-a-uuid")).toBe(false);
  });

  it("classifies horizontal accuracy according to PRD Section 4.2", () => {
    expect(classifyHorizontalAccuracy(3.2)).toBe("excellent");
    expect(classifyHorizontalAccuracy(5)).toBe("excellent");
    expect(classifyHorizontalAccuracy(8.5)).toBe("good");
    expect(classifyHorizontalAccuracy(25)).toBe("moderate");
    expect(classifyHorizontalAccuracy(40)).toBe("low");
    expect(classifyHorizontalAccuracy(75)).toBe("poor");
    expect(classifyHorizontalAccuracy(-1)).toBe("poor");
    expect(classifyHorizontalAccuracy(Number.NaN)).toBe("poor");
  });
});
