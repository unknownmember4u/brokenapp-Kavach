export const MODULE_ID = "internal/devices" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Device registration, heartbeat, and revocation domain module (Phase 2)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Device registration, heartbeat, and revocation domain module (Phase 2)",
  phaseStatus: "stub"
};
