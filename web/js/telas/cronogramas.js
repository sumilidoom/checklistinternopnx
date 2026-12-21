// CRONOGRAMAS: limpeza programada + manutenção preventiva
// Tudo editável pela tela (equipamentos, tarefas, frequências). As regras ficam no banco (ck_cr_*).
import { sb, msgErro, urlsAssinadas, urlAssinada, enviarArquivo } from '../supa.js';
import { estado, ehGerencia, setorNome, comMemoria, guardarMemoria } from '../estado.js';
import { tirarFoto, urlBlob } from '../media.js';
import { itensFila } from '../sync.js';
import { ic } from '../icones.js';
import {
  h, limpar, toast, modal, confirmar, verFoto, esqueleto, hojeISO, somarDias, inicioSemana, inicioMes,
  dataBR, dataHora, uuid, NOMES_DIAS,
} from '../ui.js';

// ------------------------------------------------------------------ textos e regras
export const FREQS = [
  ['unica', 'Uma vez (avulsa)'], ['semanal', 'Semanal'], ['quinzenal', 'Quinzenal'], ['mensal', 'Mensal'],
  ['bimestral', 'Bimestral'], ['trimestral', 'Trimestral'], ['semestral', 'Semestral'], ['anual', 'Anual'],
  ['dias', 'A cada N dias'], ['semanas', 'A cada N semanas'], ['meses', 'A cada N meses'],
];
const FREQ_SEMANAL = ['semanal', 'quinzenal', 'semanas'];
const FREQ_MENSAL = ['mensal', 'bimestral', 'trimestral', 'semestral', 'anual', 'meses'];
export const TIPO = { limpeza: 'Limpeza programada', preventiva: 'Manutenção preventiva' };
export const STATUS_OC = {
  prevista: ['neutra', 'Prevista', 'pendente'],
  feita: ['feito', 'Feita no prazo', 'feito'],
  feita_atraso: ['fila', 'Feita com atraso', 'fila'],
  atrasada: ['atrasado', 'Atrasada', 'atrasado'],
  nao_feita: ['nf', 'Não feita', 'nf'],
  pausada: ['neutra', 'Pausada', ''],
};
const NOMES_DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function freqTexto(t) {
  const n = t.intervalo || 1;
  let s = {
    unica: 'Uma vez', semanal: 'Semanal', quinzenal: 'Quinzenal', mensal: 'Mensal', bimestral: 'Bimestral',
    trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual',
    dias: `A cada ${n} dia${n > 1 ? 's' : ''}`, semanas: `A cada ${n} semana${n > 1 ? 's' : ''}`, meses: `A cada ${n} mes${n > 1 ? 'es' : ''}`,
  }[t.frequencia] || t.frequencia;
  if (t.dia_preferido !== null && t.dia_preferido !== undefined && t.dia_preferido !== '') {
    if (FREQ_SEMANAL.includes(t.frequencia)) s += `, ${NOMES_DIAS_LONGOS[t.dia_preferido]}`;
    if (FREQ_MENSAL.includes(t.frequencia)) s += `, dia ${t.dia_preferido}`;
  }
  return s;
}

let config = { gestorPodeEditar: true, motivos: ['Máquina em produção', 'Falta de peça', 'Falta de produto', 'Falta de equipe', 'Outro'] };
async function carregarConfig() {
  if (!navigator.onLine) return;
  const { data } = await sb.from('ck_config').select('chave, valor').like('chave', 'cr_%');
  (data || []).forEach((c) => {
    if (c.chave === 'cr_gestor_pode_editar') config.gestorPodeEditar = c.valor === 'true';
    if (c.chave === 'cr_motivos_reprogramacao') { try { config.motivos = JSON.parse(c.valor); } catch { /* mantém */ } }
  });
}
const meuCodigo = () => estado.setores.find((s) => s.id === estado.perfil?.setor_id)?.codigo;
export const podeEditar = (setorExecutor) => ehGerencia()
  || (config.gestorPodeEditar && ['limpeza', 'manutencao'].includes(meuCodigo()) && (!setorExecutor || setorExecutor === estado.perfil.setor_id));
const podeExecutar = (t) => ehGerencia() || estado.perfil?.setor_id === t.setor_executor_id;
const ehQualidade = () => ehGerencia() || meuCodigo() === 'qualidade';
const setoresExecutores = () => estado.setores.filter((s) => s.ativo && ['limpeza', 'manutencao'].includes(s.codigo));
const etiquetaStatus = (o) => {
  const [cls, txt] = STATUS_OC[o.status] || ['neutra', o.status];
  return h('span', { class: `etiqueta ${cls}` }, txt);
};

async function rpc(nome, args) {
  const { data, error } = await sb.rpc(nome, args);
  if (error) throw error;
  return data;
}

// ------------------------------------------------------------------ roteamento interno
let prefill = null;          // dados para abrir o editor (equipamento, "a partir de")
const estadoAgenda = { vista: 'hoje', setor: '', equip: '', mes: null, dia: null };
const estadoPlano = { tipo: '', status: 'ativa', busca: '', setor: '' };
const estadoEquip = { status: 'ativo', busca: '' };

export async function render(main, [a, b]) {
  await carregarConfig().catch(() => {});
  if (a === 'ocorrencia') return telaOcorrencia(main, b);
  if (a === 'equipamento') return telaEquipamento(main, b);
  if (a === 'tarefa') return telaTarefa(main, b);
  const aba = ['agenda', 'plano', 'equipamentos', 'alteracoes'].includes(a) ? a : 'agenda';
  if (aba === 'alteracoes' && !ehGerencia()) { location.hash = '#/cronogramas'; return; }
  if (aba === 'agenda' && b) estadoAgenda.vista = b;

  const kpis = h('div');
  const corpo = h('div');
  limpar(main,
    h('div', { class: 'pg-head' },
      h('div', null, h('h1', null, 'Cronogramas'), h('p', null, 'Limpeza programada e manutenção preventiva')),
      aba === 'plano' && podeEditar() ? h('button', { class: 'btn', onclick: () => { prefill = null; location.hash = '#/cronogramas/tarefa/nova'; } }, ic('mais', 18), 'Nova tarefa') : null,
      aba === 'equipamentos' && podeEditar() ? h('button', { class: 'btn', onclick: () => formEquipamento(null, () => render(main, [aba])) }, ic('mais', 18), 'Novo equipamento') : null),
    kpis,
    h('div', { class: 'abas', role: 'tablist' },
      [['agenda', 'Agenda'], ['plano', 'Plano'], ['equipamentos', 'Equipamentos e áreas'], ...(ehGerencia() ? [['alteracoes', 'Alterações']] : [])]
        .map(([id, nome]) => h('button', { role: 'tab', 'aria-selected': aba === id ? 'true' : 'false', onclick: () => { location.hash = `#/cronogramas/${id}`; } }, nome))),
    corpo);

  desenharKpis(kpis);
  if (aba === 'agenda') return agenda(corpo);
  if (aba === 'plano') return plano(corpo);
  if (aba === 'equipamentos') return equipamentos(corpo);
  return alteracoes(corpo);
}

async function desenharKpis(el) {
  const hoje = hojeISO();
  try {
    await comMemoria('cr_resumo', () => rpc('ck_cr_resumo', { p_ini: inicioMes(hoje), p_fim: hoje }), (r) => {
      const tipo = (t) => r.tipos.find((x) => x.tipo === t) || {};
      const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
      limpar(el, h('div', { class: 'kpis' },
        h('div', null, h('span', null, 'Para hoje'), h('b', null, r.hoje)),
        h('div', { class: r.atrasadas ? 'ruim' : '' }, h('span', null, 'Atrasadas'), h('b', null, r.atrasadas)),
        h('div', null, h('span', null, 'Limpeza no prazo (mês)'), h('b', null, pct(tipo('limpeza').cumprimento))),
        h('div', null, h('span', null, 'Preventiva no prazo (mês)'), h('b', null, pct(tipo('preventiva').cumprimento))),
        h('div', null, h('span', null, 'Reprogramações (mês)'), h('b', null, r.reprogramacoes)),
        h('div', null, h('span', null, 'Aguardando Qualidade'), h('b', null, r.aguardando_verificacao))));
    });
  } catch { limpar(el); }
}

// =================================================================== AGENDA
// datas já registradas neste celular e esperando internet (não podem ser registradas de novo)
let naFila = new Map();
async function atualizarNaFila() {
  naFila = new Map((await itensFila().catch(() => []))
    .filter((f) => f.rpc === 'ck_cr_registrar_execucao' && f.payload?.ocorrencia_id)
    .map((f) => [f.payload.ocorrencia_id, f]));
}

