-- =====================================================================
-- 019 - Permissões fechadas (auditoria de 21/12/2026)
--
--  * Ninguém sem login executa funções do checklist. Antes, ck_alertar e ck_destinatarios
--    respondiam para o usuário anônimo: dava para criar avisos falsos para qualquer usuário.
--  * Funções internas (avisos, gatilhos, auxiliares) não são chamadas por ninguém de fora:
--    só pelas outras funções, que rodam como dono (security definer).
--  * O app (usuário logado) só executa as RPCs que usa e as funções das policies.
--  * O anônimo perde qualquer privilégio nas tabelas ck_* (o RLS já bloqueava; agora nem chega lá).
--  * Leituras que estavam abertas a qualquer usuário logado do projeto (outros sistemas da
--    Pannemix) passam a exigir usuário do checklist.
--  * Funções sem search_path fixo ganham search_path = public.
-- O projeto Supabase é compartilhado: nada aqui mexe em objetos que não sejam ck_*.
-- =====================================================================

-- 1) ninguém executa nada ck_* por padrão
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as assinatura
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'ck\_%'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.assinatura);
  end loop;
end $$;

-- 2) o que o app chama (RPCs) e o que as policies usam
do $$
declare
  v_nomes text[] := array[
    -- policies e telas
    'ck_eh_gerencia', 'ck_eh_usuario', 'ck_meu_setor', 'ck_pode_ver_execucao', 'ck_pode_ver_pendencia',
    -- envio e pendências
    'ck_enviar_execucao', 'ck_pendencia_iniciar', 'ck_pendencia_resolver', 'ck_pendencia_confirmar',
    'ck_pendencia_reabrir', 'ck_pendencia_reatribuir', 'ck_pendencia_alterar_prazo',
    -- painéis
    'ck_painel', 'ck_resultados',
    -- cronogramas
    'ck_cr_atrasadas_tipo', 'ck_cr_duplicar_tarefa', 'ck_cr_equipamentos', 'ck_cr_excluir_equipamento',
    'ck_cr_excluir_tarefa', 'ck_cr_importar', 'ck_cr_nao_feita', 'ck_cr_plano', 'ck_cr_previa',
    'ck_cr_registrar_execucao', 'ck_cr_reprogramar', 'ck_cr_resumo', 'ck_cr_salvar_equipamento',
    'ck_cr_salvar_tarefa', 'ck_cr_status_equipamento', 'ck_cr_status_tarefa', 'ck_cr_verificar',
    -- cálculos puros usados por ck_cr_previa (não são security definer)
    'ck_cr_datas', 'ck_cr_passo', 'ck_hoje', 'ck_dentro_padrao'];
  f record;
begin
  for f in
    select p.oid::regprocedure as assinatura
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any(v_nomes)
  loop
    execute format('grant execute on function %s to authenticated', f.assinatura);
  end loop;
end $$;

-- funções chamadas só pela Edge Function ck-push (service_role)
grant execute on function ck_push_config(text), ck_push_guardar_chaves(text, text, text) to service_role;

-- 3) lista de tarefas atrasadas: só para usuários do checklist
create or replace function ck_cr_atrasadas_tipo(p_tipo text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not ck_eh_usuario() then raise exception 'Sem permissão.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('titulo', t.titulo, 'equip', e.nome, 'data', o.data_prevista)
                              order by o.data_prevista), '[]')
      from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
     where o.status = 'atrasada' and t.status = 'ativa' and e.status = 'ativo' and t.tipo = p_tipo);
end $$;
revoke execute on function ck_cr_atrasadas_tipo(text) from public, anon;
grant execute on function ck_cr_atrasadas_tipo(text) to authenticated;

-- 4) search_path fixo nas funções que não tinham
alter function ck_hoje() set search_path = public;
alter function ck_dentro_padrao(numeric, numeric, numeric) set search_path = public;
alter function ck_cr_passo(text, integer) set search_path = public;
alter function ck_cr_datas(text, integer, date, date, integer, date, date, integer) set search_path = public;
alter function ck_cr_previa(jsonb, integer) set search_path = public;

-- 5) anônimo fora das tabelas ck_*
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'ck\_%' loop
    execute format('revoke all on table public.%I from anon', t.tablename);
  end loop;
end $$;

-- 6) leituras só para usuários do checklist (antes: qualquer usuário logado do projeto)
drop policy if exists ck_config_ler on ck_config;
create policy ck_config_ler on ck_config for select to authenticated using ((select ck_eh_usuario()));
drop policy if exists ck_setores_ler on ck_setores;
create policy ck_setores_ler on ck_setores for select to authenticated using ((select ck_eh_usuario()));
drop policy if exists ck_areas_ler on ck_areas;
create policy ck_areas_ler on ck_areas for select to authenticated using ((select ck_eh_usuario()));
drop policy if exists ck_aspectos_ler on ck_aspectos;
create policy ck_aspectos_ler on ck_aspectos for select to authenticated using ((select ck_eh_usuario()));
-- o próprio perfil continua visível (o app usa para dizer "usuário desativado")
drop policy if exists ck_perfis_ler on ck_perfis;
create policy ck_perfis_ler on ck_perfis for select to authenticated
  using (id = (select auth.uid()) or (select ck_eh_usuario()));
