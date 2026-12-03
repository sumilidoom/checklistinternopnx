// Painel da Gerência
import { sb, msgErro, urlsAssinadas } from '../supa.js';
import { estado, setorNome, comMemoria } from '../estado.js';
import { semaforo, NOME_SEMAFORO } from '../nota.js';
import { esqueleto } from '../ui.js';
import { matriz } from './resultados.js';
import { h, limpar, verFoto, hojeISO, somarDias, inicioMes, dataBR, dataCurta, numBR } from '../ui.js';

const CORES = ['#191919', '#CB6527', '#2F55A4', '#9A9A95', '#D9AD50', '#22744A'];
const periodo = { tipo: '7', ini: null, fim: null };

function datasDoPeriodo() {
  const hoje = hojeISO();
  if (periodo.tipo === '7') return [somarDias(hoje, -6), hoje];
  if (periodo.tipo === '30') return [somarDias(hoje, -29), hoje];
  if (periodo.tipo === 'mes') return [inicioMes(hoje), hoje];
  return [periodo.ini || somarDias(hoje, -6), periodo.fim || hoje];
}

export async function render(main) {
  const [ini, fim] = datasDoPeriodo();
  const corpo = h('div', null, esqueleto(150, 320, 240));
  const fotos = h('div');

  const campoIni = h('input', { type: 'date', value: ini, onchange: () => { periodo.tipo = 'livre'; periodo.ini = campoIni.value; render(main); } });
  const campoFim = h('input', { type: 'date', value: fim, onchange: () => { periodo.tipo = 'livre'; periodo.fim = campoFim.value; render(main); } });

  limpar(main,
    h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h1', { style: { margin: 0 } }, 'Painel'), h('a', { href: '#/inicio' }, 'Checklists de hoje')),
    h('div', { class: 'chips' },
      [['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['mes', 'Este mês']].map(([v, nome]) =>
        h('button', { class: 'chip', 'aria-pressed': periodo.tipo === v ? 'true' : 'false', onclick: () => { periodo.tipo = v; render(main); } }, nome))),
    h('div', { class: 'linha-campos', style: { maxWidth: '420px' } },
      h('label', { class: 'campo' }, h('span', null, 'De'), campoIni),
      h('label', { class: 'campo' }, h('span', null, 'Até'), campoFim)),
    corpo);

  const cron = h('div');
  main.append(cron, fotos);
  limpar(fotos, galeria(ini, fim));
  blocoAreas(cron, ini, fim);
  blocoCronograma(cron, ini, fim);
  try {
    const d = await comMemoria(`painel:${ini}:${fim}`, async () => {
      const { data, error } = await sb.rpc('ck_painel', { p_ini: ini, p_fim: fim });
      if (error) throw error;
      return data;
    }, (dados) => desenharPainel(corpo, dados, ini, fim));
    if (!d) limpar(corpo, h('div', { class: 'vazio' }, 'O painel precisa de internet.'));
  } catch (e) {
    limpar(corpo, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

function desenharPainel(corpo, d, ini, fim) {

  const corSetor = Object.fromEntries(d.setores.map((s, i) => [s.id, CORES[i % CORES.length]]));

  limpar(corpo,
    // cartões por setor
    h('div', { class: 'grade-setores' }, d.setores.map((s) => {
      const ref = s.nota_dia ?? s.nota_semana;
      const sem = semaforo(ref);
      return h('div', { class: `cartao-setor ${sem || ''}` },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } },
          h('h2', { style: { margin: 0 } }, s.nome),
          sem ? h('span', { class: `semaforo ${sem}` }, NOME_SEMAFORO[sem]) : h('span', { class: 'suave pequeno' }, 'Sem envio')),
        h('div', { class: 'notas' },
          h('div', null, h('b', null, numBR(s.nota_dia)), h('span', null, 'Hoje')),
          h('div', null, h('b', null, numBR(s.nota_semana)), h('span', null, 'Semana')),
          h('div', null, h('b', null, numBR(s.nota_mes)), h('span', null, 'Mês'))),
        h('p', { class: 'suave pequeno', style: { margin: '.6rem 0 0' } }, `No período: ${numBR(s.nota_periodo)}`));
    })),

    h('div', { class: 'bloco grafico', style: { marginTop: '1rem' } },
      h('h2', null, 'Evolução da nota por setor'),
      grafico(d, ini, fim, corSetor),
      h('div', { class: 'legenda' }, d.setores.map((s) => h('span', null, h('i', { style: { background: corSetor[s.id] } }), s.nome)))),

    h('div', { class: 'grade-2' },
      h('div', { class: 'bloco' },
        h('h2', null, 'Perguntas com mais problemas'),
        d.top_perguntas.length ? h('div', { class: 'tabela-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Pergunta'), h('th', null, 'Setor'), h('th', { class: 'num' }, 'Problemas'))),
          h('tbody', null, d.top_perguntas.map((t) => h('tr', null,
            h('td', null, t.texto), h('td', null, t.setor), h('td', { class: 'num' }, `${t.problemas} de ${t.respostas}`))))))
          : h('p', { class: 'suave' }, 'Nenhum problema no período.')),
      h('div', { class: 'bloco' },
        h('h2', null, 'Pendências por setor'),
        h('div', { class: 'tabela-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Setor'), h('th', { class: 'num' }, 'Abertas'), h('th', { class: 'num' }, 'Vencidas'), h('th', { class: 'num' }, 'Esperando confirmar'))),
          h('tbody', null, d.pendencias.map((p) => h('tr', null,
            h('td', null, p.nome), h('td', { class: 'num' }, p.abertas),
            h('td', { class: 'num', style: p.vencidas ? { color: 'var(--problema)', fontWeight: 700 } : null }, p.vencidas),
            h('td', { class: 'num' }, p.aguardando_confirmacao)))))),
        h('p', null, h('a', { href: '#/pendencias' }, 'Abrir pendências')))),

    h('div', { class: 'bloco' },
      h('h2', null, 'Aderência por gestor'),
      h('p', { class: 'suave pequeno' }, 'Checklists enviados dentro do horário combinado, sobre o que era esperado no período (até hoje).'),
      h('div', { class: 'tabela-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Setor'), h('th', null, 'Gestor'), h('th', { class: 'num' }, 'Esperados'), h('th', { class: 'num' }, 'Enviados'), h('th', { class: 'num' }, 'No horário'), h('th', { class: 'num' }, 'Aderência'))),
        h('tbody', null, d.aderencia.map((a) => h('tr', null,
          h('td', null, a.setor), h('td', null, a.gestor), h('td', { class: 'num' }, a.esperados), h('td', { class: 'num' }, a.enviados),
          h('td', { class: 'num' }, a.no_horario),
          h('td', { class: 'num' }, a.percentual === null ? '—' : h('span', { class: `semaforo ${semaforo(a.percentual)}` }, `${a.percentual}%`)))))))));
}

