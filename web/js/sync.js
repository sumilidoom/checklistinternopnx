// Fila de envio: o checklist é salvo no aparelho e enviado quando houver internet.
// O id da execução é gerado no celular, então reenviar nunca duplica.
import { sb, enviarArquivo } from './supa.js';
import { fila } from './idb.js';
import { extensao } from './media.js';

let rodando = false;
const ouvintes = new Set();
export const aoMudarFila = (fn) => { ouvintes.add(fn); return () => ouvintes.delete(fn); };
async function avisar() {
  const itens = await fila.todos();
  ouvintes.forEach((fn) => fn(itens));
}
export const itensFila = () => fila.todos();

export async function enfileirar(item) {
  await fila.put({ ...item, tentativas: 0, erro: null });
  await avisar();
}

function erroDeRede(e) {
  const m = (e && (e.message || String(e))) || '';
  return !navigator.onLine || /fetch|network|Load failed|timeout|ECONN|502|503|504/i.test(m);
}

export async function sincronizar() {
  if (rodando || !navigator.onLine) return;
  rodando = true;
  try {
    const itens = await fila.todos();
    for (const item of itens) {
      if (item.erro && !item.tentarDeNovo) continue; // erro de regra: espera o gestor ver
      try {
        // 1) sobe fotos e áudios que ainda não subiram
        for (const arq of item.arquivos) {
          if (arq.caminho) continue;
          const caminho = `${item.setor_id}/${item.id}/${arq.chave}.${extensao(arq.blob)}`;
          await enviarArquivo(caminho, arq.blob);
          arq.caminho = caminho;
          await fila.put(item);
        }
        // 2) troca as chaves dos arquivos pelos caminhos no Storage
        const caminhoDe = Object.fromEntries(item.arquivos.map((a) => [a.chave, a.caminho]));
        const payload = {
          ...item.payload,
          respostas: item.payload.respostas.map((r) => ({
            ...r,
            audio_url: r.audio_chave ? caminhoDe[r.audio_chave] : null,
            fotos: (r.fotos || []).map((f) => ({ tipo: f.tipo, url: caminhoDe[f.chave] })),
          })),
        };
        // 3) grava no banco (valida e calcula a nota)
        const { data, error } = await sb.rpc('ck_enviar_execucao', { p: payload });
        if (error) throw error;
        await fila.del(item.id);
        window.dispatchEvent(new CustomEvent('ck-enviado', { detail: { id: item.id, nome: item.nome, ...data } }));
      } catch (e) {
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
