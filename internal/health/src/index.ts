export const MODULE_ID = "internal/health" as const;

export interface ServiceLiveness {
  status: "ok";
  service: "kavach-api";
  timestamp: string;
}

export function buildServiceLiveness(now: Date = new Date()): ServiceLiveness {
  return {
    status: "ok",
    service: "kavach-api",
    timestamp: now.toISOString()
  };
}
