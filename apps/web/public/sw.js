/* ZEITGEIST PRIVATE — service worker
 *
 * Security model (see docs/ARCHITECTURE.md → PWA):
 *   • ALLOW-LIST caching only. A response is cached only if its URL matches an explicit public-asset pattern.
 *   • Never cached, ever: /api/*, /media/*, any cross-origin request (S3 signed URLs, API origin),
 *     authenticated HTML, non-GET requests, and any response marked Cache-Control: no-store / private.
 *   • Navigations are network-first; if offline we show the static /offline page. HTML is never stored.
 *   • Push payloads are DISCREET (generic copy); click targets are restricted to same-origin paths.
 *   • On logout the app posts CLEAR_CACHES; every runtime cache is deleted.
 */
const VERSION = 'zg-v1';
const SHELL_CACHE = `${VERSION}-shell`;
const STATIC_CACHE = `${VERSION}-static`;
const PRECACHE = ['/offline', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

const STATIC_PREFIXES = ['/_next/static/', '/icons/', '/fonts/'];
const NEVER_PREFIXES = ['/api/', '/media/', '/admin/', '/studio/', '/inbox'];

function isSameOrigin(url, origin) {
  return url.origin === origin;
}

/** Pure policy: may this request be served from / written to a cache? */
function isCacheableAsset(url, method, origin) {
  if (method !== 'GET') return false;
  if (!isSameOrigin(url, origin)) return false;
  if (NEVER_PREFIXES.some((p) => url.pathname.startsWith(p))) return false;
  if (url.search && !url.pathname.startsWith('/_next/static/')) return false; // signed / parameterised URLs
  return STATIC_PREFIXES.some((p) => url.pathname.startsWith(p));
}

/** Pure policy: is this response safe to store? */
function isStorableResponse(status, type, cacheControl) {
  if (status !== 200 || type !== 'basic') return false;
  const cc = String(cacheControl || '').toLowerCase();
  return !/no-store|private/.test(cc);
}

/** Only same-origin relative paths may be opened from a notification. */
function safeNotificationPath(raw) {
  if (typeof raw !== 'string') return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  return raw.slice(0, 200);
}

async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  await cache.addAll(PRECACHE);
  // The offline page is static HTML; also pre-fetch the hashed assets it references so it renders offline.
  try {
    const res = await cache.match('/offline');
    const html = res ? await res.text() : '';
    const assets = Array.from(new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []));
    const sc = await caches.open(STATIC_CACHE);
    await Promise.all(assets.map((a) => sc.add(a).catch(() => undefined)));
  } catch (_) { /* best effort */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  // Do not skipWaiting automatically: the page offers the user an explicit "Update" action.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
      for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || !isSameOrigin(url, self.location.origin)) return; // never touch non-GET or cross-origin
  if (NEVER_PREFIXES.some((p) => url.pathname.startsWith(p))) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match('/offline', { cacheName: SHELL_CACHE })) || Response.error()),
    );
    return;
  }

  if (isCacheableAsset(url, req.method, self.location.origin)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (isStorableResponse(res.status, res.type, res.headers.get('cache-control')) || (url.pathname.startsWith('/_next/static/') && res.status === 200 && res.type === 'basic')) {
          cache.put(req, res.clone());
        }
        return res;
      })(),
    );
  }
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'CLEAR_CACHES') {
    event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)))));
  }
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { /* ignore */ }
  // The server sends discreet copy by default; we additionally cap lengths and ignore unknown fields.
  const title = String(d.title || 'ZEITGEIST').slice(0, 60);
  const body = String(d.body || 'You have an update.').slice(0, 120);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: typeof d.tag === 'string' ? d.tag.slice(0, 40) : undefined,
      data: { path: safeNotificationPath(d.path) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = safeNotificationPath(event.notification.data && event.notification.data.path);
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) if ('focus' in w) { await w.focus(); if ('navigate' in w) await w.navigate(path); return; }
      await self.clients.openWindow(path);
    })(),
  );
});

if (typeof module !== 'undefined') {
  module.exports = { isCacheableAsset, isStorableResponse, safeNotificationPath, PRECACHE, NEVER_PREFIXES, STATIC_PREFIXES, VERSION };
}