async function agenda(corpo) {
  const hoje = hojeISO();
  await atualizarNaFila();
  estadoAgenda.mes ||= inicioMes(hoje);
  const filtros = h('div', { class: 'filtros' },
    h('div', { class: 'chips' }, [['hoje', 'Hoje'], ['semana', 'Esta semana'], ['mes', 'Mês'], ['atrasadas', 'Atrasadas']].map(([v, n]) =>
      h('button', { class: 'chip', 'aria-pressed': estadoAgenda.vista === v ? 'true' : 'false', onclick: () => { estadoAgenda.vista = v; agenda(corpo); } }, n))),
    h('div', { class: 'chips' }, [['', 'Todos os setores'], ...setoresExecutores().map((s) => [s.id, s.nome])].map(([v, n]) =>
      h('button', { class: 'chip', 'aria-pressed': estadoAgenda.setor === v ? 'true' : 'false', onclick: () => { estadoAgenda.setor = v; agenda(corpo); } }, n))));
  const selEquip = h('select', { 'aria-label': 'Filtrar por equipamento', onchange: () => { estadoAgenda.equip = selEquip.value; agenda(corpo); } },
    h('option', { value: '' }, 'Todos os equipamentos'));
  const area = h('div', null, esqueleto(70, 70, 70));
  limpar(corpo, filtros, h('div', { class: 'linha-filtro' }, selEquip), area);

  listaEquipamentos().then((eqs) => eqs.filter((e) => e.status !== 'arquivado').forEach((e) =>
    selEquip.append(h('option', { value: e.id, selected: estadoAgenda.equip === e.id }, e.nome)))).catch(() => {});

  const v = estadoAgenda.vista;
  let ini, fim;
  if (v === 'semana') { ini = inicioSemana(hoje); fim = somarDias(ini, 6); }
  if (v === 'mes') {
    const m = estadoAgenda.mes;
    ini = inicioSemana(m);
    const ultimo = somarDias(inicioMes(somarDias(m, 32)), -1);
    fim = somarDias(inicioSemana(ultimo), 6);
  }
  const buscar = async () => {
    let q = sb.from('ck_ocorrencias')
      .select('id, data_original, data_prevista, status, verificacao, reprogramacoes, tarefa:ck_tarefas!inner(id, codigo, titulo, tipo, setor_executor_id, equipamento_id, para_maquina, terceirizada, exige_verificacao, tempo_estimado_min, status, passos, produtos_epi, foto_referencia_url, equipamento:ck_equipamentos!inner(id, nome, status))')
      .neq('tarefa.status', 'arquivada').order('data_prevista').limit(1500);
    if (v === 'hoje') q = q.or(`data_prevista.eq.${hoje},status.eq.atrasada`);
    else if (v === 'atrasadas') q = q.eq('status', 'atrasada');
    else q = q.gte('data_prevista', ini).lte('data_prevista', fim);
    if (estadoAgenda.setor) q = q.eq('tarefa.setor_executor_id', estadoAgenda.setor);
    if (estadoAgenda.equip) q = q.eq('tarefa.equipamento_id', estadoAgenda.equip);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  };
  try {
    const chave = `cr_agenda:${v}:${estadoAgenda.setor}:${estadoAgenda.equip}:${v === 'mes' ? estadoAgenda.mes : ''}`;
    const r = await comMemoria(chave, buscar, (lista) => desenharAgenda(area, lista, v, hoje));
    if (!r) limpar(area, h('div', { class: 'vazio' }, 'A agenda precisa de internet na primeira vez.'));
  } catch (e) {
    limpar(area, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

function itemOcorrencia(o) {
  const t = o.tarefa;
  const fila = naFila.get(o.id);
  const aberta = ['prevista', 'atrasada'].includes(o.status);
  // sem internet o detalhe não abre: vai direto para o registro (se ainda puder registrar)
  const href = fila ? null : navigator.onLine ? `#/cronogramas/ocorrencia/${o.id}` : aberta && podeExecutar(t) ? `#/executar/${o.id}` : null;
  // a agenda já tem tudo que o registro precisa: guarda para abrir sem internet
  if (href && href.startsWith('#/executar/')) guardarMemoria(`cr_oc:${o.id}`, o);
  return h(href ? 'a' : 'div', { class: `item-ck ${fila ? (fila.erro ? 'atrasado' : 'fila') : (STATUS_OC[o.status] || [])[2] || ''}`, href },
    h('div', { class: 'corpo' },
      h('div', { class: 'nome' }, t.titulo),
      h('div', { class: 'detalhe' }, `${t.equipamento.nome}, ${TIPO[t.tipo]}, ${setorNome(t.setor_executor_id)}`),
      h('div', { class: 'chips', style: { marginTop: '6px' } },
        fila ? h('span', { class: `etiqueta ${fila.erro ? 'atrasado' : 'fila'}` }, fila.erro ? 'Registro não aceito' : 'Esperando internet') : etiquetaStatus(o),
        o.data_prevista !== o.data_original ? h('span', { class: 'etiqueta neutra' }, `Reprogramada (era ${dataBR(o.data_original).slice(0, 5)})`) : null,
        t.para_maquina ? h('span', { class: 'etiqueta fila' }, 'Para a máquina') : null,
        o.verificacao === 'pendente' ? h('span', { class: 'etiqueta neutra' }, 'Aguardando Qualidade') : null,
        o.verificacao === 'reprovada' ? h('span', { class: 'etiqueta atrasado' }, 'Reprovada') : null)),
    href ? ic('seta', 18) : null);
}

function porDia(lista) {
  const g = {};
  lista.forEach((o) => { (g[o.data_prevista] ||= []).push(o); });
  return g;
}
const nomeDia = (iso, hoje) => {
  const d = new Date(iso + 'T12:00:00Z');
  const rel = iso === hoje ? 'Hoje, ' : iso === somarDias(hoje, 1) ? 'Amanhã, ' : '';
  const txt = `${rel}${NOMES_DIAS_LONGOS[d.getUTCDay()]} ${dataBR(iso).slice(0, 5)}`;
  return txt.charAt(0).toUpperCase() + txt.slice(1);
};

function desenharAgenda(area, lista, v, hoje) {
  if (v === 'mes') return desenharMes(area, lista, hoje);
  if (!lista.length) {
    return limpar(area, h('div', { class: 'vazio' }, v === 'atrasadas' ? 'Nenhuma tarefa atrasada.' : v === 'hoje' ? 'Nada programado para hoje.' : 'Nada programado nesta semana.'));
  }
  if (v === 'hoje') {
    const atr = lista.filter((o) => o.status === 'atrasada' && o.data_prevista !== hoje);
    const dia = lista.filter((o) => o.data_prevista === hoje);
    return limpar(area,
      atr.length ? [h('div', { class: 'secao-titulo' }, h('h2', null, `Atrasadas (${atr.length})`)), h('div', { class: 'lista' }, atr.map(itemOcorrencia))] : null,
      h('div', { class: 'secao-titulo' }, h('h2', null, `Hoje (${dia.length})`)),
      dia.length ? h('div', { class: 'lista' }, dia.map(itemOcorrencia)) : h('div', { class: 'vazio' }, 'Nada programado para hoje.'));
  }
  if (v === 'atrasadas') return limpar(area, h('div', { class: 'lista' }, lista.map(itemOcorrencia)));
  const g = porDia(lista);
  limpar(area, Object.keys(g).sort().map((d) => [
    h('div', { class: 'secao-titulo' }, h('h2', null, nomeDia(d, hoje)), h('span', { class: 'suave pequeno' }, `${g[d].length} tarefa(s)`)),
    h('div', { class: 'lista' }, g[d].map(itemOcorrencia))]));
}

function desenharMes(area, lista, hoje) {
  const m = estadoAgenda.mes;
  const g = porDia(lista);
  const ini = inicioSemana(m);
  const mesNum = Number(m.slice(5, 7));
  const dias = [];
  for (let i = 0; i < 42; i++) {
    const d = somarDias(ini, i);
    if (i >= 35 && Number(d.slice(5, 7)) !== mesNum) break;
    dias.push(d);
  }
  if (!estadoAgenda.dia || estadoAgenda.dia.slice(0, 7) !== m.slice(0, 7)) estadoAgenda.dia = m.slice(0, 7) === hoje.slice(0, 7) ? hoje : m;
  const listaDia = h('div');
  const desenharDia = () => {
    const doDia = g[estadoAgenda.dia] || [];
    limpar(listaDia,
      h('div', { class: 'secao-titulo' }, h('h2', null, nomeDia(estadoAgenda.dia, hoje)), h('span', { class: 'suave pequeno' }, `${doDia.length} tarefa(s)`)),
      doDia.length ? h('div', { class: 'lista' }, doDia.map(itemOcorrencia)) : h('div', { class: 'vazio' }, 'Nada programado neste dia.'));
    area.querySelectorAll('.dia').forEach((b) => b.classList.toggle('sel', b.dataset.d === estadoAgenda.dia));
  };
  const mudarMes = (n) => {
    const d = new Date(m + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n);
    estadoAgenda.mes = d.toISOString().slice(0, 8) + '01';
    estadoAgenda.dia = null;
    agenda(area.parentElement);
  };
  limpar(area,
    h('div', { class: 'bloco' },
      h('div', { class: 'cal-topo' },
        h('button', { class: 'btn sec peq', 'aria-label': 'Mês anterior', onclick: () => mudarMes(-1) }, ic('voltar', 16)),
        h('h2', { style: { margin: 0 } }, `${NOMES_MESES[mesNum - 1].charAt(0).toUpperCase()}${NOMES_MESES[mesNum - 1].slice(1)} de ${m.slice(0, 4)}`),
        h('button', { class: 'btn sec peq', 'aria-label': 'Próximo mês', onclick: () => mudarMes(1) }, ic('seta', 16))),
      h('div', { class: 'cal' },
        ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((n) => h('div', { class: 'dow' }, n)),
        dias.map((d) => {
          const os = g[d] || [];
          return h('button', {
            class: `dia ${Number(d.slice(5, 7)) !== mesNum ? 'fora' : ''} ${d === hoje ? 'hoje' : ''}`, 'data-d': d,
            onclick: () => { estadoAgenda.dia = d; desenharDia(); },
          },
          h('span', { class: 'n' }, Number(d.slice(8, 10))),
          os.length ? h('span', { class: 'dots' }, os.slice(0, 6).map((o) => h('i', { class: `st-${o.status}` })),
            os.length > 6 ? h('small', null, `+${os.length - 6}`) : null) : null);
        })),
      h('div', { class: 'legenda' },
        [['prevista', 'Prevista'], ['feita', 'No prazo'], ['feita_atraso', 'Com atraso'], ['atrasada', 'Atrasada'], ['nao_feita', 'Não feita']]
          .map(([s, n]) => h('span', null, h('i', { class: `pt st-${s}` }), n)))),
    listaDia);
  desenharDia();
}

// =================================================================== PLANO
async function listaPlano() {
  const { data, error } = await sb.rpc('ck_cr_plano');
  if (error) throw error;
  return data;
}
async function listaEquipamentos() {
  const { data, error } = await sb.rpc('ck_cr_equipamentos');
  if (error) throw error;
  return data;
}

async function plano(corpo) {
  const busca = h('input', { type: 'text', placeholder: 'Buscar tarefa ou equipamento', value: estadoPlano.busca });
  const area = h('div', null, esqueleto(90, 90, 90));
  const barra = h('div', { class: 'filtros' },
    h('div', { class: 'chips' }, [['', 'Todos os tipos'], ['limpeza', 'Limpeza programada'], ['preventiva', 'Manutenção preventiva']].map(([v, n]) =>
      h('button', { class: 'chip', 'aria-pressed': estadoPlano.tipo === v ? 'true' : 'false', onclick: () => { estadoPlano.tipo = v; plano(corpo); } }, n))),
    h('div', { class: 'chips' }, [['ativa', 'Ativas'], ['pausada', 'Pausadas'], ['arquivada', 'Arquivadas'], ['', 'Todas']].map(([v, n]) =>
      h('button', { class: 'chip', 'aria-pressed': estadoPlano.status === v ? 'true' : 'false', onclick: () => { estadoPlano.status = v; plano(corpo); } }, n))));
  limpar(corpo, barra,
    h('div', { class: 'linha-filtro' }, busca,
      h('button', { class: 'btn sec', onclick: () => exportarPlano().catch((e) => toast(msgErro(e))) }, ic('baixar', 18), 'Exportar Excel'),
      ehGerencia() ? h('button', { class: 'btn sec', onclick: () => importarPlano(() => plano(corpo)) }, ic('upload', 18), 'Importar planilha') : null),
    area);

  let dados = [];
  const desenhar = () => {
    const termo = busca.value.trim().toLowerCase();
    estadoPlano.busca = busca.value;
    const lista = dados.filter((t) => (!estadoPlano.tipo || t.tipo === estadoPlano.tipo)
      && (!estadoPlano.status || t.status === estadoPlano.status)
      && (!termo || `${t.titulo} ${t.equip_nome} ${t.codigo}`.toLowerCase().includes(termo)));
    if (!lista.length) return limpar(area, h('div', { class: 'vazio' }, 'Nenhuma tarefa com esses filtros.'));
    const grupos = {};
    lista.forEach((t) => { (grupos[t.equip_nome] ||= []).push(t); });
    limpar(area, Object.entries(grupos).map(([nome, ts]) => h('div', { class: 'bloco' },
      h('h2', null, h('a', { href: `#/cronogramas/equipamento/${ts[0].equipamento_id}` }, nome)),
      ts.map((t) => linhaTarefa(t, () => plano(corpo))))));
  };
  busca.addEventListener('input', desenhar);
  try {
    await comMemoria('cr_plano', listaPlano, (d) => { dados = d; desenhar(); });
  } catch (e) { limpar(area, h('div', { class: 'erro-msg' }, msgErro(e))); }
}

function linhaTarefa(t, recarregar) {
  const edita = podeEditar(t.setor_executor_id) && t.status !== 'arquivada';
  return h('div', { class: `admin-perg ${t.status === 'arquivada' ? 'inativa' : ''}` },
    h('div', { class: 'txt' },
      h('div', null, h('b', null, t.titulo), h('span', { class: 'suave pequeno' }, `  ${t.codigo}`)),
      h('div', { class: 'suave pequeno' }, `${TIPO[t.tipo]}. ${freqTexto(t)}. Executa: ${setorNome(t.setor_executor_id)}.`
        + (t.proxima ? ` Próxima: ${dataBR(t.proxima)}.` : '')),
      h('div', { class: 'chips', style: { marginTop: '4px' } },
        t.status === 'pausada' ? h('span', { class: 'etiqueta neutra' }, t.pausado_ate ? `Pausada até ${dataBR(t.pausado_ate)}` : 'Pausada') : null,
        t.status === 'arquivada' ? h('span', { class: 'etiqueta neutra' }, 'Arquivada') : null,
        t.equip_status === 'pausado' && t.status !== 'arquivada' ? h('span', { class: 'etiqueta neutra' }, 'Equipamento pausado') : null,
        t.atrasadas && t.status === 'ativa' ? h('span', { class: 'etiqueta atrasado' }, `${t.atrasadas} atrasada(s)`) : null,
        t.para_maquina ? h('span', { class: 'etiqueta fila' }, 'Para a máquina') : null,
        t.terceirizada ? h('span', { class: 'etiqueta neutra' }, 'Terceirizada') : null,
        t.exige_verificacao ? h('span', { class: 'etiqueta neutra' }, 'Verificação da Qualidade') : null)),
    h('div', { class: 'acoes-linha' },
      h('button', { class: 'btn sec peq', onclick: () => { prefill = null; location.hash = `#/cronogramas/tarefa/${t.id}`; } }, ic(edita ? 'editar' : 'lista', 15), edita ? 'Editar' : 'Ver'),
      edita && t.status !== 'arquivada' ? h('button', { class: 'btn sec peq', onclick: () => duplicar(t, recarregar) }, ic('copiar', 15), 'Duplicar') : null,
      ehGerencia() ? botoesStatusTarefa(t, recarregar) : null));
}

function botoesStatusTarefa(t, recarregar) {
  const acao = async (nome, args, msg) => {
    try { await rpc(nome, args); toast(msg); recarregar(); } catch (e) { toast(msgErro(e), 5000); }
  };
  if (t.status === 'arquivada') {
    return h('button', { class: 'btn sec peq', onclick: () => acao('ck_cr_status_tarefa', { p_id: t.id, p_acao: 'restaurar' }, 'Tarefa restaurada.') }, ic('play', 15), 'Restaurar');
  }
  return [
    t.status === 'pausada'
      ? h('button', { class: 'btn sec peq', onclick: () => acao('ck_cr_status_tarefa', { p_id: t.id, p_acao: 'reativar' }, 'Tarefa reativada.') }, ic('play', 15), 'Reativar')
      : h('button', { class: 'btn sec peq', onclick: () => pausar('a tarefa', (ate) => acao('ck_cr_status_tarefa', { p_id: t.id, p_acao: 'pausar', p_ate: ate }, 'Tarefa pausada.')) }, ic('pausar', 15), 'Pausar'),
    h('button', {
      class: 'btn perigo peq', onclick: async () => {
        const comHist = Number(t.execucoes) > 0;
        if (!await confirmar(comHist ? 'Arquivar a tarefa?' : 'Excluir a tarefa de vez?',
          comHist ? 'Ela tem histórico: sai do plano e da agenda, mas o histórico e as fotos continuam guardados. Dá para restaurar depois.'
            : 'Ela nunca foi feita, então será apagada de vez.', comHist ? 'Arquivar' : 'Excluir', true)) return;
        acao('ck_cr_excluir_tarefa', { p_id: t.id }, comHist ? 'Tarefa arquivada.' : 'Tarefa excluída.');
      },
    }, ic('lixo', 15), 'Excluir'),
  ];
}

function pausar(oque, aoConfirmar) {
  modal((fechar) => {
    let modo = 'sem';
    const data = h('input', { type: 'date', value: somarDias(hojeISO(), 7), disabled: true });
    const opc = (v, txt) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'pausa', checked: v === 'sem', onchange: () => { modo = v; data.disabled = v !== 'ate'; } }), txt);
    return h('div', null,
      h('h2', null, `Pausar ${oque}`),
      h('p', { class: 'suave' }, 'Enquanto estiver pausado, não gera datas novas e não conta atraso.'),
      opc('sem', 'Sem data para voltar'), opc('ate', 'Pausar até a data:'), data,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', { class: 'btn', onclick: () => { fechar(); aoConfirmar(modo === 'ate' ? data.value : null); } }, 'Pausar')));
  });
}

async function duplicar(t, recarregar) {
  let eqs = [];
  try { eqs = (await listaEquipamentos()).filter((e) => e.status !== 'arquivado' && e.id !== t.equipamento_id); } catch (e) { return toast(msgErro(e)); }
  modal((fechar) => {
    const marcados = new Set();
    const msg = h('div');
    return h('div', null,
      h('h2', null, 'Duplicar tarefa'),
      h('p', { class: 'suave' }, `"${t.titulo}" será copiada para os equipamentos marcados, com o mesmo passo a passo e a mesma frequência.`),
      msg,
      h('div', { class: 'lista-checks' }, eqs.map((e) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', onchange: (ev) => (ev.target.checked ? marcados.add(e.id) : marcados.delete(e.id)) }),
        `${e.nome} `, h('span', { class: 'suave pequeno' }, e.codigo)))),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn', onclick: async () => {
            if (!marcados.size) return limpar(msg, h('div', { class: 'erro-msg' }, 'Marque pelo menos um equipamento.'));
            try {
              const n = await rpc('ck_cr_duplicar_tarefa', { p_id: t.id, p_equipamentos: [...marcados] });
              fechar(); toast(`${n} tarefa(s) criada(s).`); recarregar();
            } catch (e) { limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
          },
        }, 'Duplicar')));
  });
}

