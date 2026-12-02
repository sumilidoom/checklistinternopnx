// Rascunho de outro dia (ou de outra pessoa) nunca pode virar o checklist de hoje.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rascunhoVigente, inicioPeriodo, diaDoRascunho } from '../web/js/rascunho.js';

const U1 = 'user-1';
const HOJE = '2026-12-02'; // quarta-feira

test('checklist diário: só vale o rascunho de hoje', () => {
  const ck = { frequencia: 'diario' };
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-12-02', usuario_id: U1 }, { hoje: HOJE, usuarioId: U1 }), true);
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-12-01', usuario_id: U1 }, { hoje: HOJE, usuarioId: U1 }), false);
});

test('checklist semanal: vale durante a semana (segunda a domingo)', () => {
  const ck = { frequencia: 'semanal' };
  assert.equal(inicioPeriodo(ck, HOJE), '2026-11-30');
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-11-30', usuario_id: U1 }, { hoje: HOJE, usuarioId: U1 }), true);
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-11-29', usuario_id: U1 }, { hoje: HOJE, usuarioId: U1 }), false);
});

test('checklist mensal: vale no mês', () => {
  const ck = { frequencia: 'mensal' };
  assert.equal(inicioPeriodo(ck, HOJE), '2026-12-01');
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-12-01' }, { hoje: HOJE, usuarioId: U1 }), true);
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-11-30' }, { hoje: HOJE, usuarioId: U1 }), false);
});

test('questionário avulso: rascunho vale só no dia', () => {
  const ck = { frequencia: 'avulso' };
  assert.equal(rascunhoVigente(ck, { data_ref: HOJE }, { hoje: HOJE, usuarioId: U1 }), true);
  assert.equal(rascunhoVigente(ck, { data_ref: '2026-12-01' }, { hoje: HOJE, usuarioId: U1 }), false);
});

test('rascunho de outro usuário não vale', () => {
  const ck = { frequencia: 'diario' };
  assert.equal(rascunhoVigente(ck, { data_ref: HOJE, usuario_id: 'outro' }, { hoje: HOJE, usuarioId: U1 }), false);
});

test('rascunho sem data (versão antiga do app) usa a data de criação, no fuso de Fortaleza', () => {
  // 01:30 UTC do dia 3 ainda é 22:30 do dia 2 em Fortaleza (UTC-3)
  assert.equal(diaDoRascunho({ criado_em: '2026-12-03T01:30:00Z' }), '2026-12-02');
  const ck = { frequencia: 'diario' };
  assert.equal(rascunhoVigente(ck, { criado_em: '2026-12-03T01:30:00Z' }, { hoje: HOJE, usuarioId: U1 }), true);
  assert.equal(rascunhoVigente(ck, { criado_em: '2026-12-01T15:00:00Z' }, { hoje: HOJE, usuarioId: U1 }), false);
  assert.equal(rascunhoVigente(ck, {}, { hoje: HOJE, usuarioId: U1 }), false);
});

test('sem rascunho não há o que continuar', () => {
  assert.equal(rascunhoVigente({ frequencia: 'diario' }, null, { hoje: HOJE, usuarioId: U1 }), false);
});
