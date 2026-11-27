// Estado do app: perfil do usuário, setores, checklists e perguntas.
// Tudo fica guardado no aparelho para abrir e preencher sem internet.
import { sb } from './supa.js';
import { kv } from './idb.js';

export const estado = {
  sessao: null,
  perfil: null,
  setores: [],
  checklists: [],   // cada um com .perguntas (só ativas, em ordem)
  online: navigator.onLine,
};

export const ehGerencia = () => estado.perfil?.perfil === 'gerencia';
export const setorNome = (id) => estado.setores.find((s) => s.id === id)?.nome || '—';
export const checklist = (id) => estado.checklists.find((c) => c.id === id);

export async function carregarBase({ forcar = false } = {}) {
  const guardado = await kv.get('base');
  const uid = estado.sessao?.user?.id;
  if (guardado && guardado.uid === uid) Object.assign(estado, guardado.dados);

  if (!navigator.onLine && guardado) return;
  if (!forcar && guardado && guardado.uid === uid && Date.now() - guardado.em < 60_000) return;

  try {
    const [perfil, setores, cks] = await Promise.all([
      sb.from('ck_perfis').select('*').eq('id', uid).maybeSingle(),
      sb.from('ck_setores').select('*').order('nome'),
      sb.from('ck_checklists').select('*, perguntas:ck_perguntas(*)').eq('ativo', true).order('ordem'),
    ]);
    if (perfil.error) throw perfil.error;
    const dados = {
      perfil: perfil.data,
      setores: setores.data || [],
      checklists: (cks.data || []).map((c) => ({
        ...c,
        perguntas: (c.perguntas || []).filter((p) => p.ativo).sort((a, b) => a.ordem - b.ordem),
      })),
    };
    Object.assign(estado, dados);
    await kv.set('base', { uid, em: Date.now(), dados });
  } catch (e) {
    if (!guardado) throw e;
  }
}
