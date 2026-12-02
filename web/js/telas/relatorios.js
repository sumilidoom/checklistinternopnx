// Relatórios: filtro por setor, período e checklist; exporta Excel e PDF
import { sb, msgErro } from '../supa.js';
import { estado, setorNome, areaNome, aspectoNome } from '../estado.js';
import { NOME_SEMAFORO } from '../nota.js';
import { ic } from '../icones.js';
import { h, limpar, toast, hojeISO, somarDias, dataBR, dataHora, numBR, STATUS_PEND } from '../ui.js';

const f = { setor: '', checklist: '', area: '', ini: null, fim: null };
let dados = null;

export function carregarScript(src) {
  return new Promise((ok, falha) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => falha(new Error('Não foi possível carregar ' + src));
    document.head.append(s);
  });
}

// busca tudo, de 1000 em 1000 (limite do Supabase por consulta)
async function buscarTudo(montar) {
  const tudo = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await montar().range(de, de + 999);
    if (error) throw error;
    tudo.push(...data);
    if (data.length < 1000) return tudo;
  }
}

export async function render(main) {
  const hoje = hojeISO();
  f.ini ||= somarDias(hoje, -29);
  f.fim ||= hoje;

  const selSetor = h('select', { onchange: () => { f.setor = selSetor.value; f.checklist = ''; preencherChecklists(); } },
    h('option', { value: '' }, 'Todos os setores'), estado.setores.map((s) => h('option', { value: s.id, selected: f.setor === s.id }, s.nome)));
  const selCk = h('select', { onchange: () => { f.checklist = selCk.value; } });
  const preencherChecklists = () => limpar(selCk, h('option', { value: '' }, 'Todos os checklists'),
    estado.checklists.filter((c) => !f.setor || c.setor_id === f.setor)
      .map((c) => h('option', { value: c.id, selected: f.checklist === c.id }, `${setorNome(c.setor_id)}: ${c.nome}`)));
  preencherChecklists();
  const selArea = estado.areas.length ? h('select', { onchange: () => { f.area = selArea.value; } },
    h('option', { value: '' }, 'Todas as áreas'), estado.areas.map((a) => h('option', { value: a.id, selected: f.area === a.id }, a.nome))) : null;
  const ini = h('input', { type: 'date', value: f.ini, onchange: () => { f.ini = ini.value; } });
  const fim = h('input', { type: 'date', value: f.fim, onchange: () => { f.fim = fim.value; } });
  const resultado = h('div');

  const btnBuscar = h('button', { class: 'btn', onclick: async () => {
    btnBuscar.disabled = true; btnBuscar.textContent = 'Buscando…';
    try { dados = await buscar(); desenhar(resultado); } catch (e) { limpar(resultado, h('div', { class: 'erro-msg' }, msgErro(e))); }
    btnBuscar.disabled = false; btnBuscar.textContent = 'Buscar';
  } }, 'Buscar');

  limpar(main,
    h('h1', null, 'Relatórios'),
    h('div', { class: 'bloco' },
      h('div', { class: 'linha-campos' },
        h('label', { class: 'campo' }, h('span', null, 'Setor'), selSetor),
        h('label', { class: 'campo' }, h('span', null, 'Checklist'), selCk),
        selArea ? h('label', { class: 'campo' }, h('span', null, 'Área (inspeções)'), selArea) : null,
        h('label', { class: 'campo' }, h('span', null, 'De'), ini),
        h('label', { class: 'campo' }, h('span', null, 'Até'), fim)),
      h('div', { class: 'acoes', style: { marginTop: 0 } }, btnBuscar)),
    resultado);
  if (dados) desenhar(resultado);
}

