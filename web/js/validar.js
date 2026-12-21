// Validações puras (sem tela): testadas em tests/validar.test.js
export const OFFSET_FORTALEZA = '-03:00'; // Fortaleza não tem horário de verão

// Link de aviso: só rotas internas do app ("#/..."). Qualquer outra coisa vira a aba Avisos.
export function linkSeguro(link, padrao = '#/alertas') {
  return typeof link === 'string' && /^#\/[\w\-/]*$/.test(link) ? link : padrao;
}

// 'YYYY-MM-DDTHH:MM' (campo datetime-local) no fuso de Fortaleza -> ISO com -03:00
export function prazoLocalParaISO(valor, { agora = new Date(), permitirPassado = false } = {}) {
  if (!valor || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(valor)) return { erro: 'Escolha a data e a hora do prazo.' };
  const iso = `${valor}:00${OFFSET_FORTALEZA}`;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return { erro: 'Data inválida.' };
  if (!permitirPassado && t <= agora.getTime()) return { erro: 'O prazo precisa ser depois de agora.' };
  return { iso };
}

// ISO qualquer -> 'YYYY-MM-DDTHH:MM' no fuso de Fortaleza (para preencher o campo datetime-local)
export function isoParaLocal(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t - 3 * 3600_000).toISOString().slice(0, 16);
}

// número inteiro dentro dos limites (Ajustes)
export function inteiroValido(valor, { min = 1, max = 100000 } = {}) {
  const s = String(valor ?? '').trim();
  if (!/^\d+$/.test(s)) return { erro: `Use um número inteiro entre ${min} e ${max}.` };
  const n = Number(s);
  if (n < min || n > max) return { erro: `Use um número inteiro entre ${min} e ${max}.` };
  return { valor: n };
}

// período dos relatórios
export function periodoValido(de, ate, { maxDias = 400 } = {}) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(de || '') || !re.test(ate || '')) return { erro: 'Escolha as duas datas.' };
  if (de > ate) return { erro: 'A data inicial precisa ser antes da final.' };
  const dias = (Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400_000;
  if (dias > maxDias) return { erro: `Escolha no máximo ${maxDias} dias.` };
  return { de, ate };
}

// troca do próprio PIN/senha
export function novoPinValido(pin, repetido) {
  const p = String(pin ?? '');
  if (p.length < 6) return { erro: 'O PIN ou senha precisa ter pelo menos 6 caracteres.' };
  if (/^(\d)\1+$/.test(p) || ['123456', '654321', '1234567', '12345678'].includes(p)) return { erro: 'Escolha um PIN menos óbvio.' };
  if (p !== String(repetido ?? '')) return { erro: 'Os dois PINs não são iguais.' };
  return { pin: p };
}

// erro de rede (inclui o tempo-limite do fetch)
export function ehErroDeRede(e, online = true) {
  const m = (e && (e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : (e.message || String(e)))) || '';
  const status = Number(e?.status ?? e?.statusCode);
  if ([502, 503, 504].includes(status)) return true;
  return !online || /failed to fetch|fetcherror|networkerror|network request failed|load failed|timeout|timed out|aborted|ECONN|bad gateway|service unavailable|gateway time-?out/i.test(m);
}

// checklist semanal/mensal ainda não feito no período cujo dia marcado já passou: continua "Atrasado"
// hoje: 'YYYY-MM-DD' (Fortaleza). Diário e avulso nunca ficam devendo de um dia para o outro.
export function devendoNoPeriodo(ck, { hoje, feito }) {
  if (feito || !['semanal', 'mensal'].includes(ck.frequencia)) return false;
  const dias = new Set(ck.dias_semana || []);
  if (!dias.size || !/^\d{4}-\d{2}-\d{2}$/.test(hoje || '')) return false;
  const d = new Date(hoje + 'T12:00:00Z');
  let ini;
  if (ck.frequencia === 'semanal') { const dow = d.getUTCDay(); ini = new Date(d); ini.setUTCDate(d.getUTCDate() - (dow === 0 ? 6 : dow - 1)); }
  else ini = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 12));
  for (const x = new Date(ini); x < d; x.setUTCDate(x.getUTCDate() + 1)) {
    if (dias.has(x.getUTCDay())) return true;
  }
  return false;
}
