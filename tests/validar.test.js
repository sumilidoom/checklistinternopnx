// Validações do app: link de aviso, prazos no fuso de Fortaleza, Ajustes, período e PIN.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linkSeguro, prazoLocalParaISO, isoParaLocal, inteiroValido, periodoValido, novoPinValido, ehErroDeRede, devendoNoPeriodo,
} from '../web/js/validar.js';

test('link de aviso: só rotas internas', () => {
  assert.equal(linkSeguro('#/pendencias/0b9c-12'), '#/pendencias/0b9c-12');
  assert.equal(linkSeguro('#/inicio'), '#/inicio');
  assert.equal(linkSeguro('javascript:alert(1)'), '#/alertas');
  assert.equal(linkSeguro('https://site-falso.com/#/inicio'), '#/alertas');
  assert.equal(linkSeguro('#/x" onmouseover="y'), '#/alertas');
  assert.equal(linkSeguro(null), '#/alertas');
  assert.equal(linkSeguro(''), '#/alertas');
});

test('prazo: monta com -03:00, recusa vazio e passado', () => {
  const agora = new Date('2026-12-21T13:00:00Z'); // 10:00 em Fortaleza
  assert.deepEqual(prazoLocalParaISO('', { agora }), { erro: 'Escolha a data e a hora do prazo.' });
  assert.ok(prazoLocalParaISO('2026-12-21T09:59', { agora }).erro, 'passado');
  const ok = prazoLocalParaISO('2026-12-22T08:30', { agora });
  assert.equal(ok.iso, '2026-12-22T08:30:00-03:00');
  assert.equal(new Date(ok.iso).toISOString(), '2026-12-22T11:30:00.000Z');
  assert.equal(prazoLocalParaISO('2026-12-20T08:30', { agora, permitirPassado: true }).iso, '2026-12-20T08:30:00-03:00');
});

test('prazo: volta para o campo no horário de Fortaleza', () => {
  assert.equal(isoParaLocal('2026-12-22T11:30:00Z'), '2026-12-22T08:30');
  assert.equal(isoParaLocal('lixo'), '');
});

test('Ajustes: só inteiro dentro dos limites (vazio derrubava os envios)', () => {
  assert.ok(inteiroValido('').erro);
  assert.ok(inteiroValido('0').erro);
  assert.ok(inteiroValido('-3').erro);
  assert.ok(inteiroValido('2.5').erro);
  assert.ok(inteiroValido('200', { min: 1, max: 168 }).erro);
  assert.equal(inteiroValido(' 48 ', { min: 1, max: 168 }).valor, 48);
});

test('relatórios: período válido', () => {
  assert.ok(periodoValido('', '2026-12-01').erro);
  assert.ok(periodoValido('2026-12-10', '2026-12-01').erro);
  assert.ok(periodoValido('2024-01-01', '2026-12-01').erro);
  assert.deepEqual(periodoValido('2026-12-01', '2026-12-21'), { de: '2026-12-01', ate: '2026-12-21' });
});

test('trocar PIN: tamanho, óbvio e repetição', () => {
  assert.ok(novoPinValido('12345', '12345').erro);
  assert.ok(novoPinValido('123456', '123456').erro);
  assert.ok(novoPinValido('111111', '111111').erro);
  assert.ok(novoPinValido('482915', '482916').erro);
  assert.equal(novoPinValido('482915', '482915').pin, '482915');
});

test('erro de rede inclui tempo-limite', () => {
  assert.equal(ehErroDeRede({ name: 'TimeoutError', message: 'signal timed out' }), true);
  assert.equal(ehErroDeRede({ name: 'AbortError', message: 'The operation was aborted' }), true);
  assert.equal(ehErroDeRede({ message: 'Failed to fetch' }), true);
  assert.equal(ehErroDeRede({ message: 'Esta data já foi registrada' }), false);
  assert.equal(ehErroDeRede({ message: 'qualquer' }, false), true);
  // erro de regra que só contém os dígitos não é erro de rede
  assert.equal(ehErroDeRede({ message: 'Checklist 503 já enviado hoje' }), false);
  assert.equal(ehErroDeRede({ message: 'x', status: 503 }), true);
  assert.equal(ehErroDeRede({ message: 'Bad Gateway' }), true);
});

test('semanal não feito continua devendo depois do dia marcado', () => {
  const sab = { frequencia: 'semanal', dias_semana: [6] };
  const sex = { frequencia: 'semanal', dias_semana: [5] };
  // 2026-12-21 é segunda: nada passou ainda na semana
  assert.equal(devendoNoPeriodo(sex, { hoje: '2026-12-21', feito: false }), false);
  // domingo 2026-12-27: sexta e sábado já passaram
  assert.equal(devendoNoPeriodo(sex, { hoje: '2026-12-27', feito: false }), true);
  assert.equal(devendoNoPeriodo(sab, { hoje: '2026-12-27', feito: false }), true);
  assert.equal(devendoNoPeriodo(sab, { hoje: '2026-12-27', feito: true }), false);
  assert.equal(devendoNoPeriodo({ frequencia: 'diario', dias_semana: [1] }, { hoje: '2026-12-27', feito: false }), false);
  // mensal marcado para segunda: dia 1/12/2026 é terça; em 08/12 (terça) a segunda 07/12 já passou
  const mensal = { frequencia: 'mensal', dias_semana: [1] };
  assert.equal(devendoNoPeriodo(mensal, { hoje: '2026-12-02', feito: false }), false);
  assert.equal(devendoNoPeriodo(mensal, { hoje: '2026-12-08', feito: false }), true);
});
