-- =====================================================================
-- 005 - Agendamentos (rodar DEPOIS de publicar a Edge Function ck-push)
-- Requer as extensões pg_cron e pg_net (Database > Extensions no Supabase).
-- Troque <PROJETO> pelo id do projeto. A chave service_role vai para o Vault (ver abaixo).
-- Não coloque essa chave no app.
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Checklist não enviado e pendência vencida: a cada 10 minutos
select cron.unschedule('ck-verificacoes') where exists (select 1 from cron.job where jobname = 'ck-verificacoes');
select cron.schedule('ck-verificacoes', '*/10 * * * *',
  $$ select ck_verificar_atrasos(); select ck_verificar_vencidas(); $$);

-- Envio das notificações push pendentes: a cada minuto.
-- A chave service_role fica no Vault do Supabase (não em texto dentro do agendamento).
-- Rode UMA vez, trocando pela chave de verdade (Project Settings > API > service_role):
--   select vault.create_secret('<CHAVE_SERVICE_ROLE>', 'ck_service_role');
select cron.unschedule('ck-push') where exists (select 1 from cron.job where jobname = 'ck-push');
select cron.schedule('ck-push', '* * * * *', $$
  select net.http_post(
    url     := 'https://<PROJETO>.supabase.co/functions/v1/ck-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'ck_service_role' limit 1)),
    body    := '{}'::jsonb)
  where exists (select 1 from public.ck_alertas where enviado_em is null);
$$);
