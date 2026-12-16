import { describe, expect, it } from "vitest";
import {
  ACTIVE_JOURNEY_STATES,
  DEFAULT_DESTINATION_SUGGESTIONS,
  TERMINAL_JOURNEY_STATES,
  canTransitionJourneyState,
  isActiveJourneyState,
  isTerminalJourneyState
} from "../index.js";

describe("@kavach/journeys", () => {
  it("defines all 8 PRD journey states and distinguishes active vs terminal states", () => {
    expect(ACTIVE_JOURNEY_STATES).toEqual(["active", "in_progress", "delayed", "interrupted"]);
    expect(TERMINAL_JOURNEY_STATES).toEqual(["arrived", "cancelled", "expired"]);
    expect(isActiveJourneyState("active")).toBe(true);
    expect(isActiveJourneyState("arrived")).toBe(false);
    expect(isTerminalJourneyState("cancelled")).toBe(true);
    expect(isTerminalJourneyState("delayed")).toBe(false);
  });

  it("enforces state transition matrix across active and terminal states", () => {
    expect(canTransitionJourneyState("draft", "active")).toBe(true);
    expect(canTransitionJourneyState("draft", "arrived")).toBe(false);
    expect(canTransitionJourneyState("active", "in_progress")).toBe(true);
    expect(canTransitionJourneyState("in_progress", "delayed")).toBe(true);
    expect(canTransitionJourneyState("delayed", "in_progress")).toBe(true);
    expect(canTransitionJourneyState("interrupted", "active")).toBe(true);

    for (const terminal of TERMINAL_JOURNEY_STATES) {
      expect(canTransitionJourneyState(terminal, "active")).toBe(false);
      expect(canTransitionJourneyState(terminal, "in_progress")).toBe(false);
      expect(canTransitionJourneyState(terminal, terminal)).toBe(true);
    }
  });

  it("provides Home, College, and Work default destination suggestions", () => {
    expect(DEFAULT_DESTINATION_SUGGESTIONS.map((s) => s.name)).toEqual(["Home", "College", "Work"]);
  });
});
