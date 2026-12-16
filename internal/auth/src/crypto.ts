import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hash, verify, type Options } from "@node-rs/argon2";

/**
 * OWASP Password Storage Cheat Sheet Argon2id baseline (19 MiB, t=2, p=1).
 * Value 2 corresponds to Algorithm.Argon2id in @node-rs/argon2 (literal used for isolatedModules).
 */
export const ARGON2ID_OPTIONS: Options = {
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1
};

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Hashes a user password using Argon2id with OWASP baseline parameters.
 */
export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2ID_OPTIONS);
}

/**
 * Verifies a plaintext password against an Argon2id PHC hash.
 */
export async function verifyPassword(encodedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(encodedHash, password);
  } catch {
    return false;
  }
}

/**
 * Produces a SHA-256 hex digest for high-entropy secrets (refresh tokens, pairing secrets, recovery codes).
 */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/**
 * Constant-time equality comparison for equal- or differing-length secret strings.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Generates a 256-bit CSPRNG opaque refresh token encoded as base64url.
 */
export function generateOpaqueRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Normalizes a user-entered recovery or pairing code (case-insensitive, ignoring hyphens/spaces).
 */
export function normalizeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

/**
 * Generates high-entropy single-use recovery codes formatted as XXXX-XXXX-XXXX (~60 bits each).
 */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = randomBytes(12);
    let chars = "";
    for (let j = 0; j < 12; j += 1) {
      const idx = (bytes[j] ?? 0) % CROCKFORD_ALPHABET.length;
      chars += CROCKFORD_ALPHABET[idx];
    }
    codes.push(`${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`);
  }
  return codes;
}
