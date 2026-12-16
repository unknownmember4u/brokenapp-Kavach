import { generateUuidV7, type AuditEventRecord, type PaginationMeta } from "@kavach/shared-types";

export const MODULE_ID = "internal/audit" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description: "Immutable security & privileged action audit log module",
  phaseStatus: "implemented"
};

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "refreshtoken",
  "accesstoken",
  "token",
  "authorization",
  "cookie",
  "provisioningsecret",
  "secret",
  "invitationcode",
  "manualcode",
  "recoverycode",
  "approvalcode",
  "phonenumber",
  "latitude",
  "longitude",
  "lat",
  "lng"
]);

/**
 * Recursively strips sensitive credentials, secrets, phone numbers, and coordinates
 * from audit metadata before persistence or logging.
 */
export function redactAuditMetadata(
  input: Record<string, unknown>,
  depth = 0
): Record<string, unknown> {
  if (depth > 5) {
    return { truncated: true };
  }

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (REDACTED_KEYS.has(normalizedKey)) {
      output[key] = "[REDACTED]";
      continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      output[key] = redactAuditMetadata(value as Record<string, unknown>, depth + 1);
      continue;
    }
    if (Array.isArray(value)) {
      output[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? redactAuditMetadata(item as Record<string, unknown>, depth + 1)
          : item
      );
      continue;
    }
    output[key] = value;
  }
  return output;
}

export interface AppendAuditEventInput {
  id?: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditPage {
  items: AuditEventRecord[];
  pagination: PaginationMeta;
}

export interface AuditRepository {
  append(event: AuditEventRecord): Promise<void>;
  listForActor(actorId: string, cursor?: string, limit?: number): Promise<AuditPage>;
}

/**
 * Coordinates redacted security audit event persistence and queries.
 */
export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  async record(input: AppendAuditEventInput): Promise<AuditEventRecord> {
    const event: AuditEventRecord = {
      id: input.id ?? generateUuidV7(),
      actorId: input.actorId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      timestamp: input.timestamp ?? new Date().toISOString(),
      metadata: redactAuditMetadata(input.metadata ?? {})
    };
    await this.repository.append(event);
    return event;
  }

  async listForActor(actorId: string, cursor?: string, limit = 50): Promise<AuditPage> {
    const boundedLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
    return this.repository.listForActor(actorId, cursor, boundedLimit);
  }
}