async function buscar() {
  if (!navigator.onLine) throw new Error('Relatórios precisam de internet.');
  const filtrar = (q) => {
    q = q.gte('data_ref', f.ini).lte('data_ref', f.fim);
    if (f.setor) q = q.eq('setor_id', f.setor);
    if (f.checklist) q = q.eq('checklist_id', f.checklist);
    if (f.area) q = q.eq('area_id', f.area);
    return q;
  };
  const execucoes = await buscarTudo(() => filtrar(sb.from('ck_execucoes')
    .select('id, data_ref, hora_aparelho, enviado_em, dentro_janela, nota, semaforo, teve_critico, qtd_ok, qtd_problema, qtd_na, atraso_envio_min, setor_id, area_id, checklist_id, checklist:ck_checklists(nome, tipo), usuario:ck_perfis(nome)'))
    .order('hora_aparelho'));
  const ids = execucoes.map((e) => e.id);
  const respostas = [];
  for (let i = 0; i < ids.length; i += 150) { // lotes, para a URL não ficar grande demais
    const lote = ids.slice(i, i + 150);
    respostas.push(...await buscarTudo(() => sb.from('ck_respostas')
      .select('execucao_id, ordem_copia, texto_pergunta_copia, tipo_copia, unidade_copia, peso_copia, critico_copia, resposta, aspecto_id, valor_numerico, valor_max_copia, valor_texto, opcoes_escolhidas, descricao, resolvido_na_hora')
      .in('execucao_id', lote).order('ordem_copia')));
  }
  const aspectos = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await sb.from('ck_execucao_aspectos').select('execucao_id, aspecto_id, nota, semaforo, qtd_ok, qtd_problema, qtd_na').in('execucao_id', ids.slice(i, i + 150));
    aspectos.push(...(data || []));
  }
  let qp = () => {
    let q = sb.from('ck_pendencias').select('*')
      .gte('criado_em', f.ini + 'T00:00:00-03:00').lte('criado_em', f.fim + 'T23:59:59-03:00').order('criado_em');
    if (f.setor) q = q.or(`setor_origem.eq.${f.setor},setor_responsavel.eq.${f.setor}`);
    if (f.area) q = q.eq('area_id', f.area);
    return q;
  };
  let pendencias = await buscarTudo(qp);
  if (f.checklist) pendencias = pendencias.filter((p) => ids.includes(p.execucao_id));
  const { data: pessoas } = await sb.from('ck_perfis').select('id, nome');
  return { execucoes, respostas, aspectos, pendencias, pessoas: pessoas || [], filtro: { ...f } };
}

function desenhar(el) {
  const { execucoes, respostas, pendencias, filtro } = dados;
  const porSetor = {};
  execucoes.forEach((e) => { if (e.nota !== null) (porSetor[e.setor_id] ||= []).push(Number(e.nota)); });
  const problemas = respostas.filter((r) => r.resposta === 'problema').length;
  const abertas = pendencias.filter((p) => ['aberta', 'em_andamento', 'reaberta'].includes(p.status)).length;

  limpar(el,
    h('div', { class: 'bloco' },
      h('h2', null, `De ${dataBR(filtro.ini)} até ${dataBR(filtro.fim)}`),
      h('p', null, `${execucoes.length} checklists enviados, ${problemas} problemas encontrados, ${pendencias.length} pendências abertas no período (${abertas} ainda sem solução).`),
      h('div', { class: 'tabela-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Setor'), h('th', { class: 'num' }, 'Checklists'), h('th', { class: 'num' }, 'Nota média'))),
        h('tbody', null, Object.entries(porSetor).map(([sid, notas]) => h('tr', null,
          h('td', null, setorNome(sid)), h('td', { class: 'num' }, notas.length),
          h('td', { class: 'num' }, numBR(notas.reduce((a, b) => a + b, 0) / notas.length)))))) ),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn', onclick: () => exportarExcel().catch((e) => toast(msgErro(e))) }, ic('baixar', 18), 'Exportar Excel'),
        h('button', { class: 'btn sec', onclick: () => exportarPDF().catch((e) => toast(msgErro(e))) }, ic('baixar', 18), 'Exportar PDF'))),
    h('div', { class: 'bloco' },
      h('h2', null, 'Checklists enviados'),
      execucoes.length ? h('div', { class: 'tabela-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Dia'), h('th', null, 'Setor'), h('th', null, 'Checklist'), h('th', null, 'Gestor'), h('th', { class: 'num' }, 'Nota'), h('th', { class: 'num' }, 'Problemas'))),
        h('tbody', null, execucoes.slice().reverse().map((e) => h('tr', null,
          h('td', null, h('a', { href: `#/execucao/${e.id}` }, dataBR(e.data_ref))), h('td', null, setorNome(e.setor_id)),
          h('td', null, e.checklist?.nome), h('td', null, e.usuario?.nome),
          h('td', { class: 'num' }, e.semaforo ? h('span', { class: `semaforo ${e.semaforo}` }, numBR(e.nota)) : '—'),
          h('td', { class: 'num' }, e.qtd_problema))))))
        : h('p', { class: 'suave' }, 'Nenhum checklist no período.')));
}

