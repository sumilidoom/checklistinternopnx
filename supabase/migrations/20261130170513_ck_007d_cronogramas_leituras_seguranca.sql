-- ck_007d_cronogramas_leituras_seguranca — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

create or replace function ck_cr_plano() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not ck_eh_usuario() then raise exception 'Sem acesso.'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.equip_nome, x.titulo), '[]') from (
    select t.*, e.nome as equip_nome, e.codigo as equip_codigo, e.status as equip_status, e.setor_id as equip_setor_id,
           (select min(o.data_prevista) from ck_ocorrencias o where o.tarefa_id = t.id and o.status = 'prevista') as proxima,
           (select count(*) from ck_ocorrencias o where o.tarefa_id = t.id and o.status = 'atrasada') as atrasadas,
           (select count(*) from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id where o.tarefa_id = t.id) as execucoes
      from ck_tarefas t join ck_equipamentos e on e.id = t.equipamento_id) x);
end $$;
create or replace function ck_cr_equipamentos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not ck_eh_usuario() then raise exception 'Sem acesso.'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.nome), '[]') from (
    select e.*,
           (select count(*) from ck_tarefas t where t.equipamento_id = e.id and t.status <> 'arquivada') as tarefas,
           (select count(*) from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id
             where t.equipamento_id = e.id and o.status = 'atrasada' and t.status = 'ativa') as atrasadas,
           (select max(x.executado_em) from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id
                                       join ck_tarefas t on t.id = o.tarefa_id where t.equipamento_id = e.id) as ultima_execucao,
           (select count(*) from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id
                                join ck_tarefas t on t.id = o.tarefa_id where t.equipamento_id = e.id) as execucoes
      from ck_equipamentos e) x);
