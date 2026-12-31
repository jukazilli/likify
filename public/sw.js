const CACHE_NAME = 'likify-shell-v3';
const SHELL_ASSETS = [
  '/carteira',
  '/escanear',
  '/configuracoes',
  '/instalar',
  '/manifest.webmanifest',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/favicon.png',
  '/assets/poppins-latin-400-normal.woff2',
  '/assets/poppins-latin-500-normal.woff2',
  '/assets/poppins-latin-600-normal.woff2',
  '/assets/poppins-latin-700-normal.woff2',
];

const NETWORK_ONLY_PREFIXES = ['/api/', '/q/', '/entrar', '/painel', '/m/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // CRITICAL: Never cache dynamic QR resolvers, APIs, auth, dashboard or private media
  if (NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return;
  }

  // Immutable static assets & fonts -> cache-first
  if (url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // PWA shell pages (/carteira, /instalar, /manifest.webmanifest) -> network-first with offline fallback
  if (
    url.pathname === '/carteira' ||
    url.pathname === '/carteira/' ||
    url.pathname === '/escanear' ||
    url.pathname === '/escanear/' ||
    url.pathname === '/configuracoes' ||
    url.pathname === '/configuracoes/' ||
    url.pathname === '/instalar' ||
    url.pathname === '/instalar/' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    );
  }
});