// =================================================================== EQUIPAMENTOS
async function equipamentos(corpo) {
  const busca = h('input', { type: 'text', placeholder: 'Buscar equipamento ou área', value: estadoEquip.busca });
  const area = h('div', null, esqueleto(70, 70, 70));
  limpar(corpo,
    h('div', { class: 'chips' }, [['ativo', 'Ativos'], ['pausado', 'Pausados'], ['arquivado', 'Arquivados'], ['', 'Todos']].map(([v, n]) =>
      h('button', { class: 'chip', 'aria-pressed': estadoEquip.status === v ? 'true' : 'false', onclick: () => { estadoEquip.status = v; equipamentos(corpo); } }, n))),
    h('div', { class: 'linha-filtro' }, busca), area);
  let dados = [];
  const desenhar = () => {
    estadoEquip.busca = busca.value;
    const termo = busca.value.trim().toLowerCase();
    const lista = dados.filter((e) => (!estadoEquip.status || e.status === estadoEquip.status) && (!termo || `${e.nome} ${e.codigo} ${e.local || ''}`.toLowerCase().includes(termo)));
    if (!lista.length) return limpar(area, h('div', { class: 'vazio' }, 'Nenhum equipamento com esses filtros.'));
    limpar(area, h('div', { class: 'lista' }, lista.map((e) => h('a', { class: `item-ck ${e.atrasadas ? 'atrasado' : e.status === 'ativo' ? 'feito' : ''}`, href: `#/cronogramas/equipamento/${e.id}` },
      h('div', { class: 'corpo' },
        h('div', { class: 'nome' }, e.nome, h('span', { class: 'suave pequeno' }, `  ${e.codigo}`)),
        h('div', { class: 'detalhe' }, `${e.tipo === 'area' ? 'Área' : 'Máquina'}, fica na ${setorNome(e.setor_id)}${e.local ? `, ${e.local}` : ''}. ${e.tarefas} tarefa(s).`
          + (e.ultima_execucao ? ` Última execução: ${dataHora(e.ultima_execucao)}.` : '')),
        h('div', { class: 'chips', style: { marginTop: '4px' } },
          e.status === 'pausado' ? h('span', { class: 'etiqueta neutra' }, e.pausado_ate ? `Pausado até ${dataBR(e.pausado_ate)}` : 'Pausado') : null,
          e.status === 'arquivado' ? h('span', { class: 'etiqueta neutra' }, 'Arquivado') : null,
          e.atrasadas ? h('span', { class: 'etiqueta atrasado' }, `${e.atrasadas} atrasada(s)`) : null)),
      ic('seta', 18)))));
  };
  busca.addEventListener('input', desenhar);
  try {
    await comMemoria('cr_equip', listaEquipamentos, (d) => { dados = d; desenhar(); });
  } catch (e) { limpar(area, h('div', { class: 'erro-msg' }, msgErro(e))); }
}

