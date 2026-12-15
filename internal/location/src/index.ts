export const MODULE_ID = "internal/location" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * Location ingestion, staleness metadata, and bounded history domain module (Phase 2-3)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description:
    "Location ingestion, staleness metadata, and bounded history domain module (Phase 2-3)",
  phaseStatus: "stub"
};
