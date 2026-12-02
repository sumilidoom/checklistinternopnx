#!/usr/bin/env node
// Gera o par de chaves VAPID das notificações push (sem instalar nada: usa só o Node).
//   node scripts/gerar-vapid.mjs
// Depois (README, passo "Ativar as notificações push"):
//   - a chave PÚBLICA vai em Admin > Ajustes (ou em web/js/config.js);
//   - a chave PRIVADA vai só no Supabase: supabase secrets set VAPID_PRIVATE_KEY=...
// Nunca coloque a chave privada no repositório nem no app.
import { generateKeyPairSync } from 'node:crypto';

export function gerarChavesVapid() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  const publica = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]).toString('base64url');
  return { publica, privada: priv.d };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { publica, privada } = gerarChavesVapid();
  console.log(`
Chave PÚBLICA (cole em Admin > Ajustes > Avisos no celular):
${publica}

Chave PRIVADA (só no Supabase, não compartilhe, não coloque no repositório):
${privada}

Comandos:
  supabase secrets set VAPID_PUBLIC_KEY=${publica} VAPID_PRIVATE_KEY=${privada} VAPID_SUBJECT=mailto:ti@pannemix.com.br
  supabase functions deploy ck-push --no-verify-jwt
`);
}
