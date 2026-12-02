import test from 'node:test';
import assert from 'node:assert/strict';
import { gerarChavesVapid } from '../scripts/gerar-vapid.mjs';

test('chaves VAPID têm o formato que o push exige', () => {
  const { publica, privada } = gerarChavesVapid();
  assert.equal(Buffer.from(publica, 'base64url').length, 65); // ponto não comprimido P-256
  assert.equal(Buffer.from(publica, 'base64url')[0], 4);
  assert.equal(Buffer.from(privada, 'base64url').length, 32);
  assert.notEqual(gerarChavesVapid().privada, privada);
});
