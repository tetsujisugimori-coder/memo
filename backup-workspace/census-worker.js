// This worker has no fetch handler, caches or database access.
self.addEventListener("message", (event) => {
  if (event.data !== "count-clients" || !event.source || !event.ports[0])
    return;
  event.waitUntil(
    self.clients
      .matchAll({ type: "all", includeUncontrolled: true })
      .then((clients) =>
        event.ports[0].postMessage(
          clients.filter((client) => client.id !== event.source.id).length,
        ),
      )
      .catch(() => event.ports[0].postMessage(null)),
  );
});
