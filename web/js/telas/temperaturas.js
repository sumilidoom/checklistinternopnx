// Temperaturas: todas as leituras em °C dos checklists, ao longo do tempo, com a faixa do padrão.
// Serve de registro para auditoria (câmaras, túnel, água...). Cada ponto de medição é uma pergunta numérica em °C.
import { sb, msgErro } from '../supa.js';
import { estado, ehGerencia, setorNome } from '../estado.js';
import { h, limpar, toast, esqueleto, hojeISO, somarDias, dataBR, dataHora, dataCurta, numBR } from '../ui.js';
import { carregarScript } from './relatorios.js';

const f = { dias: 30, setor: '' };
let leituras = [];
let periodoAtual = [null, null];

export async function render(main) {
  const hoje = hojeISO();
  const ini = somarDias(hoje, -(f.dias - 1));
  periodoAtual = [ini, hoje];
  const corpo = h('div', null, esqueleto(120, 260));

  limpar(main,
    h('h1', null, 'Temperaturas'),
    h('p', { class: 'suave' }, 'Leituras em °C registradas nos checklists. Pontos vermelhos estão fora do padrão.'),
    h('div', { class: 'chips' },
      [[7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'], [90, 'Últimos 90 dias']].map(([v, nome]) =>
        h('button', { class: 'chip', 'aria-pressed': f.dias === v ? 'true' : 'false', onclick: () => { f.dias = v; render(main); } }, nome))),
    ehGerencia() ? h('label', { class: 'campo', style: { maxWidth: '320px' } }, h('span', null, 'Setor'),
      h('select', { onchange: (e) => { f.setor = e.target.value; render(main); } },
        h('option', { value: '' }, 'Todos os setores'),
        estado.setores.map((s) => h('option', { value: s.id, selected: f.setor === s.id }, s.nome)))) : null,
    corpo);

  if (!navigator.onLine) return limpar(corpo, h('div', { class: 'vazio' }, 'As temperaturas precisam de internet.'));
  try {
    leituras = await buscar(ini, hoje);
    desenhar(corpo, ini, hoje);
  } catch (e) {
    limpar(corpo, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

async function buscar(ini, fim) {
  const tudo = [];
  for (let de = 0; ; de += 1000) {
    let q = sb.from('ck_respostas')
      .select('id, pergunta_id, texto_pergunta_copia, valor_numerico, valor_min_copia, valor_max_copia, unidade_copia, resposta, execucao:ck_execucoes!inner(id, setor_id, data_ref, hora_aparelho)')
      .eq('tipo_copia', 'numero').not('valor_numerico', 'is', null)
      .or('unidade_copia.ilike.%°C%,unidade_copia.ilike.%ºC%')
      .gte('execucao.data_ref', ini).lte('execucao.data_ref', fim)
      .order('id').range(de, de + 999);
    if (f.setor) q = q.eq('execucao.setor_id', f.setor);
    const { data, error } = await q;
    if (error) throw error;
    tudo.push(...data);
    if (data.length < 1000) break;
  }
  return tudo.map((r) => ({
    id: r.id, pergunta_id: r.pergunta_id, ponto: r.texto_pergunta_copia, valor: Number(r.valor_numerico),
    min: r.valor_min_copia === null ? null : Number(r.valor_min_copia), max: r.valor_max_copia === null ? null : Number(r.valor_max_copia),
    unidade: r.unidade_copia, fora: r.resposta === 'problema',
    setor_id: r.execucao.setor_id, execucao_id: r.execucao.id, data_ref: r.execucao.data_ref, quando: r.execucao.hora_aparelho,
  })).sort((a, b) => new Date(a.quando) - new Date(b.quando));
}

function desenhar(corpo, ini, fim) {
  if (!leituras.length) return limpar(corpo, h('div', { class: 'vazio' }, 'Nenhuma leitura de temperatura no período.'));
  const grupos = new Map();
  leituras.forEach((l) => {
    const k = `${l.setor_id}|${l.pergunta_id}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(l);
  });
  const total = leituras.length;
  const fora = leituras.filter((l) => l.fora).length;
  limpar(corpo,
    h('div', { class: 'kpis' },
      h('div', null, h('span', null, 'Leituras'), h('b', null, total)),
      h('div', { class: fora ? 'ruim' : '' }, h('span', null, 'Fora do padrão'), h('b', null, fora)),
      h('div', null, h('span', null, 'Pontos de medição'), h('b', null, grupos.size))),
    h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: () => exportar().catch((e) => toast(msgErro(e))) }, 'Exportar Excel')),
    [...grupos.values()].map((ls) => cartao(ls, ini, fim)));
}

function cartao(ls, ini, fim) {
  const ult = ls[ls.length - 1];
  const valores = ls.map((l) => l.valor);
  const media = valores.reduce((a, b) => a + b, 0) / valores.length;
  const foraDoPadrao = ls.filter((l) => l.fora);
  const padrao = ult.min !== null && ult.max !== null ? `entre ${numBR(ult.min)} e ${numBR(ult.max)} ${ult.unidade || '°C'}`
    : ult.max !== null ? `${numBR(ult.max)} ${ult.unidade || '°C'} ou mais frio` : ult.min !== null ? `${numBR(ult.min)} ${ult.unidade || '°C'} ou mais quente` : 'sem faixa definida';
  return h('div', { class: 'bloco grafico' },
    h('h2', null, ult.ponto),
    h('p', { class: 'suave pequeno' }, `${setorNome(ult.setor_id)}. Padrão: ${padrao}.`),
    h('div', { class: 'kpis', style: { marginBottom: '8px' } },
      h('div', { class: ult.fora ? 'ruim' : '' }, h('span', null, 'Última'), h('b', null, `${numBR(ult.valor)} ${ult.unidade || ''}`)),
      h('div', null, h('span', null, 'Mínima'), h('b', null, numBR(Math.min(...valores)))),
      h('div', null, h('span', null, 'Média'), h('b', null, numBR(media))),
      h('div', null, h('span', null, 'Máxima'), h('b', null, numBR(Math.max(...valores)))),
      h('div', { class: foraDoPadrao.length ? 'ruim' : '' }, h('span', null, 'Fora do padrão'), h('b', null, foraDoPadrao.length))),
    grafico(ls, ini, fim),
    foraDoPadrao.length ? h('details', null,
      h('summary', { class: 'suave', style: { cursor: 'pointer', padding: '.5rem 0' } }, `Ver as ${foraDoPadrao.length} leituras fora do padrão`),
      h('div', { class: 'tabela-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Quando'), h('th', { class: 'num' }, 'Valor'), h('th', null, ''))),
        h('tbody', null, foraDoPadrao.slice().reverse().map((l) => h('tr', null,
          h('td', null, dataHora(l.quando)), h('td', { class: 'num' }, `${numBR(l.valor)} ${l.unidade || ''}`),
          h('td', null, h('a', { href: `#/execucao/${l.execucao_id}` }, 'Ver checklist')))))))) : null);
}

// gráfico de linhas em SVG: eixo X pelo horário real, faixa verde = padrão
function grafico(ls, ini, fim) {
  const W = 900, H = 230, m = { l: 46, r: 14, t: 12, b: 30 };
  const t0 = new Date(ini + 'T00:00:00-03:00').getTime();
  const t1 = new Date(fim + 'T23:59:59-03:00').getTime();
  const lim = ls[ls.length - 1];
  const todos = ls.map((l) => l.valor).concat([lim.min, lim.max].filter((x) => x !== null));
  let lo = Math.min(...todos), hi = Math.max(...todos);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const px = (t) => m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r);
  const py = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, txt) => { const e = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); if (txt !== undefined) e.textContent = txt; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Temperatura: ${lim.ponto}` });

  // faixa do padrão
  const yTopo = lim.max !== null ? py(lim.max) : m.t;
  const yBase = lim.min !== null ? py(lim.min) : H - m.b;
  if (lim.min !== null || lim.max !== null) svg.append(el('rect', { x: m.l, y: Math.min(yTopo, yBase), width: W - m.l - m.r, height: Math.abs(yBase - yTopo), fill: '#22744A', 'fill-opacity': 0.12 }));
  [lim.min, lim.max].filter((x) => x !== null).forEach((v) => {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: py(v), y2: py(v), stroke: '#22744A', 'stroke-opacity': 0.7, 'stroke-dasharray': '6 4' }));
  });
  // eixo Y
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: py(v), y2: py(v), stroke: 'currentColor', 'stroke-opacity': 0.1 }));
    svg.append(el('text', { x: m.l - 6, y: py(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, numBR(v, 0)));
  }
  // eixo X: datas
  const dias = Math.round((t1 - t0) / 86400000);
  const passo = Math.max(1, Math.ceil(dias / 8));
  for (let d = 0; d <= dias; d += passo) {
    const t = t0 + d * 86400000;
    svg.append(el('text', { x: px(t), y: H - 8, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, dataCurta(new Date(t + 12 * 3600000))));
  }
  const pts = ls.map((l) => [px(new Date(l.quando).getTime()), py(l.valor), l]);
  if (pts.length > 1) svg.append(el('polyline', { points: pts.map((p) => `${p[0]},${p[1]}`).join(' '), fill: 'none', stroke: '#191919', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  pts.forEach(([x, y, l]) => {
    const c = el('circle', { cx: x, cy: y, r: l.fora ? 5.5 : 4, fill: l.fora ? '#C62828' : '#191919' });
    c.append(el('title', {}, `${dataHora(l.quando)}: ${numBR(l.valor)} ${l.unidade || ''}${l.fora ? ' (fora do padrão)' : ''}`));
    svg.append(c);
  });
  return svg;
}

async function exportar() {
  await carregarScript('vendor/xlsx.full.min.js');
  const linhas = leituras.map((l) => ({
    'Dia': dataBR(l.data_ref), 'Hora': dataHora(l.quando).slice(-5), 'Setor': setorNome(l.setor_id), 'Ponto de medição': l.ponto,
    'Valor': l.valor, 'Unidade': l.unidade || '', 'Mínimo': l.min ?? '', 'Máximo': l.max ?? '', 'Situação': l.fora ? 'Fora do padrão' : 'Dentro do padrão',
  }));
  const ws = window.XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ Aviso: 'Sem leituras no período' }]);
  ws['!cols'] = Object.keys(linhas[0] || { Aviso: '' }).map((c) => ({ wch: Math.min(50, Math.max(c.length, ...linhas.map((r) => String(r[c] ?? '').length)) + 2) }));
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Temperaturas');
  window.XLSX.writeFile(wb, `temperaturas_${periodoAtual[0]}_a_${periodoAtual[1]}.xlsx`);
}
