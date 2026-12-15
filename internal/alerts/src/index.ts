export const MODULE_ID = "internal/alerts" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Delay escalation triggers and reminder policy domain module (Phase 6)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Delay escalation triggers and reminder policy domain module (Phase 6)",
  phaseStatus: "stub"
};
