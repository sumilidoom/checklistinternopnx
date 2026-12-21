-- ck_017_agendar_push — agendamento do envio de push (antiga 005_agendamentos.sql).
-- As duas linhas "create extension" vieram da antiga 005: em produção as extensões já existiam,
-- e num banco novo (supabase start / CI) elas precisam ser criadas antes do cron.schedule.
-- Fora isso, o texto é exatamente o aplicado em produção.
-- Em outro projeto, troque a URL abaixo pela do projeto.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('ck-push') where exists (select 1 from cron.job where jobname = 'ck-push');
select cron.schedule('ck-push', '* * * * *', $$
  select net.http_post(
    url     := 'https://vwhfflldmgeowfaznddh.supabase.co/functions/v1/ck-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-ck-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ck_push_secret' limit 1)),
    body    := '{}'::jsonb)
  where exists (select 1 from public.ck_alertas where enviado_em is null);
$$);
