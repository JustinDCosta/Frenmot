// Service worker: lets Frenmot open and run offline.
// Network first for the app's own files, so an update is picked up as soon
// as the network answers; the cached copy is used only when offline.

const CACHE = 'frenmot-3.0.0';

const FILES = [
  './',
  'index.html',
  'privacy.html',
  'tos.html',
  'manifest.webmanifest',
  'icon.svg',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'css/app.css',
  'fonts/inter-var.woff2',
  'fonts/newsreader-var.woff2',
  'fonts/newsreader-var-italic.woff2',
  'verbs.json',
  'data/starter.json',
  'js/main.js',
  'js/theme-init.js',
  'js/lib/ai.js',
  'js/lib/conjugate.js',
  'js/lib/dom.js',
  'js/lib/french.js',
  'js/lib/idb.js',
  'js/lib/importers.js',
  'js/lib/lemma.js',
  'js/lib/markdown.js',
  'js/lib/migrate.js',
  'js/lib/pdf.js',
  'js/lib/speech.js',
  'js/lib/srs.js',
  'js/lib/starter.js',
  'js/lib/stats.js',
  'js/lib/store.js',
  'js/lib/ui.js',
  'js/lib/util.js',
  'js/lib/verbs-data.js',
  'js/lib/words.js',
  'js/views/pickwords.js',
  'js/views/practice.js',
  'js/views/read.js',
  'js/views/review.js',
  'js/views/settings.js',
  'js/views/today.js',
  'js/views/tutor.js',
  'js/views/verbs.js',
  'js/views/wordform.js',
  'js/views/words.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('frenmot-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') return cache.match('index.html');
    throw new Error('offline');
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
  } else if (url.hostname === 'cdnjs.cloudflare.com' && url.pathname.includes('/pdf.js/')) {
    // Versioned PDF.js files never change, so the cache can answer first.
    event.respondWith(cacheFirst(request));
  }
  // Requests to assistant providers are left alone.
});
