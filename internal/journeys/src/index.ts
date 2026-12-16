import type { AuditService } from "@kavach/audit";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationDomainError,
  type AuthenticatedActor,
  type AuthorizationGuard
} from "@kavach/auth";
import type { PrimarySubjectResolver } from "@kavach/location";
import {
  resolveDestinationTombstoneConflict,
  resolveJourneyDeviceAuthority
} from "@kavach/synchronization";
import {
  generateUuidV7,
  type DestinationCategory,
  type EtaConfidence,
  type JourneyState,
  type JourneySummary,
  type RouteCoordinate,
  type RouteMode,
  type SavedDestination
} from "@kavach/shared-types";

export const MODULE_ID = "internal/journeys" as const;

export interface ModuleDescriptor {
  readonly id: typeof MODULE_ID;
  readonly description: string;
  readonly phaseStatus: "implemented";
}

export const descriptor: ModuleDescriptor = {
  id: MODULE_ID,
  description:
    "Journey state machine, server-side transition validation, destination management, and SSE event hooks",
  phaseStatus: "implemented"
};

export const ACTIVE_JOURNEY_STATES: readonly JourneyState[] = [
  "active",
  "in_progress",
  "delayed",
  "interrupted"
];

export const TERMINAL_JOURNEY_STATES: readonly JourneyState[] = ["arrived", "cancelled", "expired"];

export function isActiveJourneyState(state: JourneyState): boolean {
  return ACTIVE_JOURNEY_STATES.includes(state);
}

export function isTerminalJourneyState(state: JourneyState): boolean {
  return TERMINAL_JOURNEY_STATES.includes(state);
}

const ALLOWED_STATE_TRANSITIONS: Record<JourneyState, readonly JourneyState[]> = {
  draft: ["active", "cancelled"],
  active: ["in_progress", "delayed", "arrived", "cancelled", "expired", "interrupted"],
  in_progress: ["delayed", "arrived", "cancelled", "expired", "interrupted"],
  delayed: ["in_progress", "arrived", "cancelled", "expired", "interrupted"],
  interrupted: ["active", "in_progress", "delayed", "arrived", "cancelled", "expired"],
  arrived: [],
  cancelled: [],
  expired: []
};

export function canTransitionJourneyState(from: JourneyState, to: JourneyState): boolean {
  if (from === to) return true;
  return ALLOWED_STATE_TRANSITIONS[from].includes(to);
}

export interface DefaultDestinationSuggestion {
  category: Exclude<DestinationCategory, "custom">;
  name: string;
  geofenceRadiusM: number;
  preferredRouteMode: RouteMode;
}

export const DEFAULT_DESTINATION_SUGGESTIONS: readonly DefaultDestinationSuggestion[] = [
  { category: "home", name: "Home", geofenceRadiusM: 150, preferredRouteMode: "driving" },
  { category: "college", name: "College", geofenceRadiusM: 150, preferredRouteMode: "transit" },
  { category: "work", name: "Work", geofenceRadiusM: 150, preferredRouteMode: "driving" }
];

export interface CreateJourneyInput {
  id: string;
  destinationId: string | null;
  destinationName: string;
  destinationLatitude: number;
  destinationLongitude: number;
  geofenceRadiusM: number;
  originLatitude: number;
  originLongitude: number;
  initialEta: string;
  routingSource: string;
  etaIsOffline: boolean;
  preferredRouteMode?: RouteMode;
}

export interface PatchJourneyInput {
  currentEta?: string;
  routingSource?: string;
  etaIsOffline?: boolean;
  state?: JourneyState;
  trafficAware?: boolean;
  confidence?: EtaConfidence;
  distanceRemainingM?: number | null;
  routeGeometry?: RouteCoordinate[] | null;
  etaCalculatedAt?: string | null;
}

export interface AcknowledgeJourneyInput {
  action: "im_safe" | "extend_eta" | "need_assistance";
  extendMinutes?: number;
}

