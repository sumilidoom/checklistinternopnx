// Regras do rascunho (preenchimento em andamento guardado no celular).
// Um rascunho só vale no período do checklist em que foi começado, e só para quem o começou:
// rascunho de ontem não vira o checklist de hoje, e rascunho de outro usuário não aparece.
import { inicioSemana, inicioMes, hojeISO } from './ui.js';

// primeiro dia do período a que o checklist se refere hoje (diário: hoje; semanal: segunda; mensal: dia 1).
// Questionário avulso vale só no dia.
export function inicioPeriodo(ck, hoje) {
  return ck.frequencia === 'semanal' ? inicioSemana(hoje) : ck.frequencia === 'mensal' ? inicioMes(hoje) : hoje;
}

// dia (Fortaleza) em que o rascunho foi começado; rascunhos antigos não tinham o campo
export function diaDoRascunho(r) {
  return r.data_ref || (r.criado_em ? hojeISO(new Date(r.criado_em)) : null);
}

export function rascunhoVigente(ck, r, { hoje, usuarioId }) {
  if (!r) return false;
  if (r.usuario_id && usuarioId && r.usuario_id !== usuarioId) return false;
  const dia = diaDoRascunho(r);
  if (!dia) return false;
  return dia >= inicioPeriodo(ck, hoje) && dia <= hoje;
}
