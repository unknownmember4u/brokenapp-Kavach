import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject
} from "node:crypto";
import { generateUuidV7, type UserRole } from "@kavach/shared-types";
import { AuthenticationError } from "./errors.js";

export interface SigningKeyRecord {
  kid: string;
  algorithm: "EdDSA";
  publicKeyPem: string;
  isActive: boolean;
  createdAt: string;
  retiredAt: string | null;
}

export interface AccessTokenClaims {
  iss: "kavach-api";
  aud: "kavach-clients";
  sub: string;
  role: UserRole;
  deviceId: string | null;
  sessionId: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface SignAccessTokenInput {
  userId: string;
  role: UserRole;
  deviceId: string | null;
  sessionId: string;
  ttlSeconds?: number;
  nowMs?: number;
}

export interface JwtKeyConfig {
  activeKid?: string;
  privateKeyPem?: string;
  publicKeyPem?: string;
  retiredPublicKeys?: Array<{ kid: string; publicKeyPem: string }>;
}

interface ActiveKeyPair {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicKeyPem: string;
  createdAt: string;
}

/**
 * Manages Ed25519 (EdDSA) asymmetric JWT signing and multi-key rotation verification.
 */
export class JwtKeyManager {
  private activeKey: ActiveKeyPair;
  private readonly verificationKeys = new Map<
    string,
    { key: KeyObject; record: SigningKeyRecord }
  >();

  constructor(config: JwtKeyConfig = {}) {
    if (config.privateKeyPem && config.publicKeyPem) {
      const kid = config.activeKid ?? `kavach-ed25519-${generateUuidV7().slice(0, 8)}`;
      const privateKey = createPrivateKey(config.privateKeyPem);
      const publicKey = createPublicKey(config.publicKeyPem);
      const createdAt = new Date().toISOString();
      this.activeKey = {
        kid,
        privateKey,
        publicKey,
        publicKeyPem: config.publicKeyPem,
        createdAt
      };
      this.verificationKeys.set(kid, {
        key: publicKey,
        record: {
          kid,
          algorithm: "EdDSA",
          publicKeyPem: config.publicKeyPem,
          isActive: true,
          createdAt,
          retiredAt: null
        }
      });
    } else {
      this.activeKey = this.generateNewKeyPair(config.activeKid);
      this.verificationKeys.set(this.activeKey.kid, {
        key: this.activeKey.publicKey,
        record: {
          kid: this.activeKey.kid,
          algorithm: "EdDSA",
          publicKeyPem: this.activeKey.publicKeyPem,
          isActive: true,
          createdAt: this.activeKey.createdAt,
          retiredAt: null
        }
      });
    }

    for (const retired of config.retiredPublicKeys ?? []) {
      const keyObj = createPublicKey(retired.publicKeyPem);
      this.verificationKeys.set(retired.kid, {
        key: keyObj,
        record: {
          kid: retired.kid,
          algorithm: "EdDSA",
          publicKeyPem: retired.publicKeyPem,
          isActive: false,
          createdAt: new Date().toISOString(),
          retiredAt: new Date().toISOString()
        }
      });
    }
  }

  private generateNewKeyPair(explicitKid?: string): ActiveKeyPair {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const kid = explicitKid ?? `ed25519-${generateUuidV7().slice(0, 12)}`;
    return {
      kid,
      privateKey,
      publicKey,
      publicKeyPem,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * Rotates the active signing key while keeping prior public keys for validating non-expired tokens.
   */
  rotateKey(newKid?: string): SigningKeyRecord {
    const prev = this.verificationKeys.get(this.activeKey.kid);
    if (prev) {
      prev.record.isActive = false;
      prev.record.retiredAt = new Date().toISOString();
    }

    const next = this.generateNewKeyPair(newKid);
    this.activeKey = next;
    const record: SigningKeyRecord = {
      kid: next.kid,
      algorithm: "EdDSA",
      publicKeyPem: next.publicKeyPem,
      isActive: true,
      createdAt: next.createdAt,
      retiredAt: null
    };
    this.verificationKeys.set(next.kid, { key: next.publicKey, record });
    return record;
  }

  getActiveKid(): string {
    return this.activeKey.kid;
  }

  listPublicKeys(): SigningKeyRecord[] {
    return Array.from(this.verificationKeys.values()).map((entry) => ({ ...entry.record }));
  }

  signAccessToken(input: SignAccessTokenInput): string {
    const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
    const ttl = input.ttlSeconds ?? 900;
    const header = {
      alg: "EdDSA",
      typ: "JWT",
      kid: this.activeKey.kid
    };
    const payload: AccessTokenClaims = {
      iss: "kavach-api",
      aud: "kavach-clients",
      sub: input.userId,
      role: input.role,
      deviceId: input.deviceId,
      sessionId: input.sessionId,
      jti: generateUuidV7(),
      iat: nowSec,
      exp: nowSec + ttl
    };

    const encodedHeader = Buffer.from(JSON.stringify(header), "utf8").toString("base64url");
    const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = sign(null, Buffer.from(signingInput, "utf8"), this.activeKey.privateKey);
    return `${signingInput}.${signature.toString("base64url")}`;
  }

  verifyAccessToken(token: string, nowMs: number = Date.now()): AccessTokenClaims {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new AuthenticationError("Malformed access token");
    }
    const [encodedHeader, encodedPayload, encodedSig] = parts as [string, string, string];

    let header: { alg?: unknown; typ?: unknown; kid?: unknown };
    let payload: Partial<AccessTokenClaims>;
    try {
      header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8")) as {
        alg?: unknown;
        typ?: unknown;
        kid?: unknown;
      };
      payload = JSON.parse(
        Buffer.from(encodedPayload, "base64url").toString("utf8")
      ) as Partial<AccessTokenClaims>;
    } catch {
      throw new AuthenticationError("Invalid token encoding");
    }

    if (header.alg !== "EdDSA" || header.typ !== "JWT" || typeof header.kid !== "string") {
      throw new AuthenticationError("Unsupported JWT header");
    }

    const keyEntry = this.verificationKeys.get(header.kid);
    if (!keyEntry) {
      throw new AuthenticationError("Unknown signing key identifier");
    }

    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
    const signature = Buffer.from(encodedSig, "base64url");
    const validSig = verify(null, signingInput, keyEntry.key, signature);
    if (!validSig) {
      throw new AuthenticationError("Invalid token signature");
    }

    const nowSec = Math.floor(nowMs / 1000);
    if (
      payload.iss !== "kavach-api" ||
      payload.aud !== "kavach-clients" ||
      typeof payload.sub !== "string" ||
      (payload.role !== "primary" && payload.role !== "trusted_contact") ||
      typeof payload.sessionId !== "string" ||
      typeof payload.jti !== "string" ||
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number"
    ) {
      throw new AuthenticationError("Invalid token claims");
    }

    if (payload.exp <= nowSec) {
      throw new AuthenticationError("Access token expired");
    }

    return payload as AccessTokenClaims;
  }
}