export interface UpsertDestinationInput {
  id?: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  preferredRouteMode: RouteMode;
  category: DestinationCategory;
  isDefault: boolean;
  version?: number;
}

export interface JourneyEventRecord {
  id: string;
  journeyId: string;
  eventType: string;
  eventPayload: Record<string, unknown>;
  createdAt: string;
}

export interface JourneyRepository {
  findById(journeyId: string): Promise<JourneySummary | null>;
  findActiveByUser(userId: string): Promise<JourneySummary | null>;
  createJourney(journey: JourneySummary, initialEvent: JourneyEventRecord): Promise<JourneySummary>;
  updateJourney(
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
  ): Promise<JourneySummary>;
}

export interface DestinationRepository {
  listByUser(userId: string): Promise<SavedDestination[]>;
  findById?(userId: string, destinationId: string): Promise<SavedDestination | null>;
  upsert(dest: SavedDestination): Promise<SavedDestination>;
  softDeleteById?(userId: string, destinationId: string, deletedAt: string): Promise<boolean>;
  deleteById(userId: string, destinationId: string): Promise<boolean>;
}

export interface JourneyEventHook {
  onJourneyUpdated(subjectUserId: string, journey: JourneySummary): Promise<void>;
}

export interface JourneyServiceOptions {
  audit?: AuditService;
  eventHook?: JourneyEventHook;
  now?: () => Date;
}

export class JourneyService {
  private readonly now: () => Date;

  public constructor(
    private readonly repository: JourneyRepository,
    private readonly authGuard: AuthorizationGuard,
    private readonly subjectResolver: PrimarySubjectResolver,
    private readonly options: JourneyServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
  }

