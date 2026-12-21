-- ck_017_agendar_push — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

select cron.unschedule('ck-push') where exists (select 1 from cron.job where jobname = 'ck-push');
select cron.schedule('ck-push', '* * * * *', $$
  select net.http_post(
    url     := 'https://vwhfflldmgeowfaznddh.supabase.co/functions/v1/ck-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-ck-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ck_push_secret' limit 1)),
    body    := '{}'::jsonb)
  where exists (select 1 from public.ck_alertas where enviado_em is null);
$$);
