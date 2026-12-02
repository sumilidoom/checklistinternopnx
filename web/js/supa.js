import { SUPABASE_URL, SUPABASE_ANON_KEY, BUCKET } from './config.js';

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'ck-pannemix-auth' },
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
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Não foi possível falar com o servidor. Confira a internet.';
  if (/JWT|token/i.test(m)) return 'Sua sessão expirou. Saia e entre de novo.';
  return m;
}
