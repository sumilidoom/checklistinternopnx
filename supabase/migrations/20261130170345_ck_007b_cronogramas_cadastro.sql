-- ck_007b_cronogramas_cadastro — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

create or replace function ck_cr_salvar_equipamento(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid;
begin
  if not ck_cr_pode_editar() then raise exception 'Você não tem permissão para editar equipamentos.'; end if;
  if nullif(trim(coalesce(p->>'nome', '')), '') is null then raise exception 'Informe o nome do equipamento ou área.'; end if;
  if v_id is null then
    insert into ck_equipamentos (nome, tipo, setor_id, local, foto_url)
    values (trim(p->>'nome'), coalesce(p->>'tipo', 'maquina'), nullif(p->>'setor_id', '')::uuid,
            nullif(trim(coalesce(p->>'local', '')), ''), nullif(p->>'foto_url', ''))
    returning id into v_id;
  else
    update ck_equipamentos
       set nome = trim(p->>'nome'), tipo = coalesce(p->>'tipo', tipo), setor_id = nullif(p->>'setor_id', '')::uuid,
           local = nullif(trim(coalesce(p->>'local', '')), ''),
           foto_url = case when p ? 'foto_url' then nullif(p->>'foto_url', '') else foto_url end,
           atualizado_em = now()
     where id = v_id;
    if not found then raise exception 'Equipamento não encontrado.'; end if;
  end if;
  return v_id;
end $$;
create or replace function ck_cr_status_equipamento(p_id uuid, p_acao text, p_ate date default null) returns void
language plpgsql security definer set search_path = public as $$
declare e ck_equipamentos%rowtype; t record;
begin
  if not ck_eh_gerencia() then raise exception 'Só a gerência pode pausar ou arquivar equipamentos.'; end if;
  select * into e from ck_equipamentos where id = p_id for update;
  if not found then raise exception 'Equipamento não encontrado.'; end if;
  if p_acao = 'pausar' then
    update ck_equipamentos set status = 'pausado', pausado_ate = p_ate, atualizado_em = now() where id = p_id;
    update ck_ocorrencias o set status = 'pausada' from ck_tarefas tt
     where tt.id = o.tarefa_id and tt.equipamento_id = p_id and o.status = 'atrasada';
  elsif p_acao = 'reativar' then
    update ck_equipamentos set status = 'ativo', pausado_ate = null, atualizado_em = now() where id = p_id;
  elsif p_acao = 'arquivar' then
    update ck_equipamentos set status = 'arquivado', arquivado_em = now(), atualizado_em = now() where id = p_id;
    update ck_tarefas set status = 'arquivada', arquivado_em = now(), arquivada_com_equip = true, atualizado_em = now()
     where equipamento_id = p_id and status <> 'arquivada';
  elsif p_acao = 'restaurar' then
    update ck_equipamentos set status = 'ativo', arquivado_em = null, pausado_ate = null, atualizado_em = now() where id = p_id;
    update ck_tarefas set status = 'ativa', arquivado_em = null, arquivada_com_equip = false, atualizado_em = now()
     where equipamento_id = p_id and arquivada_com_equip;
  else
    raise exception 'Ação desconhecida.';
  end if;
  for t in select id from ck_tarefas where equipamento_id = p_id loop
    perform ck_cr_gerar(t.id, true);
  end loop;
end $$;
create or replace function ck_cr_excluir_equipamento(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not ck_eh_gerencia() then raise exception 'Só a gerência pode excluir equipamentos.'; end if;
  if exists (select 1 from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id
                                          join ck_tarefas t on t.id = o.tarefa_id where t.equipamento_id = p_id) then
    perform ck_cr_status_equipamento(p_id, 'arquivar');
    return 'arquivado';
  end if;
  delete from ck_equipamentos where id = p_id;
  return 'excluido';
end $$;
create or replace function ck_cr_salvar_tarefa(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid := nullif(p->>'id', '')::uuid;
  v_old   ck_tarefas%rowtype;
  v_setor uuid := nullif(p->>'setor_executor_id', '')::uuid;
  v_novo  ck_tarefas%rowtype;
begin
  if v_id is not null then
    select * into v_old from ck_tarefas where id = v_id;
    if not found then raise exception 'Tarefa não encontrada.'; end if;
    if not ck_cr_pode_editar(v_old.setor_executor_id) then
      raise exception 'Você só pode editar tarefas do seu setor.';
    end if;
  end if;
  if not ck_cr_pode_editar(v_setor) then raise exception 'Você só pode criar tarefas para o seu setor.'; end if;
  if nullif(trim(coalesce(p->>'titulo', '')), '') is null then raise exception 'Escreva o título da tarefa.'; end if;
  if nullif(p->>'equipamento_id', '') is null then raise exception 'Escolha o equipamento ou área.'; end if;
  if v_setor is null then raise exception 'Escolha o setor que executa.'; end if;
  if nullif(p->>'data_inicio', '') is null then raise exception 'Informe a data de início.'; end if;
  if (p->>'tipo') not in ('limpeza','preventiva') then raise exception 'Escolha o tipo da tarefa.'; end if;
  if v_id is null then
    insert into ck_tarefas (equipamento_id, tipo, titulo, passos, produtos_epi, frequencia, intervalo, data_inicio, data_fim,
                            dia_preferido, tolerancia_dias, base_calculo, tempo_estimado_min, setor_executor_id,
                            para_maquina, terceirizada, exige_verificacao, foto_referencia_url)
    values ((p->>'equipamento_id')::uuid, p->>'tipo', trim(p->>'titulo'), coalesce(p->'passos', '[]'),
            nullif(trim(coalesce(p->>'produtos_epi', '')), ''), p->>'frequencia', coalesce(nullif(p->>'intervalo', '')::int, 1),
            (p->>'data_inicio')::date, nullif(p->>'data_fim', '')::date, nullif(p->>'dia_preferido', '')::smallint,
            coalesce(nullif(p->>'tolerancia_dias', '')::int, 0), coalesce(nullif(p->>'base_calculo', ''), 'prevista'),
            nullif(p->>'tempo_estimado_min', '')::int, v_setor,
            coalesce((p->>'para_maquina')::boolean, false), coalesce((p->>'terceirizada')::boolean, false),
            coalesce((p->>'exige_verificacao')::boolean, false), nullif(p->>'foto_referencia_url', ''))
    returning * into v_novo;
    perform ck_cr_gerar(v_novo.id, true);
    return v_novo.id;
  end if;
  update ck_tarefas set
    equipamento_id = (p->>'equipamento_id')::uuid, tipo = p->>'tipo', titulo = trim(p->>'titulo'),
    passos = coalesce(p->'passos', '[]'), produtos_epi = nullif(trim(coalesce(p->>'produtos_epi', '')), ''),
    frequencia = p->>'frequencia', intervalo = coalesce(nullif(p->>'intervalo', '')::int, 1),
    data_inicio = (p->>'data_inicio')::date, data_fim = nullif(p->>'data_fim', '')::date,
    dia_preferido = nullif(p->>'dia_preferido', '')::smallint,
    tolerancia_dias = coalesce(nullif(p->>'tolerancia_dias', '')::int, 0),
    base_calculo = coalesce(nullif(p->>'base_calculo', ''), 'prevista'),
    tempo_estimado_min = nullif(p->>'tempo_estimado_min', '')::int, setor_executor_id = v_setor,
    para_maquina = coalesce((p->>'para_maquina')::boolean, false), terceirizada = coalesce((p->>'terceirizada')::boolean, false),
    exige_verificacao = coalesce((p->>'exige_verificacao')::boolean, false),
    foto_referencia_url = case when p ? 'foto_referencia_url' then nullif(p->>'foto_referencia_url', '') else foto_referencia_url end,
    atualizado_em = now()
  where id = v_id
  returning * into v_novo;
  if (v_old.frequencia, v_old.intervalo, v_old.data_inicio, v_old.data_fim, v_old.dia_preferido, v_old.tolerancia_dias,
      v_old.base_calculo, v_old.equipamento_id)
     is distinct from
     (v_novo.frequencia, v_novo.intervalo, v_novo.data_inicio, v_novo.data_fim, v_novo.dia_preferido, v_novo.tolerancia_dias,
      v_novo.base_calculo, v_novo.equipamento_id) then
    perform ck_cr_gerar(v_id, true);
  end if;
  return v_id;
end $$;
create or replace function ck_cr_duplicar_tarefa(p_id uuid, p_equipamentos uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare t ck_tarefas%rowtype; eq uuid; v_novo uuid; n int := 0;
begin
  select * into t from ck_tarefas where id = p_id;
  if not found then raise exception 'Tarefa não encontrada.'; end if;
  if not ck_cr_pode_editar(t.setor_executor_id) then raise exception 'Você só pode duplicar tarefas do seu setor.'; end if;
  foreach eq in array coalesce(p_equipamentos, '{}') loop
    insert into ck_tarefas (equipamento_id, tipo, titulo, passos, produtos_epi, frequencia, intervalo, data_inicio, data_fim,
                            dia_preferido, tolerancia_dias, base_calculo, tempo_estimado_min, setor_executor_id,
                            para_maquina, terceirizada, exige_verificacao, foto_referencia_url)
    values (eq, t.tipo, t.titulo, t.passos, t.produtos_epi, t.frequencia, t.intervalo, greatest(t.data_inicio, ck_hoje()), t.data_fim,
            t.dia_preferido, t.tolerancia_dias, t.base_calculo, t.tempo_estimado_min, t.setor_executor_id,
            t.para_maquina, t.terceirizada, t.exige_verificacao, t.foto_referencia_url)
    returning id into v_novo;
    perform ck_cr_gerar(v_novo, true);
    n := n + 1;
  end loop;
  return n;
end $$;
create or replace function ck_cr_status_tarefa(p_id uuid, p_acao text, p_ate date default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not ck_eh_gerencia() then raise exception 'Só a gerência pode pausar ou arquivar tarefas.'; end if;
  if not exists (select 1 from ck_tarefas where id = p_id) then raise exception 'Tarefa não encontrada.'; end if;
  if p_acao = 'pausar' then
    update ck_tarefas set status = 'pausada', pausado_ate = p_ate, atualizado_em = now() where id = p_id;
    update ck_ocorrencias set status = 'pausada' where tarefa_id = p_id and status = 'atrasada';
  elsif p_acao = 'reativar' then
    update ck_tarefas set status = 'ativa', pausado_ate = null, atualizado_em = now() where id = p_id;
  elsif p_acao = 'arquivar' then
    update ck_tarefas set status = 'arquivada', arquivado_em = now(), atualizado_em = now() where id = p_id;
  elsif p_acao = 'restaurar' then
    update ck_tarefas set status = 'ativa', arquivado_em = null, pausado_ate = null, arquivada_com_equip = false, atualizado_em = now()
     where id = p_id;
  else
    raise exception 'Ação desconhecida.';
  end if;
  perform ck_cr_gerar(p_id, true);
end $$;
create or replace function ck_cr_excluir_tarefa(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not ck_eh_gerencia() then raise exception 'Só a gerência pode excluir tarefas.'; end if;
  if exists (select 1 from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id where o.tarefa_id = p_id) then
    perform ck_cr_status_tarefa(p_id, 'arquivar');
    return 'arquivada';
  end if;
  delete from ck_tarefas where id = p_id;
  return 'excluida';
end $$;
create or replace function ck_cr_previa(p jsonb, p_qtd int default 6) returns date[]
language sql stable as $$
  select coalesce(array_agg(d order by d), '{}') from ck_cr_datas(
    p->>'frequencia', coalesce(nullif(p->>'intervalo', '')::int, 1), nullif(p->>'data_inicio', '')::date,
    nullif(p->>'data_fim', '')::date, nullif(p->>'dia_preferido', '')::int,
    ck_hoje(), ck_hoje() + 3660, p_qtd) d;
$$;
