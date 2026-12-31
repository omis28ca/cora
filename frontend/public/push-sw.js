self.addEventListener("push", event => {
  const { title, body, timestamp } = event.data.json();
  event.waitUntil((async () => {
    await self.registration.showNotification(title, { body, timestamp });
    if (title === "CORA · Test notification") {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const cache = await caches.open("cora-push-tests");
      await cache.put("/last-push-test", Response.json({ time: Date.now(), background: !windows.length }));
    }
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const events = windows.find(client => new URL(client.url).pathname === "/events");
    if (events) return events.focus();
    return self.clients.openWindow("/events");
  })());
});
