import type { AuditPage } from "@kavach/audit";
import type {
  CompleteProvisioningInput,
  ProvisioningStateRecord,
  SessionRecord,
  SigningKeyRecord,
  StoredUserRecord
} from "@kavach/auth";
import type { InvitationAcceptAttemptResult, PairingInvitationRecord } from "@kavach/contacts";
import type { DevicePlatform, DeviceRecord } from "@kavach/devices";
import type { JourneyEventRecord } from "@kavach/journeys";
import type { PersistedLocationRecord } from "@kavach/location";
import {
  decodePolyline,
  encodePolyline,
  type GeocodeCacheEntry,
  type RouteCacheEntry
} from "@kavach/routing";
import type {
  AuditEventRecord,
  DestinationCategory,
  DestinationSearchResult,
  DeviceHealthSnapshot,
  EtaConfidence,
  JourneyState,
  JourneySummary,
  LocationRecord,
  PermissionScope,
  RouteCoordinate,
  RouteMode,
  SavedDestination,
  TrustedContactSummary
} from "@kavach/shared-types";
import type { Redis } from "ioredis";
import type { Pool, PoolClient } from "pg";
import type { RepositoryBundle, StoredIdempotencyRecord } from "./types.js";

function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function toNullableIso(val: Date | string | null | undefined): string | null {
  return val ? toIso(val) : null;
}

