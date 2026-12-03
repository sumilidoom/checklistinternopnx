-- =====================================================================
-- 013 - Push confiável e evidências protegidas
--
--  * ck_alertas.push_tentativas: a Edge Function ck-push só dá o alerta como enviado quando
--    entregou, quando o aparelho não existe mais ou depois de 5 falhas seguidas.
--  * Chave pública VAPID guardada em ck_config ('vapid_public_key'): ativar o push não exige
--    mexer no código nem publicar de novo (ver README).
--  * Storage: gestor só ENVIA arquivos novos. Sobrescrever (update) é só da gerência, então uma
--    foto de checklist já enviado não pode ser trocada depois.
-- =====================================================================

alter table ck_alertas add column if not exists push_tentativas smallint not null default 0;

insert into ck_config (chave, valor, descricao) values
  ('vapid_public_key', '', 'Chave pública VAPID das notificações push (gerada por scripts/gerar-vapid.mjs)')
on conflict (chave) do nothing;

drop policy if exists ck_storage_atualizar on storage.objects;
create policy ck_storage_atualizar on storage.objects for update to authenticated
  using (bucket_id = 'ck-evidencias' and (select ck_eh_gerencia()));
