export const MODULE_ID = "internal/contacts" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Trusted contact invitations, pairing, and revocation domain module (Phase 2)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Trusted contact invitations, pairing, and revocation domain module (Phase 2)",
  phaseStatus: "stub"
};