function formEquipamento(e, depois) {
  modal((fechar) => {
    const nome = h('input', { type: 'text', value: e?.nome || '', placeholder: 'Ex.: Masseira 2' });
    const tipo = h('select', null, h('option', { value: 'maquina', selected: e?.tipo !== 'area' }, 'Máquina'), h('option', { value: 'area', selected: e?.tipo === 'area' }, 'Área'));
    const setor = h('select', null, estado.setores.filter((s) => s.ativo).map((s) => h('option', { value: s.id, selected: e ? e.setor_id === s.id : s.codigo === 'producao' }, s.nome)));
    const local = h('input', { type: 'text', value: e?.local || '', placeholder: 'Ex.: Linha de pães, ao lado do forno' });
    let foto = null;
    const prev = h('div', { class: 'fotos-mini' });
    if (e?.foto_url) urlAssinada(e.foto_url).then((u) => u && limpar(prev, h('img', { src: u, alt: 'Foto do equipamento' })));
    const msg = h('div');
    return h('div', null,
      h('h2', null, e ? 'Editar equipamento' : 'Novo equipamento ou área'), msg,
      h('label', { class: 'campo' }, h('span', null, 'Nome'), nome),
      h('div', { class: 'linha-campos' }, h('label', { class: 'campo' }, h('span', null, 'Tipo'), tipo), h('label', { class: 'campo' }, h('span', null, 'Setor onde fica'), setor)),
      h('label', { class: 'campo' }, h('span', null, 'Local'), local),
      h('div', { class: 'campo' }, h('span', { class: 'rot' }, 'Foto'),
        h('button', { class: 'btn sec peq', onclick: async () => { foto = await tirarFoto(); if (foto) limpar(prev, h('img', { src: urlBlob(foto), alt: 'Foto' })); } }, ic('camera', 16), 'Escolher foto'), prev),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn', onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              const reg = { id: e?.id, nome: nome.value, tipo: tipo.value, setor_id: setor.value, local: local.value };
              const id = await rpc('ck_cr_salvar_equipamento', { p: reg });
              if (foto) {
                const url = await enviarArquivo(`cron/equip/${id}-${Date.now()}.jpg`, foto);
                await rpc('ck_cr_salvar_equipamento', { p: { ...reg, id, foto_url: url } });
              }
              fechar(); toast('Equipamento salvo.'); depois && depois(id);
            } catch (err) { ev.target.disabled = false; limpar(msg, h('div', { class: 'erro-msg' }, msgErro(err))); }
          },
        }, 'Salvar')));
  });
}

async function telaEquipamento(main, id) {
  limpar(main, esqueleto(18, 40, 160, 240));
  const [lista, { data: tarefas }, { data: execs }] = await Promise.all([
    listaEquipamentos(),
    sb.from('ck_tarefas').select('*').eq('equipamento_id', id).order('titulo'),
    sb.from('ck_exec_cron').select('*, anexos:ck_cr_anexos(tipo, url), ocorrencia:ck_ocorrencias!inner(id, data_original, status, tarefa:ck_tarefas!inner(equipamento_id, tipo))')
      .eq('ocorrencia.tarefa.equipamento_id', id).order('executado_em', { ascending: false }).limit(60),
  ]);
  const e = lista.find((x) => x.id === id);
  if (!e) return limpar(main, h('a', { class: 'voltar-link', href: '#/cronogramas/equipamentos' }, ic('voltar', 16), 'Equipamentos'), h('div', { class: 'vazio' }, 'Equipamento não encontrado.'));
  const caminhos = [e.foto_url, ...(execs || []).flatMap((x) => (x.anexos || []).map((a) => a.url))];
  const urls = await urlsAssinadas(caminhos);
  const recarregar = () => telaEquipamento(main, id);
  const acao = async (nome, args, msg) => { try { const r = await rpc(nome, args); toast(msg || 'Feito.'); return r; } catch (err) { toast(msgErro(err), 5000); return null; } };
  const plano = await listaPlano().catch(() => []);
  const comTotais = (tarefas || []).map((t) => ({ ...t, ...(plano.find((p) => p.id === t.id) || {}) }));

  limpar(main,
    h('a', { class: 'voltar-link', href: '#/cronogramas/equipamentos' }, ic('voltar', 16), 'Equipamentos e áreas'),
    h('div', { class: 'pg-head' },
      h('div', null, h('h1', null, e.nome), h('p', null, `${e.codigo}. ${e.tipo === 'area' ? 'Área' : 'Máquina'} da ${setorNome(e.setor_id)}${e.local ? `, ${e.local}` : ''}.`)),
      h('div', { class: 'acoes-linha' },
        podeEditar() && e.status !== 'arquivado' ? h('button', { class: 'btn sec', onclick: () => formEquipamento(e, recarregar) }, ic('editar', 16), 'Editar') : null,
        ehGerencia() && e.status === 'ativo' ? h('button', { class: 'btn sec', onclick: () => pausar('o equipamento', async (ate) => { await acao('ck_cr_status_equipamento', { p_id: id, p_acao: 'pausar', p_ate: ate }, 'Equipamento pausado.'); recarregar(); }) }, ic('pausar', 16), 'Pausar') : null,
        ehGerencia() && e.status === 'pausado' ? h('button', { class: 'btn sec', onclick: async () => { await acao('ck_cr_status_equipamento', { p_id: id, p_acao: 'reativar' }, 'Equipamento reativado.'); recarregar(); } }, ic('play', 16), 'Reativar') : null,
        ehGerencia() && e.status === 'arquivado' ? h('button', { class: 'btn sec', onclick: async () => { await acao('ck_cr_status_equipamento', { p_id: id, p_acao: 'restaurar' }, 'Equipamento restaurado.'); recarregar(); } }, ic('play', 16), 'Restaurar') : null,
        ehGerencia() && e.status !== 'arquivado' ? h('button', {
          class: 'btn perigo', onclick: async () => {
            const comHist = Number(e.execucoes) > 0;
            if (!await confirmar(comHist ? 'Arquivar o equipamento?' : 'Excluir o equipamento de vez?',
              comHist ? 'Ele tem histórico: some das listas e da agenda, as tarefas futuras são removidas, mas o histórico e as fotos continuam consultáveis. Dá para restaurar.'
                : 'Ele nunca teve tarefa registrada, então será apagado de vez com as tarefas dele.', comHist ? 'Arquivar' : 'Excluir', true)) return;
            const r = await acao('ck_cr_excluir_equipamento', { p_id: id });
            if (r === 'excluido') location.hash = '#/cronogramas/equipamentos'; else recarregar();
          },
        }, ic('lixo', 16), 'Excluir') : null)),
    e.status !== 'ativo' ? h('div', { class: 'aviso' }, e.status === 'arquivado' ? 'Equipamento arquivado: fora das listas e da agenda.' : `Equipamento pausado${e.pausado_ate ? ` até ${dataBR(e.pausado_ate)}` : ''}: não gera datas e não conta atraso.`) : null,
    urls[e.foto_url] ? h('img', { class: 'foto-equip', src: urls[e.foto_url], alt: e.nome, onclick: () => verFoto(urls[e.foto_url]) }) : null,
    h('div', { class: 'bloco' },
      h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h2', { style: { margin: 0 } }, 'Tarefas'),
        podeEditar() && e.status !== 'arquivado' ? h('button', { class: 'btn sec peq', onclick: () => { prefill = { equipamento_id: id }; location.hash = '#/cronogramas/tarefa/nova'; } }, ic('mais', 15), 'Nova tarefa') : null),
      comTotais.length ? comTotais.map((t) => linhaTarefa(t, recarregar)) : h('p', { class: 'suave' }, 'Nenhuma tarefa para este equipamento.')),
    h('div', { class: 'bloco' },
      h('h2', null, 'Histórico'),
      (execs || []).length ? execs.map((x) => h('a', { class: 'hist-exec', href: `#/cronogramas/ocorrencia/${x.ocorrencia.id}` },
        h('div', null,
          h('b', null, x.copia_titulo), h('br'),
          h('span', { class: 'suave pequeno' }, `${dataHora(x.executado_em)}, ${x.executado_por}. ${x.no_prazo ? 'No prazo' : 'Com atraso'}.`),
          x.teve_problema ? h('div', { class: 'erro-leve' }, `Problema: ${x.problema_descricao || 'ver áudio'}`) : null),
        h('div', { class: 'fotos-mini' }, (x.anexos || []).filter((a) => a.tipo !== 'certificado' && urls[a.url]).slice(0, 4)
          .map((a) => h('img', { src: urls[a.url], alt: a.tipo }))))) : h('p', { class: 'suave' }, 'Ainda não há execuções registradas.')));
}

