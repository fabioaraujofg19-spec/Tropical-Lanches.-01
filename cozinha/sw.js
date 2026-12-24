/* Tropical Lanches — service worker do painel cozinha (PWA)
   Estratégia: navegação network-first (versão nova sempre que houver rede)
   com fallback para o shell em cache offline; estáticos do próprio domínio
   stale-while-revalidate; Firebase/OSM/externos nunca são cacheados aqui
   (pedidos e fila continuam no app, sem interferência). */
const VERSAO = 'tl-cozinha-pwa-v11-20261223';
const CACHE_SHELL = VERSAO + '-shell';
const CACHE_RUNTIME = VERSAO + '-runtime';
const SHELL = ['./', './index.html', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_SHELL).then((c) =>
    Promise.allSettled(SHELL.map((u) => c.add(u)))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE_SHELL && k !== CACHE_RUNTIME)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.tipo === 'PULAR_ESPERA') self.skipWaiting();
});

async function apararCache(cache, maximo) {
  const chaves = await cache.keys();
  for (let i = 0; i < chaves.length - maximo; i++) await cache.delete(chaves[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // pedidos/Firebase: direto, sem cache
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    // Só fotos externas (cardápio) ganham cache; API/mapa passam direto.
    if (req.destination === 'image') {
      e.respondWith(caches.open(CACHE_RUNTIME).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const resp = await fetch(req);
        if (resp && (resp.ok || resp.type === 'opaque')) {
          c.put(req, resp.clone()).then(() => apararCache(c, 60));
        }
        return resp;
      }).catch(() => fetch(req)));
    }
    return;
  }

  if (req.mode === 'navigate') {
    // Só a navegação do app (raiz ou index.html, com ou sem ?mesa=N) vira
    // shell offline. Visitar instalar.html NUNCA sobrescreve o index.
    const ehApp = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    e.respondWith((async () => {
      try {
        const resp = await fetch(req);
        if (ehApp && resp && resp.ok) {
          const c = await caches.open(CACHE_SHELL);
          c.put('./index.html', resp.clone());
        }
        return resp;
      } catch (_) {
        if (!ehApp) return Response.error();
        const c = await caches.open(CACHE_SHELL);
        return (await c.match('./index.html', { ignoreSearch: true }))
          || (await c.match('./', { ignoreSearch: true }))
          || Response.error();
      }
    })());
    return;
  }

  // instalar.html e APK ficam fora do cache (shell é só o app)
  if (url.pathname.endsWith('/instalar.html') || url.pathname.endsWith('.apk')) return;

  // Estáticos do próprio domínio (manifest, ícones): stale-while-revalidate
  e.respondWith(caches.open(CACHE_SHELL).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const rede = fetch(req).then((resp) => {
      if (resp && resp.ok) c.put(req, resp.clone());
      return resp;
    }).catch(() => hit);
    return hit || rede;
  }));
});