  public async createJourney(
    actor: AuthenticatedActor,
    input: CreateJourneyInput
  ): Promise<JourneySummary> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary users can start journeys");
    }

    const existingById = await this.repository.findById(input.id);
    if (existingById) {
      if (existingById.userId !== actor.userId) {
        throw new ConflictError("Journey identifier already belongs to another account");
      }
      if (
        existingById.destinationName !== input.destinationName ||
        Math.abs(existingById.destinationLatitude - input.destinationLatitude) > 1e-6 ||
        Math.abs(existingById.destinationLongitude - input.destinationLongitude) > 1e-6
      ) {
        throw new ConflictError("Idempotency conflict on journey ID with modified destination");
      }
      return existingById;
    }

    const existingActive = await this.repository.findActiveByUser(actor.userId);
    if (existingActive && existingActive.id !== input.id) {
      throw new ConflictError(
        `An active journey (${existingActive.id}) is already running for this user`
      );
    }

    const nowIso = this.now().toISOString();
    const initial: JourneySummary = {
      id: input.id,
      userId: actor.userId,
      destinationId: input.destinationId,
      destinationName: input.destinationName,
      destinationLatitude: input.destinationLatitude,
      destinationLongitude: input.destinationLongitude,
      geofenceRadiusM: input.geofenceRadiusM,
      originLatitude: input.originLatitude,
      originLongitude: input.originLongitude,
      initialEta: input.initialEta,
      currentEta: input.initialEta,
      routingSource: input.routingSource,
      etaIsOffline: input.etaIsOffline,
      state: "active",
      startedAt: nowIso,
      completedAt: null,
      preferredRouteMode: input.preferredRouteMode ?? "driving",
      updatedAt: nowIso
    };

    const event: JourneyEventRecord = {
      id: generateUuidV7(this.now().getTime()),
      journeyId: initial.id,
      eventType: "journey.created",
      eventPayload: {
        toState: "active",
        routingSource: initial.routingSource,
        etaIsOffline: initial.etaIsOffline
      },
      createdAt: nowIso
    };

    const persisted = await this.repository.createJourney(initial, event);
    await this.options.audit?.record({
      actorId: actor.userId,
      action: "journey.created",
      resourceType: "journey",
      resourceId: persisted.id,
      metadata: {
        destinationName: persisted.destinationName,
        etaIsOffline: persisted.etaIsOffline,
        routingSource: persisted.routingSource
      }
    });
    await this.options.eventHook?.onJourneyUpdated(actor.userId, persisted);
    return persisted;
  }

  public async getActiveJourney(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string
  ): Promise<JourneySummary> {
    const subjectUserId = await this.resolveSubjectUserId(actor, requestedSubjectUserId);
    await this.authGuard.requireCanView(actor, subjectUserId, "journeyStatus", "journey_active");

    const active = await this.repository.findActiveByUser(subjectUserId);
    if (!active) {
      throw new NotFoundError("No active journey found");
    }
    return active;
  }

  public async patchJourney(
    actor: AuthenticatedActor,
    journeyId: string,
    patch: PatchJourneyInput
  ): Promise<JourneySummary> {
    const existing = await this.requireOwnedJourney(actor, journeyId);
    const nextState = patch.state ?? existing.state;

    if (patch.state && !canTransitionJourneyState(existing.state, patch.state)) {
      throw new ConflictError(
        `Invalid journey state transition from '${existing.state}' to '${patch.state}'`
      );
    }

    if (
      isTerminalJourneyState(existing.state) &&
      (patch.currentEta !== undefined || patch.routingSource !== undefined)
    ) {
      throw new ConflictError(`Cannot modify terminal journey in state '${existing.state}'`);
    }

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const becameTerminal =
      !isTerminalJourneyState(existing.state) && isTerminalJourneyState(nextState);
    const completedAt = becameTerminal ? nowIso : existing.completedAt;

    // Device-authoritative journey merge: reject strictly older stale ETA replays when
    // no explicit state transition is carried and an existing newer etaCalculatedAt exists.
    if (!patch.state && patch.etaCalculatedAt && existing.etaCalculatedAt) {
      const authority = resolveJourneyDeviceAuthority(
        {
          ...existing,
          ...(patch.currentEta !== undefined ? { currentEta: patch.currentEta } : {}),
          updatedAt: patch.etaCalculatedAt
        },
        {
          ...existing,
          updatedAt: existing.etaCalculatedAt
        }
      );
      if (!authority.applied && authority.reason === "stale_rejected") {
        throw new ConflictError("Stale device journey update rejected");
      }
    }

    const updated = await this.repository.updateJourney(
      journeyId,
      {
        ...(patch.currentEta !== undefined ? { currentEta: patch.currentEta } : {}),
        ...(patch.routingSource !== undefined ? { routingSource: patch.routingSource } : {}),
        ...(patch.etaIsOffline !== undefined ? { etaIsOffline: patch.etaIsOffline } : {}),
        ...(patch.trafficAware !== undefined ? { trafficAware: patch.trafficAware } : {}),
        ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
        ...(patch.distanceRemainingM !== undefined
          ? { distanceRemainingM: patch.distanceRemainingM }
          : {}),
        ...(patch.routeGeometry !== undefined ? { routeGeometry: patch.routeGeometry } : {}),
        ...(patch.etaCalculatedAt !== undefined ? { etaCalculatedAt: patch.etaCalculatedAt } : {}),
        state: nextState,
        completedAt,
        updatedAt: nowIso
      },
      {
        id: generateUuidV7(nowDate.getTime()),
        journeyId,
        eventType:
          patch.state && patch.state !== existing.state
            ? `journey.state.${nextState}`
            : "journey.patched",
        eventPayload: {
          fromState: existing.state,
          toState: nextState,
          ...(patch.currentEta ? { currentEta: patch.currentEta } : {}),
          ...(patch.routingSource ? { routingSource: patch.routingSource } : {})
        },
        createdAt: nowIso
      }
    );

    await this.options.audit?.record({
      actorId: actor.userId,
      action: "journey.updated",
      resourceType: "journey",
      resourceId: journeyId,
      metadata: { fromState: existing.state, toState: updated.state }
    });
    await this.options.eventHook?.onJourneyUpdated(actor.userId, updated);
    return updated;
  }

  public async completeJourney(
    actor: AuthenticatedActor,
    journeyId: string
  ): Promise<JourneySummary> {
    const existing = await this.requireOwnedJourney(actor, journeyId);
    if (existing.state === "arrived") {
      return existing;
    }
    if (!canTransitionJourneyState(existing.state, "arrived")) {
      throw new ConflictError(`Cannot complete journey from terminal state '${existing.state}'`);
    }
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const updated = await this.repository.updateJourney(
      journeyId,
      { state: "arrived", completedAt: nowIso, updatedAt: nowIso },
      {
        id: generateUuidV7(nowDate.getTime()),
        journeyId,
        eventType: "journey.arrived",
        eventPayload: {
          fromState: existing.state,
          toState: "arrived",
          method: "manual_or_confirmed"
        },
        createdAt: nowIso
      }
    );
    await this.options.audit?.record({
      actorId: actor.userId,
      action: "journey.completed",
      resourceType: "journey",
      resourceId: journeyId,
      metadata: { fromState: existing.state }
    });
    await this.options.eventHook?.onJourneyUpdated(actor.userId, updated);
    return updated;
  }

  public async cancelJourney(
    actor: AuthenticatedActor,
    journeyId: string
  ): Promise<JourneySummary> {
    const existing = await this.requireOwnedJourney(actor, journeyId);
    if (existing.state === "cancelled") {
      return existing;
    }
    if (!canTransitionJourneyState(existing.state, "cancelled")) {
      throw new ConflictError(`Cannot cancel journey from terminal state '${existing.state}'`);
    }
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const updated = await this.repository.updateJourney(
      journeyId,
      { state: "cancelled", completedAt: nowIso, updatedAt: nowIso },
      {
        id: generateUuidV7(nowDate.getTime()),
        journeyId,
        eventType: "journey.cancelled",
        eventPayload: { fromState: existing.state, toState: "cancelled" },
        createdAt: nowIso
      }
    );
    await this.options.audit?.record({
      actorId: actor.userId,
      action: "journey.cancelled",
      resourceType: "journey",
      resourceId: journeyId,
      metadata: { fromState: existing.state }
    });
    await this.options.eventHook?.onJourneyUpdated(actor.userId, updated);
    return updated;
  }

  public async acknowledgeJourney(
    actor: AuthenticatedActor,
    journeyId: string,
    input: AcknowledgeJourneyInput
  ): Promise<JourneySummary> {
    const existing = await this.requireOwnedJourney(actor, journeyId);
    if (isTerminalJourneyState(existing.state)) {
      throw new ConflictError(`Cannot acknowledge terminal journey '${existing.state}'`);
    }

    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    let nextEta = existing.currentEta;
    let nextState = existing.state;

    if (input.action === "extend_eta") {
      const extendMinutes = input.extendMinutes ?? 15;
      if (extendMinutes < 1 || extendMinutes > 240) {
        throw new ValidationDomainError("extendMinutes must be between 1 and 240");
      }
      const baseMs = Math.max(nowMs, Date.parse(existing.currentEta));
      nextEta = new Date(baseMs + extendMinutes * 60_000).toISOString();
      if (existing.state === "delayed" || existing.state === "interrupted") {
        nextState = "in_progress";
      }
    } else if (input.action === "im_safe") {
      if (existing.state === "delayed" || existing.state === "interrupted") {
        nextState = Date.parse(existing.currentEta) > nowMs ? "in_progress" : "delayed";
      }
    }

    const updated = await this.repository.updateJourney(
      journeyId,
      {
        currentEta: nextEta,
        state: nextState,
        updatedAt: nowIso
      },
      {
        id: generateUuidV7(nowMs),
        journeyId,
        eventType: `journey.ack.${input.action}`,
        eventPayload: {
          action: input.action,
          extendMinutes: input.extendMinutes ?? null,
          fromState: existing.state,
          toState: nextState,
          currentEta: nextEta
        },
        createdAt: nowIso
      }
    );

    await this.options.audit?.record({
      actorId: actor.userId,
      action: `journey.ack.${input.action}`,
      resourceType: "journey",
      resourceId: journeyId,
      metadata: { action: input.action, nextState }
    });
    await this.options.eventHook?.onJourneyUpdated(actor.userId, updated);
    return updated;
  }

  private async requireOwnedJourney(
    actor: AuthenticatedActor,
    journeyId: string
  ): Promise<JourneySummary> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary users can modify journeys");
    }
    const existing = await this.repository.findById(journeyId);
    if (!existing) {
      throw new NotFoundError("Journey not found");
    }
    if (existing.userId !== actor.userId) {
      throw new AuthorizationError("You do not own this journey");
    }
    return existing;
  }

  private async resolveSubjectUserId(
    actor: AuthenticatedActor,
    requestedSubjectUserId?: string
  ): Promise<string> {
    if (requestedSubjectUserId) {
      return requestedSubjectUserId;
    }
    if (actor.role === "primary") {
      return actor.userId;
    }
    const primaryUserId = await this.subjectResolver.findPrimaryUserForContact(actor.userId);
    if (!primaryUserId) {
      throw new AuthorizationError("No active trusted-contact relationship found");
    }
    return primaryUserId;
  }
}