// =================================================================== ALTERAÇÕES
const ROTULOS = {
  titulo: 'Título', passos: 'Passo a passo', produtos_epi: 'Produtos e EPI', frequencia: 'Frequência', intervalo: 'Intervalo',
  data_inicio: 'Início', data_fim: 'Fim', dia_preferido: 'Dia preferido', tolerancia_dias: 'Tolerância', base_calculo: 'Contar a partir de',
  tempo_estimado_min: 'Tempo estimado', setor_executor_id: 'Setor que executa', para_maquina: 'Para a máquina', terceirizada: 'Terceirizada',
  exige_verificacao: 'Verificação da Qualidade', status: 'Situação', pausado_ate: 'Pausado até', equipamento_id: 'Equipamento',
  nome: 'Nome', tipo: 'Tipo', setor_id: 'Setor onde fica', local: 'Local', foto_url: 'Foto', foto_referencia_url: 'Foto do certo',
};
const ACOES = { criou: 'Criou', editou: 'Editou', pausou: 'Pausou', reativou: 'Reativou', arquivou: 'Arquivou', restaurou: 'Restaurou', excluiu: 'Excluiu' };
const valorTxt = (k, v) => {
  if (v === null || v === undefined || v === '') return '(vazio)';
  if (k.endsWith('setor_id') || k === 'setor_executor_id') return setorNome(v);
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (Array.isArray(v)) return v.join('; ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return dataBR(v);
  if (k.endsWith('_url') || k === 'equipamento_id') return 'alterado';
  return String(v);
};

async function alteracoes(corpo) {
  limpar(corpo, esqueleto(60, 60, 60));
  const [{ data, error }, { data: pessoas }] = await Promise.all([
    sb.from('ck_historico').select('*').order('criado_em', { ascending: false }).limit(250),
    sb.from('ck_perfis').select('id, nome'),
  ]);
  if (error) return limpar(corpo, h('div', { class: 'erro-msg' }, msgErro(error)));
  const nome = (id) => (id ? pessoas?.find((p) => p.id === id)?.nome || '—' : 'Sistema');
  const ignorar = ['id', 'codigo', 'criado_em', 'arquivado_em', 'arquivada_com_equip'];
  limpar(corpo, data.length ? h('div', { class: 'bloco tabela-wrap' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Quando'), h('th', null, 'Quem'), h('th', null, 'O quê'), h('th', null, 'Mudanças'))),
    h('tbody', null, data.map((r) => {
      const obj = r.depois || r.antes || {};
      const mudancas = r.acao === 'editou' || r.acao === 'pausou'
        ? Object.keys(r.depois || {}).filter((k) => !ignorar.includes(k) && JSON.stringify(r.antes?.[k]) !== JSON.stringify(r.depois?.[k]))
          .map((k) => h('div', null, h('b', null, `${ROTULOS[k] || k}: `), `${valorTxt(k, r.antes?.[k])} → ${valorTxt(k, r.depois?.[k])}`))
        : null;
      return h('tr', null,
        h('td', null, dataHora(r.criado_em)), h('td', null, nome(r.usuario_id)),
        h('td', null, h('b', null, `${ACOES[r.acao]} `), r.tabela === 'ck_tarefas' ? 'tarefa ' : 'equipamento ',
          h('span', null, `${obj.codigo || ''} ${obj.titulo || obj.nome || ''}`)),
        h('td', { class: 'pequeno' }, mudancas && mudancas.length ? mudancas : '—'));
    })))) : h('div', { class: 'vazio' }, 'Nenhuma alteração registrada.'));
}

// =================================================================== DETALHE DA DATA
async function telaOcorrencia(main, id) {
  await atualizarNaFila();
  if (!navigator.onLine) {
    const f = naFila.get(id);
    return limpar(main, h('a', { class: 'voltar-link', href: '#/cronogramas' }, ic('voltar', 16), 'Agenda'),
      h('div', { class: 'vazio' }, f ? 'Registro guardado neste celular: vai ser enviado quando a internet voltar.'
        : 'Sem internet: o detalhe desta data abre quando o sinal voltar. Para registrar a execução agora, use o botão abaixo.'),
      f ? null : h('a', { class: 'btn', href: `#/executar/${id}` }, ic('ok', 18), 'Registrar execução'));
  }
  limpar(main, esqueleto(18, 40, 200, 200));
  const [{ data: o, error }, { data: reprogs }, { data: execs }] = await Promise.all([
    sb.from('ck_ocorrencias').select('*, tarefa:ck_tarefas(*, equipamento:ck_equipamentos(*))').eq('id', id).maybeSingle(),
    sb.from('ck_reprogramacoes').select('*').eq('ocorrencia_id', id).order('criado_em'),
    sb.from('ck_exec_cron').select('*, anexos:ck_cr_anexos(tipo, url), verificacoes:ck_verificacoes(*), comentarios:ck_comentarios(id, texto, criado_em, usuario_id)')
      .eq('ocorrencia_id', id).order('registrado_em', { ascending: false }),
  ]);
  if (error) throw error;
  if (!o) return limpar(main, h('a', { class: 'voltar-link', href: '#/cronogramas' }, ic('voltar', 16), 'Agenda'), h('div', { class: 'vazio' }, 'Data do cronograma não encontrada.'));
  const t = o.tarefa;
  const { data: pessoas } = await sb.from('ck_perfis').select('id, nome');
  const nome = (uid) => pessoas?.find((p) => p.id === uid)?.nome || '—';
  const caminhos = [t.foto_referencia_url, ...(execs || []).flatMap((x) => [x.problema_audio_url, ...(x.anexos || []).map((a) => a.url), ...(x.verificacoes || []).map((v) => v.foto_url)])];
  const urls = await urlsAssinadas(caminhos);
  const aberta = ['prevista', 'atrasada'].includes(o.status);
  const recarregar = () => telaOcorrencia(main, id);

  const acoes = h('div', { class: 'acoes' });
  if (aberta && naFila.has(o.id)) {
    acoes.append(h('span', { class: 'etiqueta fila' }, 'Registro guardado neste celular, esperando envio'));
  } else if (aberta && podeExecutar(t)) {
    acoes.append(
      h('a', { class: 'btn', href: `#/executar/${o.id}` }, ic('ok', 18), 'Registrar execução'),
      h('button', { class: 'btn sec', onclick: () => reprogramar(o, recarregar) }, ic('cronograma', 18), 'Reprogramar'),
      h('button', { class: 'btn sec', onclick: () => naoFeita(o, recarregar) }, 'Não foi feita'));
  }
  const ultima = (execs || [])[0];
  if (o.verificacao === 'pendente' && ultima && ehQualidade()) {
    acoes.append(
      h('button', { class: 'btn', onclick: () => verificar(ultima, 'aprovada', recarregar) }, ic('ok', 18), 'Aprovar'),
      h('button', { class: 'btn perigo', onclick: () => verificar(ultima, 'reprovada', recarregar) }, ic('problema', 18), 'Reprovar'));
  }

  const anexoEl = (a) => {
    const u = urls[a.url];
    if (!u) return null;
    if (/\.pdf$/i.test(a.url)) return h('a', { class: 'anexo-pdf', href: u, target: '_blank', rel: 'noopener' }, ic('clipe', 16), 'Certificado (PDF)');
    return h('figure', { class: 'mini-fig' }, h('img', { src: u, alt: a.tipo, onclick: () => verFoto(u) }),
      h('figcaption', null, { antes: 'Antes', depois: 'Como ficou', problema: 'Problema', certificado: 'Certificado' }[a.tipo]));
  };

  limpar(main,
    h('a', { class: 'voltar-link', href: '#/cronogramas' }, ic('voltar', 16), 'Agenda'),
    h('div', { class: 'pg-head' },
      h('div', null, h('h1', null, t.titulo),
        h('p', null, h('a', { href: `#/cronogramas/equipamento/${t.equipamento.id}` }, t.equipamento.nome), `, ${TIPO[t.tipo]}. Executa: ${setorNome(t.setor_executor_id)}.`))),
    h('div', { class: 'bloco' },
      h('div', { class: 'chips' },
        etiquetaStatus(o),
        o.verificacao === 'pendente' ? h('span', { class: 'etiqueta neutra' }, 'Aguardando verificação da Qualidade') : null,
        o.verificacao === 'aprovada' ? h('span', { class: 'etiqueta feito' }, 'Aprovada pela Qualidade') : null,
        o.verificacao === 'reprovada' ? h('span', { class: 'etiqueta atrasado' }, 'Reprovada pela Qualidade') : null,
        t.para_maquina ? h('span', { class: 'etiqueta fila' }, 'Para a máquina') : null,
        t.terceirizada ? h('span', { class: 'etiqueta neutra' }, 'Terceirizada: exige certificado') : null),
      h('dl', { class: 'dados' },
        h('dt', null, 'Data prevista'), h('dd', null, dataBR(o.data_prevista), o.data_prevista !== o.data_original ? ` (original: ${dataBR(o.data_original)})` : ''),
        h('dt', null, 'Tolerância'), h('dd', null, t.tolerancia_dias ? `até ${t.tolerancia_dias} dia(s) depois sem contar atraso` : 'no dia'),
        h('dt', null, 'Frequência'), h('dd', null, freqTexto(t)),
        t.tempo_estimado_min ? [h('dt', null, 'Tempo estimado'), h('dd', null, `${t.tempo_estimado_min} min`)] : null,
        o.motivo_nao_feita ? [h('dt', null, 'Motivo de não feita'), h('dd', null, o.motivo_nao_feita)] : null),
      acoes),
    h('div', { class: 'bloco' },
      h('h2', null, 'Passo a passo'),
      (t.passos || []).length ? h('ol', { class: 'passos-lista' }, t.passos.map((p) => h('li', null, p))) : h('p', { class: 'suave' }, 'Sem etapas cadastradas.'),
      t.produtos_epi ? h('p', null, h('b', null, 'Produtos e EPI: '), t.produtos_epi) : null,
      urls[t.foto_referencia_url] ? h('button', { class: 'ver-certo', onclick: () => verFoto(urls[t.foto_referencia_url]) }, ic('imagem', 16), 'Ver como fica o certo') : null),
    (execs || []).map((x) => h('div', { class: 'bloco' },
      h('h2', null, `Execução de ${dataHora(x.executado_em)}`),
      h('dl', { class: 'dados' },
        h('dt', null, 'Quem executou'), h('dd', null, x.executado_por),
        h('dt', null, 'Registrado por'), h('dd', null, `${nome(x.registrado_por)} em ${dataHora(x.registrado_em)}`),
        h('dt', null, 'Prazo'), h('dd', null, x.no_prazo ? 'No prazo' : 'Com atraso')),
      (x.copia_passos || []).length ? h('ul', { class: 'passos-marcados' }, x.copia_passos.map((p, i) =>
        h('li', { class: x.passos_marcados?.[i] ? 'ok' : 'nao' }, ic(x.passos_marcados?.[i] ? 'ok' : 'problema', 15), p))) : null,
      x.observacao ? h('p', null, h('b', null, 'Observação: '), x.observacao) : null,
      x.teve_problema ? h('div', { class: 'aviso ruim' }, h('b', null, 'Problema encontrado: '), x.problema_descricao || '',
        urls[x.problema_audio_url] ? h('audio', { controls: true, src: urls[x.problema_audio_url], style: { display: 'block', marginTop: '6px', maxWidth: '100%' } }) : null) : null,
      h('div', { class: 'fotos-mini' }, (x.anexos || []).map(anexoEl)),
      (x.verificacoes || []).map((v) => h('div', { class: `aviso ${v.resultado === 'reprovada' ? 'ruim' : 'bom'}` },
        h('b', null, v.resultado === 'aprovada' ? 'Aprovada' : 'Reprovada'), ` pela Qualidade (${nome(v.verificado_por)}, ${dataHora(v.verificado_em)})`,
        v.motivo ? `: ${v.motivo}` : '',
        urls[v.foto_url] ? h('img', { class: 'mini-img', src: urls[v.foto_url], alt: 'Foto da verificação', onclick: () => verFoto(urls[v.foto_url]) }) : null)),
      comentariosExec(x, nome, recarregar))),
    (reprogs || []).length ? h('div', { class: 'bloco' },
      h('h2', null, 'Reprogramações'),
      h('ul', { class: 'linha-tempo' }, reprogs.map((r) => h('li', null, `${dataBR(r.data_anterior)} → ${dataBR(r.nova_data)}: ${r.motivo} (${nome(r.usuario_id)}, ${dataHora(r.criado_em)})`)))) : null);
}

function comentariosExec(x, nome, recarregar) {
  const caixa = h('textarea', { placeholder: 'Escreva um comentário' });
  return h('div', { class: 'comentarios' },
    h('h3', null, 'Comentários'),
    h('p', { class: 'suave pequeno' }, 'O registro não pode ser alterado. Use os comentários para observações.'),
    (x.comentarios || []).sort((a, b) => a.criado_em.localeCompare(b.criado_em)).map((c) => h('div', { class: 'comentario' },
      h('div', { class: 'suave pequeno' }, `${nome(c.usuario_id)}, ${dataHora(c.criado_em)}`), c.texto)),
    caixa,
    h('div', { class: 'acoes' }, h('button', {
      class: 'btn sec peq', onclick: async () => {
        if (!caixa.value.trim()) return;
        const { error } = await sb.from('ck_comentarios').insert({ exec_cron_id: x.id, texto: caixa.value.trim(), usuario_id: estado.sessao.user.id });
        if (error) return toast(msgErro(error));
        recarregar();
      },
    }, 'Comentar')));
}

function reprogramar(o, recarregar) {
  const t = o.tarefa;
  modal((fechar) => {
    let modo = 'so';
    const data = h('input', { type: 'date', value: somarDias(o.data_prevista, 1) });
    const motivo = h('select', null, config.motivos.map((m) => h('option', { value: m }, m)));
    const extra = h('input', { type: 'text', placeholder: 'Detalhe o motivo' });
    const blocoSo = h('div', null,
      h('label', { class: 'campo' }, h('span', null, 'Nova data'), data),
      h('label', { class: 'campo' }, h('span', null, 'Motivo'), motivo),
      h('label', { class: 'campo' }, h('span', null, 'Detalhe (obrigatório se for "Outro")'), extra));
    const podePlano = podeEditar(t.setor_executor_id);
    const blocoProx = h('div', { class: 'oculto' }, h('p', { class: 'suave' },
      podePlano ? 'Abre a edição da tarefa começando nesta data. As datas futuras ainda não feitas são recalculadas.'
        : 'Você não tem permissão para mudar o plano. Peça à gerência.'));
    const msg = h('div');
    const opc = (v, txt) => h('label', { class: 'check' }, h('input', {
      type: 'radio', name: 'reprog', checked: v === 'so',
      onchange: () => { modo = v; blocoSo.classList.toggle('oculto', v !== 'so'); blocoProx.classList.toggle('oculto', v === 'so'); },
    }), txt);
    return h('div', null,
      h('h2', null, 'Reprogramar'),
      h('p', { class: 'suave' }, `${t.titulo}, previsto para ${dataBR(o.data_prevista)}.`),
      msg, opc('so', 'Só esta data'), opc('prox', 'Esta e as próximas (muda o plano)'), blocoSo, blocoProx,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn', onclick: async () => {
            if (modo === 'prox') {
              if (!podePlano) return;
              fechar(); prefill = { data_inicio: o.data_prevista }; location.hash = `#/cronogramas/tarefa/${t.id}`; return;
            }
            const m = motivo.value === 'Outro' ? extra.value.trim() : `${motivo.value}${extra.value.trim() ? `: ${extra.value.trim()}` : ''}`;
            if (!m) return limpar(msg, h('div', { class: 'erro-msg' }, 'Detalhe o motivo.'));
            try {
              await rpc('ck_cr_reprogramar', { p_ocorrencia: o.id, p_nova: data.value, p_motivo: m });
              fechar(); toast('Data reprogramada. O indicador continua contando pela data original.'); recarregar();
            } catch (e) { limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
          },
        }, 'Salvar')));
  });
}

