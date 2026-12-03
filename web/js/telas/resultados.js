// Resultados das áreas: como a Qualidade avaliou cada ÁREA (Pão, Salgado...) em cada ASPECTO
// (Higienização, BPF e pessoas, Pragas, Recebimento/estoque, Cadeia fria). Todos os usuários veem as notas; o detalhe de cada
// inspeção segue as regras de acesso normais (Qualidade, gerência e setores com pendência).
import { sb, msgErro } from '../supa.js';
import { estado, setorNome, comMemoria } from '../estado.js';
import { semaforo } from '../nota.js';
import { h, limpar, modal, esqueleto, hojeISO, somarDias, inicioMes, dataBR, dataCurta, numBR } from '../ui.js';
import { aplicarFiltro } from './pendencias.js';

const periodo = { tipo: '30' };
const CORES = ['#191919', '#CB6527', '#2F55A4', '#22744A', '#D9AD50', '#9A9A95'];

function datas() {
  const hoje = hojeISO();
  if (periodo.tipo === '7') return [somarDias(hoje, -6), hoje];
  if (periodo.tipo === '90') return [somarDias(hoje, -89), hoje];
  if (periodo.tipo === 'mes') return [inicioMes(hoje), hoje];
  return [somarDias(hoje, -29), hoje];
}