// ------------------------------------------------------------------ linhas para exportar
function linhas() {
  const { execucoes, respostas, aspectos = [], pendencias, pessoas } = dados;
  const exec = Object.fromEntries(execucoes.map((e) => [e.id, e]));
  const nome = (id) => pessoas.find((p) => p.id === id)?.nome || '';
  const TIPOS_Q = ['texto', 'escolha', 'multipla', 'escala'];
  const respostaQ = (r) => r.valor_texto || (r.opcoes_escolhidas || []).join('; ')
    || (r.tipo_copia === 'escala' && r.valor_numerico !== null ? `${Number(r.valor_numerico)} de ${Number(r.valor_max_copia ?? 5)}` : '');
  const respTxt = (r) => TIPOS_Q.includes(r.tipo_copia) ? 'Questionário' : r.tipo_copia === 'informativo' ? 'Registro' : { ok: 'Está OK', problema: 'Tem problema', na: 'Não usamos hoje' }[r.resposta] || '';
  return {
    checklists: execucoes.map((e) => ({
      'Dia': dataBR(e.data_ref), 'Setor': setorNome(e.setor_id), 'Área': e.area_id ? areaNome(e.area_id) : '',
      'Tipo': e.checklist?.tipo === 'questionario' ? 'Questionário' : e.checklist?.tipo === 'inspecao' ? 'Inspeção' : 'Checklist',
      'Checklist': e.checklist?.nome || '', 'Gestor': e.usuario?.nome || '',
      'Preenchido em': dataHora(e.hora_aparelho), 'Enviado depois (min)': e.atraso_envio_min ?? '',
      'No horário': e.checklist?.tipo === 'questionario' ? '' : e.dentro_janela ? 'Sim' : 'Não',
      'Nota': e.nota === null ? '' : Number(e.nota), 'Semáforo': NOME_SEMAFORO[e.semaforo] || '', 'Item crítico com problema': e.teve_critico ? 'Sim' : 'Não',
      'Está OK': e.qtd_ok, 'Com problema': e.qtd_problema, 'Não usamos': e.qtd_na,
    })),
    respostas: respostas.map((r) => {
      const e = exec[r.execucao_id] || {};
      return {
        'Dia': dataBR(e.data_ref), 'Setor': setorNome(e.setor_id), 'Área': e.area_id ? areaNome(e.area_id) : '', 'Aspecto': r.aspecto_id ? aspectoNome(r.aspecto_id) : '',
        'Checklist': e.checklist?.nome || '', 'Pergunta': r.texto_pergunta_copia,
        'Peso': r.peso_copia, 'Crítico': r.critico_copia ? 'Sim' : 'Não', 'Resposta': respTxt(r),
        'Valor': r.valor_numerico === null || r.tipo_copia === 'escala' ? '' : Number(r.valor_numerico), 'Unidade': r.unidade_copia || '',
        'Resposta do questionário': respostaQ(r),
        'O que aconteceu': r.descricao || '', 'Resolvido na hora': r.resposta === 'problema' ? (r.resolvido_na_hora ? 'Sim' : 'Não') : '',
      };
    }),
    aspectos: aspectos.map((a) => {
      const e = exec[a.execucao_id] || {};
      return { 'Dia': dataBR(e.data_ref), 'Área': e.area_id ? areaNome(e.area_id) : '', 'Aspecto': aspectoNome(a.aspecto_id), 'Inspetor': e.usuario?.nome || '',
        'Nota': a.nota === null ? '' : Number(a.nota), 'Semáforo': NOME_SEMAFORO[a.semaforo] || '', 'Conformes': a.qtd_ok, 'Não conformes': a.qtd_problema, 'Não se aplica': a.qtd_na };
    }),
    pendencias: pendencias.map((p) => ({
      'Aberta em': dataHora(p.criado_em), 'Área': p.area_id ? areaNome(p.area_id) : '', 'Aspecto': p.aspecto_id ? aspectoNome(p.aspecto_id) : '', 'Setor que abriu': setorNome(p.setor_origem), 'Setor responsável': setorNome(p.setor_responsavel),
      'Quem abriu': nome(p.aberta_por), 'Pendência': p.titulo, 'O que aconteceu': p.descricao || '', 'Crítico': p.critico ? 'Sim' : 'Não',
      'Prazo': dataHora(p.prazo), 'Status': STATUS_PEND[p.status],
      'Vencida': ['aberta', 'em_andamento', 'reaberta'].includes(p.status) && new Date(p.prazo) < new Date() ? 'Sim' : 'Não',
      'O que foi feito': p.resolucao_texto || '', 'Resolvida em': dataHora(p.resolvida_em), 'Confirmada em': dataHora(p.confirmada_em),
    })),
  };
}