function naoFeita(o, recarregar) {
  modal((fechar) => {
    const motivo = h('textarea', { placeholder: 'Por que não foi feita?' });
    const msg = h('div');
    return h('div', null,
      h('h2', null, 'Marcar como não feita'), msg,
      h('label', { class: 'campo' }, h('span', null, 'Motivo (obrigatório)'), motivo),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn perigo', onclick: async () => {
            try { await rpc('ck_cr_nao_feita', { p_ocorrencia: o.id, p_motivo: motivo.value }); fechar(); toast('Registrado como não feita.'); recarregar(); } catch (e) { limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
          },
        }, 'Confirmar')));
  });
}

function verificar(x, resultado, recarregar) {
  if (resultado === 'aprovada') {
    return confirmar('Aprovar a execução?', 'Confirma que a tarefa foi bem feita.', 'Aprovar').then(async (ok) => {
      if (!ok) return;
      try { await rpc('ck_cr_verificar', { p_exec: x.id, p_resultado: 'aprovada', p_motivo: null, p_foto: null }); toast('Aprovada.'); recarregar(); } catch (e) { toast(msgErro(e)); }
    });
  }
  modal((fechar) => {
    let foto = null;
    const motivo = h('textarea', { placeholder: 'O que não ficou bom?' });
    const prev = h('div', { class: 'fotos-mini' });
    const msg = h('div');
    return h('div', null,
      h('h2', null, 'Reprovar a execução'),
      h('p', { class: 'suave' }, 'A tarefa volta para atrasada até ser refeita.'), msg,
      h('label', { class: 'campo' }, h('span', null, 'Motivo'), motivo),
      h('button', { class: 'foto-btn', onclick: async () => { foto = await tirarFoto(); if (foto) limpar(prev, h('img', { src: urlBlob(foto), alt: 'Foto' })); } }, ic('camera', 20), 'Foto do que está errado'),
      prev,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn perigo', onclick: async (ev) => {
            if (!motivo.value.trim() || !foto) return limpar(msg, h('div', { class: 'erro-msg' }, 'Informe o motivo e tire a foto.'));
            ev.target.disabled = true;
            try {
              const url = await enviarArquivo(`cron/verif/${x.id}/${uuid()}.jpg`, foto);
              await rpc('ck_cr_verificar', { p_exec: x.id, p_resultado: 'reprovada', p_motivo: motivo.value, p_foto: url });
              fechar(); toast('Reprovada. O setor foi avisado.'); recarregar();
            } catch (e) { ev.target.disabled = false; limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
          },
        }, 'Reprovar')));
  });
}

