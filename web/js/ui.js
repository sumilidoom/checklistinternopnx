// Utilitários de interface
import { FUSO } from './config.js';

// h('div', {class:'x', onclick: fn}, 'texto', outroNo)
export function h(tag, attrs, ...filhos) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  anexar(el, filhos);
  return el;
}
function anexar(el, filhos) {
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
}
export function limpar(el, ...filhos) { el.replaceChildren(); anexar(el, filhos); return el; }

let toastTimer;
export function toast(msg, ms = 3200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('visivel');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('visivel'), ms);
}

export function modal(conteudo, { aoFechar } = {}) {
  const fundo = h('div', { class: 'modal-fundo', role: 'dialog', 'aria-modal': 'true' });
  const caixa = h('div', { class: 'modal' });
  const fechar = () => { fundo.remove(); document.removeEventListener('keydown', esc); aoFechar && aoFechar(); };
  const esc = (e) => { if (e.key === 'Escape') fechar(); };
  fundo.addEventListener('click', (e) => { if (e.target === fundo) fechar(); });
  document.addEventListener('keydown', esc);
  anexar(caixa, [typeof conteudo === 'function' ? conteudo(fechar) : conteudo]);
  fundo.append(caixa);
  document.body.append(fundo);
  const foco = caixa.querySelector('input, textarea, select, button');
  foco && foco.focus();
  return fechar;
}

// botão com trava contra toque duplo: desabilita enquanto a ação roda
export function acao(fn) {
  return async (ev) => {
    const b = ev?.currentTarget;
    if (b && b.disabled) return;
    if (b) b.disabled = true;
    try { return await fn(ev); } finally { if (b && b.isConnected) b.disabled = false; }
  };
}

// aviso de dados guardados (sem internet)
export function avisoCache(em) {
  return h('div', { class: 'aviso-cache', role: 'status' },
    em ? `Sem internet: mostrando os dados de ${dataHora(em)}. Só para consulta.` : 'Sem internet: mostrando os últimos dados guardados. Só para consulta.');
}

export function confirmar(titulo, texto, rotuloSim = 'Sim', perigo = false) {
  return new Promise((ok) => {
    let resp = false;
    modal((fechar) => h('div', null,
      h('h2', null, titulo),
      texto ? h('p', null, texto) : null,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', { class: 'btn' + (perigo ? ' perigo' : ''), onclick: () => { resp = true; fechar(); } }, rotuloSim))),
    { aoFechar: () => ok(resp) });
  });
}

export function verFoto(src) {
  const el = h('div', { class: 'foto-cheia', onclick: () => el.remove() },
    h('img', { src, alt: 'Foto ampliada' }),
    h('button', { 'aria-label': 'Fechar foto' }, '✕'));
  document.body.append(el);
}

// ---------- datas (sempre no fuso de Fortaleza) ----------
const fmt = (opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, ...opts });
export const dataCurta = (d) => d ? fmt({ day: '2-digit', month: '2-digit' }).format(new Date(d)) : '';
export const dataHora = (d) => d ? fmt({ day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(d)) : '';
export const hora = (d) => d ? fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(d)) : '';
export function dataBR(iso) { // 'YYYY-MM-DD' -> 'DD/MM/YYYY'
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
// data local de Fortaleza em 'YYYY-MM-DD'
export function hojeISO(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function agoraLocal() { // {dow, minutos, iso}
  const d = new Date();
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: FUSO, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const dows = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dow: dows[partes.weekday], minutos: Number(partes.hour) * 60 + Number(partes.minute), iso: hojeISO(d) };
}
export const minutos = (t) => { const [hh, mm] = String(t).split(':').map(Number); return hh * 60 + mm; };
export const hhmm = (t) => String(t || '').slice(0, 5);
export function somarDias(iso, n) {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function inicioSemana(iso) { // segunda-feira
  const d = new Date(iso + 'T12:00:00Z'); const dow = d.getUTCDay();
  return somarDias(iso, dow === 0 ? -6 : 1 - dow);
}
export const inicioMes = (iso) => iso.slice(0, 8) + '01';

export const numBR = (n, casas = 1) => (n === null || n === undefined || n === '') ? '—'
  : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas });

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}

export const NOMES_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const STATUS_PEND = {
  aberta: 'Aberta', em_andamento: 'Em andamento', resolvida: 'Resolvida', confirmada: 'Confirmada', reaberta: 'Reaberta',
};

// blocos cinza animados enquanto carrega (mesmo da tela de folha)
export function esqueleto(...alturas) {
  return h('div', { class: 'esq', 'aria-busy': 'true', 'aria-label': 'Carregando' },
    (alturas.length ? alturas : [80, 80, 80]).map((a) => h('i', { style: { height: a + 'px' } })));
}
