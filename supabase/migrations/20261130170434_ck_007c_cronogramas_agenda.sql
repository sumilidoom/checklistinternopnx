-- ck_007c_cronogramas_agenda — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

create or replace function ck__cr_ocorrencia(p_id uuid, out o ck_ocorrencias, out t ck_tarefas)
language plpgsql security definer set search_path = public as $$
begin
  select * into o from ck_ocorrencias where id = p_id for update;
  if not found then raise exception 'Data do cronograma não encontrada.'; end if;
  select * into t from ck_tarefas where id = o.tarefa_id;
end $$;
create or replace function ck_cr_reprogramar(p_ocorrencia uuid, p_nova date, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from ck__cr_ocorrencia(p_ocorrencia);
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from (r.t).setor_executor_id then
    raise exception 'Só o setor que executa pode reprogramar.';
  end if;
  if (r.o).status not in ('prevista','atrasada') then raise exception 'Esta data já foi registrada.'; end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Informe o motivo da reprogramação.'; end if;
  if p_nova is null then raise exception 'Escolha a nova data.'; end if;
  insert into ck_reprogramacoes (ocorrencia_id, data_anterior, nova_data, motivo, usuario_id)
  values (p_ocorrencia, (r.o).data_prevista, p_nova, trim(p_motivo), auth.uid());
  update ck_ocorrencias
     set data_prevista = p_nova, reprogramacoes = reprogramacoes + 1,
         status = case when p_nova + (r.t).tolerancia_dias >= ck_hoje() then 'prevista' else status end
   where id = p_ocorrencia;
end $$;
create or replace function ck_cr_nao_feita(p_ocorrencia uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from ck__cr_ocorrencia(p_ocorrencia);
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from (r.t).setor_executor_id then
    raise exception 'Só o setor que executa pode marcar como não feita.';
  end if;
  if (r.o).status not in ('prevista','atrasada') then raise exception 'Esta data já foi registrada.'; end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Informe por que não foi feita.'; end if;
  update ck_ocorrencias set status = 'nao_feita', motivo_nao_feita = trim(p_motivo) where id = p_ocorrencia;
  perform ck_cr_gerar((r.t).id, false);
end $$;
create or replace function ck_cr_registrar_execucao(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid := (p->>'id')::uuid;
  r       record;
  e       ck_equipamentos%rowtype;
  v_quando timestamptz;
  v_dia   date;
  v_prazo boolean;
  v_prob  boolean := coalesce((p->>'teve_problema')::boolean, false);
  v_desc  text := nullif(trim(coalesce(p->>'problema_descricao', '')), '');
  v_audio text := nullif(p->>'problema_audio_url', '');
  a       jsonb;
begin
  if not ck_eh_usuario() then raise exception 'Faça login de novo para enviar.'; end if;
  if exists (select 1 from ck_exec_cron where id = v_id) then
    return (select jsonb_build_object('id', id, 'no_prazo', no_prazo, 'repetido', true) from ck_exec_cron where id = v_id);
  end if;
  select * into r from ck__cr_ocorrencia((p->>'ocorrencia_id')::uuid);
  select * into e from ck_equipamentos where id = (r.t).equipamento_id;
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from (r.t).setor_executor_id then
    raise exception 'Só o setor que executa pode registrar esta tarefa.';
  end if;
  if (r.o).status not in ('prevista','atrasada') then raise exception 'Esta data já foi registrada.'; end if;
  if nullif(trim(coalesce(p->>'executado_por', '')), '') is null then raise exception 'Informe quem executou.'; end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(p->'anexos', '[]')) x where x->>'tipo' = 'depois') then
    raise exception 'Falta a foto de como ficou.';
  end if;
  if (r.t).terceirizada and not exists (select 1 from jsonb_array_elements(coalesce(p->'anexos', '[]')) x where x->>'tipo' = 'certificado') then
    raise exception 'Serviço terceirizado: anexe o certificado ou laudo.';
  end if;
  if v_prob then
    if v_desc is null and v_audio is null then raise exception 'Conte qual foi o problema (texto ou áudio).'; end if;
    if not exists (select 1 from jsonb_array_elements(coalesce(p->'anexos', '[]')) x where x->>'tipo' = 'problema') then
      raise exception 'Falta a foto do problema.';
    end if;
  end if;
  v_quando := least(coalesce((p->>'executado_em')::timestamptz, now()), now() + interval '5 minutes');
  v_dia := (v_quando at time zone 'America/Fortaleza')::date;
  v_prazo := v_dia <= (r.o).data_original + (r.t).tolerancia_dias;
  insert into ck_exec_cron (id, ocorrencia_id, registrado_por, executado_em, executado_por, passos_marcados, observacao,
                            teve_problema, problema_descricao, problema_audio_url, copia_titulo, copia_passos, no_prazo)
  values (v_id, (r.o).id, auth.uid(), v_quando, trim(p->>'executado_por'), coalesce(p->'passos_marcados', '[]'),
          nullif(trim(coalesce(p->>'observacao', '')), ''), v_prob, v_desc, v_audio, (r.t).titulo, (r.t).passos, v_prazo);
  for a in select * from jsonb_array_elements(coalesce(p->'anexos', '[]')) loop
    insert into ck_cr_anexos (exec_id, tipo, url) values (v_id, a->>'tipo', a->>'url');
  end loop;
  update ck_ocorrencias
     set status = case when v_prazo then 'feita' else 'feita_atraso' end,
         verificacao = case when (r.t).exige_verificacao then 'pendente' end
   where id = (r.o).id;
  if (r.t).exige_verificacao then
    perform ck_alertar(array(select ck_destinatarios(array[ck_setor_por_codigo('qualidade')], false)),
      'cr_verificacao', 'Tarefa aguardando verificação', (r.t).titulo || ' (' || e.nome || ')',
      '#/cronogramas/ocorrencia/' || (r.o).id, 'cr_verif:' || v_id);
  end if;
  if v_prob then
    perform ck_alertar(array(select ck_destinatarios(array[e.setor_id], true)),
      'cr_problema', 'Problema encontrado no cronograma', e.nome || ': ' || coalesce(v_desc, 'ver áudio'),
      '#/cronogramas/ocorrencia/' || (r.o).id, 'cr_prob:' || v_id);
  end if;
  if (r.t).base_calculo = 'ultima_execucao' then perform ck_cr_gerar((r.t).id, false); end if;
  return jsonb_build_object('id', v_id, 'no_prazo', v_prazo, 'repetido', false);
end $$;
create or replace function ck_cr_verificar(p_exec uuid, p_resultado text, p_motivo text, p_foto text) returns void
language plpgsql security definer set search_path = public as $$
declare x ck_exec_cron%rowtype; o ck_ocorrencias%rowtype;
begin
  if not ck_eh_gerencia() and coalesce(ck_meu_setor_codigo(), '') <> 'qualidade' then
    raise exception 'Só a Qualidade pode verificar.';
  end if;
  select * into x from ck_exec_cron where id = p_exec;
  if not found then raise exception 'Execução não encontrada.'; end if;
  select * into o from ck_ocorrencias where id = x.ocorrencia_id for update;
  if o.verificacao is distinct from 'pendente' then raise exception 'Esta tarefa não está aguardando verificação.'; end if;
  if p_resultado = 'reprovada' and (nullif(trim(coalesce(p_motivo, '')), '') is null or nullif(p_foto, '') is null) then
    raise exception 'Para reprovar, informe o motivo e tire a foto.';
  end if;
  if p_resultado not in ('aprovada','reprovada') then raise exception 'Resultado inválido.'; end if;
  insert into ck_verificacoes (exec_id, resultado, motivo, foto_url, verificado_por)
  values (p_exec, p_resultado, nullif(trim(coalesce(p_motivo, '')), ''), nullif(p_foto, ''), auth.uid());
  if p_resultado = 'aprovada' then
    update ck_ocorrencias set verificacao = 'aprovada' where id = o.id;
  else
    update ck_ocorrencias set verificacao = 'reprovada', status = 'atrasada' where id = o.id;
    perform ck_alertar(array(select ck_destinatarios(array[(select setor_executor_id from ck_tarefas where id = o.tarefa_id)], true)),
      'cr_atraso', 'Tarefa reprovada pela Qualidade', (select titulo from ck_tarefas where id = o.tarefa_id) || ': ' || trim(p_motivo),
      '#/cronogramas/ocorrencia/' || o.id, 'cr_reprov:' || p_exec);
  end if;
end $$;
create or replace function ck_cr_rotina() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje  date := v_agora::date;
  r       record;
  v_atr   int := 0;
begin
  for r in select id from ck_equipamentos where status = 'pausado' and pausado_ate is not null and pausado_ate < v_hoje loop
    update ck_equipamentos set status = 'ativo', pausado_ate = null, atualizado_em = now() where id = r.id;
    perform ck_cr_gerar(t.id, true) from ck_tarefas t where t.equipamento_id = r.id;
  end loop;
  for r in select id from ck_tarefas where status = 'pausada' and pausado_ate is not null and pausado_ate < v_hoje loop
    update ck_tarefas set status = 'ativa', pausado_ate = null, atualizado_em = now() where id = r.id;
    perform ck_cr_gerar(r.id, true);
  end loop;
  perform ck_cr_gerar(t.id, false) from ck_tarefas t join ck_equipamentos e on e.id = t.equipamento_id
   where t.status <> 'arquivada' and e.status <> 'arquivado';
  for r in
    update ck_ocorrencias o set status = 'atrasada'
      from ck_tarefas t, ck_equipamentos e
     where t.id = o.tarefa_id and e.id = t.equipamento_id
       and o.status = 'prevista' and o.data_prevista + t.tolerancia_dias < v_hoje
       and t.status = 'ativa' and e.status = 'ativo'
    returning o.id, t.titulo, e.nome, t.setor_executor_id
  loop
    perform ck_alertar(array(select ck_destinatarios(array[r.setor_executor_id], true)),
      'cr_atraso', 'Tarefa do cronograma atrasada', r.titulo || ' (' || r.nome || ')',
      '#/cronogramas/ocorrencia/' || r.id, 'cr_atr:' || r.id);
    v_atr := v_atr + 1;
  end loop;
  if extract(hour from v_agora) >= 6 then
    for r in
      select t.setor_executor_id, count(*) as qtd, string_agg(t.titulo, '; ' order by t.titulo) as lista
        from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
       where o.data_prevista = v_hoje and o.status = 'prevista' and t.status = 'ativa' and e.status = 'ativo'
       group by t.setor_executor_id
    loop
      perform ck_alertar(array(select ck_destinatarios(array[r.setor_executor_id], false)),
        'cr_dia', 'Cronograma de hoje: ' || r.qtd || case when r.qtd = 1 then ' tarefa' else ' tarefas' end,
        left(r.lista, 300), '#/cronogramas/agenda/hoje', 'cr_dia:' || r.setor_executor_id || ':' || v_hoje);
    end loop;
    for r in
      select o.id, t.titulo, e.nome, t.setor_executor_id, e.setor_id, o.data_prevista
        from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
       where o.data_prevista = v_hoje + 2 and o.status = 'prevista' and t.para_maquina and t.status = 'ativa' and e.status = 'ativo'
    loop
      perform ck_alertar(array(select ck_destinatarios(array[r.setor_executor_id, r.setor_id], false)),
        'cr_parada', 'Máquina vai parar em 2 dias', r.nome || ': ' || r.titulo || ' em ' || to_char(r.data_prevista, 'DD/MM'),
        '#/cronogramas/ocorrencia/' || r.id, 'cr_parada:' || r.id || ':' || r.data_prevista);
    end loop;
  end if;
  return jsonb_build_object('atrasadas_novas', v_atr);
end $$;