// =================================================================== EDITOR DA TAREFA
async function telaTarefa(main, id) {
  limpar(main, esqueleto(18, 40, 300, 300));
  const nova = id === 'nova';
  const [eqs, { data: t0 }] = await Promise.all([
    listaEquipamentos(),
    nova ? Promise.resolve({ data: null }) : sb.from('ck_tarefas').select('*').eq('id', id).maybeSingle(),
  ]);
  if (!nova && !t0) return limpar(main, h('div', { class: 'vazio' }, 'Tarefa não encontrada.'));
  const meuSetorExec = setoresExecutores().find((s) => s.id === estado.perfil.setor_id);
  const t = t0 ? { ...t0 } : {
    tipo: meuCodigo() === 'manutencao' ? 'preventiva' : 'limpeza', titulo: '', passos: [], produtos_epi: '', frequencia: 'mensal', intervalo: 1,
    data_inicio: hojeISO(), data_fim: null, dia_preferido: null, tolerancia_dias: 2, base_calculo: 'prevista', tempo_estimado_min: null,
    setor_executor_id: ehGerencia() ? (setoresExecutores()[0]?.id) : meuSetorExec?.id, para_maquina: false, terceirizada: false, exige_verificacao: false,
  };
  if (prefill) { Object.assign(t, prefill); }
  const vindoDe = prefill?.data_inicio;
  prefill = null;
  if (!t.setor_executor_id && meuSetorExec) t.setor_executor_id = meuSetorExec.id;
  const edita = podeEditar(t0 ? t0.setor_executor_id : null) && (!t0 || t0.status !== 'arquivada');
  const passos = [...(t.passos || [])];
  let fotoRef = null;

  // ---- campos
  const selEquip = h('select', null, h('option', { value: '' }, 'Escolha...'),
    eqs.filter((e) => e.status !== 'arquivado' || e.id === t.equipamento_id).map((e) => h('option', { value: e.id, selected: e.id === t.equipamento_id }, `${e.nome} (${e.codigo})`)));
  const titulo = h('input', { type: 'text', value: t.titulo, placeholder: 'Ex.: Degelo e limpeza completa da esteira' });
  const produtos = h('textarea', { placeholder: 'Produtos, diluição e EPI necessário' }); produtos.value = t.produtos_epi || '';
  const freq = h('select', null, FREQS.map(([v, n]) => h('option', { value: v, selected: t.frequencia === v }, n)));
  const intervalo = h('input', { type: 'number', min: 1, max: 999, value: t.intervalo || 1 });
  const inicio = h('input', { type: 'date', value: t.data_inicio });
  const fim = h('input', { type: 'date', value: t.data_fim || '' });
  const dia = h('select');
  const tol = h('input', { type: 'number', min: 0, max: 90, value: t.tolerancia_dias ?? 0 });
  const tempo = h('input', { type: 'number', min: 0, value: t.tempo_estimado_min ?? '', placeholder: 'minutos' });
  const base = h('select', null,
    h('option', { value: 'prevista', selected: t.base_calculo !== 'ultima_execucao' }, 'Da data prevista (padrão)'),
    h('option', { value: 'ultima_execucao', selected: t.base_calculo === 'ultima_execucao' }, 'Da data da última execução'));
  const ckPara = h('input', { type: 'checkbox', checked: !!t.para_maquina });
  const ckTerc = h('input', { type: 'checkbox', checked: !!t.terceirizada });
  const ckVerif = h('input', { type: 'checkbox', checked: !!t.exige_verificacao });
  let tipo = t.tipo;
  let setorExec = t.setor_executor_id;

  const chipsTipo = h('div', { class: 'chips' });
  const desenharTipo = () => limpar(chipsTipo, Object.entries(TIPO).map(([v, n]) => h('button', {
    class: 'chip', type: 'button', 'aria-pressed': tipo === v ? 'true' : 'false', onclick: () => { tipo = v; desenharTipo(); },
  }, n)));
  desenharTipo();
  const chipsSetor = h('div', { class: 'chips' });
  const desenharSetor = () => limpar(chipsSetor, setoresExecutores().map((s) => h('button', {
    class: 'chip', type: 'button', 'aria-pressed': setorExec === s.id ? 'true' : 'false', disabled: !ehGerencia() && s.id !== estado.perfil.setor_id,
    onclick: () => { setorExec = s.id; desenharSetor(); },
  }, s.nome)));
  desenharSetor();

  const linhaIntervalo = h('label', { class: 'campo' }, h('span', null, 'A cada quantos (N)'), intervalo);
  const linhaDia = h('label', { class: 'campo' }, h('span', null, 'Dia preferido'), dia);
  const ajustarFreq = () => {
    const f = freq.value;
    linhaIntervalo.classList.toggle('oculto', !['dias', 'semanas', 'meses'].includes(f));
    const atual = dia.value || (t.dia_preferido ?? '');
    if (FREQ_SEMANAL.includes(f)) {
      limpar(dia, h('option', { value: '' }, 'Mesmo dia da semana do início'), NOMES_DIAS_LONGOS.map((n, i) => h('option', { value: i, selected: String(atual) === String(i) }, n)));
      linhaDia.classList.remove('oculto');
    } else if (FREQ_MENSAL.includes(f)) {
      limpar(dia, h('option', { value: '' }, 'Mesmo dia do mês do início'), Array.from({ length: 31 }, (_, i) => h('option', { value: i + 1, selected: String(atual) === String(i + 1) }, `Dia ${i + 1}`)));
      linhaDia.classList.remove('oculto');
    } else { limpar(dia, h('option', { value: '' }, '')); linhaDia.classList.add('oculto'); }
  };
  freq.addEventListener('change', () => { dia.value = ''; ajustarFreq(); previa(); });
  ajustarFreq();

  // ---- passo a passo (editar, remover, reordenar arrastando ou com setas)
  const listaPassos = h('div', { class: 'passos-ed' });
  let arrastando = null;
  const desenharPassos = () => limpar(listaPassos,
    passos.length ? passos.map((p, i) => {
      const inp = h('input', { type: 'text', value: p, 'aria-label': `Etapa ${i + 1}`, disabled: !edita });
      inp.addEventListener('input', () => { passos[i] = inp.value; });
      const linha = h('div', { class: 'linha', draggable: edita ? 'true' : 'false' },
        h('span', { class: 'grip', title: 'Arraste para mudar a ordem' }, ic('arrastar', 18)),
        h('span', { class: 'num' }, i + 1), inp,
        edita ? h('div', { class: 'mover' },
          h('button', { type: 'button', 'aria-label': 'Subir', disabled: i === 0, onclick: () => { [passos[i - 1], passos[i]] = [passos[i], passos[i - 1]]; desenharPassos(); } }, '▲'),
          h('button', { type: 'button', 'aria-label': 'Descer', disabled: i === passos.length - 1, onclick: () => { [passos[i + 1], passos[i]] = [passos[i], passos[i + 1]]; desenharPassos(); } }, '▼')) : null,
        edita ? h('button', { type: 'button', class: 'btn-x peq-x', 'aria-label': 'Remover etapa', onclick: () => { passos.splice(i, 1); desenharPassos(); } }, ic('fechar', 14)) : null);
      linha.addEventListener('dragstart', (e) => { arrastando = i; linha.classList.add('arrastando'); e.dataTransfer.effectAllowed = 'move'; });
      linha.addEventListener('dragend', () => linha.classList.remove('arrastando'));
      linha.addEventListener('dragover', (e) => { e.preventDefault(); linha.classList.add('alvo'); });
      linha.addEventListener('dragleave', () => linha.classList.remove('alvo'));
      linha.addEventListener('drop', (e) => {
        e.preventDefault();
        if (arrastando === null || arrastando === i) return;
        const [m] = passos.splice(arrastando, 1); passos.splice(i, 0, m); arrastando = null; desenharPassos();
      });
      return linha;
    }) : h('p', { class: 'suave' }, 'Nenhuma etapa ainda.'),
    edita ? h('button', { type: 'button', class: 'btn sec peq', onclick: () => { passos.push(''); desenharPassos(); listaPassos.querySelector('.linha:last-of-type input')?.focus(); } }, ic('mais', 15), 'Adicionar etapa') : null);
  desenharPassos();

  // ---- foto de referência
  const prevRef = h('div', { class: 'fotos-mini' });
  if (t.foto_referencia_url) urlAssinada(t.foto_referencia_url).then((u) => u && limpar(prevRef, h('img', { src: u, alt: 'Assim fica o certo', onclick: () => verFoto(u) })));

  // ---- prévia das próximas 6 datas
  const caixaPrevia = h('div', { class: 'previa' });
  let timerPrevia;
  const previa = () => {
    clearTimeout(timerPrevia);
    timerPrevia = setTimeout(async () => {
      if (base.value === 'ultima_execucao') return limpar(caixaPrevia, h('p', { class: 'suave' }, 'Contando da última execução: a próxima data sai depois que a anterior for feita.'));
      try {
        const datas = await rpc('ck_cr_previa', { p: { frequencia: freq.value, intervalo: intervalo.value, data_inicio: inicio.value, data_fim: fim.value || null, dia_preferido: dia.value || null } });
        limpar(caixaPrevia, datas.length ? h('ol', null, datas.map((d) => h('li', null, nomeDia(d, hojeISO())))) : h('p', { class: 'suave' }, 'Nenhuma data com essas regras.'));
      } catch (e) { limpar(caixaPrevia, h('p', { class: 'suave' }, msgErro(e))); }
    }, 300);
  };
  [intervalo, inicio, fim, dia, base].forEach((el) => el.addEventListener('change', previa));
  intervalo.addEventListener('input', previa);
  previa();

  const msg = h('div');
  const campo = (rot, el, dica) => h('label', { class: 'campo' }, h('span', null, rot), el, dica ? h('small', { class: 'suave' }, dica) : null);

  const salvar = async (ev) => {
    const reg = {
      id: t0?.id, equipamento_id: selEquip.value, tipo, titulo: titulo.value, passos: passos.map((p) => p.trim()).filter(Boolean),
      produtos_epi: produtos.value, frequencia: freq.value, intervalo: intervalo.value, data_inicio: inicio.value, data_fim: fim.value || null,
      dia_preferido: dia.value === '' ? null : dia.value, tolerancia_dias: tol.value, base_calculo: base.value, tempo_estimado_min: tempo.value || null,
      setor_executor_id: setorExec, para_maquina: ckPara.checked, terceirizada: ckTerc.checked, exige_verificacao: ckVerif.checked,
    };
    if (!reg.equipamento_id) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escolha o equipamento ou área.'));
    if (t0) {
      const mudouCal = ['frequencia', 'intervalo', 'data_inicio', 'data_fim', 'dia_preferido', 'tolerancia_dias', 'base_calculo', 'equipamento_id']
        .some((k) => String(t0[k] ?? '') !== String(reg[k] ?? ''));
      if (mudouCal && !await confirmar('Recalcular as datas?', 'As datas futuras ainda não feitas serão recalculadas. O que já foi feito ou está atrasado continua como está.', 'Salvar')) return;
    }
    ev.target.disabled = true;
    try {
      if (fotoRef) reg.foto_referencia_url = await enviarArquivo(`cron/tarefa/${t0?.id || uuid()}-${Date.now()}.jpg`, fotoRef);
      const novoId = await rpc('ck_cr_salvar_tarefa', { p: reg });
      toast('Tarefa salva.');
      location.hash = `#/cronogramas/equipamento/${reg.equipamento_id}`;
      return novoId;
    } catch (e) { ev.target.disabled = false; limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
  };

  limpar(main,
    h('a', { class: 'voltar-link', href: '#/cronogramas/plano' }, ic('voltar', 16), 'Plano'),
    h('div', { class: 'pg-head' }, h('div', null,
      h('h1', null, nova ? 'Nova tarefa' : edita ? 'Editar tarefa' : 'Tarefa'),
      t0 ? h('p', null, `${t0.codigo}. ${t0.status === 'arquivada' ? 'Arquivada.' : t0.status === 'pausada' ? 'Pausada.' : 'Ativa.'}`) : null)),
    vindoDe ? h('div', { class: 'aviso' }, `Mudando o plano a partir de ${dataBR(vindoDe)}. Ajuste a frequência ou o dia e salve.`) : null,
    !edita ? h('div', { class: 'aviso' }, 'Somente visualização: você não tem permissão para editar esta tarefa.') : null,
    msg,
    h('fieldset', { class: 'bloco', disabled: !edita },
      h('h2', null, 'O que fazer'),
      h('div', { class: 'linha-campos' },
        campo('Equipamento ou área', selEquip),
        h('div', { class: 'campo' }, h('span', { class: 'rot' }, 'Tipo'), chipsTipo)),
      edita ? h('button', { type: 'button', class: 'btn sec peq', style: { marginBottom: '14px' }, onclick: () => formEquipamento(null, async (novoId) => {
        const lista = await listaEquipamentos();
        const e = lista.find((x) => x.id === novoId);
        if (e) { selEquip.append(h('option', { value: e.id }, `${e.nome} (${e.codigo})`)); selEquip.value = e.id; }
      }) }, ic('mais', 15), 'Cadastrar equipamento novo') : null,
      campo('Título', titulo),
      h('div', { class: 'campo' }, h('span', { class: 'rot' }, 'Passo a passo'), listaPassos),
      campo('Produtos, diluição e EPI', produtos),
      h('div', { class: 'campo' }, h('span', { class: 'rot' }, 'Foto "assim fica o certo"'),
        h('button', { type: 'button', class: 'btn sec peq', onclick: async () => { fotoRef = await tirarFoto(); if (fotoRef) limpar(prevRef, h('img', { src: urlBlob(fotoRef), alt: 'Foto' })); } }, ic('camera', 16), 'Escolher foto'),
        prevRef)),
    h('fieldset', { class: 'bloco', disabled: !edita },
      h('h2', null, 'Quando'),
      h('div', { class: 'grade-quando' },
        h('div', null,
          h('div', { class: 'linha-campos' }, campo('Frequência', freq), linhaIntervalo),
          h('div', { class: 'linha-campos' }, campo('Data de início', inicio), campo('Data de fim (opcional)', fim)),
          h('div', { class: 'linha-campos' }, linhaDia, campo('Tolerância (dias)', tol, 'Pode ser feita até N dias depois sem contar atraso.')),
          h('div', { class: 'linha-campos' }, campo('Contar a próxima data a partir', base), campo('Tempo estimado (min)', tempo))),
        h('div', { class: 'caixa-previa' }, h('b', null, 'Próximas 6 datas'), caixaPrevia))),
    h('fieldset', { class: 'bloco', disabled: !edita },
      h('h2', null, 'Quem e como'),
      h('div', { class: 'campo' }, h('span', { class: 'rot' }, 'Setor que executa'), chipsSetor),
      h('label', { class: 'check' }, ckPara, 'Precisa parar a máquina (avisa 2 dias antes)'),
      h('label', { class: 'check' }, ckTerc, 'Feita por empresa terceirizada (exige certificado ou laudo)'),
      h('label', { class: 'check' }, ckVerif, 'Exige verificação da Qualidade')),
    edita ? h('div', { class: 'acoes' },
      h('a', { class: 'btn sec', href: '#/cronogramas/plano' }, 'Cancelar'),
      h('button', { class: 'btn', onclick: salvar }, 'Salvar tarefa')) : null);
}

// =================================================================== EXPORTAR / IMPORTAR
function carregarScript(src) {
  return new Promise((ok, falha) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => falha(new Error('Não foi possível carregar ' + src));
    document.head.append(s);
  });
}
const COLUNAS = ['Código', 'Ação', 'Equipamento/Área', 'Setor onde fica', 'Tipo', 'Tarefa', 'Passo a passo', 'Produtos/EPI', 'Frequência',
  'Intervalo (N)', 'Data de início', 'Data de fim', 'Dia preferido', 'Tolerância (dias)', 'Tempo estimado', 'Setor que executa',
  'Para a máquina?', 'Terceirizada?', 'Verificação Qualidade?'];

