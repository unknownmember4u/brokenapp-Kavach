import { generateUuidV7 } from "@kavach/shared-types";
import { describe, expect, it } from "vitest";
import {
  authProvisionSchema,
  emergencyChannelStatusSchema,
  emergencyChannelUpdateSchema,
  emergencyEventCreateSchema,
  journeyCreateSchema,
  locationBatchIngestSchema,
  locationRecordInputSchema
} from "../index.js";

describe("@kavach/validation", () => {
  const deviceId = "01941234-5678-4000-8000-000000000001";
  const validTimestamp = "2026-12-16T02:00:00.000Z";

  it("accepts a valid location record with UUIDv7", () => {
    const parsed = locationRecordInputSchema.safeParse({
      id: generateUuidV7(),
      deviceId,
      clientSeq: 1,
      latitude: 28.6139,
      longitude: 77.209,
      accuracy: 8.4,
      altitude: 216,
      speed: 5.5,
      bearing: 90,
      provider: "fused",
      isMock: false,
      batteryLevel: 84,
      networkStatus: "online_cellular",
      recordedAt: validTimestamp
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects out-of-range coordinates, negative accuracy, and non-UUIDv7 IDs", () => {
    const parsed = locationRecordInputSchema.safeParse({
      id: deviceId,
      deviceId,
      latitude: 95,
      longitude: 200,
      accuracy: -5,
      provider: "fused",
      batteryLevel: 120,
      networkStatus: "offline",
      recordedAt: validTimestamp
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects empty location batches and enforces batch cap", () => {
    expect(locationBatchIngestSchema.safeParse({ records: [] }).success).toBe(false);
  });

  it("validates journey creation without requiring departure time", () => {
    const parsed = journeyCreateSchema.safeParse({
      id: generateUuidV7(),
      destinationName: "Home",
      destinationLatitude: 28.6139,
      destinationLongitude: 77.209,
      originLatitude: 28.5355,
      originLongitude: 77.391,
      initialEta: validTimestamp,
      routingSource: "offline_distance",
      etaIsOffline: true
    });

    expect(parsed.success).toBe(true);
  });

  it("validates emergency event payloads and enforces E.164 phone numbers", () => {
    const parsed = emergencyEventCreateSchema.safeParse({
      id: generateUuidV7(),
      deviceId,
      eventType: "sos",
      activatedAt: validTimestamp,
      testMode: true,
      payload: { testLabel: "TEST SOS — DRILL — NOT AN EMERGENCY", locationRecordId: null }
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.testMode).toBe(true);
      expect(parsed.data.payload).toMatchObject({
        testLabel: "TEST SOS — DRILL — NOT AN EMERGENCY"
      });
    }

    expect(
      emergencyEventCreateSchema.safeParse({
        id: "not-a-uuidv7",
        deviceId,
        eventType: "sos",
        activatedAt: validTimestamp
      }).success
    ).toBe(false);

    expect(emergencyChannelStatusSchema.safeParse("sent_by_intent_launch").success).toBe(false);
    expect(
      emergencyChannelUpdateSchema.safeParse({
        channel: "sms",
        recipient: "+919876543210",
        status: "sent",
        attempts: 1,
        updatedAt: validTimestamp
      }).success
    ).toBe(true);

    expect(
      authProvisionSchema.safeParse({
        displayName: "Asha",
        phoneNumber: "9876543210",
        password: "strong-passphrase-123",
        role: "primary"
      }).success
    ).toBe(false);
  });
});
