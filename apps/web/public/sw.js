// Retires the service worker that earlier (PWA) builds installed at /sw.js.
// RX Shift Manager is now a plain web app. Browsers that still have the old
// worker fetch this file on their next visit, and it deletes the offline
// caches (including cached schedule data), unregisters itself and reloads
// open tabs so they load straight from the server.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) client.navigate(client.url);
    })(),
  );
});
