const CACHE = 'dm-app-v237';
const CORE = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/css/app.css',
  '/css/vision.css',
  '/css/tutorials.css',
  '/css/reforma.css',
  '/css/futurista.css',
  '/css/interfaz-animada.css',
  '/css/ruta.css',
  '/css/admin.css',
  '/css/centinela.css',
  '/css/interfaz-3d.css',
  '/css/legal.css',
  '/css/apex.css',
  '/css/astra.css',
  '/css/aurora.css',
  '/css/cosmos.css',
  '/css/halo.css',
  '/css/hyper.css',
  '/css/mejora-visual.css',
  '/css/movil-ligero.css',
  '/css/nebula.css',
  '/css/neofuturista.css',
  '/css/neon.css',
  '/css/nextgen.css',
  '/css/omega.css',
  '/css/protocolo.css',
  '/css/pulido.css',
  '/css/quantum.css',
  '/css/stellar.css',
  '/css/supernova.css',
  '/css/tienda-2026.css',
  '/css/ultra-visual.css',
  '/fonts/fonts.css',
  '/js/app.js',
  '/js/interfaz-3d.js',
  '/js/centinela.js',
  '/js/voz.js',
  '/js/dictado.js',
  '/js/micro-permiso.js',
  '/js/obd.js',
  '/js/tutorials.js',
  '/js/maya-incidente.js',
  '/js/lighting.js',
  '/js/tyres.js',
  '/js/buying.js',
  '/js/consent.js',
  '/js/forum.js',
  '/js/admin.js',
  '/js/garage.js',
  '/js/scan.js',
  '/js/testigos.js',
  '/js/hero3d.js',
  '/js/planes.js',
  '/js/ruta.js',
  '/js/tienda.js',
  '/js/visual-glow.js',
  '/js/scroll-debug.js',
  '/js/quantum-fx.js',
  '/js/cosmos-fx.js',
  '/js/neon-fx.js',
  '/js/hyper-fx.js',
  '/js/astra-fx.js',
  '/js/nebula-fx.js',
  '/js/neofx.js',
  '/js/apex-fx.js',
  '/js/protocolo.js',
  '/js/omega-fx.js',
  '/js/aurora-fx.js',
  '/img/app/icon-192.png',
  '/img/app/icon-512.png',
  '/img/app/icon-maskable-512.png',
  '/img/app/apple-touch-icon.png',
  '/img/mini/home.webp',
  '/img/mini/garaje.webp',
  '/img/mini/centinela.webp',
  '/img/mini/obd.webp',
  '/img/mini/ruta.webp',
  '/img/mini/tienda.webp',
  '/img/hero/golf-hero.webp',
  '/img/hero/golf-hero.jpg',
  '/video/wake-loop.webm'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
          return response;
        })
        .catch(async () => {
          // Sin red se abre la app ya cacheada (garaje, DTC y herramientas
          // locales siguen funcionando). offline.html queda solo para cuando
          // todavía no hay ninguna copia de la app.
          const exact = await caches.match(request);
          if (exact) return exact;
          const shell = await caches.match('/');
          if (shell) return shell;
          return caches.match('/offline.html');
        })
    );
    return;
  }

  if (url.pathname.startsWith('/css/') || url.pathname.startsWith('/js/') || url.pathname.startsWith('/img/') || url.pathname.startsWith('/fonts/') || url.pathname === '/favicon.svg') {
    // La versión «?v=...» solo existe para romper cachés antiguas. La caché se
    // guarda por ruta, no por query: así una página con un ?v viejo recibe el
    // archivo nuevo de esta versión del service worker (p. ej. scan.js).
    const clave = new Request(`${url.origin}${url.pathname}`);
    // Código y estilos: red primero. Así un cambio en JS/CSS se ve al recargar
    // sin tener que esperar a una segunda visita ni limpiar caché a mano.
    const esCodigo = url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/');
    event.respondWith(
      caches.open(CACHE).then(cache => {
        const red = fetch(request).then(response => {
          if (response.ok) cache.put(clave, response.clone());
          return response;
        });
        // Si un recurso no está en caché y no hay red, se devuelve un 504 vacío
        // con el MIME correcto. Nunca HTML: el navegador lo rechazaría como JS.
        const sinRed = () => {
          const ext = url.pathname.split('.').pop().toLowerCase();
          const tipo = ext === 'css' ? 'text/css; charset=utf-8'
            : ext === 'js' ? 'application/javascript; charset=utf-8'
            : ext === 'webp' ? 'image/webp'
            : ext === 'png' ? 'image/png'
            : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
            : ext === 'svg' ? 'image/svg+xml'
            : ext === 'woff2' ? 'font/woff2'
            : ext === 'webm' ? 'video/webm'
            : 'application/octet-stream';
          return new Response('', { status: 504, statusText: 'Offline', headers: { 'Content-Type': tipo } });
        };
        if (esCodigo) return red.catch(() => cache.match(clave).then(hit => hit || sinRed()));
        return cache.match(clave).then(cached => cached || red.catch(sinRed));
      })
    );
  }
});
