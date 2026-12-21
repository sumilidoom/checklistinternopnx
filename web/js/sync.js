// Fila de envio: o checklist é salvo no aparelho e enviado quando houver internet.
// O id da execução é gerado no celular, então reenviar nunca duplica.
// Cada item guarda o usuário que preencheu: se outra pessoa entra no mesmo celular, o item continua
// guardado, mas só é enviado (e só aparece) quando o dono entrar de novo.
import { sb, enviarArquivo } from './supa.js';
import { fila } from './idb.js';
import { extensao } from './media.js';
import { estado } from './estado.js';
import { ehErroDeRede } from './validar.js';

let rodando = false;
const ouvintes = new Set();
export const aoMudarFila = (fn) => { ouvintes.add(fn); return () => ouvintes.delete(fn); };

const meuId = () => estado.sessao?.user?.id || null;
// itens sem usuario_id são de versões antigas do app: seguem como antes
const doUsuario = (item) => !item.usuario_id || item.usuario_id === meuId();

async function avisar() {
  const itens = await itensFila();
  ouvintes.forEach((fn) => fn(itens));
}
// só os itens do usuário que está logado
export const itensFila = async () => (await fila.todos()).filter(doUsuario);
// itens de outras pessoas guardados neste celular (aviso ao sair/entrar)
export const itensDeOutros = async () => (await fila.todos()).filter((i) => !doUsuario(i));

export async function enfileirar(item) {
  await fila.put({ ...item, usuario_id: meuId(), enfileirado_em: new Date().toISOString(), tentativas: 0, erro: null });
  await avisar();
}

// sem internet, servidor fora ou tempo-limite: tenta de novo depois (não é erro de regra)
const erroDeRede = (e) => ehErroDeRede(e, navigator.onLine);

// troca as chaves locais dos arquivos pelos caminhos no Storage:
// { chave } -> { url } e { xxx_chave } -> { xxx_url }
function trocarChaves(v, caminhoDe) {
  if (Array.isArray(v)) return v.map((x) => trocarChaves(x, caminhoDe));
  if (!v || typeof v !== 'object' || v instanceof Blob) return v;
  const novo = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'chave') novo.url = caminhoDe[x] || null;
    else if (k.endsWith('_chave')) novo[k.slice(0, -6) + '_url'] = x ? caminhoDe[x] || null : null;
    else novo[k] = trocarChaves(x, caminhoDe);
  }
  return novo;
}

export async function sincronizar() {
  if (rodando || !navigator.onLine || !meuId()) return;
  rodando = true;
  try {
    const itens = await itensFila();
    for (const item of itens) {
      if (item.erro && !item.tentarDeNovo) continue; // erro de regra: espera o gestor ver
      try {
        // 1) sobe fotos e áudios que ainda não subiram
        const pasta = item.pasta || `${item.setor_id}/${item.id}`;
        for (const arq of item.arquivos) {
          if (arq.caminho) continue;
          const caminho = `${pasta}/${arq.chave}.${extensao(arq.blob)}`;
          await enviarArquivo(caminho, arq.blob);
          arq.caminho = caminho;
          await fila.put(item);
        }
        // 2) troca as chaves dos arquivos pelos caminhos no Storage
        const caminhoDe = Object.fromEntries(item.arquivos.map((a) => [a.chave, a.caminho]));
        const payload = trocarChaves(item.payload, caminhoDe);
        // 3) grava no banco (valida e calcula a nota)
        const { data, error } = await sb.rpc(item.rpc || 'ck_enviar_execucao', { p: payload });
        if (error) throw error;
        await fila.del(item.id);
        window.dispatchEvent(new CustomEvent('ck-enviado', { detail: { id: item.id, nome: item.nome, rpc: item.rpc, questionario: !!item.questionario, inspecao: !!item.inspecao, ...(data && typeof data === 'object' ? data : {}) } }));
      } catch (e) {
        // tempo-limite com internet: segue para os próximos itens (esse tenta de novo na próxima rodada)
        if (navigator.onLine && (e?.name === 'TimeoutError' || /timed out|timeout/i.test(e?.message || ''))) continue;
        if (erroDeRede(e)) break; // sem internet: tenta depois
        if (/jwt|token|401/i.test(e.message || '')) { window.dispatchEvent(new Event('ck-sessao-expirada')); break; }
        item.tentativas = (item.tentativas || 0) + 1;
        item.erro = e.message || String(e);
        item.tentarDeNovo = false;
        await fila.put(item);
      }
    }
  } finally {
    rodando = false;
    await avisar();
  }
}

export async function tentarDeNovo(id) {
  const item = await fila.get(id);
  if (!item) return;
  item.tentarDeNovo = true;
  item.erro = null;
  await fila.put(item);
  await sincronizar();
}

export async function descartar(id) {
  await fila.del(id);
  await avisar();
}

// tenta sozinho: quando a internet volta, ao abrir o app e a cada 30 s
window.addEventListener('online', () => sincronizar());
setInterval(() => sincronizar(), 30_000);
