export const MODULE_ID = "internal/eta" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * ETA calculation, stabilization, and offline fallback coordination module (Phase 5)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "ETA calculation, stabilization, and offline fallback coordination module (Phase 5)",
  phaseStatus: "stub"
};
