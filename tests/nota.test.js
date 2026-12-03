// A nota mostrada no celular tem que ser igual à calculada no banco (ck_enviar_execucao).
import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularNota, respostaEfetiva, dentroPadrao, semaforo, ehTipoQuestionario, questionarioRespondido } from '../web/js/nota.js';

const perg = (id, extra = {}) => ({ id, tipo: 'ok_problema', peso: 1, critico: false, ...extra });

test('nota = pesos OK / pesos respondidos x 100', () => {
  const ps = [perg('a', { peso: 3 }), perg('b', { peso: 1 })];
  const n = calcularNota(ps, { a: { resposta: 'ok' }, b: { resposta: 'problema' } });
  assert.equal(n.nota, 75);
  assert.equal(n.semaforo, 'amarelo');
  assert.deepEqual([n.ok, n.problema, n.na], [1, 1, 0]);
});

test('item crítico com problema limita a nota a 74', () => {
  const ps = [perg('a', { peso: 1, critico: true }), perg('b', { peso: 3 }), perg('c', { peso: 3 })];
  const n = calcularNota(ps, { a: { resposta: 'problema' }, b: { resposta: 'ok' }, c: { resposta: 'ok' } });
  assert.equal(n.nota, 74);
  assert.equal(n.semaforo, 'vermelho');
  assert.equal(n.critico, true);
});

test('"não usamos hoje" e itens informativos ficam fora da nota', () => {
  const ps = [perg('a'), perg('b', { permite_na: true }), perg('c', { tipo: 'informativo' })];
  const n = calcularNota(ps, { a: { resposta: 'ok' }, b: { resposta: 'na' }, c: { valor_numerico: 12 } });
  assert.equal(n.nota, 100);
  assert.equal(n.na, 1);
});

test('sem nada que conte, a nota é nula', () => {
  assert.equal(calcularNota([perg('c', { tipo: 'informativo' })], { c: { valor_numerico: 1 } }).nota, null);
});

test('número fora do padrão vira "problema"', () => {
  const p = perg('t', { tipo: 'numero', valor_max: -18 });
  assert.equal(respostaEfetiva(p, { valor_numerico: -20 }), 'ok');
  assert.equal(respostaEfetiva(p, { valor_numerico: -10 }), 'problema');
  assert.equal(respostaEfetiva(p, { valor_numerico: '' }), null);
  assert.equal(dentroPadrao(5, 0, 5), true);
  assert.equal(dentroPadrao(5.1, 0, 5), false);
});

test('semáforo: 90 verde, 75 amarelo, abaixo vermelho (igual ao banco)', () => {
  assert.equal(semaforo(90), 'verde');
  assert.equal(semaforo(89.9), 'amarelo');
  assert.equal(semaforo(75), 'amarelo');
  assert.equal(semaforo(74.9), 'vermelho');
  assert.equal(semaforo(null), null);
});

test('perguntas de questionário não entram na nota', () => {
  const ps = [perg('a'), perg('q1', { tipo: 'texto' }), perg('q2', { tipo: 'escolha', opcoes: ['A', 'B'] }),
    perg('q3', { tipo: 'multipla', opcoes: ['A', 'B'] }), perg('q4', { tipo: 'escala', valor_max: 5 })];
  const n = calcularNota(ps, {
    a: { resposta: 'ok' }, q1: { valor_texto: 'oi' }, q2: { opcoes_escolhidas: ['A'] },
    q3: { opcoes_escolhidas: ['A', 'B'] }, q4: { valor_numerico: 4 },
  });
  assert.equal(n.nota, 100);
  assert.equal(n.ok, 1);
});

test('questionário: o que conta como respondido', () => {
  assert.equal(ehTipoQuestionario('texto'), true);
  assert.equal(ehTipoQuestionario('numero'), false);
  assert.equal(questionarioRespondido({ tipo: 'texto' }, { valor_texto: '   ' }), false);
  assert.equal(questionarioRespondido({ tipo: 'texto' }, { valor_texto: 'ok' }), true);
  assert.equal(questionarioRespondido({ tipo: 'escolha' }, { opcoes_escolhidas: [] }), false);
  assert.equal(questionarioRespondido({ tipo: 'multipla' }, { opcoes_escolhidas: ['A'] }), true);
  assert.equal(questionarioRespondido({ tipo: 'escala' }, { valor_numerico: 0 }), true);
  assert.equal(questionarioRespondido({ tipo: 'escala' }, {}), false);
  assert.equal(respostaEfetiva({ tipo: 'texto' }, { valor_texto: '' }), null);
  assert.equal(respostaEfetiva({ tipo: 'texto' }, { valor_texto: 'x' }), 'info');
});

test('inspeção: nota de cada aspecto e perguntas por área', async () => {
  const { calcularPorAspecto, perguntaDaArea } = await import('../web/js/nota.js');
  const ps = [
    perg('l1', { aspecto_id: 'limpeza', peso: 2 }), perg('l2', { aspecto_id: 'limpeza', peso: 2, critico: true }),
    perg('m1', { aspecto_id: 'manutencao', peso: 3 }),
  ];
  const r = calcularPorAspecto(ps, { l1: { resposta: 'ok' }, l2: { resposta: 'problema' }, m1: { resposta: 'ok' } });
  assert.equal(r.limpeza.nota, 50);        // 2 de 4
  assert.equal(r.limpeza.critico, true);
  assert.equal(r.manutencao.nota, 100);
  assert.equal(perguntaDaArea({ area_ids: null }, 'pao'), true);
  assert.equal(perguntaDaArea({ area_ids: [] }, 'pao'), true);
  assert.equal(perguntaDaArea({ area_ids: ['pao'] }, 'pao'), true);
  assert.equal(perguntaDaArea({ area_ids: ['salgado'] }, 'pao'), false);
});
