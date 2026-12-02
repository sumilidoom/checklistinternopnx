-- =====================================================================
-- 005 - Agendamentos (rodar DEPOIS de publicar a Edge Function ck-push)
-- Requer as extensões pg_cron e pg_net (Database > Extensions no Supabase).
-- Troque <PROJETO> pelo id do projeto. Sem chave service_role: o segredo fica no Vault (migração 016).
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Checklist não enviado e pendência vencida: a cada 10 minutos
select cron.unschedule('ck-verificacoes') where exists (select 1 from cron.job where jobname = 'ck-verificacoes');
select cron.schedule('ck-verificacoes', '*/10 * * * *',
  $$ select ck_verificar_atrasos(); select ck_verificar_vencidas(); $$);

-- Envio das notificações push pendentes: a cada minuto.
-- Usa o segredo 'ck_push_secret' do Vault, criado pela migração 016 (rode a 016 antes).
-- Troque <PROJETO> pelo id do projeto.
select cron.unschedule('ck-push') where exists (select 1 from cron.job where jobname = 'ck-push');
select cron.schedule('ck-push', '* * * * *', $$
  select net.http_post(
    url     := 'https://<PROJETO>.supabase.co/functions/v1/ck-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-ck-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ck_push_secret' limit 1)),
    body    := '{}'::jsonb)
  where exists (select 1 from public.ck_alertas where enviado_em is null);
$$);