export class DestinationService {
  private readonly now: () => Date;

  public constructor(
    private readonly repository: DestinationRepository,
    now?: () => Date
  ) {
    this.now = now ?? (() => new Date());
  }

  public async listDestinations(actor: AuthenticatedActor): Promise<SavedDestination[]> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary users manage saved destinations");
    }
    return this.repository.listByUser(actor.userId);
  }

  public async upsertDestination(
    actor: AuthenticatedActor,
    input: UpsertDestinationInput
  ): Promise<SavedDestination> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary users manage saved destinations");
    }
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const id = input.id ?? generateUuidV7(nowDate.getTime());
    const existing = this.repository.findById
      ? await this.repository.findById(actor.userId, id)
      : null;

    const resolvedVersion =
      input.version !== undefined
        ? input.version
        : existing && !existing.deletedAt
          ? (existing.version ?? 1) + 1
          : (existing?.version ?? 1);

    const entity: SavedDestination = {
      id,
      userId: actor.userId,
      name: input.name,
      address: input.address,
      latitude: input.latitude,
      longitude: input.longitude,
      geofenceRadiusM: input.geofenceRadiusM,
      preferredRouteMode: input.preferredRouteMode,
      category: input.category,
      isDefault: input.isDefault || input.category !== "custom",
      version: resolvedVersion,
      deletedAt: null,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso
    };

    if (existing) {
      const outcome = resolveDestinationTombstoneConflict(entity, existing);
      if (!outcome.applied) {
        if (outcome.reason === "idempotent_replay") {
          return outcome.winning;
        }
        throw new ConflictError(
          outcome.reason === "tombstone_protected"
            ? "Cannot resurrect tombstoned destination with stale version"
            : "Stale destination version rejected"
        );
      }
      return this.repository.upsert(outcome.winning);
    }

    return this.repository.upsert(entity);
  }

  public async deleteDestination(actor: AuthenticatedActor, destinationId: string): Promise<void> {
    if (actor.role !== "primary") {
      throw new AuthorizationError("Only primary users manage saved destinations");
    }
    const deleted = this.repository.softDeleteById
      ? await this.repository.softDeleteById(actor.userId, destinationId, this.now().toISOString())
      : await this.repository.deleteById(actor.userId, destinationId);
    if (!deleted) {
      throw new NotFoundError("Destination not found");
    }
  }
}