function encodeCursor(timestampIso: string, id: string): string {
  return Buffer.from(JSON.stringify({ t: timestampIso, id }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { t: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      t?: unknown;
      id?: unknown;
    };
    if (typeof parsed.t === "string" && typeof parsed.id === "string") {
      return { t: parsed.t, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Creates a production RepositoryBundle backed by PostgreSQL (`pg`) and optional Redis (`ioredis`).
 */
export function createPostgresRepositoryBundle(pool: Pool, redis?: Redis): RepositoryBundle {
  const relCacheKey = (primaryUserId: string, contactUserId: string) =>
    `kavach:rel:${primaryUserId}:${contactUserId}`;

  const mapContactRow = (row: {
    id: string;
    primary_user_id: string;
    contact_user_id: string | null;
    relationship: string;
    permission_scope: PermissionScope;
    status: "pending" | "active" | "revoked";
    contact_accepted_at: Date | string | null;
    primary_confirmed_at: Date | string | null;
    accepted_at: Date | string | null;
    revoked_at: Date | string | null;
  }): TrustedContactSummary => ({
    id: row.id,
    primaryUserId: row.primary_user_id,
    contactUserId: row.contact_user_id,
    relationship: row.relationship,
    permissionScope: row.permission_scope,
    status: row.status,
    contactAcceptedAt: toNullableIso(row.contact_accepted_at),
    primaryConfirmedAt: toNullableIso(row.primary_confirmed_at),
    acceptedAt: toNullableIso(row.accepted_at),
    revokedAt: toNullableIso(row.revoked_at)
  });

  const invalidateRelationshipCache = async (primaryUserId: string, contactUserId: string) => {
    if (!redis) return;
    await redis.del(relCacheKey(primaryUserId, contactUserId));
  };

  const markSessionsRevokedCache = async (event: {
    sessionId?: string;
    familyId?: string;
    deviceId?: string | null;
    userId?: string;
  }) => {
    if (!redis) return;
    const ttlSeconds = 1200; // >= max access token TTL (15m)
    if (event.sessionId) {
      await redis.set(`kavach:revoked:session:${event.sessionId}`, "1", "EX", ttlSeconds);
    }
    if (event.familyId) {
      await redis.set(`kavach:revoked:family:${event.familyId}`, "1", "EX", ttlSeconds);
    }
    if (event.deviceId) {
      await redis.set(`kavach:revoked:device:${event.deviceId}`, "1", "EX", ttlSeconds);
    }
  };

  return {
    invalidateRelationshipCache,
    markSessionsRevokedCache,

    async close(): Promise<void> {
      if (redis) {
        await redis.quit().catch(() => redis.disconnect());
      }
      await pool.end();
    },

    auditRepo: {
      async append(event: AuditEventRecord): Promise<void> {
        await pool.query(
          `INSERT INTO audit_events (id, actor_id, action, resource_type, resource_id, timestamp, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [
            event.id,
            event.actorId,
            event.action,
            event.resourceType,
            event.resourceId,
            event.timestamp,
            JSON.stringify(event.metadata)
          ]
        );
      },

      async listForActor(actorId: string, cursor?: string, limit = 50): Promise<AuditPage> {
        const parsedCursor = cursor ? decodeCursor(cursor) : null;
        const res = await pool.query<{
          id: string;
          actor_id: string | null;
          action: string;
          resource_type: string;
          resource_id: string;
          timestamp: Date | string;
          metadata: Record<string, unknown>;
        }>(
          parsedCursor
            ? `SELECT id, actor_id, action, resource_type, resource_id, timestamp, metadata
               FROM audit_events
               WHERE actor_id = $1 AND (timestamp, id) < ($2::timestamptz, $3::uuid)
               ORDER BY timestamp DESC, id DESC
               LIMIT $4`
            : `SELECT id, actor_id, action, resource_type, resource_id, timestamp, metadata
               FROM audit_events
               WHERE actor_id = $1
               ORDER BY timestamp DESC, id DESC
               LIMIT $2`,
          parsedCursor
            ? [actorId, parsedCursor.t, parsedCursor.id, limit + 1]
            : [actorId, limit + 1]
        );

        const hasMore = res.rows.length > limit;
        const rows = res.rows.slice(0, limit);
        const items: AuditEventRecord[] = rows.map((r) => ({
          id: r.id,
          actorId: r.actor_id,
          action: r.action,
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          timestamp: toIso(r.timestamp),
          metadata: r.metadata ?? {}
        }));
        const last = items[items.length - 1];
        return {
          items,
          pagination: {
            limit,
            hasMore,
            nextCursor: hasMore && last ? encodeCursor(last.timestamp, last.id) : null
          }
        };
      }
    },

    authRepo: {
      async getProvisioningState(): Promise<ProvisioningStateRecord> {
        const res = await pool.query<{
          is_locked: boolean;
          primary_user_id: string | null;
          trusted_contact_user_id: string | null;
          completed_at: Date | string | null;
        }>(
          `SELECT is_locked, primary_user_id, trusted_contact_user_id, completed_at
           FROM provisioning_state WHERE id = TRUE`
        );
        const row = res.rows[0];
        if (!row) {
          return {
            isLocked: false,
            primaryUserId: null,
            trustedContactUserId: null,
            completedAt: null
          };
        }
        return {
          isLocked: row.is_locked,
          primaryUserId: row.primary_user_id,
          trustedContactUserId: row.trusted_contact_user_id,
          completedAt: toNullableIso(row.completed_at)
        };
      },

      async completeProvisioning(input: CompleteProvisioningInput): Promise<void> {
        await withTransaction(pool, async (client) => {
          const lockCheck = await client.query<{ is_locked: boolean }>(
            `SELECT is_locked FROM provisioning_state WHERE id = TRUE FOR UPDATE`
          );
          if (lockCheck.rows[0]?.is_locked) {
            throw new Error("Provisioning already locked");
          }

          await client.query(
            `INSERT INTO users (id, display_name, phone_number, password_hash, role, status, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $7),
                    ($8, $9, $10, $11, $12, $13, $14, $14)`,
            [
              input.primaryUser.id,
              input.primaryUser.displayName,
              input.primaryUser.phoneNumber,
              input.primaryUser.passwordHash,
              input.primaryUser.role,
              input.primaryUser.status,
              input.primaryUser.createdAt,
              input.trustedContactUser.id,
              input.trustedContactUser.displayName,
              input.trustedContactUser.phoneNumber,
              input.trustedContactUser.passwordHash,
              input.trustedContactUser.role,
              input.trustedContactUser.status,
              input.trustedContactUser.createdAt
            ]
          );

          for (const rc of input.primaryRecoveryCodeHashes) {
            await client.query(
              `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`,
              [rc.id, input.primaryUser.id, rc.codeHash]
            );
          }
          for (const rc of input.trustedContactRecoveryCodeHashes) {
            await client.query(
              `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`,
              [rc.id, input.trustedContactUser.id, rc.codeHash]
            );
          }

          await client.query(
            `UPDATE provisioning_state
             SET is_locked = TRUE,
                 primary_user_id = $1,
                 trusted_contact_user_id = $2,
                 completed_at = $3
             WHERE id = TRUE`,
            [input.primaryUser.id, input.trustedContactUser.id, input.completedAt]
          );
        });
      },

      async findUserByPhone(phoneNumber: string): Promise<StoredUserRecord | null> {
        const res = await pool.query<{
          id: string;
          display_name: string;
          phone_number: string;
          password_hash: string;
          role: "primary" | "trusted_contact";
          status: "active" | "disabled";
          created_at: Date | string;
        }>(
          `SELECT id, display_name, phone_number, password_hash, role, status, created_at
           FROM users WHERE phone_number = $1`,
          [phoneNumber]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              displayName: r.display_name,
              phoneNumber: r.phone_number,
              passwordHash: r.password_hash,
              role: r.role,
              status: r.status,
              createdAt: toIso(r.created_at)
            }
          : null;
      },

      async findUserById(userId: string): Promise<StoredUserRecord | null> {
        const res = await pool.query<{
          id: string;
          display_name: string;
          phone_number: string;
          password_hash: string;
          role: "primary" | "trusted_contact";
          status: "active" | "disabled";
          created_at: Date | string;
        }>(
          `SELECT id, display_name, phone_number, password_hash, role, status, created_at
           FROM users WHERE id = $1`,
          [userId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              displayName: r.display_name,
              phoneNumber: r.phone_number,
              passwordHash: r.password_hash,
              role: r.role,
              status: r.status,
              createdAt: toIso(r.created_at)
            }
          : null;
      },

      async createSession(session: SessionRecord): Promise<void> {
        await pool.query(
          `INSERT INTO sessions (id, user_id, device_id, family_id, token_hash, expires_at, revoked_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            session.id,
            session.userId,
            session.deviceId,
            session.familyId,
            session.tokenHash,
            session.expiresAt,
            session.revokedAt,
            session.createdAt
          ]
        );
      },

      async findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          device_id: string | null;
          family_id: string;
          token_hash: string;
          expires_at: Date | string;
          revoked_at: Date | string | null;
          created_at: Date | string;
        }>(
          `SELECT id, user_id, device_id, family_id, token_hash, expires_at, revoked_at, created_at
           FROM sessions WHERE token_hash = $1`,
          [tokenHash]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              deviceId: r.device_id,
              familyId: r.family_id,
              tokenHash: r.token_hash,
              expiresAt: toIso(r.expires_at),
              revokedAt: toNullableIso(r.revoked_at),
              createdAt: toIso(r.created_at)
            }
          : null;
      },

      async findSessionById(sessionId: string): Promise<SessionRecord | null> {
        if (redis) {
          const cachedRevoked = await redis.get(`kavach:revoked:session:${sessionId}`);
          if (cachedRevoked === "1") {
            return null;
          }
        }
        const res = await pool.query<{
          id: string;
          user_id: string;
          device_id: string | null;
          family_id: string;
          token_hash: string;
          expires_at: Date | string;
          revoked_at: Date | string | null;
          created_at: Date | string;
        }>(
          `SELECT id, user_id, device_id, family_id, token_hash, expires_at, revoked_at, created_at
           FROM sessions WHERE id = $1`,
          [sessionId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              deviceId: r.device_id,
              familyId: r.family_id,
              tokenHash: r.token_hash,
              expiresAt: toIso(r.expires_at),
              revokedAt: toNullableIso(r.revoked_at),
              createdAt: toIso(r.created_at)
            }
          : null;
      },

      async rotateSession(params): Promise<boolean> {
        return withTransaction(pool, async (client) => {
          const upd = await client.query(
            `UPDATE sessions SET revoked_at = $2
             WHERE id = $1 AND revoked_at IS NULL
             RETURNING id`,
            [params.oldSessionId, params.revokedAt]
          );
          if (upd.rowCount === 0) {
            return false;
          }
          await client.query(
            `INSERT INTO sessions (id, user_id, device_id, family_id, token_hash, expires_at, revoked_at, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              params.newSession.id,
              params.newSession.userId,
              params.newSession.deviceId,
              params.newSession.familyId,
              params.newSession.tokenHash,
              params.newSession.expiresAt,
              params.newSession.revokedAt,
              params.newSession.createdAt
            ]
          );
          await markSessionsRevokedCache({ sessionId: params.oldSessionId });
          return true;
        });
      },

      async revokeSessionFamily(familyId: string, revokedAt: string): Promise<void> {
        await pool.query(
          `UPDATE sessions SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL`,
          [familyId, revokedAt]
        );
        await markSessionsRevokedCache({ familyId });
      },

      async revokeSessionsForDevice(deviceId: string, revokedAt: string): Promise<void> {
        await pool.query(
          `UPDATE sessions SET revoked_at = $2 WHERE device_id = $1 AND revoked_at IS NULL`,
          [deviceId, revokedAt]
        );
        await markSessionsRevokedCache({ deviceId });
      },

      async revokeSessionsForUser(userId: string, revokedAt: string): Promise<void> {
        const res = await pool.query<{ id: string }>(
          `UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`,
          [userId, revokedAt]
        );
        for (const row of res.rows) {
          await markSessionsRevokedCache({ sessionId: row.id });
        }
      },

      async consumeRecoveryCode(
        userId: string,
        codeHash: string,
        usedAt: string
      ): Promise<boolean> {
        const res = await pool.query(
          `UPDATE recovery_codes SET used_at = $3
           WHERE id = (
             SELECT id FROM recovery_codes
             WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
             LIMIT 1
           )
           RETURNING id`,
          [userId, codeHash, usedAt]
        );
        return (res.rowCount ?? 0) > 0;
      }
    },

    deviceLookup: {
      async findDeviceOwnership(deviceId: string) {
        const res = await pool.query<{
          id: string;
          user_id: string;
          status: "active" | "revoked" | "replaced";
        }>(`SELECT id, user_id, status FROM devices WHERE id = $1`, [deviceId]);
        const r = res.rows[0];
        return r ? { id: r.id, userId: r.user_id, status: r.status } : null;
      }
    },

    deviceRepo: {
      async findById(deviceId: string): Promise<DeviceRecord | null> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          device_name: string;
          platform: DevicePlatform;
          push_token: string | null;
          device_public_key: string | null;
          registered_at: Date | string;
          last_seen_at: Date | string;
          status: "active" | "revoked" | "replaced";
          replaced_by_device_id: string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, user_id, device_name, platform, push_token, device_public_key,
                  registered_at, last_seen_at, status, replaced_by_device_id, revoked_at
           FROM devices WHERE id = $1`,
          [deviceId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              deviceName: r.device_name,
              platform: r.platform,
              pushToken: r.push_token,
              devicePublicKey: r.device_public_key,
              registeredAt: toIso(r.registered_at),
              lastSeenAt: toIso(r.last_seen_at),
              status: r.status,
              replacedByDeviceId: r.replaced_by_device_id,
              revokedAt: toNullableIso(r.revoked_at)
            }
          : null;
      },

      async findActiveByUserAndPlatform(userId: string, platform: DevicePlatform) {
        const res = await pool.query<{
          id: string;
          user_id: string;
          device_name: string;
          platform: DevicePlatform;
          push_token: string | null;
          device_public_key: string | null;
          registered_at: Date | string;
          last_seen_at: Date | string;
          status: "active" | "revoked" | "replaced";
          replaced_by_device_id: string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, user_id, device_name, platform, push_token, device_public_key,
                  registered_at, last_seen_at, status, replaced_by_device_id, revoked_at
           FROM devices
           WHERE user_id = $1 AND platform = $2 AND status = 'active'
           LIMIT 1`,
          [userId, platform]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              deviceName: r.device_name,
              platform: r.platform,
              pushToken: r.push_token,
              devicePublicKey: r.device_public_key,
              registeredAt: toIso(r.registered_at),
              lastSeenAt: toIso(r.last_seen_at),
              status: r.status,
              replacedByDeviceId: r.replaced_by_device_id,
              revokedAt: toNullableIso(r.revoked_at)
            }
          : null;
      },

      async createDevice(device: DeviceRecord): Promise<void> {
        await pool.query(
          `INSERT INTO devices (id, user_id, device_name, platform, push_token, device_public_key,
                                registered_at, last_seen_at, status, replaced_by_device_id, revoked_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            device.id,
            device.userId,
            device.deviceName,
            device.platform,
            device.pushToken,
            device.devicePublicKey,
            device.registeredAt,
            device.lastSeenAt,
            device.status,
            device.replacedByDeviceId,
            device.revokedAt
          ]
        );
      },

      async bindSessionDevice(sessionId: string, deviceId: string): Promise<void> {
        await pool.query(`UPDATE sessions SET device_id = $2 WHERE id = $1 AND device_id IS NULL`, [
          sessionId,
          deviceId
        ]);
      },

      async updateHeartbeat(deviceId: string, lastSeenAt: string): Promise<void> {
        await pool.query(`UPDATE devices SET last_seen_at = $2 WHERE id = $1`, [
          deviceId,
          lastSeenAt
        ]);
      },

      async revokeDevice(deviceId: string, revokedAt: string): Promise<void> {
        await pool.query(`UPDATE devices SET status = 'revoked', revoked_at = $2 WHERE id = $1`, [
          deviceId,
          revokedAt
        ]);
        await markSessionsRevokedCache({ deviceId });
      },

      async replaceActiveDevices(params): Promise<{ replacedDeviceId: string | null }> {
        return withTransaction(pool, async (client) => {
          const prev = await client.query<{ id: string }>(
            `SELECT id FROM devices
             WHERE user_id = $1 AND platform = $2 AND status = 'active'
             FOR UPDATE`,
            [params.userId, params.platform]
          );
          const replacedDeviceId = prev.rows[0]?.id ?? null;

          if (replacedDeviceId) {
            await client.query(
              `UPDATE devices
               SET status = 'replaced',
                   replaced_by_device_id = $2,
                   revoked_at = $3
               WHERE user_id = $1 AND platform = $4 AND status = 'active'`,
              [params.userId, params.newDevice.id, params.revokedAt, params.platform]
            );
          }

          await client.query(
            `INSERT INTO devices (id, user_id, device_name, platform, push_token, device_public_key,
                                  registered_at, last_seen_at, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')`,
            [
              params.newDevice.id,
              params.newDevice.userId,
              params.newDevice.deviceName,
              params.newDevice.platform,
              params.newDevice.pushToken,
              params.newDevice.devicePublicKey,
              params.newDevice.registeredAt,
              params.newDevice.lastSeenAt
            ]
          );

          return { replacedDeviceId };
        });
      }
    },

    relationshipLookup: {
      async findRelationship(primaryUserId: string, contactUserId: string) {
        if (redis) {
          const cached = await redis.get(relCacheKey(primaryUserId, contactUserId));
          if (cached) {
            return JSON.parse(cached) as TrustedContactSummary;
          }
        }
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, primary_user_id, contact_user_id, relationship, permission_scope,
                  status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at
           FROM trusted_contacts
           WHERE primary_user_id = $1 AND contact_user_id = $2
           ORDER BY (status = 'active') DESC, created_at DESC
           LIMIT 1`,
          [primaryUserId, contactUserId]
        );
        const row = res.rows[0];
        if (!row) return null;
        const mapped = mapContactRow(row);
        if (redis && mapped.status === "active" && mapped.revokedAt === null) {
          await redis.set(
            relCacheKey(primaryUserId, contactUserId),
            JSON.stringify(mapped),
            "EX",
            60
          );
        }
        return mapped;
      }
    },

    subjectResolver: {
      async findPrimaryUserForContact(contactUserId: string): Promise<string | null> {
        const res = await pool.query<{ primary_user_id: string }>(
          `SELECT primary_user_id FROM trusted_contacts
           WHERE contact_user_id = $1 AND status = 'active' AND revoked_at IS NULL
           LIMIT 1`,
          [contactUserId]
        );
        return res.rows[0]?.primary_user_id ?? null;
      }
    },

    contactsRepo: {
      async findActiveByPrimaryUser(primaryUserId: string) {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, primary_user_id, contact_user_id, relationship, permission_scope,
                  status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at
           FROM trusted_contacts
           WHERE primary_user_id = $1 AND status = 'active' AND revoked_at IS NULL
           LIMIT 1`,
          [primaryUserId]
        );
        return res.rows[0] ? mapContactRow(res.rows[0]) : null;
      },

      async findRelationship(primaryUserId: string, contactUserId: string) {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, primary_user_id, contact_user_id, relationship, permission_scope,
                  status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at
           FROM trusted_contacts
           WHERE primary_user_id = $1 AND contact_user_id = $2
           ORDER BY (status = 'active') DESC, created_at DESC
           LIMIT 1`,
          [primaryUserId, contactUserId]
        );
        return res.rows[0] ? mapContactRow(res.rows[0]) : null;
      },

      async findById(contactId: string) {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, primary_user_id, contact_user_id, relationship, permission_scope,
                  status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at
           FROM trusted_contacts WHERE id = $1`,
          [contactId]
        );
        return res.rows[0] ? mapContactRow(res.rows[0]) : null;
      },

      async listForUser(userId: string) {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `SELECT id, primary_user_id, contact_user_id, relationship, permission_scope,
                  status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at
           FROM trusted_contacts
           WHERE primary_user_id = $1 OR contact_user_id = $1
           ORDER BY created_at DESC`,
          [userId]
        );
        return res.rows.map(mapContactRow);
      },

      async createInvitation(invitation: PairingInvitationRecord): Promise<void> {
        await pool.query(
          `INSERT INTO pairing_invitations
           (id, primary_user_id, secret_hash, short_code_hash, relationship, permission_scope,
            attempts, max_attempts, expires_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
          [
            invitation.id,
            invitation.primaryUserId,
            invitation.secretHash,
            invitation.shortCodeHash,
            invitation.relationship,
            JSON.stringify(invitation.permissionScope),
            invitation.attempts,
            invitation.maxAttempts,
            invitation.expiresAt,
            invitation.createdAt
          ]
        );
      },

      async findInvitationById(invitationId: string): Promise<PairingInvitationRecord | null> {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          secret_hash: string;
          short_code_hash: string;
          relationship: string;
          permission_scope: PermissionScope;
          attempts: number;
          max_attempts: number;
          expires_at: Date | string;
          consumed_at: Date | string | null;
          contact_user_id: string | null;
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          trusted_contact_id: string | null;
          created_at: Date | string;
        }>(`SELECT * FROM pairing_invitations WHERE id = $1`, [invitationId]);
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              primaryUserId: r.primary_user_id,
              secretHash: r.secret_hash,
              shortCodeHash: r.short_code_hash,
              relationship: r.relationship,
              permissionScope: r.permission_scope,
              attempts: r.attempts,
              maxAttempts: r.max_attempts,
              expiresAt: toIso(r.expires_at),
              consumedAt: toNullableIso(r.consumed_at),
              contactUserId: r.contact_user_id,
              contactAcceptedAt: toNullableIso(r.contact_accepted_at),
              primaryConfirmedAt: toNullableIso(r.primary_confirmed_at),
              trustedContactId: r.trusted_contact_id,
              createdAt: toIso(r.created_at)
            }
          : null;
      },

      async tryAcceptInvitation(params): Promise<InvitationAcceptAttemptResult> {
        return withTransaction(pool, async (client) => {
          const locked = await client.query<{
            id: string;
            primary_user_id: string;
            secret_hash: string;
            short_code_hash: string;
            relationship: string;
            permission_scope: PermissionScope;
            attempts: number;
            max_attempts: number;
            expires_at: Date | string;
            consumed_at: Date | string | null;
          }>(
            `SELECT id, primary_user_id, secret_hash, short_code_hash, relationship,
                    permission_scope, attempts, max_attempts, expires_at, consumed_at
             FROM pairing_invitations
             WHERE id = $1
             FOR UPDATE`,
            [params.invitationId]
          );

          const inv = locked.rows[0];
          if (!inv) {
            return { kind: "not_found" };
          }
          if (inv.consumed_at !== null) {
            return { kind: "already_consumed" };
          }
          if (Date.parse(toIso(inv.expires_at)) <= Date.parse(params.nowIso)) {
            return { kind: "expired" };
          }
          if (inv.attempts >= inv.max_attempts) {
            return {
              kind: "attempts_exceeded",
              attempts: inv.attempts,
              maxAttempts: inv.max_attempts
            };
          }

          const matches =
            params.presentedSecretHash === inv.secret_hash ||
            params.presentedShortCodeHash === inv.short_code_hash;

          if (!matches) {
            const nextAttempts = inv.attempts + 1;
            await client.query(`UPDATE pairing_invitations SET attempts = $2 WHERE id = $1`, [
              inv.id,
              nextAttempts
            ]);
            if (nextAttempts >= inv.max_attempts) {
              return {
                kind: "attempts_exceeded",
                attempts: nextAttempts,
                maxAttempts: inv.max_attempts
              };
            }
            return {
              kind: "invalid_code",
              attempts: nextAttempts,
              maxAttempts: inv.max_attempts
            };
          }

          await client.query(
            `INSERT INTO trusted_contacts
             (id, primary_user_id, contact_user_id, relationship, permission_scope,
              invitation_code_hash, invitation_expires_at, contact_accepted_at, status, created_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'pending', $8)`,
            [
              params.newContactId,
              inv.primary_user_id,
              params.contactUserId,
              inv.relationship,
              JSON.stringify(inv.permission_scope),
              inv.short_code_hash,
              toIso(inv.expires_at),
              params.nowIso
            ]
          );

          await client.query(
            `UPDATE pairing_invitations
             SET consumed_at = $2,
                 contact_user_id = $3,
                 contact_accepted_at = $2,
                 trusted_contact_id = $4
             WHERE id = $1`,
            [inv.id, params.nowIso, params.contactUserId, params.newContactId]
          );

          return {
            kind: "accepted",
            contact: {
              id: params.newContactId,
              primaryUserId: inv.primary_user_id,
              contactUserId: params.contactUserId,
              relationship: inv.relationship,
              permissionScope: inv.permission_scope,
              status: "pending",
              contactAcceptedAt: params.nowIso,
              primaryConfirmedAt: null,
              acceptedAt: null,
              revokedAt: null
            }
          };
        });
      },

      async confirmPendingContact(params): Promise<TrustedContactSummary | null> {
        return withTransaction(pool, async (client) => {
          const nextStatus = params.accept ? "active" : "revoked";
          const res = await client.query<{
            id: string;
            primary_user_id: string;
            contact_user_id: string | null;
            relationship: string;
            permission_scope: PermissionScope;
            status: "pending" | "active" | "revoked";
            contact_accepted_at: Date | string | null;
            primary_confirmed_at: Date | string | null;
            accepted_at: Date | string | null;
            revoked_at: Date | string | null;
          }>(
            `UPDATE trusted_contacts
             SET status = $3,
                 primary_confirmed_at = $4,
                 accepted_at = CASE WHEN $5 THEN $4::timestamptz ELSE NULL END,
                 revoked_at = CASE WHEN $5 THEN NULL ELSE $4::timestamptz END
             WHERE id = $1 AND primary_user_id = $2 AND status = 'pending' AND contact_accepted_at IS NOT NULL
             RETURNING id, primary_user_id, contact_user_id, relationship, permission_scope,
                       status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at`,
            [params.contactId, params.primaryUserId, nextStatus, params.nowIso, params.accept]
          );
          const row = res.rows[0];
          if (!row) return null;

          await client.query(
            `UPDATE pairing_invitations SET primary_confirmed_at = $2 WHERE trusted_contact_id = $1`,
            [params.contactId, params.nowIso]
          );

          if (row.contact_user_id) {
            await invalidateRelationshipCache(row.primary_user_id, row.contact_user_id);
          }
          return mapContactRow(row);
        });
      },

      async revokeContact(contactId: string, revokedAt: string) {
        const res = await pool.query<{
          id: string;
          primary_user_id: string;
          contact_user_id: string | null;
          relationship: string;
          permission_scope: PermissionScope;
          status: "pending" | "active" | "revoked";
          contact_accepted_at: Date | string | null;
          primary_confirmed_at: Date | string | null;
          accepted_at: Date | string | null;
          revoked_at: Date | string | null;
        }>(
          `UPDATE trusted_contacts
           SET status = 'revoked', revoked_at = $2
           WHERE id = $1
           RETURNING id, primary_user_id, contact_user_id, relationship, permission_scope,
                     status, contact_accepted_at, primary_confirmed_at, accepted_at, revoked_at`,
          [contactId, revokedAt]
        );
        const row = res.rows[0];
        if (!row) return null;
        if (row.contact_user_id) {
          await invalidateRelationshipCache(row.primary_user_id, row.contact_user_id);
        }
        return mapContactRow(row);
      }
    },

    locationRepo: {
      async insertBatchIdempotent(
        records: Array<LocationRecord & { receivedAt: string }>
      ): Promise<Array<{ id: string; inserted: boolean }>> {
        if (records.length === 0) return [];
        return withTransaction(pool, async (client) => {
          const outcomes: Array<{ id: string; inserted: boolean }> = [];
          const newestByDevice = new Map<string, LocationRecord & { receivedAt: string }>();

          for (const rec of records) {
            const res = await client.query<{ id: string }>(
              `INSERT INTO location_records
               (id, device_id, client_seq, latitude, longitude, accuracy, altitude, speed, bearing,
                provider, is_mock, battery_level, network_status, recorded_at, received_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
               ON CONFLICT (id) DO NOTHING
               RETURNING id`,
              [
                rec.id,
                rec.deviceId,
                rec.clientSeq,
                rec.latitude,
                rec.longitude,
                rec.accuracy,
                rec.altitude,
                rec.speed,
                rec.bearing,
                rec.provider,
                rec.isMock,
                rec.batteryLevel,
                rec.networkStatus,
                rec.recordedAt,
                rec.receivedAt
              ]
            );
            const inserted = (res.rowCount ?? 0) > 0;
            outcomes.push({ id: rec.id, inserted });

            if (inserted) {
              const prev = newestByDevice.get(rec.deviceId);
              if (!prev || Date.parse(rec.recordedAt) >= Date.parse(prev.recordedAt)) {
                newestByDevice.set(rec.deviceId, rec);
              }
            }
          }

          for (const rec of newestByDevice.values()) {
            await client.query(
              `INSERT INTO location_latest
               (device_id, location_record_id, latitude, longitude, accuracy, recorded_at, received_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (device_id) DO UPDATE
               SET location_record_id = EXCLUDED.location_record_id,
                   latitude = EXCLUDED.latitude,
                   longitude = EXCLUDED.longitude,
                   accuracy = EXCLUDED.accuracy,
                   recorded_at = EXCLUDED.recorded_at,
                   received_at = EXCLUDED.received_at
               WHERE EXCLUDED.recorded_at >= location_latest.recorded_at`,
              [
                rec.deviceId,
                rec.id,
                rec.latitude,
                rec.longitude,
                rec.accuracy,
                rec.recordedAt,
                rec.receivedAt
              ]
            );
          }

          return outcomes;
        });
      },

      async findLatestByUser(
        userId: string,
        cutoffIso: string
      ): Promise<PersistedLocationRecord | null> {
        const res = await pool.query<{
          id: string;
          device_id: string;
          user_id: string;
          client_seq: string | number;
          latitude: number;
          longitude: number;
          accuracy: number;
          altitude: number | null;
          speed: number | null;
          bearing: number | null;
          provider: string;
          is_mock: boolean;
          battery_level: number;
          network_status: PersistedLocationRecord["networkStatus"];
          recorded_at: Date | string;
          received_at: Date | string;
        }>(
          `SELECT lr.id, lr.device_id, d.user_id, lr.client_seq, lr.latitude, lr.longitude,
                  lr.accuracy, lr.altitude, lr.speed, lr.bearing, lr.provider, lr.is_mock,
                  lr.battery_level, lr.network_status, lr.recorded_at, lr.received_at
           FROM location_records lr
           INNER JOIN devices d ON d.id = lr.device_id
           WHERE d.user_id = $1 AND lr.recorded_at >= $2::timestamptz
           ORDER BY lr.recorded_at DESC, lr.id DESC
           LIMIT 1`,
          [userId, cutoffIso]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              deviceId: r.device_id,
              userId: r.user_id,
              clientSeq: Number(r.client_seq),
              latitude: r.latitude,
              longitude: r.longitude,
              accuracy: r.accuracy,
              altitude: r.altitude,
              speed: r.speed,
              bearing: r.bearing,
              provider: r.provider,
              isMock: r.is_mock,
              batteryLevel: r.battery_level,
              networkStatus: r.network_status,
              recordedAt: toIso(r.recorded_at),
              receivedAt: toIso(r.received_at)
            }
          : null;
      },

      async findHistoryByUser(params): Promise<{
        items: PersistedLocationRecord[];
        nextCursor: string | null;
        hasMore: boolean;
      }> {
        const parsedCursor = params.cursor ? decodeCursor(params.cursor) : null;
        const res = await pool.query<{
          id: string;
          device_id: string;
          user_id: string;
          client_seq: string | number;
          latitude: number;
          longitude: number;
          accuracy: number;
          altitude: number | null;
          speed: number | null;
          bearing: number | null;
          provider: string;
          is_mock: boolean;
          battery_level: number;
          network_status: PersistedLocationRecord["networkStatus"];
          recorded_at: Date | string;
          received_at: Date | string;
        }>(
          parsedCursor
            ? `SELECT lr.id, lr.device_id, d.user_id, lr.client_seq, lr.latitude, lr.longitude,
                      lr.accuracy, lr.altitude, lr.speed, lr.bearing, lr.provider, lr.is_mock,
                      lr.battery_level, lr.network_status, lr.recorded_at, lr.received_at
               FROM location_records lr
               INNER JOIN devices d ON d.id = lr.device_id
               WHERE d.user_id = $1
                 AND lr.recorded_at >= $2::timestamptz
                 AND (lr.recorded_at, lr.id) < ($3::timestamptz, $4::uuid)
               ORDER BY lr.recorded_at DESC, lr.id DESC
               LIMIT $5`
            : `SELECT lr.id, lr.device_id, d.user_id, lr.client_seq, lr.latitude, lr.longitude,
                      lr.accuracy, lr.altitude, lr.speed, lr.bearing, lr.provider, lr.is_mock,
                      lr.battery_level, lr.network_status, lr.recorded_at, lr.received_at
               FROM location_records lr
               INNER JOIN devices d ON d.id = lr.device_id
               WHERE d.user_id = $1 AND lr.recorded_at >= $2::timestamptz
               ORDER BY lr.recorded_at DESC, lr.id DESC
               LIMIT $3`,
          parsedCursor
            ? [params.userId, params.cutoffIso, parsedCursor.t, parsedCursor.id, params.limit + 1]
            : [params.userId, params.cutoffIso, params.limit + 1]
        );

        const hasMore = res.rows.length > params.limit;
        const rows = res.rows.slice(0, params.limit);
        const items: PersistedLocationRecord[] = rows.map((r) => ({
          id: r.id,
          deviceId: r.device_id,
          userId: r.user_id,
          clientSeq: Number(r.client_seq),
          latitude: r.latitude,
          longitude: r.longitude,
          accuracy: r.accuracy,
          altitude: r.altitude,
          speed: r.speed,
          bearing: r.bearing,
          provider: r.provider,
          isMock: r.is_mock,
          batteryLevel: r.battery_level,
          networkStatus: r.network_status,
          recordedAt: toIso(r.recorded_at),
          receivedAt: toIso(r.received_at)
        }));
        const last = items[items.length - 1];
        return {
          items,
          hasMore,
          nextCursor: hasMore && last ? encodeCursor(last.recordedAt, last.id) : null
        };
      },

      async pruneOlderThan(cutoffIso: string): Promise<number> {
        const res = await pool.query(
          `DELETE FROM location_records lr
           WHERE lr.recorded_at < $1::timestamptz
             AND NOT EXISTS (
               SELECT 1 FROM emergency_events ee
               WHERE ee.location_record_id = lr.id
             )`,
          [cutoffIso]
        );
        return res.rowCount ?? 0;
      }
    },

    healthRepo: {
      async insertHeartbeatIdempotent(snapshot: DeviceHealthSnapshot): Promise<boolean> {
        const res = await pool.query(
          `INSERT INTO device_health
           (id, device_id, battery_level, charging_status, gps_status, network_status, permission_status, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [
            snapshot.id,
            snapshot.deviceId,
            snapshot.batteryLevel,
            snapshot.chargingStatus,
            snapshot.gpsStatus,
            snapshot.networkStatus,
            JSON.stringify(snapshot.permissionStatus),
            snapshot.recordedAt
          ]
        );
        return (res.rowCount ?? 0) > 0;
      },

      async findLatestByUser(userId: string): Promise<DeviceHealthSnapshot | null> {
        const res = await pool.query<{
          id: string;
          device_id: string;
          battery_level: number;
          charging_status: boolean;
          gps_status: DeviceHealthSnapshot["gpsStatus"];
          network_status: DeviceHealthSnapshot["networkStatus"];
          permission_status: DeviceHealthSnapshot["permissionStatus"];
          recorded_at: Date | string;
        }>(
          `SELECT dh.id, dh.device_id, dh.battery_level, dh.charging_status, dh.gps_status,
                  dh.network_status, dh.permission_status, dh.recorded_at
           FROM device_health dh
           INNER JOIN devices d ON d.id = dh.device_id
           WHERE d.user_id = $1
           ORDER BY dh.recorded_at DESC, dh.id DESC
           LIMIT 1`,
          [userId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              deviceId: r.device_id,
              batteryLevel: r.battery_level,
              chargingStatus: r.charging_status,
              gpsStatus: r.gps_status,
              networkStatus: r.network_status,
              permissionStatus: r.permission_status,
              recordedAt: toIso(r.recorded_at)
            }
          : null;
      }
    },

    signingKeyRepo: {
      async saveSigningKey(record: SigningKeyRecord): Promise<void> {
        await pool.query(
          `INSERT INTO jwt_signing_keys (kid, algorithm, public_key_pem, is_active, created_at, retired_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (kid) DO UPDATE
           SET is_active = EXCLUDED.is_active, retired_at = EXCLUDED.retired_at`,
          [
            record.kid,
            record.algorithm,
            record.publicKeyPem,
            record.isActive,
            record.createdAt,
            record.retiredAt
          ]
        );
      },

      async retireOtherSigningKeys(activeKid: string, retiredAt: string): Promise<void> {
        await pool.query(
          `UPDATE jwt_signing_keys SET is_active = FALSE, retired_at = $2
           WHERE kid <> $1 AND is_active = TRUE`,
          [activeKid, retiredAt]
        );
      },

      async listSigningKeys(): Promise<SigningKeyRecord[]> {
        const res = await pool.query<{
          kid: string;
          algorithm: "EdDSA";
          public_key_pem: string;
          is_active: boolean;
          created_at: Date | string;
          retired_at: Date | string | null;
        }>(
          `SELECT kid, algorithm, public_key_pem, is_active, created_at, retired_at FROM jwt_signing_keys`
        );
        return res.rows.map((r) => ({
          kid: r.kid,
          algorithm: r.algorithm,
          publicKeyPem: r.public_key_pem,
          isActive: r.is_active,
          createdAt: toIso(r.created_at),
          retiredAt: toNullableIso(r.retired_at)
        }));
      }
    },

    journeyRepo: {
      async findById(journeyId: string): Promise<JourneySummary | null> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          destination_id: string | null;
          destination_name: string;
          destination_latitude: number;
          destination_longitude: number;
          geofence_radius_m: number;
          origin_latitude: number;
          origin_longitude: number;
          initial_eta: Date | string;
          current_eta: Date | string;
          routing_source: string;
          eta_is_offline: boolean;
          state: JourneyState;
          started_at: Date | string;
          completed_at: Date | string | null;
          preferred_route_mode: RouteMode;
          updated_at: Date | string;
          traffic_aware: boolean;
          confidence: EtaConfidence;
          distance_remaining_m: number | null;
          route_geometry_json: RouteCoordinate[] | null;
          eta_calculated_at: Date | string | null;
        }>(
          `SELECT id, user_id, destination_id, destination_name, destination_latitude,
                  destination_longitude, geofence_radius_m, origin_latitude, origin_longitude,
                  initial_eta, current_eta, routing_source, eta_is_offline, state,
                  started_at, completed_at, preferred_route_mode, updated_at,
                  traffic_aware, confidence, distance_remaining_m, route_geometry_json, eta_calculated_at
           FROM journeys WHERE id = $1`,
          [journeyId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              destinationId: r.destination_id,
              destinationName: r.destination_name,
              destinationLatitude: r.destination_latitude,
              destinationLongitude: r.destination_longitude,
              geofenceRadiusM: r.geofence_radius_m,
              originLatitude: r.origin_latitude,
              originLongitude: r.origin_longitude,
              initialEta: toIso(r.initial_eta),
              currentEta: toIso(r.current_eta),
              routingSource: r.routing_source,
              etaIsOffline: r.eta_is_offline,
              state: r.state,
              startedAt: toIso(r.started_at),
              completedAt: toNullableIso(r.completed_at),
              preferredRouteMode: r.preferred_route_mode,
              updatedAt: toIso(r.updated_at),
              trafficAware: r.traffic_aware,
              confidence: r.confidence,
              distanceRemainingM: r.distance_remaining_m,
              routeGeometry: r.route_geometry_json,
              etaCalculatedAt: toNullableIso(r.eta_calculated_at)
            }
          : null;
      },

      async findActiveByUser(userId: string): Promise<JourneySummary | null> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          destination_id: string | null;
          destination_name: string;
          destination_latitude: number;
          destination_longitude: number;
          geofence_radius_m: number;
          origin_latitude: number;
          origin_longitude: number;
          initial_eta: Date | string;
          current_eta: Date | string;
          routing_source: string;
          eta_is_offline: boolean;
          state: JourneyState;
          started_at: Date | string;
          completed_at: Date | string | null;
          preferred_route_mode: RouteMode;
          updated_at: Date | string;
          traffic_aware: boolean;
          confidence: EtaConfidence;
          distance_remaining_m: number | null;
          route_geometry_json: RouteCoordinate[] | null;
          eta_calculated_at: Date | string | null;
        }>(
          `SELECT id, user_id, destination_id, destination_name, destination_latitude,
                  destination_longitude, geofence_radius_m, origin_latitude, origin_longitude,
                  initial_eta, current_eta, routing_source, eta_is_offline, state,
                  started_at, completed_at, preferred_route_mode, updated_at,
                  traffic_aware, confidence, distance_remaining_m, route_geometry_json, eta_calculated_at
           FROM journeys
           WHERE user_id = $1 AND state IN ('active', 'in_progress', 'delayed', 'interrupted')
           ORDER BY started_at DESC
           LIMIT 1`,
          [userId]
        );
        const r = res.rows[0];
        return r
          ? {
              id: r.id,
              userId: r.user_id,
              destinationId: r.destination_id,
              destinationName: r.destination_name,
              destinationLatitude: r.destination_latitude,
              destinationLongitude: r.destination_longitude,
              geofenceRadiusM: r.geofence_radius_m,
              originLatitude: r.origin_latitude,
              originLongitude: r.origin_longitude,
              initialEta: toIso(r.initial_eta),
              currentEta: toIso(r.current_eta),
              routingSource: r.routing_source,
              etaIsOffline: r.eta_is_offline,
              state: r.state,
              startedAt: toIso(r.started_at),
              completedAt: toNullableIso(r.completed_at),
              preferredRouteMode: r.preferred_route_mode,
              updatedAt: toIso(r.updated_at),
              trafficAware: r.traffic_aware,
              confidence: r.confidence,
              distanceRemainingM: r.distance_remaining_m,
              routeGeometry: r.route_geometry_json,
              etaCalculatedAt: toNullableIso(r.eta_calculated_at)
            }
          : null;
      },

      async createJourney(
        journey: JourneySummary,
        initialEvent: JourneyEventRecord
      ): Promise<JourneySummary> {
        return withTransaction(pool, async (client) => {
          await client.query(
            `INSERT INTO journeys
             (id, user_id, destination_id, destination_name, destination_latitude, destination_longitude,
              geofence_radius_m, origin_latitude, origin_longitude, initial_eta, current_eta,
              routing_source, eta_is_offline, state, started_at, completed_at, preferred_route_mode, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
            [
              journey.id,
              journey.userId,
              journey.destinationId,
              journey.destinationName,
              journey.destinationLatitude,
              journey.destinationLongitude,
              journey.geofenceRadiusM,
              journey.originLatitude,
              journey.originLongitude,
              journey.initialEta,
              journey.currentEta,
              journey.routingSource,
              journey.etaIsOffline,
              journey.state,
              journey.startedAt,
              journey.completedAt,
              journey.preferredRouteMode ?? "driving",
              journey.updatedAt ?? journey.startedAt
            ]
          );
          await client.query(
            `INSERT INTO journey_events (id, journey_id, event_type, event_payload, created_at)
             VALUES ($1, $2, $3, $4::jsonb, $5)`,
            [
              initialEvent.id,
              initialEvent.journeyId,
              initialEvent.eventType,
              JSON.stringify(initialEvent.eventPayload),
              initialEvent.createdAt
            ]
          );
          return journey;
        });
      },

      async updateJourney(
        journeyId: string,
        patch: {
          currentEta?: string;
          routingSource?: string;
          etaIsOffline?: boolean;
          state?: JourneyState;
          completedAt?: string | null;
          trafficAware?: boolean;
          confidence?: EtaConfidence;
          distanceRemainingM?: number | null;
          routeGeometry?: RouteCoordinate[] | null;
          etaCalculatedAt?: string | null;
          updatedAt: string;
        },
        event: JourneyEventRecord
      ): Promise<JourneySummary> {
        return withTransaction(pool, async (client) => {
          const res = await client.query<{
            id: string;
            user_id: string;
            destination_id: string | null;
            destination_name: string;
            destination_latitude: number;
            destination_longitude: number;
            geofence_radius_m: number;
            origin_latitude: number;
            origin_longitude: number;
            initial_eta: Date | string;
            current_eta: Date | string;
            routing_source: string;
            eta_is_offline: boolean;
            state: JourneyState;
            started_at: Date | string;
            completed_at: Date | string | null;
            preferred_route_mode: RouteMode;
            updated_at: Date | string;
            traffic_aware: boolean;
            confidence: EtaConfidence;
            distance_remaining_m: number | null;
            route_geometry_json: RouteCoordinate[] | null;
            eta_calculated_at: Date | string | null;
          }>(
            `UPDATE journeys
             SET current_eta = COALESCE($2::timestamptz, current_eta),
                 routing_source = COALESCE($3::text, routing_source),
                 eta_is_offline = COALESCE($4::boolean, eta_is_offline),
                 state = COALESCE($5::text, state),
                 completed_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE completed_at END,
                 traffic_aware = COALESCE($9::boolean, traffic_aware),
                 confidence = COALESCE($10::text, confidence),
                 distance_remaining_m = CASE WHEN $11::boolean THEN $12::double precision ELSE distance_remaining_m END,
                 route_geometry_json = CASE WHEN $13::boolean THEN $14::jsonb ELSE route_geometry_json END,
                 eta_calculated_at = CASE WHEN $15::boolean THEN $16::timestamptz ELSE eta_calculated_at END,
                 updated_at = $8::timestamptz
             WHERE id = $1
             RETURNING id, user_id, destination_id, destination_name, destination_latitude,
                       destination_longitude, geofence_radius_m, origin_latitude, origin_longitude,
                       initial_eta, current_eta, routing_source, eta_is_offline, state,
                       started_at, completed_at, preferred_route_mode, updated_at,
                       traffic_aware, confidence, distance_remaining_m, route_geometry_json, eta_calculated_at`,
            [
              journeyId,
              patch.currentEta ?? null,
              patch.routingSource ?? null,
              patch.etaIsOffline ?? null,
              patch.state ?? null,
              patch.completedAt !== undefined,
              patch.completedAt ?? null,
              patch.updatedAt,
              patch.trafficAware ?? null,
              patch.confidence ?? null,
              patch.distanceRemainingM !== undefined,
              patch.distanceRemainingM ?? null,
              patch.routeGeometry !== undefined,
              patch.routeGeometry ? JSON.stringify(patch.routeGeometry) : null,
              patch.etaCalculatedAt !== undefined,
              patch.etaCalculatedAt ?? null
            ]
          );
          const r = res.rows[0];
          if (!r) {
            throw new Error(`Journey ${journeyId} not found`);
          }
          await client.query(
            `INSERT INTO journey_events (id, journey_id, event_type, event_payload, created_at)
             VALUES ($1, $2, $3, $4::jsonb, $5)`,
            [
              event.id,
              event.journeyId,
              event.eventType,
              JSON.stringify(event.eventPayload),
              event.createdAt
            ]
          );
          return {
            id: r.id,
            userId: r.user_id,
            destinationId: r.destination_id,
            destinationName: r.destination_name,
            destinationLatitude: r.destination_latitude,
            destinationLongitude: r.destination_longitude,
            geofenceRadiusM: r.geofence_radius_m,
            originLatitude: r.origin_latitude,
            originLongitude: r.origin_longitude,
            initialEta: toIso(r.initial_eta),
            currentEta: toIso(r.current_eta),
            routingSource: r.routing_source,
            etaIsOffline: r.eta_is_offline,
            state: r.state,
            startedAt: toIso(r.started_at),
            completedAt: toNullableIso(r.completed_at),
            preferredRouteMode: r.preferred_route_mode,
            updatedAt: toIso(r.updated_at),
            trafficAware: r.traffic_aware,
            confidence: r.confidence,
            distanceRemainingM: r.distance_remaining_m,
            routeGeometry: r.route_geometry_json,
            etaCalculatedAt: toNullableIso(r.eta_calculated_at)
          };
        });
      }
    },

    destinationRepo: {
      async listByUser(userId: string): Promise<SavedDestination[]> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          name: string;
          address: string | null;
          latitude: number;
          longitude: number;
          geofence_radius_m: number;
          preferred_route_mode: RouteMode;
          category: DestinationCategory;
          is_default: boolean;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, user_id, name, address, latitude, longitude, geofence_radius_m,
                  preferred_route_mode, category, is_default, created_at, updated_at
           FROM saved_destinations
           WHERE user_id = $1
           ORDER BY is_default DESC, updated_at DESC`,
          [userId]
        );
        return res.rows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          name: r.name,
          address: r.address,
          latitude: r.latitude,
          longitude: r.longitude,
          geofenceRadiusM: r.geofence_radius_m,
          preferredRouteMode: r.preferred_route_mode,
          category: r.category,
          isDefault: r.is_default,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at)
        }));
      },

      async upsert(dest: SavedDestination): Promise<SavedDestination> {
        const res = await pool.query<{
          id: string;
          user_id: string;
          name: string;
          address: string | null;
          latitude: number;
          longitude: number;
          geofence_radius_m: number;
          preferred_route_mode: RouteMode;
          category: DestinationCategory;
          is_default: boolean;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `INSERT INTO saved_destinations
           (id, user_id, name, address, latitude, longitude, geofence_radius_m,
            preferred_route_mode, category, is_default, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name,
               address = EXCLUDED.address,
               latitude = EXCLUDED.latitude,
               longitude = EXCLUDED.longitude,
               geofence_radius_m = EXCLUDED.geofence_radius_m,
               preferred_route_mode = EXCLUDED.preferred_route_mode,
               category = EXCLUDED.category,
               is_default = EXCLUDED.is_default,
               updated_at = EXCLUDED.updated_at
           WHERE saved_destinations.user_id = EXCLUDED.user_id
           RETURNING id, user_id, name, address, latitude, longitude, geofence_radius_m,
                     preferred_route_mode, category, is_default, created_at, updated_at`,
          [
            dest.id,
            dest.userId,
            dest.name,
            dest.address,
            dest.latitude,
            dest.longitude,
            dest.geofenceRadiusM,
            dest.preferredRouteMode,
            dest.category,
            dest.isDefault,
            dest.createdAt,
            dest.updatedAt
          ]
        );
        const r = res.rows[0];
        if (!r) {
          throw new Error(`Destination ${dest.id} upsert failed or ownership mismatch`);
        }
        return {
          id: r.id,
          userId: r.user_id,
          name: r.name,
          address: r.address,
          latitude: r.latitude,
          longitude: r.longitude,
          geofenceRadiusM: r.geofence_radius_m,
          preferredRouteMode: r.preferred_route_mode,
          category: r.category,
          isDefault: r.is_default,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at)
        };
      },

      async deleteById(userId: string, destinationId: string): Promise<boolean> {
        const res = await pool.query(
          `DELETE FROM saved_destinations WHERE id = $1 AND user_id = $2`,
          [destinationId, userId]
        );
        return (res.rowCount ?? 0) > 0;
      }
    },

    geocodeCacheRepo: {
      async get(queryKey: string, nowMs: number): Promise<GeocodeCacheEntry | null> {
        const res = await pool.query<{
          provider: string;
          attribution: string;
          results_json: DestinationSearchResult[];
          expires_at: Date | string;
        }>(
          `SELECT provider, attribution, results_json, expires_at
           FROM geocode_cache
           WHERE query_key = $1 AND expires_at > $2::timestamptz`,
          [queryKey, new Date(nowMs).toISOString()]
        );
        const r = res.rows[0];
        if (!r) return null;
        return {
          provider: r.provider,
          attribution: r.attribution,
          results: r.results_json,
          expiresAtMs: Date.parse(toIso(r.expires_at))
        };
      },

      async set(queryKey: string, entry: GeocodeCacheEntry): Promise<void> {
        await pool.query(
          `INSERT INTO geocode_cache (query_key, provider, attribution, results_json, cached_at, expires_at)
           VALUES ($1, $2, $3, $4::jsonb, NOW(), $5::timestamptz)
           ON CONFLICT (query_key) DO UPDATE
           SET provider = EXCLUDED.provider,
               attribution = EXCLUDED.attribution,
               results_json = EXCLUDED.results_json,
               cached_at = NOW(),
               expires_at = EXCLUDED.expires_at`,
          [
            queryKey,
            entry.provider,
            entry.attribution,
            JSON.stringify(entry.results),
            new Date(entry.expiresAtMs).toISOString()
          ]
        );
      }
    },

    routeCacheRepo: {
      async get(cacheKey: string, nowMs: number): Promise<RouteCacheEntry | null> {
        const res = await pool.query<{
          cache_key: string;
          origin_lat: number;
          origin_lng: number;
          dest_lat: number;
          dest_lng: number;
          mode: RouteMode;
          routing_source: string;
          polyline_enc: string;
          duration_s: number;
          distance_m: number;
          traffic_aware: boolean;
          confidence: EtaConfidence;
          geometry_json: RouteCoordinate[] | null;
          cached_at: Date | string;
          expires_at: Date | string;
        }>(
          `SELECT cache_key, origin_lat, origin_lng, dest_lat, dest_lng, mode, routing_source,
                  polyline_enc, duration_s, distance_m, traffic_aware, confidence, geometry_json,
                  cached_at, expires_at
           FROM route_cache
           WHERE cache_key = $1 AND expires_at > $2::timestamptz`,
          [cacheKey, new Date(nowMs).toISOString()]
        );
        const r = res.rows[0];
        if (!r) return null;
        const geometry =
          Array.isArray(r.geometry_json) && r.geometry_json.length >= 2
            ? r.geometry_json
            : decodePolyline(r.polyline_enc, 6);
        return {
          cacheKey: r.cache_key,
          originLat: r.origin_lat,
          originLng: r.origin_lng,
          destLat: r.dest_lat,
          destLng: r.dest_lng,
          mode: r.mode,
          routingSource: r.routing_source,
          durationSeconds: r.duration_s,
          distanceMeters: r.distance_m,
          trafficAware: r.traffic_aware,
          confidence: r.confidence,
          geometry,
          cachedAtMs: Date.parse(toIso(r.cached_at)),
          expiresAtMs: Date.parse(toIso(r.expires_at))
        };
      },

      async set(entry: RouteCacheEntry): Promise<void> {
        const encoded = encodePolyline(entry.geometry, 6);
        await pool.query(
          `INSERT INTO route_cache
           (cache_key, origin_lat, origin_lng, dest_lat, dest_lng, polyline_enc, duration_s, distance_m,
            mode, routing_source, traffic_aware, confidence, geometry_json, cached_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::timestamptz,$15::timestamptz)
           ON CONFLICT (cache_key) DO UPDATE
           SET polyline_enc = EXCLUDED.polyline_enc,
               duration_s = EXCLUDED.duration_s,
               distance_m = EXCLUDED.distance_m,
               routing_source = EXCLUDED.routing_source,
               traffic_aware = EXCLUDED.traffic_aware,
               confidence = EXCLUDED.confidence,
               geometry_json = EXCLUDED.geometry_json,
               cached_at = EXCLUDED.cached_at,
               expires_at = EXCLUDED.expires_at`,
          [
            entry.cacheKey,
            entry.originLat,
            entry.originLng,
            entry.destLat,
            entry.destLng,
            encoded,
            entry.durationSeconds,
            entry.distanceMeters,
            entry.mode,
            entry.routingSource,
            entry.trafficAware,
            entry.confidence,
            JSON.stringify(entry.geometry),
            new Date(entry.cachedAtMs).toISOString(),
            new Date(entry.expiresAtMs).toISOString()
          ]
        );
      }
    },

    idempotencyRepo: {
      async get(
        userId: string,
        method: string,
        path: string,
        idempotencyKey: string
      ): Promise<StoredIdempotencyRecord | null> {
        const res = await pool.query<{
          request_hash: string;
          response_status: number;
          response_body: unknown;
        }>(
          `SELECT request_hash, response_status, response_body
           FROM idempotency_keys
           WHERE user_id = $1 AND method = $2 AND path = $3 AND idempotency_key = $4
             AND expires_at > NOW()`,
          [userId, method, path, idempotencyKey]
        );
        const r = res.rows[0];
        return r
          ? {
              requestHash: r.request_hash,
              responseStatus: r.response_status,
              responseBody: r.response_body
            }
          : null;
      },

      async save(params): Promise<void> {
        await pool.query(
          `INSERT INTO idempotency_keys
           (idempotency_key, user_id, method, path, request_hash, response_status, response_body, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)
           ON CONFLICT (user_id, method, path, idempotency_key) DO NOTHING`,
          [
            params.idempotencyKey,
            params.userId,
            params.method,
            params.path,
            params.requestHash,
            params.responseStatus,
            JSON.stringify(params.responseBody),
            params.expiresAt
          ]
        );
      }
    }
  };
}
