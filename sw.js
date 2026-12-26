/* Tropical Lanches — service worker do painel cliente (PWA)
   Estratégia: navegação network-first (versão nova sempre que houver rede)
   com fallback para o shell em cache offline; estáticos do próprio domínio
   stale-while-revalidate; Firebase/OSM/externos nunca são cacheados aqui
   (pedidos e fila continuam no app, sem interferência). */
const VERSAO = 'tl-cliente-pwa-v33-20261225';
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
    // Conselho item 7: cache-first com timeout de 2,5s — rede lenta nao
    // abre mais devagar que offline; atualiza o shell em segundo plano.
    const ehAppNav = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    if (ehAppNav) {
      e.respondWith((async () => {
        const c = await caches.open(CACHE_SHELL);
        const emCache = await c.match('./index.html', { ignoreSearch: true });
        const daRede = fetch(req).then(async (resp) => {
          if (resp && resp.ok) { try { await c.put('./index.html', resp.clone()); } catch (_) {} }
          return resp;
        }).catch(() => null);
        if (emCache) {
          const vencedor = await Promise.race([
            daRede,
            new Promise((r) => setTimeout(() => r(null), 2500))
          ]);
          return vencedor || emCache;
        }
        return (await daRede) || Response.error();
      })());
      return;
    }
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

/* Notificacao "na sua porta" (24/12/2026): tocar foca a aba do app e pede
   para rolar ate o codigo; sem aba aberta, abre o rastreio. */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const dados = e.notification.data || {};
  const destino = dados.url || new URL('./#rastreio', self.registration.scope).href;
  e.waitUntil((async () => {
    const abas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const aba of abas) {
      if (aba.url.startsWith(self.registration.scope) && 'focus' in aba) {
        await aba.focus();
        try { aba.postMessage({ tipo: 'TL_ABRIR_RASTREIO', pedidoId: dados.pedidoId || '' }); } catch (_) {}
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(destino);
  })());
});

/* Push do carteiro (25/12/2026): aviso mesmo com o app fechado.
   Toque abre/foca o painel no destino (rastreio/cardapio). */
self.addEventListener('push', (e) => {
  let d = { titulo: 'Tropical Lanches 🌴', corpo: 'Você tem um aviso novo.', url: './', tag: 'tropical' };
  try { if (e.data) d = { ...d, ...e.data.json() }; } catch (_) { /* mantem padrao */ }
  e.waitUntil(self.registration.showNotification(d.titulo, {
    body: d.corpo,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: d.tag || 'tropical',
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: d.url || './', pedidoId: d.pedidoId || '' }
  }));
});
