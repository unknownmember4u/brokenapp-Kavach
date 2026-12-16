import { generateUuidV7 } from "@kavach/shared-types";
import { describe, expect, it } from "vitest";
import { NotificationDeliveryService } from "../notifications/notification-service.js";
import { createMemoryRepositoryBundle } from "../storage/memory-store.js";

const now = "2026-12-16T12:00:00.000Z";

describe("Phase 6 notification persistence and deduplication", () => {
  it("persists an event once and does not create duplicate history on retry", async () => {
    const repositories = createMemoryRepositoryBundle();
    const published: Record<string, unknown>[] = [];
    const delivery = new NotificationDeliveryService(
      repositories.notificationRepo,
      repositories.contactsRepo,
      {
        async publishNotification(_subject, payload) {
          published.push(payload);
        }
      },
      { subject: "mailto:test@example.invalid" }
    );
    const eventKey = "journey-1:1";
    const event = {
      id: generateUuidV7(Date.parse(now)),
      eventKey,
      primaryUserId: generateUuidV7(Date.parse(now) - 1000),
      journeyId: generateUuidV7(Date.parse(now) - 2000),
      eventType: "first_notification",
      payload: {
        title: "Journey delay check-in",
        body: "ETA exceeded; this is not confirmation of danger.",
        context: {
          destination: "Home",
          delayMinutes: 3,
          gpsStatus: "enabled",
          networkStatus: "offline"
        }
      },
      createdAt: now
    };

    const first = await delivery.createEvent(event);
    const retry = await delivery.createEvent({ ...event, id: generateUuidV7(Date.parse(now) + 1) });
    const history = await delivery.list(event.primaryUserId);

    expect(first.inserted).toBe(true);
    expect(retry.inserted).toBe(false);
    expect(history).toHaveLength(1);
    expect(history[0]?.eventKey).toBe(eventKey);
    expect(history[0]?.status).toBe("failed");
    expect(history[0]?.failureReason).toBe("no_active_authorized_trusted_contact");
    expect(published).toHaveLength(2);
  });

  it("contact acknowledgement is stored separately from primary-user safety response", async () => {
    const repository = createMemoryRepositoryBundle().notificationRepo;
    const primaryUserId = generateUuidV7(Date.parse(now));
    const contactUserId = generateUuidV7(Date.parse(now) + 1);
    const journeyId = generateUuidV7(Date.parse(now) + 2);
    await repository.acknowledgeContact(primaryUserId, contactUserId, journeyId, now);

    expect(await repository.hasContactAcknowledged(primaryUserId, journeyId)).toBe(true);
  });
});
