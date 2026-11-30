-- =====================================================================
-- 010 - Agendamentos que não dependem das notificações push
-- (os avisos ficam na aba Avisos do app; o push é ligado depois, na 005)
-- =====================================================================
select cron.unschedule(jobname) from cron.job where jobname in ('ck-cronogramas','ck-verificacoes');
select cron.schedule('ck-cronogramas', '5 * * * *', $$ select public.ck_cr_rotina(); $$);
select cron.schedule('ck-verificacoes', '*/10 * * * *', $$ select public.ck_verificar_atrasos(); select public.ck_verificar_vencidas(); $$);