// gráfico de linhas em SVG (sem biblioteca)
function grafico(d, ini, fim, corSetor) {
  const dias = [];
  for (let x = ini; x <= fim; x = somarDias(x, 1)) dias.push(x);
  if (!d.evolucao.length) return h('p', { class: 'suave' }, 'Sem notas no período.');
  const W = 900, H = 280, m = { l: 40, r: 16, t: 12, b: 32 };
  const px = (i) => m.l + (dias.length === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (dias.length - 1));
  const py = (n) => m.t + (1 - n / 100) * (H - m.t - m.b);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, txt) => { const e = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); if (txt !== undefined) e.textContent = txt; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Evolução da nota por setor' });

  [0, 25, 50, 75, 90, 100].forEach((n) => {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: py(n), y2: py(n), stroke: n === 75 ? '#D9AD50' : n === 90 ? '#22744A' : 'currentColor', 'stroke-opacity': n === 75 || n === 90 ? 0.6 : 0.12, 'stroke-dasharray': n === 75 || n === 90 ? '6 4' : '' }));
    if (n !== 100) svg.append(el('text', { x: m.l - 6, y: py(n) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, n));
  });
  const passo = Math.max(1, Math.ceil(dias.length / 10));
  dias.forEach((dia, i) => {
    if (i % passo === 0 || i === dias.length - 1) svg.append(el('text', { x: px(i), y: H - 10, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', opacity: 0.7 }, dataCurta(dia + 'T12:00:00Z')));
  });

  const porSetor = {};
  d.evolucao.forEach((e) => { (porSetor[e.setor_id] ||= {})[e.data_ref] = Number(e.nota); });
  Object.entries(porSetor).forEach(([sid, mapa]) => {
    const pts = dias.map((dia, i) => (mapa[dia] !== undefined ? [px(i), py(mapa[dia]), mapa[dia], dia] : null)).filter(Boolean);
    if (pts.length > 1) svg.append(el('polyline', { points: pts.map((p) => `${p[0]},${p[1]}`).join(' '), fill: 'none', stroke: corSetor[sid], 'stroke-width': 3, 'stroke-linejoin': 'round' }));
    pts.forEach((p) => {
      const c = el('circle', { cx: p[0], cy: p[1], r: 4.5, fill: corSetor[sid] });
      c.append(el('title', {}, `${setorNome(sid)} ${dataBR(p[3])}: ${numBR(p[2])}`));
      svg.append(c);
    });
  });
  return svg;
}

async function blocoCronograma(el, ini, fim) {
  try {
    const { data: r, error } = await sb.rpc('ck_cr_resumo', { p_ini: ini, p_fim: fim });
    if (error) throw error;
    const tipo = (t) => r.tipos.find((x) => x.tipo === t) || {};
    const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
    limpar(el, h('div', { class: 'bloco' },
      h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h2', { style: { margin: 0 } }, 'Cronogramas'), h('a', { href: '#/cronogramas' }, 'Abrir')),
      h('div', { class: 'kpis', style: { marginTop: '12px' } },
        h('div', null, h('span', null, 'Limpeza no prazo'), h('b', null, pct(tipo('limpeza').cumprimento))),
        h('div', null, h('span', null, 'Preventiva no prazo'), h('b', null, pct(tipo('preventiva').cumprimento))),
        h('div', { class: r.atrasadas ? 'ruim' : '' }, h('span', null, 'Atrasadas agora'), h('b', null, r.atrasadas)),
        h('div', null, h('span', null, 'Reprogramações'), h('b', null, r.reprogramacoes)),
        h('div', null, h('span', null, 'Aguardando Qualidade'), h('b', null, r.aguardando_verificacao))),
      r.problemas.length ? [h('h3', { style: { marginTop: '16px' } }, 'Problemas encontrados nas execuções'),
        h('div', { class: 'lista' }, r.problemas.map((p) => h('a', { class: 'item-ck atrasado', href: `#/cronogramas/ocorrencia/${p.ocorrencia_id}` },
          h('div', { class: 'corpo' }, h('div', { class: 'nome' }, `${p.equip}: ${p.titulo}`), h('div', { class: 'detalhe' }, p.descricao || 'Ver áudio')))))] : null));
  } catch { limpar(el); }
}

function galeria(ini, fim) {
  const filtroSetor = h('select', { 'aria-label': 'Filtrar fotos por setor' }, h('option', { value: '' }, 'Todos os setores'), estado.setores.map((s) => h('option', { value: s.id }, s.nome)));
  const area = h('div', { class: 'galeria' });
  const carregar = async () => {
    limpar(area, h('p', { class: 'suave' }, 'Carregando fotos…'));
    let q = sb.from('ck_fotos')
      .select('url, tipo, criado_em, resposta:ck_respostas!inner(texto_pergunta_copia, execucao:ck_execucoes!inner(setor_id, data_ref))')
      .eq('tipo', 'problema')
      .gte('resposta.execucao.data_ref', ini).lte('resposta.execucao.data_ref', fim)
      .order('criado_em', { ascending: false }).limit(60);
    if (filtroSetor.value) q = q.eq('resposta.execucao.setor_id', filtroSetor.value);
    const { data, error } = await q;
    if (error) return limpar(area, h('div', { class: 'erro-msg' }, msgErro(error)));
    if (!data.length) return limpar(area, h('p', { class: 'suave', style: { gridColumn: '1 / -1' } }, 'Nenhuma foto de problema no período.'));
    const urls = await urlsAssinadas(data.map((f) => f.url));
    limpar(area, data.map((f) => h('figure', null,
      urls[f.url] ? h('img', { src: urls[f.url], alt: f.resposta.texto_pergunta_copia, loading: 'lazy', onclick: () => verFoto(urls[f.url]) }) : null,
      h('figcaption', null, h('b', null, setorNome(f.resposta.execucao.setor_id)), ` ${dataBR(f.resposta.execucao.data_ref)}`, h('br'), f.resposta.texto_pergunta_copia))));
  };
  filtroSetor.addEventListener('change', carregar);
  setTimeout(carregar, 0);
  return h('div', { class: 'bloco' },
    h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h2', null, 'Fotos de problemas'), h('label', null, filtroSetor)),
    area);
}

// mapa das áreas (inspeção da Qualidade): áreas x aspectos no período do painel
async function blocoAreas(el, ini, fim) {
  try {
    const { data: d, error } = await sb.rpc('ck_resultados', { p_ini: ini, p_fim: fim });
    if (error || !d.areas.length) return;
    const bloco = h('div', { class: 'bloco' },
      h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h2', { style: { margin: 0 } }, 'Áreas e aspectos (inspeção da Qualidade)'), h('a', { href: '#/resultados' }, 'Abrir')),
      matriz(d, () => { location.hash = '#/resultados'; }));
    el.before(bloco); // ao lado do bloco dos cronogramas (que se redesenha sozinho)
  } catch { /* sem a migração 014 o painel segue sem este bloco */ }
}
