export const MODULE_ID = "internal/notifications" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "stub";
}

/**
 * SSE fan-out, Web Push dispatch, and retry job queue module (Phase 2/6)
 */
export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "SSE fan-out, Web Push dispatch, and retry job queue module (Phase 2/6)",
  phaseStatus: "stub"
};
