import type { AuditRepository } from "@kavach/audit";
import type {
  AuthRepository,
  DeviceStatusLookup,
  RelationshipLookup,
  SigningKeyRecord
} from "@kavach/auth";
import type { ContactsRepository } from "@kavach/contacts";
import type { DeviceRepository } from "@kavach/devices";
import type { DeviceHealthRepository, HealthSubjectResolver } from "@kavach/health";
import type { LocationRepository, PrimarySubjectResolver } from "@kavach/location";

export interface SigningKeyRepository {
  saveSigningKey(record: SigningKeyRecord): Promise<void>;
  retireOtherSigningKeys(activeKid: string, retiredAt: string): Promise<void>;
  listSigningKeys(): Promise<SigningKeyRecord[]>;
}

/**
 * Unified backend repository bundle implemented by PostgreSQL + Redis
 * and by the in-memory hermetic test store.
 */
export interface RepositoryBundle {
  auditRepo: AuditRepository;
  authRepo: AuthRepository;
  deviceRepo: DeviceRepository;
  contactsRepo: ContactsRepository;
  locationRepo: LocationRepository;
  healthRepo: DeviceHealthRepository;
  deviceLookup: DeviceStatusLookup;
  relationshipLookup: RelationshipLookup;
  subjectResolver: PrimarySubjectResolver & HealthSubjectResolver;
  signingKeyRepo: SigningKeyRepository;
  invalidateRelationshipCache?(primaryUserId: string, contactUserId: string): Promise<void>;
  markSessionsRevokedCache?(event: {
    sessionId?: string;
    familyId?: string;
    deviceId?: string | null;
    userId?: string;
  }): Promise<void>;
  close(): Promise<void>;
}