end $$;
create or replace function ck_cr_resumo(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_hoje date := ck_hoje();
begin
  if not ck_eh_usuario() then raise exception 'Sem acesso.'; end if;
  return (
    with base as (
      select o.*, t.tipo, t.tolerancia_dias, t.titulo, e.nome as equip
        from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
       where o.data_original between p_ini and p_fim and t.status <> 'arquivada' and o.status <> 'pausada'
    ),
    por_tipo as (
      select tipo,
        count(*) filter (where data_original + tolerancia_dias < v_hoje or status in ('feita','feita_atraso','nao_feita')) as vencidas,
        count(*) filter (where status = 'feita') as no_prazo,
        count(*) filter (where status = 'feita_atraso') as com_atraso,
        count(*) filter (where status = 'nao_feita') as nao_feitas,
        sum(reprogramacoes) as reprogramacoes
      from base group by tipo
    )
    select jsonb_build_object(
      'tipos', (select coalesce(jsonb_agg(jsonb_build_object('tipo', tipo, 'vencidas', vencidas, 'no_prazo', no_prazo,
                  'com_atraso', com_atraso, 'nao_feitas', nao_feitas, 'reprogramacoes', reprogramacoes,
                  'cumprimento', case when vencidas > 0 then round(no_prazo::numeric / vencidas * 100) end)), '[]') from por_tipo),
      'atrasadas', (select count(*) from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
                     where o.status = 'atrasada' and t.status = 'ativa' and e.status = 'ativo'),
      'hoje', (select count(*) from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
                where o.data_prevista = v_hoje and o.status = 'prevista' and t.status = 'ativa' and e.status = 'ativo'),
      'aguardando_verificacao', (select count(*) from ck_ocorrencias where verificacao = 'pendente'),
      'reprogramacoes', (select coalesce(sum(reprogramacoes), 0) from base),
      'problemas', (select coalesce(jsonb_agg(jsonb_build_object('ocorrencia_id', x.ocorrencia_id, 'titulo', x.copia_titulo,
                     'equip', e.nome, 'quando', x.executado_em, 'descricao', x.problema_descricao) order by x.executado_em desc), '[]')
                     from (select * from ck_exec_cron where teve_problema and executado_em >= p_ini order by executado_em desc limit 10) x
                     join ck_ocorrencias o on o.id = x.ocorrencia_id join ck_tarefas t on t.id = o.tarefa_id
                     join ck_equipamentos e on e.id = t.equipamento_id)
    ));
end $$;
create or replace function ck_cr_importar(p_linhas jsonb, p_aplicar boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l jsonb; t ck_tarefas%rowtype; v_eq uuid; v_erro text;
  v_criar int := 0; v_atual int := 0; v_arq int := 0; v_eq_novos int := 0;
  v_erros jsonb := '[]'; v_novos_eq text[] := '{}';
begin
  if not ck_eh_gerencia() then raise exception 'Só a gerência pode importar o plano.'; end if;
  for l in select * from jsonb_array_elements(p_linhas) loop
    v_erro := null; t := null; v_eq := null;
    begin
      if nullif(l->>'codigo', '') is not null then
        select * into t from ck_tarefas where codigo = upper(trim(l->>'codigo'));
        if not found then raise exception 'Código % não existe.', l->>'codigo'; end if;
      end if;
      if upper(coalesce(l->>'acao', '')) = 'ARQUIVAR' then
        if t.id is null then raise exception 'Para arquivar, informe o código da tarefa.'; end if;
        if p_aplicar then perform ck_cr_status_tarefa(t.id, 'arquivar'); end if;
        v_arq := v_arq + 1;
        continue;
      end if;
      if nullif(trim(coalesce(l->>'titulo', '')), '') is null then raise exception 'Falta o nome da tarefa.'; end if;
      if coalesce(l->>'tipo', '') not in ('limpeza','preventiva') then raise exception 'Tipo inválido (use Limpeza programada ou Manutenção preventiva).'; end if;
      if coalesce(l->>'frequencia', '') not in ('unica','semanal','quinzenal','mensal','bimestral','trimestral','semestral','anual','dias','semanas','meses') then
        raise exception 'Frequência inválida.';
      end if;
      if nullif(l->>'data_inicio', '') is null then raise exception 'Falta a data de início.'; end if;
      if nullif(l->>'setor_executor_id', '') is null then raise exception 'Setor que executa inválido.'; end if;
      if nullif(trim(coalesce(l->>'equipamento', '')), '') is null then raise exception 'Falta o equipamento/área.'; end if;
      select id into v_eq from ck_equipamentos where lower(nome) = lower(trim(l->>'equipamento')) and status <> 'arquivado' limit 1;
      if v_eq is null then
        if nullif(l->>'setor_local_id', '') is null then raise exception 'Equipamento novo: informe o setor onde fica.'; end if;
        if not (lower(trim(l->>'equipamento')) = any(v_novos_eq)) then
          v_novos_eq := v_novos_eq || lower(trim(l->>'equipamento'));
          v_eq_novos := v_eq_novos + 1;
        end if;
        if p_aplicar then
          v_eq := ck_cr_salvar_equipamento(jsonb_build_object('nome', trim(l->>'equipamento'), 'tipo', 'maquina',
                                                             'setor_id', l->>'setor_local_id'));
        end if;
      end if;
      if p_aplicar then
        perform ck_cr_salvar_tarefa(l || jsonb_build_object('id', t.id, 'equipamento_id', v_eq));
      end if;
      if t.id is null then v_criar := v_criar + 1; else v_atual := v_atual + 1; end if;
    exception when others then
      v_erros := v_erros || jsonb_build_object('linha', l->>'linha', 'erro', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('criar', v_criar, 'atualizar', v_atual, 'arquivar', v_arq,
                            'equipamentos_novos', v_eq_novos, 'erros', v_erros);
end $$;
create or replace function ck_cr_atrasadas_tipo(p_tipo text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('titulo', t.titulo, 'equip', e.nome, 'data', o.data_prevista) order by o.data_prevista), '[]')
    from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
   where o.status = 'atrasada' and t.status = 'ativa' and e.status = 'ativo' and t.tipo = p_tipo;
$$;
alter table ck_equipamentos   enable row level security;
alter table ck_tarefas        enable row level security;
alter table ck_ocorrencias    enable row level security;
alter table ck_reprogramacoes enable row level security;
alter table ck_exec_cron      enable row level security;
alter table ck_cr_anexos      enable row level security;
alter table ck_verificacoes   enable row level security;
alter table ck_historico      enable row level security;
do $$
declare t text;
begin
  foreach t in array array['ck_equipamentos','ck_tarefas','ck_ocorrencias','ck_reprogramacoes','ck_exec_cron','ck_cr_anexos','ck_verificacoes'] loop
    execute format('drop policy if exists %I on %I', t || '_ler', t);
    execute format('create policy %I on %I for select to authenticated using ((select ck_eh_usuario()))', t || '_ler', t);
  end loop;
end $$;
drop policy if exists ck_historico_ler on ck_historico;
create policy ck_historico_ler on ck_historico for select to authenticated using ((select ck_eh_gerencia()));
drop policy if exists ck_comentarios_ler on ck_comentarios;
create policy ck_comentarios_ler on ck_comentarios for select to authenticated
  using ((execucao_id is not null and exists (select 1 from ck_execucoes e where e.id = ck_comentarios.execucao_id))
      or (pendencia_id is not null and exists (select 1 from ck_pendencias p where p.id = ck_comentarios.pendencia_id))
      or (exec_cron_id is not null and (select ck_eh_usuario())));
drop policy if exists ck_comentarios_criar on ck_comentarios;
create policy ck_comentarios_criar on ck_comentarios for insert to authenticated
  with check (usuario_id = (select auth.uid())
     and ((execucao_id is not null and exists (select 1 from ck_execucoes e where e.id = execucao_id))
       or (pendencia_id is not null and exists (select 1 from ck_pendencias p where p.id = pendencia_id))
       or (exec_cron_id is not null and (select ck_eh_usuario()))));
drop policy if exists ck_storage_enviar on storage.objects;
create policy ck_storage_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'ck-evidencias' and (
        (select ck_eh_gerencia())
     or (storage.foldername(name))[1] = (select ck_meu_setor())::text
     or ((storage.foldername(name))[1] = 'cron' and (select ck_eh_usuario()))));
drop policy if exists ck_storage_atualizar on storage.objects;
create policy ck_storage_atualizar on storage.objects for update to authenticated
  using (bucket_id = 'ck-evidencias' and (
        (select ck_eh_gerencia())
     or (storage.foldername(name))[1] = (select ck_meu_setor())::text
     or ((storage.foldername(name))[1] = 'cron' and (select ck_eh_usuario()))));
drop policy if exists ck_storage_ler on storage.objects;
create policy ck_storage_ler on storage.objects for select to authenticated
  using (bucket_id = 'ck-evidencias' and (
        (select ck_eh_gerencia())
     or (storage.foldername(name))[1] in ('referencia', (select ck_meu_setor())::text)
     or ((storage.foldername(name))[1] = 'cron' and (select ck_eh_usuario()))
     or exists (select 1 from ck_pendencias p
                 where storage.objects.name in (p.foto_antes_url, p.foto_depois_url, p.audio_url))));
grant usage on sequence ck_equip_seq, ck_tarefa_seq to authenticated;
revoke execute on function ck_cr_rotina(), ck_cr_gerar(uuid, boolean) from public, anon, authenticated;
