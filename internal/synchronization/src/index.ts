export const MODULE_ID = "internal/synchronization" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Offline batch sync reconciliation and clock-skew module (Phase 8)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Offline batch sync reconciliation and clock-skew module (Phase 8)",
  phaseStatus: "stub"
};
