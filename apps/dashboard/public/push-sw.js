/* global self */
self.addEventListener("push", (event) => {
  const payload = (() => {
    try {
      return event.data ? event.data.json() : {};
    } catch {
      return { title: "KAVACH safety update", body: "A journey update is available." };
    }
  })();
  const title = typeof payload.title === "string" ? payload.title : "KAVACH safety update";
  const body = typeof payload.body === "string" ? payload.body : "A journey update is available.";
  const eventKey = typeof payload.eventKey === "string" ? payload.eventKey : "kavach-notification";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: eventKey,
      renotify: false,
      data: { eventKey, journeyId: payload.journeyId ?? null }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((client) => "focus" in client);
      if (existing) {
        await existing.focus();
        return;
      }
      await self.clients.openWindow("/");
    })()
  );
});
