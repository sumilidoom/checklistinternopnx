import { sb, msgErro } from './supa.js';
import { estado, carregarBase, ehGerencia, setorNome } from './estado.js';
import { h, limpar, toast, confirmar, modal } from './ui.js';
import { ic } from './icones.js';
import { sincronizar, aoMudarFila, itensFila } from './sync.js';
import { limparTudo, rascunhos, definirDonoRascunhos } from './idb.js';
import { novoPinValido } from './validar.js';
import { DOMINIO_LOGIN, VAPID_PUBLIC_KEY } from './config.js';

import * as inicio from './telas/inicio.js';
import * as preencher from './telas/preencher.js';
import * as pendencias from './telas/pendencias.js';
import * as historico from './telas/historico.js';
import * as alertas from './telas/alertas.js';
import * as painel from './telas/painel.js';
import * as relatorios from './telas/relatorios.js';
import * as admin from './telas/admin.js';
import * as cronogramas from './telas/cronogramas.js';
import * as executar from './telas/executar.js';
import * as temperaturas from './telas/temperaturas.js';
import * as resultados from './telas/resultados.js';

const app = document.getElementById('app');
// rascunhos guardados por usuário (celular compartilhado)
definirDonoRascunhos(() => estado.sessao?.user?.id || null);

// ---------------------------------------------------------------- rotas
const ROTAS = [
  { re: /^#\/inicio$/, tela: inicio, nav: 'inicio' },
  { re: /^#\/preencher\/([\w-]+)(?:\/([\w-]+))?$/, tela: preencher, cheia: true },
  { re: /^#\/pendencias$/, tela: pendencias, nav: 'pendencias' },
  { re: /^#\/pendencias\/([\w-]+)$/, tela: pendencias, nav: 'pendencias' },
  { re: /^#\/historico$/, tela: historico, nav: 'historico' },
  { re: /^#\/execucao\/([\w-]+)$/, tela: historico, nav: 'historico' },
  { re: /^#\/alertas$/, tela: alertas, nav: 'alertas' },
  { re: /^#\/painel$/, tela: painel, nav: 'painel', gerencia: true, largo: true },
  { re: /^#\/relatorios$/, tela: relatorios, nav: 'relatorios', gerencia: true, largo: true },
  { re: /^#\/admin(?:\/(\w+))?$/, tela: admin, nav: 'admin', gerencia: true, largo: true },
  { re: /^#\/cronogramas(?:\/([\w-]+))?(?:\/([\w-]+))?$/, tela: cronogramas, nav: 'cronogramas', largo: true },
  { re: /^#\/resultados$/, tela: resultados, nav: 'resultados', largo: true },
  { re: /^#\/temperaturas$/, tela: temperaturas, nav: 'temperaturas', largo: true },
  { re: /^#\/executar\/([\w-]+)$/, tela: executar, cheia: true },
];

// [id, link, ícone, nome, grupo]
const NAV_GESTOR = [
  ['inicio', '#/inicio', 'hoje', 'Início', null],
  ['resultados', '#/resultados', 'painel', 'Resultados das áreas', null],
  ['pendencias', '#/pendencias', 'pendencia', 'Pendências', null],
  ['historico', '#/historico', 'historico', 'Histórico do setor', null],
  ['cronogramas', '#/cronogramas', 'cronograma', 'Cronogramas', null],
  ['temperaturas', '#/temperaturas', 'termometro', 'Temperaturas', null],
  ['alertas', '#/alertas', 'aviso', 'Avisos', null],
];
const NAV_GERENCIA = [
  ['painel', '#/painel', 'painel', 'Painel', 'Acompanhamento'],
  ['resultados', '#/resultados', 'painel', 'Resultados das áreas', 'Acompanhamento'],
  ['inicio', '#/inicio', 'hoje', 'Início', 'Acompanhamento'],
  ['pendencias', '#/pendencias', 'pendencia', 'Pendências', 'Acompanhamento'],
  ['historico', '#/historico', 'historico', 'Histórico', 'Acompanhamento'],
  ['cronogramas', '#/cronogramas', 'cronograma', 'Cronogramas', 'Acompanhamento'],
  ['temperaturas', '#/temperaturas', 'termometro', 'Temperaturas', 'Acompanhamento'],
  ['relatorios', '#/relatorios', 'relatorio', 'Relatórios', 'Gestão'],
  ['admin', '#/admin', 'admin', 'Cadastros', 'Gestão'],
  ['alertas', '#/alertas', 'aviso', 'Avisos', 'Gestão'],
];
const NOMES_ROTA = { inicio: 'Início', resultados: 'Resultados das áreas', pendencias: 'Pendências', historico: 'Histórico', alertas: 'Avisos', painel: 'Painel', relatorios: 'Relatórios', admin: 'Cadastros', cronogramas: 'Cronogramas', temperaturas: 'Temperaturas' };

let naoLidos = 0;
let qtdFila = 0;   // esperando envio
let qtdErro = 0;   // recusados pelo servidor: não saem sozinhos
let filaIdadeH = 0; // há quantas horas o item mais antigo da fila está esperando
let avisouFilaParada = false;

// tela atual: avisada ao sair (ex.: para desligar o microfone de uma gravação em andamento)
let telaAtual = null;
function sairDaTela() {
  try { telaAtual?.aoSair?.(); } catch (e) { console.warn(e); }
  telaAtual = null;
}

async function rotear() {
  sairDaTela();
  if (!estado.sessao) return telaLogin();
  const hash = location.hash || (ehGerencia() ? '#/painel' : '#/inicio');
  const rota = ROTAS.find((r) => r.re.test(hash));
  if (!rota) { location.hash = ehGerencia() ? '#/painel' : '#/inicio'; return; }
  if (rota.gerencia && !ehGerencia()) { location.hash = '#/inicio'; return; }
  const params = hash.match(rota.re).slice(1);
  telaAtual = rota.tela;

  if (rota.cheia) {
    document.body.classList.remove('menu-aberto', 'eu-aberto');
    document.body.classList.add('no-preencher');
    limpar(app);
    const area = h('div');
    app.append(area);
    return rodar(rota.tela, area, params);
  }
  document.body.classList.remove('menu-aberto', 'eu-aberto', 'no-preencher');
  const main = h('main', { class: 'wrap' + (rota.largo ? ' largo' : ''), id: 'conteudo' });
  limpar(app, ...estrutura(rota.nav), main);
  window.scrollTo(0, 0);
  await rodar(rota.tela, main, params);
  const t = document.getElementById('pg-titulo');
  const h1 = main.querySelector('h1');
  if (t && h1) t.textContent = h1.textContent;
  atualizarNaoLidos();
}

async function rodar(tela, el, params, tentativa = 1) {
  try {
    await tela.render(el, params);
  } catch (e) {
    console.error(e);
    // falha passageira de rede (comum logo ao abrir): tenta de novo antes de mostrar erro
    if (tentativa < 3 && /fetch|network|Load failed|JWT|timeout/i.test(e?.message || '')) {
      await new Promise((ok) => setTimeout(ok, 700 * tentativa));
      return rodar(tela, el, params, tentativa + 1);
    }
    limpar(el, h('div', { class: 'erro-msg' }, msgErro(e)),
      h('button', { class: 'btn sec', onclick: () => rotear() }, 'Tentar de novo'));
  }
}

// barra do topo + gaveta preta, no padrão da tela de folha
function estrutura(ativo) {
  const ger = ehGerencia();
  const sub = ger ? 'Gerência' : setorNome(estado.perfil?.setor_id);
  const nome = estado.perfil?.nome || '';
  const iniciais = nome.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const fecharMenu = () => { document.body.classList.remove('menu-aberto'); };

  const itens = ger ? NAV_GERENCIA : NAV_GESTOR;
  let grupo = null;
  const links = [];
  itens.forEach(([id, href, icone, rotulo, g]) => {
    if (g && g !== grupo) { grupo = g; links.push(h('div', { class: 'nav-g' }, g)); }
    links.push(h('a', { href, 'aria-current': id === ativo ? 'page' : null, onclick: fecharMenu },
      ic(icone), h('span', null, rotulo),
      id === 'alertas' ? h('span', { class: 'cont oculto', id: 'cont-alertas' }) : null));
  });

  const side = h('aside', { class: 'side', id: 'side', 'aria-label': 'Menu principal' },
    h('div', { class: 'side-brand' },
      h('i', { class: 'wheat', 'aria-hidden': 'true' }),
      h('div', null, h('i', { class: 'wm', role: 'img', 'aria-label': 'Pannemix' }), h('span', { class: 'rh' }, `Checklist dos gestores, ${sub}`)),
      h('button', { class: 'fechar', 'aria-label': 'Fechar menu', onclick: fecharMenu }, ic('fechar', 18))),
    h('nav', { class: 'nav' }, links),
    h('div', { class: 'side-foot' }, h('span', { class: 'lema' }, 'O pão nosso é para todos')));

  const fundo = h('div', { class: 'menu-fundo', onclick: fecharMenu });

  const top = h('header', { class: 'top2' },
    h('button', { class: 'menu-bt', 'aria-controls': 'side', onclick: () => {
      document.body.classList.remove('eu-aberto');
      document.body.classList.toggle('menu-aberto');
    } }, h('span', { class: 'hb', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'lbl' }, 'Menu')),
    h('a', { class: 'brand2', href: ger ? '#/painel' : '#/inicio', 'aria-label': 'Checklist Pannemix, início' },
      h('i', { class: 'wheat', 'aria-hidden': 'true' }), h('i', { class: 'wm', 'aria-hidden': 'true' }), h('span', { class: 'rh' }, 'Checklist')),
    h('div', { class: 'top-t', 'aria-hidden': 'true' }, h('span', { class: 'crumb' }, sub), h('b', { id: 'pg-titulo' }, NOMES_ROTA[ativo] || '')),
    h('span', { class: 'sync', id: 'sync', role: 'status' }),
    h('button', { class: 'eu-bt', 'aria-label': 'Minha conta', onclick: (e) => { e.stopPropagation(); document.body.classList.toggle('eu-aberto'); } },
      h('span', { class: 'av', 'aria-hidden': 'true' }, iniciais || '?'), h('b', null, nome.split(' ')[0]),
      h('span', { class: 'ponto oculto', id: 'ponto-alertas' })));

  const eu = h('div', { class: 'eu-menu', role: 'menu' },
    h('div', { class: 'quem' }, h('b', null, nome), h('span', null, ger ? 'Gerência' : `Gestor da ${sub}`)),
    h('a', { href: '#/alertas', role: 'menuitem', onclick: () => document.body.classList.remove('eu-aberto') }, ic('aviso', 18), 'Avisos e notificações'),
    h('button', { role: 'menuitem', onclick: () => { document.body.classList.remove('eu-aberto'); trocarPin(); } }, ic('admin', 18), 'Trocar meu PIN'),
    h('button', { role: 'menuitem', onclick: sair }, ic('sair', 18), 'Sair'));

  setTimeout(pintarSync, 0);
  return [side, fundo, top, eu];
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.eu-menu') && !e.target.closest('.eu-bt')) document.body.classList.remove('eu-aberto');
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('menu-aberto', 'eu-aberto'); });
window.addEventListener('scroll', () => document.body.classList.toggle('rolou', window.scrollY > 40), { passive: true });

function pintarSync() {
  const el = document.getElementById('sync');
  if (el) {
    el.className = 'sync';
    let txt = 'Em dia';
    const parado = qtdFila && filaIdadeH >= 6 ? `, parado há ${Math.floor(filaIdadeH)} h` : '';
    if (!navigator.onLine) { el.classList.add('offline'); txt = qtdFila ? `Sem internet, ${qtdFila} na fila${parado}` : 'Sem internet'; }
    else if (qtdFila) { el.classList.add('fila'); txt = `Enviando ${qtdFila}${parado}`; }
    if (qtdErro) {
      el.classList.add('com-erro');
      txt = (qtdFila || !navigator.onLine ? txt + ' · ' : '') + `${qtdErro} com erro, toque para ver`;
    }
    el.title = txt;
    limpar(el, qtdErro
      ? h('a', { href: '#/inicio', onclick: () => { if (location.hash === '#/inicio') rotear(); } }, txt)
      : h('span', null, txt));
  }
  const c = document.getElementById('cont-alertas');
  if (c) { c.textContent = naoLidos > 9 ? '9+' : naoLidos; c.classList.toggle('oculto', !naoLidos); }
  const pt = document.getElementById('ponto-alertas');
  if (pt) pt.classList.toggle('oculto', !naoLidos);
}

async function atualizarNaoLidos() {
  if (!navigator.onLine || !estado.sessao) return pintarSync();
  const { count } = await sb.from('ck_alertas').select('id', { count: 'exact', head: true }).is('lido_em', null);
  naoLidos = count || 0;
  pintarSync();
}
export { atualizarNaoLidos };

aoMudarFila((itens) => {
  const esperando = itens.filter((i) => !i.erro);
  qtdFila = esperando.length;
  qtdErro = itens.length - esperando.length;
  const datas = esperando.map((i) => Date.parse(i.enfileirado_em)).filter(Number.isFinite);
  filaIdadeH = datas.length ? (Date.now() - Math.min(...datas)) / 3_600_000 : 0;
  // checklist guardado há horas sem conseguir enviar: avisa uma vez (o limite do servidor é 48 h)
  if (filaIdadeH >= 6 && !avisouFilaParada) {
    avisouFilaParada = true;
    toast('Há checklist guardado neste celular que ainda não foi enviado. Conecte à internet e deixe o app aberto.', 8000);
  }
  if (!qtdFila) avisouFilaParada = false;
  pintarSync();
});
window.addEventListener('online', () => { estado.online = true; pintarSync(); });
window.addEventListener('offline', () => { estado.online = false; pintarSync(); });
window.addEventListener('ck-enviado', (e) => {
  const n = e.detail?.nota;
  if (e.detail?.rpc === 'ck_pendencia_criar') toast('Pendência aberta. O setor responsável foi avisado.');
  else if (e.detail?.rpc === 'ck_cr_registrar_execucao') toast(e.detail.no_prazo === false ? 'Tarefa registrada (com atraso).' : 'Tarefa registrada.');
  else if (e.detail?.questionario) toast('Questionário enviado. Obrigado!');
  else if (e.detail?.inspecao) toast(n === null || n === undefined ? 'Inspeção enviada.' : `Inspeção enviada. Nota ${String(n).replace('.', ',')}.`);
  else toast(n === null || n === undefined ? 'Checklist enviado.' : `Checklist enviado. Nota ${String(n).replace('.', ',')}.`);
  if (/^#\/(inicio|historico|cronogramas|resultados|pendencias$)/.test(location.hash)) rotear();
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
    h('div', { class: 'auth-marca' },
      h('i', { class: 'wheat', 'aria-hidden': 'true' }),
      h('i', { class: 'wm', role: 'img', 'aria-label': 'Pannemix' }),
      h('span', null, 'Checklist dos gestores')),
    h('div', { class: 'cartao bloco' },
      h('h1', null, 'Entrar'),
      h('p', { class: 'suave' }, 'Use o usuário e o PIN que a gerência cadastrou para você.'),
      form,
      h('p', { class: 'suave pequeno', style: { marginTop: '.8rem' } }, 'Esqueceu o PIN? Peça à gerência para redefinir em Cadastros > Usuários.')),
    h('span', { class: 'lema' }, 'O pão nosso é para todos')));
  usuario.focus();
}

async function sair() {
  document.body.classList.remove('eu-aberto');
  const pendentes = (await itensFila()).length;
  const comecados = (await rascunhos.todos().catch(() => [])).length;
  const avisos = [];
  if (pendentes) avisos.push(`${pendentes} checklist(s) ainda não foram enviados. Eles continuam guardados neste celular e vão ser enviados quando você entrar de novo.`);
  if (comecados) avisos.push(`${comecados} checklist(s) começado(s) e não terminado(s) ficam guardados só para você: continue quando entrar de novo neste celular.`);
  const ok = await confirmar('Sair do app?', avisos.length ? `Atenção: ${avisos.join(' ')}` : null, 'Sair');
  if (!ok) return;
  // os avisos (push) deste celular param de chegar para você
  await cancelarPushDesteAparelho().catch((e) => console.warn('push', e));
  await limparTudo();
  await sb.auth.signOut();
}

// troca do próprio PIN (mínimo 6 caracteres, digitado duas vezes)
function trocarPin() {
  modal((fechar) => {
    const novo = h('input', { type: 'password', autocomplete: 'new-password', inputmode: 'numeric', id: 'pin-novo' });
    const rep2 = h('input', { type: 'password', autocomplete: 'new-password', inputmode: 'numeric', id: 'pin-rep' });
    const msg = h('div');
    const salvar = h('button', { class: 'btn', type: 'submit' }, 'Salvar novo PIN');
    return h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const v = novoPinValido(novo.value, rep2.value);
        if (v.erro) return limpar(msg, h('div', { class: 'erro-msg' }, v.erro));
        salvar.disabled = true; salvar.textContent = 'Salvando…';
        const { error } = await sb.auth.updateUser({ password: v.pin });
        if (error) {
          salvar.disabled = false; salvar.textContent = 'Salvar novo PIN';
          return limpar(msg, h('div', { class: 'erro-msg' }, /same|different/i.test(error.message || '') ? 'O PIN novo precisa ser diferente do atual.' : msgErro(error)));
        }
        fechar(); toast('PIN trocado. Use o novo da próxima vez que entrar.', 5000);
      },
    },
    h('h2', null, 'Trocar meu PIN'),
    h('p', { class: 'suave pequeno' }, 'Pelo menos 6 números (ou uma senha). Não use 123456 nem números repetidos.'),
    msg,
    h('label', { class: 'campo', for: 'pin-novo' }, h('span', null, 'Novo PIN'), novo),
    h('label', { class: 'campo', for: 'pin-rep' }, h('span', null, 'Repita o novo PIN'), rep2),
    h('div', { class: 'acoes' }, h('button', { class: 'btn sec', type: 'button', onclick: fechar }, 'Cancelar'), salvar));
  });
}

// ---------------------------------------------------------------- push
function chaveVapid(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
// A chave pública vem do config.js ou, se estiver vazia, da tabela de ajustes (ck_config).
// Assim dá para ligar os avisos sem publicar o app de novo (ver README).
async function chavePublicaVapid() {
  if (VAPID_PUBLIC_KEY) return VAPID_PUBLIC_KEY;
  const { data } = await sb.from('ck_config').select('valor').eq('chave', 'vapid_public_key').maybeSingle();
  return data?.valor || '';
}
export async function ativarPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Este navegador não recebe avisos. No iPhone, instale o app na tela de início primeiro.');
  }
  const chave = await chavePublicaVapid();
  if (!chave) throw new Error('Os avisos no celular ainda não foram ligados pela TI (falta a chave VAPID).');
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Os avisos foram bloqueados. Libere nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription()
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveVapid(chave) });
  const j = sub.toJSON();
  // a função do banco "assume" o aparelho para quem está logado (celular compartilhado)
  const { error } = await sb.rpc('ck_push_inscrever', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
}
// avisos ligados neste celular PARA ESTE USUÁRIO (não basta o navegador ter a inscrição)
export async function pushAtivo() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;
  if (!navigator.onLine) return true; // sem internet não dá para conferir: confia no aparelho
  const { data, error } = await sb.rpc('ck_push_meu', { p_endpoint: sub.endpoint });
  if (error) throw error;
  return !!data;
}
// o navegador suporta avisos e ainda não foram bloqueados (para mostrar o convite no Início)
export const pushPossivel = () => 'serviceWorker' in navigator && 'PushManager' in window && window.Notification && Notification.permission !== 'denied';
async function cancelarPushDesteAparelho() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return;
  if (navigator.onLine) await sb.rpc('ck_push_cancelar', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
}

// ---------------------------------------------------------------- início
// versão nova publicada: recarrega só se não houver nada sendo preenchido; senão, oferece um botão
const emPreenchimento = () => /^#\/(preencher|executar)/.test(location.hash) || !!document.querySelector('.modal-fundo');
function avisarNovaVersao() {
  if (document.getElementById('nova-versao')) return;
  // o que estava sendo preenchido já fica salvo no celular a cada toque
  document.body.append(h('button', { id: 'nova-versao', class: 'nova-versao', onclick: () => location.reload() },
    'Nova versão do app: toque para atualizar'));
}

function telaErroInicio(e) {
  console.error(e);
  limpar(app, h('div', { class: 'login' },
    h('div', { class: 'cartao bloco' },
      h('h1', null, 'Não foi possível abrir o checklist'),
      h('p', { class: 'suave' }, navigator.onLine
        ? 'Aconteceu um erro ao abrir o app. Os checklists guardados neste celular continuam salvos.'
        : 'Sem internet e o app ainda não terminou de baixar neste celular. Os checklists guardados continuam salvos.'),
      h('div', { class: 'erro-msg pequeno' }, msgErro(e)),
      h('button', { class: 'btn cheio', onclick: () => location.reload() }, 'Recarregar'))));
}

async function iniciar() {
  try {
    await iniciarApp();
  } catch (e) {
    telaErroInicio(e);
  }
}
window.addEventListener('unhandledrejection', (ev) => {
  // erro antes de a primeira tela aparecer: mostra a tela de erro em vez de ficar parado em "Abrindo…"
  if (app.querySelector('.carregando')) telaErroInicio(ev.reason);
});

async function iniciarApp() {
  if ('serviceWorker' in navigator) {
    const jaControlado = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('SW', e));
    let avisou = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!jaControlado || avisou) return;
      avisou = true;
      if (emPreenchimento()) avisarNovaVersao();
      else location.reload();
    });
  }
  if (!window.supabase) throw new Error('Arquivos do app incompletos neste celular. Conecte à internet e recarregue.');
  const { data } = await sb.auth.getSession();
  estado.sessao = data.session;
  const fila0 = await itensFila();
  qtdFila = fila0.filter((i) => !i.erro).length; qtdErro = fila0.length - qtdFila;
  // pede ao navegador para NÃO apagar os dados do app (fila e rascunhos) quando faltar espaço ou ficar dias sem abrir
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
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
  let tinhaCopia = false;
  try {
    // abre na hora com a cópia guardada no celular; só espera o servidor no primeiro acesso
    tinhaCopia = await carregarBase();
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
  const fila1 = await itensFila();
  qtdFila = fila1.filter((i) => !i.erro).length; qtdErro = fila1.length - qtdFila;
  await rotear();
  sincronizar();
  if (tinhaCopia && navigator.onLine) carregarBase({ forcar: true }).catch(() => {});
}

// cadastro atualizado em segundo plano: confere se o usuário continua ativo
window.addEventListener('ck-base-atualizada', async () => {
  if (estado.sessao && (!estado.perfil || !estado.perfil.ativo)) {
    await sb.auth.signOut();
    telaLogin('Seu usuário foi desativado. Fale com a gerência.');
  }
});

iniciar();