export async function render(main) {
  const [ini, fim] = datas();
  const corpo = h('div', null, esqueleto(300, 200));
  limpar(main,
    h('h1', null, 'Resultados das áreas'),
    h('p', { class: 'suave' }, 'Nota de cada aspecto em cada área, segundo as inspeções da Qualidade. Toque numa célula para ver os detalhes.'),
    h('div', { class: 'chips' },
      [['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias'], ['mes', 'Este mês']].map(([v, nome]) =>
        h('button', { class: 'chip', 'aria-pressed': periodo.tipo === v ? 'true' : 'false', onclick: () => { periodo.tipo = v; render(main); } }, nome))),
    corpo);
  try {
    const d = await comMemoria(`resultados:${ini}:${fim}`, async () => {
      const { data, error } = await sb.rpc('ck_resultados', { p_ini: ini, p_fim: fim });
      if (error) throw error;
      return data;
    }, (dados) => desenhar(corpo, dados, ini, fim));
    if (!d) limpar(corpo, h('div', { class: 'vazio' }, 'Os resultados precisam de internet na primeira vez.'));
  } catch (e) {
    limpar(corpo, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

const nota = (v) => (v === null || v === undefined ? '—' : numBR(v, 0));

// tabela áreas x aspectos (também usada no Painel da gerência)
export function matriz(d, aoClicar) {
  if (!d.areas.length || !d.aspectos.length) return h('div', { class: 'vazio' }, 'Cadastre as áreas e os aspectos em Cadastros > Áreas e aspectos.');
  const cel = (a, s) => d.celulas.find((c) => c.area_id === a.id && c.aspecto_id === s.id) || {};
  const res = (a) => d.resumo.find((r) => r.area_id === a.id) || {};
  const mediaAspecto = (s) => {
    const v = d.celulas.filter((c) => c.aspecto_id === s.id && c.nota_media !== null).map((c) => Number(c.nota_media));
    return v.length ? Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 10) / 10 : null;
  };
  return h('div', { class: 'tabela-wrap' }, h('table', { class: 'matriz' },
    h('thead', null, h('tr', null, h('th', { class: 'area' }, 'Área'), d.aspectos.map((s) => h('th', null, s.nome)), h('th', null, 'Geral'))),
    h('tbody', null,
      d.areas.map((a) => h('tr', null,
        h('th', { class: 'area', scope: 'row' }, a.nome, h('div', { class: 'suave pequeno', style: { fontWeight: 400 } }, res(a).ultima_data ? `Última: ${dataBR(res(a).ultima_data)}` : 'Sem inspeção')),
        d.aspectos.map((s) => {
          const c = cel(a, s);
          const sem = semaforo(c.nota_media === undefined ? null : c.nota_media === null ? null : Number(c.nota_media));
          return h('td', null, h('button', { class: `celula ${sem || ''}`, onclick: () => aoClicar(a, s, c) },
            nota(c.nota_media),
            c.pend_abertas ? h('small', { style: c.pend_vencidas ? { color: 'var(--crit)' } : null }, `${c.pend_abertas} pend.`) : null));
        }),
        h('td', null, h('button', { class: `celula ${semaforo(res(a).nota_media === undefined ? null : res(a).nota_media === null ? null : Number(res(a).nota_media)) || ''}`, onclick: () => aoClicar(a, null, res(a)) },
          nota(res(a).nota_media), h('small', null, `${res(a).qtd || 0} insp.`))))),
      h('tr', null, h('th', { class: 'area' }, 'Média'),
        d.aspectos.map((s) => h('td', null, h('div', { class: `celula ${semaforo(mediaAspecto(s)) || ''}`, style: { cursor: 'default' } }, nota(mediaAspecto(s))))),
        h('td')))));
}

function desenhar(corpo, d, ini, fim) {
  const cor = Object.fromEntries(d.areas.map((a, i) => [a.id, CORES[i % CORES.length]]));
  const atencao = d.celulas
    .filter((c) => (c.nota_media !== null && Number(c.nota_media) < 75) || c.pend_vencidas > 0)
    .sort((x, y) => (Number(x.nota_media ?? 100) - Number(y.nota_media ?? 100)) || (y.pend_vencidas - x.pend_vencidas)).slice(0, 6);
  const nomeA = (id) => d.areas.find((a) => a.id === id)?.nome;
  const nomeS = (id) => d.aspectos.find((s) => s.id === id)?.nome;

  limpar(corpo,
    h('div', { class: 'bloco' },
      h('div', { class: 'legenda', style: { marginBottom: '8px' } },
        h('span', null, h('i', { style: { background: 'var(--ok)' } }), '90 ou mais: bom'),
        h('span', null, h('i', { style: { background: 'var(--warn)' } }), '75 a 89: atenção'),
        h('span', null, h('i', { style: { background: 'var(--crit)' } }), 'abaixo de 75: ruim')),
      matriz(d, (a, s, c) => detalhe(a, s, c, d, ini, fim))),
    atencao.length ? h('div', { class: 'bloco' },
      h('h2', null, 'Pontos de atenção'),
      h('div', { class: 'lista' }, atencao.map((c) => h('a', { class: 'item-ck atrasado', href: '#/pendencias', onclick: () => aplicarFiltro({ aba: 'todas', status: 'abertas', area: c.area_id, aspecto: c.aspecto_id }) },
        h('div', { class: 'corpo' },
          h('div', { class: 'nome' }, `${nomeA(c.area_id)} · ${nomeS(c.aspecto_id)}`),
          h('div', { class: 'detalhe' }, [c.nota_media !== null ? `Nota média ${numBR(c.nota_media, 0)}` : null,
            c.pend_abertas ? `${c.pend_abertas} pendência(s) aberta(s)${c.pend_vencidas ? `, ${c.pend_vencidas} vencida(s)` : ''}` : null].filter(Boolean).join('. ')))))))
      : null,
    h('div', { class: 'bloco grafico' },
      h('h2', null, 'Evolução da nota geral por área'),
      grafico(d, ini, fim, cor),
      h('div', { class: 'legenda' }, d.areas.map((a) => h('span', null, h('i', { style: { background: cor[a.id] } }), a.nome)))),
    h('div', { class: 'bloco' },
      h('h2', null, 'Últimas inspeções'),
      d.ultimas.length ? h('div', { class: 'lista' }, d.ultimas.map((u) => h('a', { class: `item-ck ${u.semaforo === 'vermelho' ? 'atrasado' : u.semaforo === 'amarelo' ? 'fila' : 'feito'}`, href: `#/execucao/${u.id}` },
        h('div', { class: 'corpo' }, h('div', { class: 'nome' }, nomeA(u.area_id) || 'Área'), h('div', { class: 'detalhe' }, `${dataBR(u.data_ref)}, ${u.inspetor}`)),
        u.nota !== null ? h('span', { class: `semaforo ${u.semaforo}` }, numBR(u.nota)) : null)))
        : h('p', { class: 'suave' }, 'Nenhuma inspeção neste período que você possa abrir.')));
}

function detalhe(a, s, c, d, ini, fim) {
  const titulo = s ? `${a.nome} · ${s.nome}` : `${a.nome} · geral`;
  const resp = s?.setor_responsavel_id ? setorNome(s.setor_responsavel_id) : null;
  modal((fechar) => h('div', null,
    h('h2', null, titulo),
    h('p', { class: 'suave' }, `De ${dataBR(ini)} até ${dataBR(fim)}`),
    h('div', { class: 'resumo-numeros' },
      h('div', null, h('b', null, nota(c.nota_media)), 'Nota média'),
      h('div', null, h('b', null, nota(c.ultima_nota)), 'Última nota'),
      h('div', null, h('b', null, c.qtd || 0), 'Inspeções')),
    s ? h('p', null, h('b', null, 'Pendências em aberto: '), `${c.pend_abertas || 0}${c.pend_vencidas ? ` (${c.pend_vencidas} vencidas)` : ''}`) : null,
    !s ? h('p', null, h('b', null, 'Pendências em aberto da área: '), `${c.pend_abertas || 0}${c.pend_vencidas ? ` (${c.pend_vencidas} vencidas)` : ''}`) : null,
    resp ? h('p', { class: 'suave' }, `Quem resolve por padrão: setor ${resp}.`) : null,
    c.ultima_data ? h('p', { class: 'suave' }, `Última inspeção: ${dataBR(c.ultima_data)}.`) : null,
    h('div', { class: 'acoes' },
      h('button', { class: 'btn sec', onclick: fechar }, 'Fechar'),
      h('a', { class: 'btn', href: '#/pendencias', onclick: () => { aplicarFiltro({ aba: 'todas', status: 'abertas', area: a.id, aspecto: s?.id || '' }); fechar(); } }, 'Ver pendências'))));
}

// gráfico de linhas em SVG (sem biblioteca)
function grafico(d, ini, fim, cor) {
  if (!d.evolucao.length) return h('p', { class: 'suave' }, 'Sem inspeções no período.');
  const dias = [];
  for (let x = ini; x <= fim; x = somarDias(x, 1)) dias.push(x);
  const W = 900, H = 260, m = { l: 40, r: 16, t: 12, b: 30 };
  const px = (i) => m.l + (dias.length === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (dias.length - 1));
  const py = (n) => m.t + (1 - n / 100) * (H - m.t - m.b);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, txt) => { const e = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); if (txt !== undefined) e.textContent = txt; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Evolução da nota geral por área' });
  [0, 25, 50, 75, 90, 100].forEach((n) => {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: py(n), y2: py(n), stroke: n === 75 ? '#D9AD50' : n === 90 ? '#22744A' : 'currentColor', 'stroke-opacity': n === 75 || n === 90 ? 0.6 : 0.12, 'stroke-dasharray': n === 75 || n === 90 ? '6 4' : '' }));
    if (n !== 100) svg.append(el('text', { x: m.l - 6, y: py(n) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, n));
  });
  const passo = Math.max(1, Math.ceil(dias.length / 10));
  dias.forEach((dia, i) => { if (i % passo === 0 || i === dias.length - 1) svg.append(el('text', { x: px(i), y: H - 10, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, dataCurta(dia + 'T12:00:00Z'))); });
  const porArea = {};
  d.evolucao.forEach((e) => { (porArea[e.area_id] ||= {})[e.data_ref] = Number(e.nota); });
  Object.entries(porArea).forEach(([id, mapa]) => {
    const pts = dias.map((dia, i) => (mapa[dia] !== undefined ? [px(i), py(mapa[dia]), mapa[dia], dia] : null)).filter(Boolean);
    if (pts.length > 1) svg.append(el('polyline', { points: pts.map((p) => `${p[0]},${p[1]}`).join(' '), fill: 'none', stroke: cor[id], 'stroke-width': 3, 'stroke-linejoin': 'round' }));
    pts.forEach((p) => {
      const c = el('circle', { cx: p[0], cy: p[1], r: 4.5, fill: cor[id] });
      c.append(el('title', {}, `${d.areas.find((a) => a.id === id)?.nome} ${dataBR(p[3])}: ${numBR(p[2])}`));
      svg.append(c);
    });
  });
  return svg;
}