const nomeArquivo = (ext) => `checklist-pannemix_${dados.filtro.ini}_a_${dados.filtro.fim}.${ext}`;

async function exportarExcel() {
  await carregarScript('vendor/xlsx.full.min.js');
  const L = linhas();
  const wb = window.XLSX.utils.book_new();
  const aba = (rows, nome) => {
    const ws = window.XLSX.utils.json_to_sheet(rows.length ? rows : [{ Aviso: 'Sem dados no período' }]);
    const cols = Object.keys(rows[0] || { Aviso: '' });
    ws['!cols'] = cols.map((c) => ({ wch: Math.min(60, Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)) + 2) }));
    window.XLSX.utils.book_append_sheet(wb, ws, nome);
  };
  aba(L.checklists, 'Checklists');
  aba(L.respostas, 'Respostas');
  if (L.aspectos.length) aba(L.aspectos, 'Notas por aspecto');
  aba(L.pendencias, 'Pendências');
  window.XLSX.writeFile(wb, nomeArquivo('xlsx'));
}

async function exportarPDF() {
  await carregarScript('vendor/jspdf.umd.min.js');
  await carregarScript('vendor/jspdf.plugin.autotable.min.js');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const L = linhas();
  const azul = [21, 21, 21];
  const f2 = dados.filtro;

  doc.setFillColor(...azul); doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255); doc.setFontSize(16); doc.text('Pannemix: Checklist dos Gestores', 12, 13);
  doc.setFontSize(10); doc.text(`Período: ${dataBR(f2.ini)} a ${dataBR(f2.fim)}   Setor: ${f2.setor ? setorNome(f2.setor) : 'Todos'}   Gerado em ${dataHora(new Date())}`, 12, 19);
  doc.setTextColor(20);

  const tabela = (titulo, rows, colunas, y) => {
    doc.setFontSize(12); doc.text(titulo, 12, y);
    doc.autoTable({
      startY: y + 2, head: [colunas], body: rows.map((r) => colunas.map((c) => r[c] ?? '')),
      styles: { fontSize: 8, cellPadding: 1.6 }, headStyles: { fillColor: azul }, margin: { left: 12, right: 12 },
      didParseCell: (d) => {
        if (d.section === 'body' && d.column.raw === 'Semáforo') {
          const cor = { Bom: [21, 127, 59], Atenção: [183, 122, 0], Ruim: [198, 40, 40] }[d.cell.raw];
          if (cor) { d.cell.styles.textColor = cor; d.cell.styles.fontStyle = 'bold'; }
        }
      },
    });
    return doc.lastAutoTable.finalY + 10;
  };

  let y = tabela('Checklists enviados', L.checklists, ['Dia', 'Setor', 'Checklist', 'Gestor', 'No horário', 'Nota', 'Semáforo', 'Está OK', 'Com problema', 'Não usamos'], 32);
  const probs = L.respostas.filter((r) => r.Resposta === 'Tem problema');
  if (L.aspectos.length) { if (y > 170) { doc.addPage(); y = 16; } y = tabela('Notas por aspecto', L.aspectos, ['Dia', 'Área', 'Aspecto', 'Nota', 'Semáforo', 'Não conformes'], y); }
  if (y > 170) { doc.addPage(); y = 16; }
  y = tabela('Problemas encontrados', probs, ['Dia', 'Setor', 'Pergunta', 'Crítico', 'Valor', 'O que aconteceu', 'Resolvido na hora'], y);
  if (y > 170) { doc.addPage(); y = 16; }
  tabela('Pendências', L.pendencias, ['Aberta em', 'Setor que abriu', 'Setor responsável', 'Pendência', 'Prazo', 'Status', 'Vencida', 'O que foi feito'], y);

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text(`Página ${i} de ${n}`, 285, 205, { align: 'right' }); }
  doc.save(nomeArquivo('pdf'));
}
