/* ============================================================
   __BRAND_NAME__ — Service Worker
   Network-first for APIs, navigation, and versioned static assets.
   Cache fallback keeps installed PWAs usable offline.
   ============================================================ */

const CACHE_NAME = '__BRAND_ID__-homepage-v2-__APP_VERSION__'; // replaced with the real version by the server at runtime
const APP_VERSION = '__APP_VERSION__';
const ASSET_VERSION = `?v=${APP_VERSION}`;

const STATIC_ASSETS = [
  '/',
  '/app',
  `/taskwhack-homepage.css${ASSET_VERSION}`,
  `/js/taskwhack-homepage.js${ASSET_VERSION}`,
  `/app.css${ASSET_VERSION}`,
  `/games/css/arcade.css${ASSET_VERSION}`,
  `/games/js/arcade-wrapper.js${ASSET_VERSION}`,
  `/tailwind.css${ASSET_VERSION}`,
  `/manifest.json${ASSET_VERSION}`,
  `/apple-touch-icon.png${ASSET_VERSION}`,
  `/favicon.png${ASSET_VERSION}`,
  `/icons/icon-192x192.png${ASSET_VERSION}`,
  `/icons/icon-512x512.png${ASSET_VERSION}`,
  `/icons/maskable-icon-192x192.png${ASSET_VERSION}`,
  `/icons/maskable-icon-512x512.png${ASSET_VERSION}`,
  `/icons/notification-badge-96x96.png${ASSET_VERSION}`,
  `/js/version.js${ASSET_VERSION}`,
  `/js/qrcode.js${ASSET_VERSION}`,
  '/games/arcade-game-guide.html',
  '/privacy-policy.html',
  '/user-guide.html',
  '/howto.html',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(
        STATIC_ASSETS.map(url =>
          cache.add(url).catch(err => console.warn('SW: Failed to cache', url, err))
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const STANDALONE_PAGES = ['/taskwhack-homepage.html', '/labyrinth/labyrinth.html', '/arcade-game-guide.html', '/privacy-policy.html', '/user-guide.html', '/howto.html'];
  const isStandalonePage = STANDALONE_PAGES.includes(url.pathname) || (url.pathname.startsWith('/games/') && url.pathname.endsWith('.html'));

  // Network-first for API and calendar feeds
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/calendar/')) {
    event.respondWith(
      fetch(event.request).catch(() =>
        new Response(JSON.stringify({ error: 'Offline — no network connection.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    return;
  }

  // For SPA navigation requests, prefer the network so already-installed PWAs
  // can recover from stale cached shells after an app update. Fall back to the
  // cached shell only when offline.
  if (event.request.mode === 'navigate' && !isStandalonePage) {
    // Keep the public page and application shell in separate offline entries.
    const appParameters = ['auth', 'token', 'resetToken', 'invite', 'friend', 'referral', 'page', 'task', 'arcadePreview'];
    const isHomepage = ['/', '/index.html'].includes(url.pathname) && !appParameters.some(key => url.searchParams.has(key));
    const shellKey = isHomepage ? '/' : '/app';
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(shellKey, clone));
        }
        return response;
      }).catch(() => caches.match(shellKey).then(cached => cached || fetch(shellKey)))
    );
    return;
  }

  // Standalone HTML pages, including the Labyrinth iframe document, should also
  // recover from stale PWA caches quickly. Prefer the network and keep the cache
  // only as an offline fallback.
  if (event.request.mode === 'navigate' && isStandalonePage) {
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => caches.match(event.request).then(cached => cached || caches.match(url.pathname)))
    );
    return;
  }

  // Versioned assets are expected to change URL on each release. Prefer the
  // network so old service workers do not keep serving stale UI code once the
  // shell has moved to a new version key.
  if (event.request.method === 'GET' && (url.searchParams.has('v') || url.pathname.startsWith('/games/'))) {
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => caches.match(event.request).then(cached => cached || new Response('Offline', { status: 503 })))
    );
    return;
  }

  // Cache-first for static assets
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200 && event.request.method === 'GET') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        return new Response('Offline', { status: 503 });
      });
    })
  );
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
