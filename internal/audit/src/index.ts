export const MODULE_ID = "internal/audit" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Immutable security & privileged action audit log module (Phase 2/9)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Immutable security & privileged action audit log module (Phase 2/9)",
  phaseStatus: "stub"
};
