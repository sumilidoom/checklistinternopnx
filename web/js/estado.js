// Estado do app: perfil do usuário, setores, checklists e perguntas.
// Fica guardado no aparelho: o app abre na hora com a cópia local e atualiza
// em segundo plano (e funciona sem internet).
import { sb } from './supa.js';
import { kv } from './idb.js';

export const estado = {
  sessao: null,
  perfil: null,
  setores: [],
  areas: [],        // Pão, Salgado... (inspeção da Qualidade)
  aspectos: [],     // módulos: Higienização, BPF e pessoas, Pragas, Recebimento/estoque, Cadeia fria
  checklists: [],   // cada um com .perguntas (só ativas, em ordem)
  online: navigator.onLine,
  baseEm: 0,
};

export const ehGerencia = () => estado.perfil?.perfil === 'gerencia';
export const setorNome = (id) => estado.setores.find((s) => s.id === id)?.nome || '—';
export const checklist = (id) => estado.checklists.find((c) => c.id === id);
export const areaNome = (id) => estado.areas.find((a) => a.id === id)?.nome || '—';
export const aspectoPorId = (id) => estado.aspectos.find((a) => a.id === id);
export const aspectoNome = (id) => aspectoPorId(id)?.nome || '—';

const VALIDADE = 60_000; // depois de 1 min, atualiza em segundo plano
let buscando = null;

// carregarBase()               -> usa a cópia local na hora; atualiza em segundo plano se estiver velha
// carregarBase({forcar:true})  -> espera os dados novos do servidor (usado depois de editar no Admin)
// Retorna true quando já havia dados para mostrar.
export async function carregarBase({ forcar = false } = {}) {
  const uid = estado.sessao?.user?.id;
  if (!uid) return false;
  if (estado.perfil?.id !== uid) {
    const g = await kv.get('base');
    if (g && g.uid === uid) { Object.assign(estado, g.dados); estado.baseEm = g.em; }
  }
  const temDados = estado.perfil?.id === uid;
  if (!navigator.onLine) return temDados;
  if (forcar || !temDados) { await buscarBase(uid); return temDados; }
  if (Date.now() - estado.baseEm > VALIDADE) buscarBase(uid).catch(() => {});
  return true;
}

function buscarBase(uid) {
  if (buscando) return buscando;
  buscando = (async () => {
    const [perfil, setores, cks, areas, aspectos] = await Promise.all([
      sb.from('ck_perfis').select('*').eq('id', uid).maybeSingle(),
      sb.from('ck_setores').select('*').order('nome'),
      sb.from('ck_checklists').select('*, perguntas:ck_perguntas(*)').eq('ativo', true).order('ordem'),
      sb.from('ck_areas').select('*').order('ordem'),
      sb.from('ck_aspectos').select('*').order('ordem'),
    ]);
    if (perfil.error) throw perfil.error;
    if (setores.error) throw setores.error;
    if (cks.error) throw cks.error;
    // áreas e aspectos só existem depois da migração 014: sem ela o app continua funcionando
    const dados = {
      perfil: perfil.data,
      setores: setores.data || [],
      areas: areas.error ? [] : (areas.data || []),
      aspectos: aspectos.error ? [] : (aspectos.data || []),
      checklists: (cks.data || []).map((c) => ({
        ...c,
        perguntas: (c.perguntas || []).filter((p) => p.ativo).sort((a, b) => a.ordem - b.ordem),
      })),
    };
    Object.assign(estado, dados);
    estado.baseEm = Date.now();
    await kv.set('base', { uid, em: estado.baseEm, dados });
    window.dispatchEvent(new Event('ck-base-atualizada'));
  })().finally(() => { buscando = null; });
  return buscando;
}

// Memória das telas: mostra na hora o último resultado e atualiza por trás.
// desenhar(dados, daMemoria, em) — em: quando os dados guardados foram buscados (ms)
const memoria = new Map();
const tempos = new Map();
export async function comMemoria(chaveBase, buscar, desenhar) {
  const chave = (estado.sessao?.user?.id || '') + ':' + chaveBase;
  const antes = memoria.get(chave) ?? await kv.get('m:' + chave);
  const emAntes = tempos.get(chave) ?? await kv.get('mt:' + chave);
  if (antes !== undefined && antes !== null) desenhar(antes, true, emAntes || null);
  if (!navigator.onLine) return antes;
  try {
    const novo = await buscar();
    const mudou = JSON.stringify(novo) !== JSON.stringify(antes);
    const agora = Date.now();
    memoria.set(chave, novo); tempos.set(chave, agora);
    kv.set('m:' + chave, novo).catch(() => {});
    kv.set('mt:' + chave, agora).catch(() => {});
    if (mudou || antes === undefined || antes === null) desenhar(novo, false, agora);
    return novo;
  } catch (e) {
    if (antes === undefined || antes === null) throw e;
    return antes;
  }
}
// quando os dados guardados desta tela foram buscados (para o aviso "sem internet")
// guarda um dado já carregado (ex.: da agenda) para a tela seguinte abrir sem internet; não sobrescreve
export function guardarMemoria(chaveBase, valor) {
  const chave = (estado.sessao?.user?.id || '') + ':' + chaveBase;
  if (memoria.has(chave)) return;
  memoria.set(chave, valor);
  kv.get('m:' + chave).then((v) => { if (v === undefined || v === null) kv.set('m:' + chave, valor); }).catch(() => {});
}
export async function memoriaEm(chaveBase) {
  const chave = (estado.sessao?.user?.id || '') + ':' + chaveBase;
  return tempos.get(chave) ?? await kv.get('mt:' + chave) ?? null;
}
