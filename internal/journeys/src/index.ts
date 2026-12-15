export const MODULE_ID = "internal/journeys" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Journey state machine persistence and coordination domain module (Phase 4)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Journey state machine persistence and coordination domain module (Phase 4)",
  phaseStatus: "stub"
};