async function exportarPlano() {
  await carregarScript('vendor/xlsx.full.min.js');
  const plano = (await listaPlano()).filter((t) => t.status !== 'arquivada');
  const freqNome = Object.fromEntries(FREQS.map(([v, n]) => [v, n]));
  const linhas = plano.map((t) => ({
    'Código': t.codigo, 'Ação': '', 'Equipamento/Área': t.equip_nome, 'Setor onde fica': setorNome(t.equip_setor_id), 'Tipo': TIPO[t.tipo],
    'Tarefa': t.titulo, 'Passo a passo': (t.passos || []).join('; '), 'Produtos/EPI': t.produtos_epi || '', 'Frequência': freqNome[t.frequencia],
    'Intervalo (N)': ['dias', 'semanas', 'meses'].includes(t.frequencia) ? t.intervalo : '', 'Data de início': dataBR(t.data_inicio), 'Data de fim': dataBR(t.data_fim),
    'Dia preferido': t.dia_preferido === null ? '' : FREQ_SEMANAL.includes(t.frequencia) ? NOMES_DIAS[t.dia_preferido] : t.dia_preferido,
    'Tolerância (dias)': t.tolerancia_dias, 'Tempo estimado': t.tempo_estimado_min || '', 'Setor que executa': setorNome(t.setor_executor_id),
    'Para a máquina?': t.para_maquina ? 'Sim' : 'Não', 'Terceirizada?': t.terceirizada ? 'Sim' : 'Não', 'Verificação Qualidade?': t.exige_verificacao ? 'Sim' : 'Não',
  }));
  const ws = window.XLSX.utils.json_to_sheet(linhas, { header: COLUNAS });
  ws['!cols'] = COLUNAS.map((c) => ({ wch: Math.min(60, Math.max(c.length, ...linhas.map((l) => String(l[c] ?? '').length)) + 2) }));
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Plano');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet([
    ['Como usar'], ['Linha sem Código: cria tarefa nova.'], ['Linha com Código: atualiza a tarefa.'], ['Ação = ARQUIVAR: arquiva a tarefa do Código.'],
    ['Passo a passo: separe as etapas com ponto e vírgula (;).'], ['Frequência: ' + FREQS.map(([, n]) => n).join(', ') + '.'],
    ['Tipo: Limpeza programada ou Manutenção preventiva.'], ['Sim/Não nas três últimas colunas.']]), 'Instruções');
  window.XLSX.writeFile(wb, `cronograma-pannemix_${hojeISO()}.xlsx`);
}

const normal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const MAPA_COL = {
  'codigo': 'codigo', 'acao': 'acao', 'equipamento area': 'equipamento', 'equipamento': 'equipamento', 'setor onde fica': 'setor_local',
  'tipo': 'tipo', 'tarefa': 'titulo', 'passo a passo': 'passos', 'produtos epi': 'produtos_epi', 'frequencia': 'frequencia',
  'intervalo n': 'intervalo', 'intervalo': 'intervalo', 'data de inicio': 'data_inicio', 'data de fim': 'data_fim', 'dia preferido': 'dia_preferido',
  'tolerancia dias': 'tolerancia_dias', 'tolerancia': 'tolerancia_dias', 'tempo estimado': 'tempo_estimado_min', 'setor que executa': 'setor_executor',
  'para a maquina': 'para_maquina', 'terceirizada': 'terceirizada', 'verificacao qualidade': 'exige_verificacao',
};
function lerFrequencia(v) {
  const n = normal(v);
  if (!n) return '';
  const direto = { 'uma vez': 'unica', 'uma vez avulsa': 'unica', 'unica': 'unica', 'avulsa': 'unica', semanal: 'semanal', quinzenal: 'quinzenal', mensal: 'mensal', bimestral: 'bimestral', trimestral: 'trimestral', semestral: 'semestral', anual: 'anual' }[n];
  if (direto) return direto;
  if (n.includes('dia')) return 'dias';
  if (n.includes('semana')) return 'semanas';
  if (n.includes('mes')) return 'meses';
  return n;
}
function lerData(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (v instanceof Date && !Number.isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : 'invalida';
}
const lerBool = (v) => ['sim', 's', 'x', 'true', '1', 'yes'].includes(normal(v));
const setorPorNome = (v) => estado.setores.find((s) => normal(s.nome) === normal(v) || normal(s.codigo) === normal(v))?.id || null;
function lerDia(v, freq) {
  if (v === '' || v === null || v === undefined) return null;
  const n = normal(v);
  if (FREQ_SEMANAL.includes(freq)) {
    const i = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'].findIndex((d) => n.startsWith(d));
    if (i >= 0) return i;
  }
  return Number.isFinite(Number(v)) ? Number(v) : null;
}

function importarPlano(depois) {
  const input = h('input', { type: 'file', accept: '.xlsx,.xls,.csv', style: { display: 'none' } });
  input.addEventListener('change', async () => {
    const arq = input.files?.[0];
    input.remove();
    if (!arq) return;
    try {
      await carregarScript('vendor/xlsx.full.min.js');
      const wb = window.XLSX.read(await arq.arrayBuffer(), { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const brutas = window.XLSX.utils.sheet_to_json(ws, { defval: '' });
      const linhas = brutas.map((b, i) => {
        const r = {};
        Object.entries(b).forEach(([k, v]) => { const campo = MAPA_COL[normal(k)]; if (campo) r[campo] = v; });
        const freq = lerFrequencia(r.frequencia);
        const tipoN = normal(r.tipo);
        return {
          linha: i + 2, codigo: String(r.codigo || '').trim(), acao: String(r.acao || '').trim().toUpperCase(),
          equipamento: String(r.equipamento || '').trim(), setor_local_id: setorPorNome(r.setor_local),
          tipo: tipoN.includes('limp') ? 'limpeza' : (tipoN.includes('prev') || tipoN.includes('manut')) ? 'preventiva' : tipoN,
          titulo: String(r.titulo || '').trim(), passos: String(r.passos || '').split(';').map((p) => p.trim()).filter(Boolean),
          produtos_epi: String(r.produtos_epi || ''), frequencia: freq, intervalo: Number(r.intervalo) || 1,
          data_inicio: lerData(r.data_inicio), data_fim: lerData(r.data_fim), dia_preferido: lerDia(r.dia_preferido, freq),
          tolerancia_dias: Number(r.tolerancia_dias) || 0, tempo_estimado_min: Number(r.tempo_estimado_min) || null,
          setor_executor_id: setorPorNome(r.setor_executor), para_maquina: lerBool(r.para_maquina), terceirizada: lerBool(r.terceirizada),
          exige_verificacao: lerBool(r.exige_verificacao),
        };
      }).filter((l) => l.codigo || l.titulo || l.equipamento);
      if (!linhas.length) return toast('A planilha está vazia ou sem as colunas esperadas.', 5000);
      const datasRuins = linhas.filter((l) => l.data_inicio === 'invalida' || l.data_fim === 'invalida');
      datasRuins.forEach((l) => { l.data_inicio = l.data_inicio === 'invalida' ? '' : l.data_inicio; l.data_fim = l.data_fim === 'invalida' ? null : l.data_fim; });
      const conf = await rpc('ck_cr_importar', { p_linhas: linhas, p_aplicar: false });
      conferenciaImportacao(conf, linhas, datasRuins, depois);
    } catch (e) { toast(msgErro(e), 6000); }
  });
  document.body.append(input);
  input.click();
}

function conferenciaImportacao(conf, linhas, datasRuins, depois) {
  modal((fechar) => {
    const erros = [...conf.erros, ...datasRuins.map((l) => ({ linha: l.linha, erro: 'Data em formato que não deu para ler (use dd/mm/aaaa).' }))];
    const validas = linhas.filter((l) => !erros.some((e) => String(e.linha) === String(l.linha)));
    const msg = h('div');
    return h('div', null,
      h('h2', null, 'Conferir importação'),
      h('div', { class: 'kpis' },
        h('div', null, h('span', null, 'Criar'), h('b', null, conf.criar)),
        h('div', null, h('span', null, 'Atualizar'), h('b', null, conf.atualizar)),
        h('div', null, h('span', null, 'Arquivar'), h('b', null, conf.arquivar)),
        h('div', { class: erros.length ? 'ruim' : '' }, h('span', null, 'Com erro'), h('b', null, erros.length))),
      conf.equipamentos_novos ? h('p', { class: 'suave' }, `${conf.equipamentos_novos} equipamento(s) novo(s) será(ão) cadastrado(s).`) : null,
      erros.length ? h('div', { class: 'tabela-wrap', style: { maxHeight: '240px', overflow: 'auto' } }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Linha'), h('th', null, 'Erro'))),
        h('tbody', null, erros.map((e) => h('tr', null, h('td', null, e.linha), h('td', null, e.erro)))))) : null,
      erros.length ? h('p', { class: 'suave pequeno' }, 'As linhas com erro serão ignoradas. Corrija na planilha e importe de novo se quiser.') : null,
      msg,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', {
          class: 'btn', disabled: !validas.length, onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              const r = await rpc('ck_cr_importar', { p_linhas: validas, p_aplicar: true });
              fechar(); toast(`Importado: ${r.criar} criada(s), ${r.atualizar} atualizada(s), ${r.arquivar} arquivada(s).`, 5000); depois();
            } catch (e) { ev.target.disabled = false; limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e))); }
          },
        }, 'Confirmar importação')));
  });
}
