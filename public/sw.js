/* ============================================================
   __BRAND_NAME__ — Service Worker
   Network-only requests preserve server authorization on every load.
   Legacy application caches are deleted on activation.
   ============================================================ */

const CACHE_NAME = '__BRAND_ID__-public-only-v3-__APP_VERSION__';
const APP_VERSION = '__APP_VERSION__';
const ASSET_VERSION = `?v=${APP_VERSION}`;

self.addEventListener('install', event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', event => {
  // Purge older workers' application shells, games and API resources.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  if (new URL(event.request.url).origin !== self.location.origin) return;
  // Always consult server authorization, including for navigation and games.
  event.respondWith(fetch(event.request, { cache: 'no-store' }).catch(() =>
    new Response('A connection is required. Please reconnect and sign in.', {
      status: 503, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
    })));
});

// ============================================================
// Push Notifications
// ============================================================

self.addEventListener('push', event => {
  let data = { title: '__BRAND_NAME__', body: 'You have a new notification.', icon: `/icons/icon-192x192.png${ASSET_VERSION}`, badge: `/icons/notification-badge-96x96.png${ASSET_VERSION}`, url: '/' };
  if (event.data) {
    try { data = { ...data, ...JSON.parse(event.data.text()) }; } catch { /* use defaults */ }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon,
      badge: data.badge,
      data: { url: data.url },
      requireInteraction: false,
      timestamp: Date.now(),
      // Tag groups notifications by URL so repeated reminders for the same
      // task replace the previous one rather than stacking in the tray.
      tag: data.url,
      renotify: true,
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) ? event.notification.data.url : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      // Focus an existing app tab if one is already open.
      for (const client of clientList) {
        const clientUrl = new URL(client.url);
        const targetUrlParsed = new URL(targetUrl, self.location.origin);
        if (clientUrl.origin === targetUrlParsed.origin && 'focus' in client) {
          client.focus();
          if ('navigate' in client) {
            client.navigate(targetUrl);
          }
          return;
        }
      }
      // Otherwise open a new tab.
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
