import { SUPABASE_URL, SUPABASE_ANON_KEY, BUCKET } from './config.js';

// Tempo-limite em toda chamada: com o Wi-Fi da fábrica oscilando, uma conexão "pendurada"
// travava a fila de envio por minutos. Envio de arquivo ganha mais tempo.
export const PRAZO_MS = 60_000;
export const PRAZO_ARQUIVO_MS = 120_000;
// arquivo grande em Wi-Fi fraco: o prazo cresce com o tamanho (conta ~8 KB/s, o pior caso da fábrica)
export function prazoArquivoMs(bytes) {
  return Math.max(PRAZO_ARQUIVO_MS, PRAZO_MS + Math.ceil((bytes || 0) / 8_000) * 1000);
}
function tamanhoCorpo(corpo) {
  if (!corpo) return 0;
  if (typeof Blob !== 'undefined' && corpo instanceof Blob) return corpo.size;
  if (typeof FormData !== 'undefined' && corpo instanceof FormData) {
    let n = 0; for (const [, v] of corpo.entries()) n += (v && v.size) || String(v).length; return n;
  }
  if (corpo.byteLength !== undefined) return corpo.byteLength;
  return 0;
}
function fetchComPrazo(entrada, opcoes = {}) {
  const url = typeof entrada === 'string' ? entrada : entrada?.url || '';
  const ms = /\/storage\/v1\/object/.test(url) ? prazoArquivoMs(tamanhoCorpo(opcoes.body)) : PRAZO_MS;
  if (!window.AbortSignal?.timeout) return fetch(entrada, opcoes);
  const prazo = AbortSignal.timeout(ms);
  const sinal = opcoes.signal && AbortSignal.any ? AbortSignal.any([opcoes.signal, prazo]) : (opcoes.signal || prazo);
  return fetch(entrada, { ...opcoes, signal: sinal });
}

// arquivos do app incompletos (atualização interrompida): mostra o que fazer em vez de travar em "Abrindo…"
if (!window.supabase?.createClient) {
  const caixa = document.createElement('div');
  caixa.className = 'wrap';
  caixa.innerHTML = '<div class="erro-msg">O app não terminou de baixar. Conecte à internet e toque em Recarregar.</div>';
  const b = document.createElement('button');
  b.className = 'btn'; b.textContent = 'Recarregar';
  b.addEventListener('click', () => location.reload());
  caixa.append(b);
  (document.getElementById('app') || document.body).replaceChildren(caixa);
  throw new Error('supabase-js não carregou');
}

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'ck-pannemix-auth' },
  global: { fetch: fetchComPrazo },
});

// Gera links temporários para fotos/áudios do bucket privado (com cache na sessão)
const cacheUrls = new Map();
export async function urlsAssinadas(caminhos) {
  const faltam = [...new Set(caminhos.filter((c) => c && !cacheUrls.has(c)))];
  if (faltam.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(faltam, 60 * 60);
    (data || []).forEach((d) => { if (d.signedUrl) cacheUrls.set(d.path, d.signedUrl); });
  }
  const mapa = {};
  caminhos.forEach((c) => { if (c) mapa[c] = cacheUrls.get(c) || null; });
  return mapa;
}
export async function urlAssinada(caminho) {
  return (await urlsAssinadas([caminho]))[caminho];
}

// Envia um arquivo novo. Por padrão NÃO sobrescreve: foto de checklist já enviado não pode ser trocada
// (o Storage só deixa a gerência sobrescrever, ex.: foto "Assim é o certo"). Se o arquivo já existe no
// mesmo caminho, devolve o caminho sem erro: o nome inclui o id do envio, então é o mesmo arquivo de uma
// tentativa anterior que foi interrompida.
export async function enviarArquivo(caminho, blob, { sobrescrever = false } = {}) {
  const { error } = await sb.storage.from(BUCKET).upload(caminho, blob, {
    upsert: sobrescrever, contentType: blob.type || 'application/octet-stream', cacheControl: '3600',
  });
  if (error && !(!sobrescrever && jaExiste(error))) throw error;
  return caminho;
}
const jaExiste = (e) => /already exists|Duplicate|resource already exists/i.test(e?.message || '') || String(e?.statusCode) === '409';

// Mensagem amigável a partir de erro do Supabase
export function msgErro(e) {
  if (!e) return 'Erro desconhecido.';
  if (!navigator.onLine) return 'Sem internet agora. Tente de novo quando voltar o sinal.';
  const m = e.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Usuário ou senha errados.';
  if (e.name === 'TimeoutError' || /timed out|signal timed out|aborted/i.test(m)) return 'O servidor demorou para responder. Confira a internet e tente de novo.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Não foi possível falar com o servidor. Confira a internet.';
  if (/JWT|token/i.test(m)) return 'Sua sessão expirou. Saia e entre de novo.';
  return m;
}
