'use strict';
/* Keeps the emergency page on the phone, so it opens without signal. The areas are saved by areas.js, in a cache of their own.
   CHANGE THE VERSION whenever one of these files changes, or phones keep the old one. The list must match index.html. */
const VERSION = 'mtb-emergency-page-1';
const FILES = [
  './',
  'manifest.webmanifest',
  'icon-192.png',
  '../trail-map/lib/maplibre-gl.css',
  '../theme.css?v=2',
  '../trail-map/lib/maplibre-gl.js',
  '../trail-map/lib/vector-tile.min.js',
  '../trail-map/terrain.js?v=2',
  '../trail-map/router.js?v=2',
  '../trail-map/exits.js?v=2',
  '../trail-map/poi-icons.js?v=1',
  '../trail-map/map-style.js?v=2',
  'lib/country-coder.js?v=1',
  'numbers.js?v=1',
  '../config.js?v=4',
  'areas.js?v=1',
  'app.js?v=1',
];
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('mtb-emergency-page-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = e.request.mode === 'navigate' ? await cache.match('./') : await cache.match(e.request);
    return hit ?? fetch(e.request);
  })());
});
