// Service worker: abre o app na hora (mesmo sem internet) e recebe as notificações push.
// Ao publicar uma versão nova, troque o número de VERSAO.
const VERSAO = 'ck-v9';
const ARQUIVOS = [
  './', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/config.js', 'js/supa.js', 'js/idb.js', 'js/ui.js', 'js/nota.js', 'js/media.js', 'js/estado.js', 'js/sync.js', 'js/icones.js', 'js/rascunho.js', 'js/validar.js',
  'js/telas/inicio.js', 'js/telas/preencher.js', 'js/telas/pendencias.js', 'js/telas/historico.js', 'js/telas/alertas.js',
  'js/telas/painel.js', 'js/telas/relatorios.js', 'js/telas/admin.js', 'js/telas/cronogramas.js', 'js/telas/executar.js', 'js/telas/temperaturas.js', 'js/telas/resultados.js',
  'vendor/supabase.js', 'vendor/591.supabase.js', 'img/trigo.png', 'img/pannemix.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/hanken-grotesk-latin-400-normal.woff2', 'fonts/hanken-grotesk-latin-500-normal.woff2', 'fonts/hanken-grotesk-latin-600-normal.woff2',
  'fonts/hanken-grotesk-latin-700-normal.woff2', 'fonts/hanken-grotesk-latin-800-normal.woff2',
];

// O Cloudflare redireciona /index.html para /. Resposta redirecionada não pode ser usada
// para abrir a página (o navegador mostra erro), então guardamos sempre uma cópia "limpa".
async function limpa(resp) {
  if (!resp || !resp.redirected) return resp;
  const corpo = await resp.blob();
  return new Response(corpo, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
}

// Instala TUDO ou nada: se algum arquivo não baixar (sinal ruim), a instalação falha e a versão
// anterior continua inteira no celular (antes, um arquivo faltando deixava o app sem abrir offline).
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const respostas = await Promise.all(ARQUIVOS.map(async (u) => {
      const r = await fetch(new Request(u, { cache: 'reload' }));
      if (!r.ok) throw new Error(`Falhou ao baixar ${u}: ${r.status}`);
      return [u, await limpa(r)];
    }));
    const c = await caches.open(VERSAO);
    await Promise.all(respostas.map(([u, r]) => c.put(u, r)));
    await self.skipWaiting();
  })());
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
  if (url.origin !== self.location.origin) return; // Supabase: sempre direto

  // Página: tenta a rede por até 2,5 s (pega versão nova); sem resposta, usa a cópia guardada
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(VERSAO);
      const rede = fetch(req).then(async (r) => {
        const ok = await limpa(r);
        if (ok && ok.ok) c.put('./', ok.clone());
        return ok;
      });
      rede.catch(() => {});
      const guardada = await c.match('./');
      if (!guardada) return rede.catch(() => new Response('Sem internet', { status: 503 }));
      const prazo = new Promise((ok) => setTimeout(() => ok(null), 2500));
      try { return (await Promise.race([rede, prazo])) || guardada; } catch { return guardada; }
    })());
    return;
  }

  // Arquivos do app: responde do cache na hora e atualiza em segundo plano
  e.respondWith((async () => {
    const c = await caches.open(VERSAO);
    const salvo = await c.match(req, { ignoreSearch: true });
    const rede = fetch(req).then(async (r) => {
      const ok = await limpa(r);
      if (ok && ok.ok && ok.type === 'basic') c.put(req, ok.clone());
      return ok;
    }).catch(() => null);
    if (salvo) { e.waitUntil(rede); return salvo; }
    return (await rede) || new Response('', { status: 504 });
  })());
});

// ---------------- notificações ----------------
// só abre rotas do próprio app ("#/..."); qualquer outro endereço vira a aba Avisos
function urlSegura(u) {
  const m = typeof u === 'string' && u.match(/^(?:\.?\/)?(#\/[\w\-/]*)$/);
  return './' + (m ? m[1] : '#/alertas');
}

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Checklist Pannemix', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Checklist Pannemix', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
    tag: d.tag, renotify: true, requireInteraction: !!d.urgente,
    vibrate: d.urgente ? [300, 100, 300, 100, 300] : [200],
    data: { url: urlSegura(d.url) },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const alvo = new URL(urlSegura((e.notification.data?.url || '').replace(/^\.\//, '')), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) {
      if (j.url.startsWith(self.registration.scope)) { j.navigate(alvo); return j.focus(); }
    }
    return self.clients.openWindow(alvo);
  }));
});
