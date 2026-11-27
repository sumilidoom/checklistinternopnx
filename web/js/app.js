import { sb, msgErro } from './supa.js';
import { estado, carregarBase, ehGerencia, setorNome } from './estado.js';
import { h, limpar, toast, confirmar } from './ui.js';
import { sincronizar, aoMudarFila, itensFila } from './sync.js';
import { fila, limparTudo } from './idb.js';
import { DOMINIO_LOGIN, VAPID_PUBLIC_KEY } from './config.js';

import * as inicio from './telas/inicio.js';
import * as preencher from './telas/preencher.js';
import * as pendencias from './telas/pendencias.js';
import * as historico from './telas/historico.js';
import * as alertas from './telas/alertas.js';
import * as painel from './telas/painel.js';
import * as relatorios from './telas/relatorios.js';
import * as admin from './telas/admin.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- rotas
const ROTAS = [
  { re: /^#\/inicio$/, tela: inicio, nav: 'inicio' },
  { re: /^#\/preencher\/([\w-]+)$/, tela: preencher, cheia: true },
  { re: /^#\/pendencias$/, tela: pendencias, nav: 'pendencias' },
  { re: /^#\/pendencias\/([\w-]+)$/, tela: pendencias, nav: 'pendencias' },
  { re: /^#\/historico$/, tela: historico, nav: 'historico' },
  { re: /^#\/execucao\/([\w-]+)$/, tela: historico, nav: 'historico' },
  { re: /^#\/alertas$/, tela: alertas, nav: 'alertas' },
  { re: /^#\/painel$/, tela: painel, nav: 'painel', gerencia: true, largo: true },
  { re: /^#\/relatorios$/, tela: relatorios, nav: 'relatorios', gerencia: true, largo: true },
  { re: /^#\/admin(?:\/(\w+))?$/, tela: admin, nav: 'admin', gerencia: true, largo: true },
];

const NAV_GESTOR = [
  ['inicio', '#/inicio', '✅', 'Hoje'],
  ['pendencias', '#/pendencias', '📌', 'Pendências'],
  ['historico', '#/historico', '🗂️', 'Histórico'],
  ['alertas', '#/alertas', '🔔', 'Avisos'],
];
const NAV_GERENCIA = [
  ['painel', '#/painel', '📊', 'Painel'],
  ['inicio', '#/inicio', '✅', 'Checklists'],
  ['pendencias', '#/pendencias', '📌', 'Pendências'],
  ['relatorios', '#/relatorios', '📄', 'Relatórios'],
  ['admin', '#/admin', '⚙️', 'Admin'],
  ['alertas', '#/alertas', '🔔', 'Avisos'],
];

let naoLidos = 0;
let qtdFila = 0;

async function rotear() {
  if (!estado.sessao) return telaLogin();
  const hash = location.hash || (ehGerencia() ? '#/painel' : '#/inicio');
  const rota = ROTAS.find((r) => r.re.test(hash));
  if (!rota) { location.hash = ehGerencia() ? '#/painel' : '#/inicio'; return; }
  if (rota.gerencia && !ehGerencia()) { location.hash = '#/inicio'; return; }
  const params = hash.match(rota.re).slice(1);

  if (rota.cheia) {
    limpar(app);
    const area = h('div');
    app.append(area);
    return rodar(rota.tela, area, params);
  }
  const main = h('main', { class: rota.largo ? 'largo' : '' });
  limpar(app, topo(), main, nav(rota.nav));
  window.scrollTo(0, 0);
  await rodar(rota.tela, main, params);
  atualizarNaoLidos();
}

async function rodar(tela, el, params) {
  try {
    await tela.render(el, params);
  } catch (e) {
    console.error(e);
    limpar(el, h('div', { class: 'erro-msg' }, msgErro(e)),
      h('button', { class: 'btn sec', onclick: () => rotear() }, 'Tentar de novo'));
  }
}

function topo() {
  const sub = ehGerencia() ? 'Gerência' : setorNome(estado.perfil?.setor_id);
  return h('header', { class: 'topo' },
    h('div', { class: 'marca' }, 'Checklist Pannemix', h('small', null, `${estado.perfil?.nome || ''}, ${sub}`)),
    h('span', { class: 'sync', id: 'sync' }),
    h('button', { class: 'sair', onclick: sair }, 'Sair'));
}

function nav(ativo) {
  const itens = ehGerencia() ? NAV_GERENCIA : NAV_GESTOR;
  const el = h('nav', { class: 'nav', 'aria-label': 'Menu' },
    itens.map(([id, href, ic, nome]) => h('a', { href, class: id === ativo ? 'ativo' : '', 'aria-current': id === ativo ? 'page' : null },
      h('span', { class: 'ic', 'aria-hidden': 'true' }, ic), nome,
      id === 'alertas' ? h('span', { class: 'bolinha oculto', id: 'bolinha-alertas' }) : null)));
  setTimeout(pintarSync, 0);
  return el;
}

function pintarSync() {
  const el = document.getElementById('sync');
  if (!el) return;
  el.className = 'sync';
  if (!navigator.onLine) { el.classList.add('offline'); el.textContent = qtdFila ? `Sem internet, ${qtdFila} para enviar` : 'Sem internet'; }
  else if (qtdFila) { el.classList.add('fila'); el.textContent = `Enviando ${qtdFila}…`; }
  else el.textContent = 'Em dia';
  const b = document.getElementById('bolinha-alertas');
  if (b) { b.textContent = naoLidos > 9 ? '9+' : naoLidos; b.classList.toggle('oculto', !naoLidos); }
}

async function atualizarNaoLidos() {
  if (!navigator.onLine || !estado.sessao) return pintarSync();
  const { count } = await sb.from('ck_alertas').select('id', { count: 'exact', head: true }).is('lido_em', null);
  naoLidos = count || 0;
  pintarSync();
}
export { atualizarNaoLidos };

aoMudarFila((itens) => { qtdFila = itens.length; pintarSync(); });
window.addEventListener('online', () => { estado.online = true; pintarSync(); });
window.addEventListener('offline', () => { estado.online = false; pintarSync(); });
window.addEventListener('ck-enviado', (e) => {
  const n = e.detail?.nota;
  toast(n === null || n === undefined ? 'Checklist enviado.' : `Checklist enviado. Nota ${String(n).replace('.', ',')}.`);
  if (/^#\/(inicio|historico)/.test(location.hash)) rotear();
});
window.addEventListener('ck-sessao-expirada', () => toast('Sua sessão expirou. Saia e entre de novo para enviar.', 6000));
window.addEventListener('hashchange', rotear);

// ---------------------------------------------------------------- login
function telaLogin(erro) {
  const usuario = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', required: true, id: 'usuario' });
  const senha = h('input', { type: 'password', autocomplete: 'current-password', required: true, id: 'senha' });
  const msg = h('div', { class: erro ? 'erro-msg' : 'oculto' }, erro || '');
  const botao = h('button', { class: 'btn cheio', type: 'submit' }, 'Entrar');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      botao.disabled = true; botao.textContent = 'Entrando…';
      let login = usuario.value.trim().toLowerCase();
      if (!login.includes('@')) login = `${login}@${DOMINIO_LOGIN}`;
      const { error } = await sb.auth.signInWithPassword({ email: login, password: senha.value });
      if (error) {
        msg.className = 'erro-msg'; msg.textContent = msgErro(error);
        botao.disabled = false; botao.textContent = 'Entrar';
      }
    },
  },
  msg,
  h('label', { class: 'campo', for: 'usuario' }, h('span', null, 'Usuário ou e-mail'), usuario),
  h('label', { class: 'campo', for: 'senha' }, h('span', null, 'Senha ou PIN'), senha),
  botao);
  limpar(app, h('div', { class: 'login' },
    h('div', { class: 'cartao bloco' },
      h('div', { class: 'selo', 'aria-hidden': 'true' }, '✅'),
      h('h1', null, 'Checklist dos Gestores'),
      h('p', { class: 'suave' }, 'Pannemix. Entre com o usuário que a gerência cadastrou para você.'),
      form)));
  usuario.focus();
}

async function sair() {
  const pendentes = (await itensFila()).length;
  const ok = await confirmar('Sair do app?',
    pendentes ? `Atenção: ${pendentes} checklist(s) ainda não foram enviados. Eles continuam guardados neste celular e vão ser enviados quando você entrar de novo.` : null,
    'Sair');
  if (!ok) return;
  await limparTudo();
  await sb.auth.signOut();
}

// ---------------------------------------------------------------- push
function chaveVapid(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
export async function ativarPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Este navegador não recebe avisos. No iPhone, instale o app na tela de início primeiro.');
  }
  if (!VAPID_PUBLIC_KEY) throw new Error('Avisos ainda não configurados (falta a chave VAPID no config.js).');
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Os avisos foram bloqueados. Libere nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription()
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveVapid(VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await sb.from('ck_push_inscricoes').upsert(
    { usuario_id: estado.sessao.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth },
    { onConflict: 'endpoint' });
  if (error) throw error;
}
export async function pushAtivo() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  return !!(await reg.pushManager.getSubscription());
}

// ---------------------------------------------------------------- início
async function iniciar() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
  qtdFila = (await fila.todos()).length;

  const { data } = await sb.auth.getSession();
  estado.sessao = data.session;
  if (estado.sessao) await entrar();
  else telaLogin();

  sb.auth.onAuthStateChange(async (evento, sessao) => {
    const antes = estado.sessao?.user?.id;
    estado.sessao = sessao;
    if (evento === 'SIGNED_OUT' || !sessao) { estado.perfil = null; telaLogin(); return; }
    if (evento === 'SIGNED_IN' && antes !== sessao.user.id) await entrar();
  });
}

async function entrar() {
  try {
    await carregarBase({ forcar: true });
  } catch (e) {
    return telaLogin(msgErro(e));
  }
  if (!estado.perfil) {
    await sb.auth.signOut();
    return telaLogin('Seu usuário ainda não foi liberado no Checklist. Fale com a gerência.');
  }
  if (!estado.perfil.ativo) {
    await sb.auth.signOut();
    return telaLogin('Seu usuário está desativado. Fale com a gerência.');
  }
  await rotear();
  sincronizar();
}

iniciar();
