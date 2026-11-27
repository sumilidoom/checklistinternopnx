// Service worker: deixa o app abrir sem internet e recebe as notificações push.
const VERSAO = 'ck-v3';
const ARQUIVOS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/config.js', 'js/supa.js', 'js/idb.js', 'js/ui.js', 'js/nota.js', 'js/media.js', 'js/estado.js', 'js/sync.js',
  'js/telas/inicio.js', 'js/telas/preencher.js', 'js/telas/pendencias.js', 'js/telas/historico.js', 'js/telas/alertas.js',
  'js/telas/painel.js', 'js/telas/relatorios.js', 'js/telas/admin.js',
  'vendor/supabase.js', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/icones.js', 'img/trigo.png', 'img/pannemix.png',
  'fonts/hanken-grotesk-latin-400-normal.woff2', 'fonts/hanken-grotesk-latin-500-normal.woff2', 'fonts/hanken-grotesk-latin-600-normal.woff2',
  'fonts/hanken-grotesk-latin-700-normal.woff2', 'fonts/hanken-grotesk-latin-800-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) return; // Supabase e outros: sempre direto

  // arquivos do app: responde do cache na hora e atualiza em segundo plano
  e.respondWith(caches.open(VERSAO).then(async (c) => {
    const chave = req.mode === 'navigate' ? 'index.html' : req;
    const salvo = await c.match(chave, { ignoreSearch: true });
    const rede = fetch(req).then((r) => { if (r.ok && r.type === 'basic') c.put(chave, r.clone()); return r; }).catch(() => null);
    return salvo || (await rede) || new Response('Sem internet', { status: 503 });
  }));
});

// ---------------- notificações ----------------
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Checklist Pannemix', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Checklist Pannemix', {
    body: d.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: d.tag,
    renotify: true,
    requireInteraction: !!d.urgente,
    vibrate: d.urgente ? [300, 100, 300, 100, 300] : [200],
    data: { url: d.url || './#/alertas' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const alvo = new URL(e.notification.data?.url || './#/alertas', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) {
      if (j.url.startsWith(self.registration.scope)) { j.navigate(alvo); return j.focus(); }
    }
    return self.clients.openWindow(alvo);
  }));
});
