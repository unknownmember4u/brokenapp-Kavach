import type { ApiErrorCode } from "@kavach/shared-types";

/**
 * Base typed domain error mapped cleanly to HTTP error envelopes in Fastify.
 */
export class DomainError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class AuthorizationError extends DomainError {
  constructor(message: string) {
    super("FORBIDDEN", 403, message);
  }
}

export class AuthenticationError extends DomainError {
  constructor(message = "Authentication failed") {
    super("UNAUTHORIZED", 401, message);
  }
}

export class ProvisioningLockedError extends DomainError {
  constructor(message = "Provisioning has already been completed and is permanently disabled") {
    super("FORBIDDEN", 403, message);
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super("CONFLICT", 409, message);
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) {
    super("NOT_FOUND", 404, message);
  }
}

export class ValidationDomainError extends DomainError {
  constructor(message: string) {
    super("VALIDATION_ERROR", 400, message);
  }
}

export class RateLimitDomainError extends DomainError {
  constructor(message: string) {
    super("RATE_LIMITED", 429, message);
  }
}
