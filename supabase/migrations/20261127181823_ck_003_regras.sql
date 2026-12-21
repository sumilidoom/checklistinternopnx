-- =====================================================================
-- 003 - Regras de negócio
--   ck_enviar_execucao   recebe o checklist preenchido (também quando sai da fila offline)
--   ck_pendencia_*       mudanças de status das pendências
--   ck_verificar_*       rotinas agendadas de atraso e vencimento
--   ck_painel            números do painel da gerência
-- =====================================================================

insert into ck_config (chave, valor, descricao) values
  ('prazo_critico_horas', '24', 'Prazo padrão (horas) de pendência de item crítico'),
  ('prazo_normal_horas',  '72', 'Prazo padrão (horas) das demais pendências'),
  ('atraso_gerencia_horas', '2', 'Horas depois do fim da janela para avisar a Gerência de checklist não enviado')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------
-- Classificação de número: dentro (true) / fora (false) do padrão
-- ---------------------------------------------------------------------
create or replace function ck_dentro_padrao(p_valor numeric, p_min numeric, p_max numeric)
returns boolean language sql immutable as $$
  select (p_min is null or p_valor >= p_min) and (p_max is null or p_valor <= p_max);
$$;

-- ---------------------------------------------------------------------
-- Envio do checklist
-- p = {
--   id, checklist_id, hora_aparelho,
--   respostas: [{ pergunta_id, resposta, valor_numerico, descricao, audio_url,
--                 resolvido_na_hora, setor_responsavel,
--                 fotos: [{tipo, url}] }]
-- }
-- ---------------------------------------------------------------------
create or replace function ck_enviar_execucao(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid        uuid := auth.uid();
  v_perfil     ck_perfis%rowtype;
  v_ck         ck_checklists%rowtype;
  v_exec_id    uuid := (p->>'id')::uuid;
  v_hora       timestamptz;
  v_local      timestamp;
  v_r          jsonb;
  v_f          jsonb;
  v_q          ck_perguntas%rowtype;
  v_resp       text;
  v_valor      numeric;
  v_desc       text;
  v_audio      text;
  v_resolvido  boolean;
  v_setor_resp uuid;
  v_resp_id    uuid;
  v_foto_prob  text;
  v_foto_dep   text;
  v_tem_foto   boolean;
  v_soma_ok    numeric := 0;
  v_soma_tot   numeric := 0;
  v_qtd_ok     int := 0;
  v_qtd_prob   int := 0;
  v_qtd_na     int := 0;
  v_critico    boolean := false;
  v_nota       numeric;
  v_semaforo   text;
  v_pend_id    uuid;
  v_prazo      timestamptz;
  v_temp       boolean;
  v_setor_nome text;
  v_link       text;
  v_vistos     uuid[] := '{}';
begin
  if v_uid is null then
    raise exception 'Faça login de novo para enviar.';
  end if;

  select * into v_perfil from ck_perfis where id = v_uid and ativo;
  if not found then
    raise exception 'Seu usuário não está ativo no Checklist. Fale com a gerência.';
  end if;

  -- já recebido antes (reenvio da fila offline): devolve o mesmo resultado
  if exists (select 1 from ck_execucoes where id = v_exec_id) then
    return (select jsonb_build_object('id', id, 'nota', nota, 'semaforo', semaforo, 'repetido', true)
              from ck_execucoes where id = v_exec_id);
  end if;

  select * into v_ck from ck_checklists where id = (p->>'checklist_id')::uuid;
  if not found then
    raise exception 'Checklist não encontrado.';
  end if;
  if v_perfil.perfil <> 'gerencia' and v_ck.setor_id is distinct from v_perfil.setor_id then
    raise exception 'Este checklist é de outro setor.';
  end if;

  if jsonb_array_length(coalesce(p->'respostas', '[]')) = 0 then
    raise exception 'O checklist está sem respostas.';
  end if;

  -- hora: a do aparelho (pode ter sido preenchido sem internet), sem aceitar hora no futuro
  v_hora  := least(coalesce((p->>'hora_aparelho')::timestamptz, now()), now() + interval '5 minutes');
  v_local := v_hora at time zone 'America/Fortaleza';

  insert into ck_execucoes (id, checklist_id, versao, setor_id, usuario_id, hora_aparelho,
                            data_ref, dentro_janela)
  values (v_exec_id, v_ck.id, v_ck.versao, v_ck.setor_id, v_uid, v_hora, v_local::date,
          v_local::time between v_ck.janela_inicio and v_ck.janela_fim
          and extract(dow from v_local)::smallint = any(v_ck.dias_semana));

  select nome into v_setor_nome from ck_setores where id = v_ck.setor_id;

  for v_r in select * from jsonb_array_elements(p->'respostas') loop
    select * into v_q from ck_perguntas where id = (v_r->>'pergunta_id')::uuid and checklist_id = v_ck.id;
    if not found then
      raise exception 'Pergunta % não pertence a este checklist.', v_r->>'pergunta_id';
    end if;
    if v_q.id = any(v_vistos) then
      raise exception 'Pergunta respondida duas vezes: %', v_q.texto;
    end if;
    v_vistos := v_vistos || v_q.id;

    v_resp      := nullif(v_r->>'resposta', '');
    v_valor     := nullif(v_r->>'valor_numerico', '')::numeric;
    v_desc      := nullif(trim(coalesce(v_r->>'descricao', '')), '');
    v_audio     := nullif(v_r->>'audio_url', '');
    v_resolvido := (v_r->>'resolvido_na_hora')::boolean;
    v_setor_resp:= nullif(v_r->>'setor_responsavel', '')::uuid;

    -- classifica a resposta conforme o tipo da pergunta
    if v_q.tipo = 'informativo' then
      v_resp := null;
    elsif v_resp = 'na' then
      if not v_q.permite_na then
        raise exception '"Não usamos hoje" não vale para: %', v_q.texto;
      end if;
      v_valor := null;
    elsif v_q.tipo = 'numero' then
      if v_valor is null then
        raise exception 'Digite o número em: %', v_q.texto;
      end if;
      v_resp := case when ck_dentro_padrao(v_valor, v_q.valor_min, v_q.valor_max) then 'ok' else 'problema' end;
    elsif v_resp not in ('ok', 'problema') or v_resp is null then
      raise exception 'Resposta faltando em: %', v_q.texto;
    end if;

    -- fotos informadas
    select max(f->>'url') filter (where f->>'tipo' = 'problema'),
           max(f->>'url') filter (where f->>'tipo' = 'depois'),
           count(*) > 0
      into v_foto_prob, v_foto_dep, v_tem_foto
      from jsonb_array_elements(coalesce(v_r->'fotos', '[]')) f;

    -- regras de quando é "Tem problema"
    if v_resp = 'problema' then
      if v_desc is null and v_audio is null then
        raise exception 'Conte o que aconteceu (texto ou áudio) em: %', v_q.texto;
      end if;
      if v_foto_prob is null then
        raise exception 'Falta a foto do problema em: %', v_q.texto;
      end if;
      if v_resolvido is null then
        raise exception 'Responda se conseguiu resolver em: %', v_q.texto;
      end if;
      if v_resolvido and v_foto_dep is null then
        raise exception 'Falta a foto de como ficou em: %', v_q.texto;
      end if;
      if not v_resolvido and (v_setor_resp is null or not exists (select 1 from ck_setores where id = v_setor_resp and ativo)) then
        raise exception 'Escolha quem precisa resolver em: %', v_q.texto;
      end if;
    else
      v_resolvido := null;
      v_setor_resp := null;
    end if;

    if v_q.foto_obrigatoria = 'sempre' and coalesce(v_resp, '') <> 'na' and not v_tem_foto then
      raise exception 'Esta pergunta pede foto: %', v_q.texto;
    end if;

    insert into ck_respostas (execucao_id, pergunta_id, ordem_copia, texto_pergunta_copia, tipo_copia,
                              unidade_copia, valor_min_copia, valor_max_copia, peso_copia, critico_copia,
                              resposta, valor_numerico, descricao, audio_url, resolvido_na_hora)
    values (v_exec_id, v_q.id, v_q.ordem, v_q.texto, v_q.tipo, v_q.unidade, v_q.valor_min, v_q.valor_max,
            v_q.peso, v_q.critico, v_resp, v_valor, v_desc, v_audio, v_resolvido)
    returning id into v_resp_id;

    for v_f in select * from jsonb_array_elements(coalesce(v_r->'fotos', '[]')) loop
      insert into ck_fotos (resposta_id, tipo, url) values (v_resp_id, v_f->>'tipo', v_f->>'url');
    end loop;

    -- pontuação
    if v_resp = 'ok' then
      v_soma_ok := v_soma_ok + v_q.peso; v_soma_tot := v_soma_tot + v_q.peso; v_qtd_ok := v_qtd_ok + 1;
    elsif v_resp = 'problema' then
      v_soma_tot := v_soma_tot + v_q.peso; v_qtd_prob := v_qtd_prob + 1;
      if v_q.critico then v_critico := true; end if;
    elsif v_resp = 'na' then
      v_qtd_na := v_qtd_na + 1;
    end if;

    -- pendência + alertas
    if v_resp = 'problema' then
      if v_resolvido then
        -- resolvido na hora: pendência já nasce fechada
        insert into ck_pendencias (resposta_id, execucao_id, setor_origem, setor_responsavel, aberta_por,
                                   titulo, descricao, audio_url, foto_antes_url, prazo, status, critico,
                                   resolucao_texto, foto_depois_url, resolvida_por, resolvida_em,
                                   confirmada_por, confirmada_em)
        values (v_resp_id, v_exec_id, v_ck.setor_id, v_ck.setor_id, v_uid,
                v_q.texto, v_desc, v_audio, v_foto_prob, now(), 'confirmada', v_q.critico,
                'Resolvido na hora pelo gestor.', v_foto_dep, v_uid, now(), v_uid, now());
      else
        v_prazo := now() + make_interval(hours => case when v_q.critico
                     then ck_config_num('prazo_critico_horas', 24)::int
                     else ck_config_num('prazo_normal_horas', 72)::int end);
        insert into ck_pendencias (resposta_id, execucao_id, setor_origem, setor_responsavel, aberta_por,
                                   titulo, descricao, audio_url, foto_antes_url, prazo, status, critico)
        values (v_resp_id, v_exec_id, v_ck.setor_id, v_setor_resp, v_uid,
                v_q.texto, v_desc, v_audio, v_foto_prob, v_prazo, 'aberta', v_q.critico)
        returning id into v_pend_id;

        perform ck_alertar(array(select ck_destinatarios(array[v_setor_resp], false)),
          'pendencia_aberta', 'Nova pendência para o seu setor',
          v_setor_nome || ': ' || v_q.texto, '#/pendencias/' || v_pend_id, 'pend:' || v_pend_id);
      end if;

      v_link := '#/execucao/' || v_exec_id;
      v_temp := v_q.tipo = 'numero' and coalesce(v_q.unidade, '') ~* '°\s*c|ºc|graus';
      if v_temp then
        perform ck_alertar(array(select ck_destinatarios(array[ck_setor_por_codigo('qualidade'),
                                                                ck_setor_por_codigo('manutencao'),
                                                                v_ck.setor_id], true)),
          'temperatura', 'Temperatura fora do padrão',
          v_setor_nome || ': ' || v_q.texto || ' = ' || v_valor || coalesce(' ' || v_q.unidade, ''),
          v_link, 'temp:' || v_resp_id);
      elsif v_q.critico then
        perform ck_alertar(array(select ck_destinatarios(array[v_ck.setor_id], true)),
          'critico', 'Item crítico com problema',
          v_setor_nome || ': ' || v_q.texto, v_link, 'crit:' || v_resp_id);
      end if;
    end if;
  end loop;

  -- nota = pesos OK / pesos respondidos x 100 (crítico com problema limita a 74)
  if v_soma_tot > 0 then
    v_nota := round(v_soma_ok / v_soma_tot * 100, 1);
    if v_critico then v_nota := least(v_nota, 74); end if;
    v_semaforo := case when v_nota >= 90 then 'verde' when v_nota >= 75 then 'amarelo' else 'vermelho' end;
  end if;

  update ck_execucoes
     set nota = v_nota, semaforo = v_semaforo, teve_critico = v_critico,
         qtd_ok = v_qtd_ok, qtd_problema = v_qtd_prob, qtd_na = v_qtd_na
   where id = v_exec_id;

  return jsonb_build_object('id', v_exec_id, 'nota', v_nota, 'semaforo', v_semaforo, 'repetido', false);
end $$;

-- ---------------------------------------------------------------------
-- Pendências: mudanças de status
-- Aberta -> Em andamento -> Resolvida -> Confirmada | Reaberta
-- ---------------------------------------------------------------------
create or replace function ck__pendencia_para_mudar(p_id uuid) returns ck_pendencias
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype;
begin
  select * into v from ck_pendencias where id = p_id for update;
  if not found or not ck_pode_ver_pendencia(p_id) then
    raise exception 'Pendência não encontrada.';
  end if;
  return v;
end $$;

create or replace function ck_pendencia_iniciar(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
begin
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from v.setor_responsavel then
    raise exception 'Só o setor responsável pode mudar esta pendência.';
  end if;
  if v.status not in ('aberta', 'reaberta') then
    raise exception 'Esta pendência já está %.', replace(v.status, '_', ' ');
  end if;
  update ck_pendencias set status = 'em_andamento', atualizado_em = now() where id = p_id;
end $$;

create or replace function ck_pendencia_resolver(p_id uuid, p_texto text, p_foto_url text) returns void
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
begin
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from v.setor_responsavel then
    raise exception 'Só o setor responsável pode resolver esta pendência.';
  end if;
  if v.status not in ('aberta', 'em_andamento', 'reaberta') then
    raise exception 'Esta pendência já está %.', v.status;
  end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null then
    raise exception 'Escreva o que foi feito.';
  end if;
  if nullif(p_foto_url, '') is null then
    raise exception 'Falta a foto de como ficou.';
  end if;
  update ck_pendencias
     set status = 'resolvida', resolucao_texto = trim(p_texto), foto_depois_url = p_foto_url,
         resolvida_por = auth.uid(), resolvida_em = now(), atualizado_em = now()
   where id = p_id;
  perform ck_alertar(array[v.aberta_por], 'pendencia_resolvida', 'Pendência resolvida: confira',
    v.titulo, '#/pendencias/' || p_id, 'resolv:' || p_id || ':' || extract(epoch from now())::bigint);
end $$;

create or replace function ck_pendencia_confirmar(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
begin
  if not ck_eh_gerencia() and auth.uid() is distinct from v.aberta_por then
    raise exception 'Só quem abriu a pendência pode confirmar.';
  end if;
  if v.status <> 'resolvida' then
    raise exception 'Só dá para confirmar pendência resolvida.';
  end if;
  update ck_pendencias
     set status = 'confirmada', confirmada_por = auth.uid(), confirmada_em = now(), atualizado_em = now()
   where id = p_id;
end $$;

create or replace function ck_pendencia_reabrir(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
begin
  if not ck_eh_gerencia() and auth.uid() is distinct from v.aberta_por then
    raise exception 'Só quem abriu a pendência pode reabrir.';
  end if;
  if v.status <> 'resolvida' then
    raise exception 'Só dá para reabrir pendência resolvida.';
  end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escreva por que está reabrindo.';
  end if;
  update ck_pendencias
     set status = 'reaberta', resolvida_por = null, resolvida_em = null, atualizado_em = now(),
         prazo = greatest(prazo, now() + make_interval(hours => case when critico
                   then ck_config_num('prazo_critico_horas', 24)::int
                   else ck_config_num('prazo_normal_horas', 72)::int end))
   where id = p_id;
  insert into ck_comentarios (pendencia_id, usuario_id, texto)
  values (p_id, auth.uid(), 'Reaberta: ' || trim(p_motivo));
  perform ck_alertar(array(select ck_destinatarios(array[v.setor_responsavel], false)),
    'pendencia_reaberta', 'Pendência reaberta', v.titulo, '#/pendencias/' || p_id,
    'reab:' || p_id || ':' || extract(epoch from now())::bigint);
end $$;

create or replace function ck_pendencia_alterar_prazo(p_id uuid, p_prazo timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not ck_eh_gerencia() then
    raise exception 'Só a gerência altera prazo.';
  end if;
  update ck_pendencias set prazo = p_prazo, atualizado_em = now() where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Rotinas agendadas (ver 005_agendamentos.sql)
-- ---------------------------------------------------------------------
create or replace function ck_verificar_atrasos() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje  date := v_agora::date;
  v_ger   numeric := ck_config_num('atraso_gerencia_horas', 2);
  c       record;
  v_n     int := 0;
begin
  for c in
    select ck.*, s.nome as setor_nome
      from ck_checklists ck join ck_setores s on s.id = ck.setor_id
     where ck.ativo and s.ativo
       and extract(dow from v_hoje)::smallint = any(ck.dias_semana)
       and v_agora::time > ck.janela_fim
       and not exists (
             select 1 from ck_execucoes e
              where e.checklist_id = ck.id
                and e.data_ref >= case ck.frequencia
                                   when 'diario'  then v_hoje
                                   when 'semanal' then date_trunc('week', v_hoje)::date
                                   else date_trunc('month', v_hoje)::date end)
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Checklist não enviado', c.setor_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso:' || c.id || ':' || v_hoje);
    if v_agora::time > c.janela_fim + make_interval(hours => v_ger::int) then
      perform ck_alertar(array(select ck_destinatarios(null, true)),
        'atraso', 'Checklist não enviado', c.setor_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
        '#/painel', 'atraso_ger:' || c.id || ':' || v_hoje);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function ck_verificar_vencidas() returns int
language plpgsql security definer set search_path = public as $$
declare p record; v_n int := 0;
begin
  for p in
    select pe.*, s.nome as setor_nome from ck_pendencias pe join ck_setores s on s.id = pe.setor_responsavel
     where pe.status in ('aberta', 'em_andamento', 'reaberta') and pe.prazo < now()
  loop
    perform ck_alertar(array(select ck_destinatarios(array[p.setor_responsavel], true)),
      'pendencia_vencida', 'Pendência vencida', p.setor_nome || ': ' || p.titulo,
      '#/pendencias/' || p.id, 'venc:' || p.id || ':' || to_char(p.prazo, 'YYYYMMDDHH24MI'));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- Painel da Gerência
-- ---------------------------------------------------------------------
create or replace function ck_painel(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_hoje date := ck_hoje();
  v_fim_ef date := least(p_fim, v_hoje);
  v jsonb;
begin
  if not ck_eh_gerencia() then
    raise exception 'Painel disponível só para a gerência.';
  end if;

  with setores as (select * from ck_setores where ativo),
  cartoes as (
    select s.id, s.nome, s.codigo,
      (select round(avg(nota), 1) from ck_execucoes e where e.setor_id = s.id and e.data_ref = v_hoje) as nota_dia,
      (select round(avg(nota), 1) from ck_execucoes e where e.setor_id = s.id and e.data_ref >= date_trunc('week', v_hoje)::date) as nota_semana,
      (select round(avg(nota), 1) from ck_execucoes e where e.setor_id = s.id and e.data_ref >= date_trunc('month', v_hoje)::date) as nota_mes,
      (select round(avg(nota), 1) from ck_execucoes e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as nota_periodo
    from setores s
  ),
  evolucao as (
    select e.setor_id, e.data_ref, round(avg(e.nota), 1) as nota
      from ck_execucoes e
     where e.data_ref between p_ini and p_fim and e.nota is not null
     group by 1, 2
  ),
  top_perg as (
    select r.pergunta_id, max(r.texto_pergunta_copia) as texto, max(s.nome) as setor,
           count(*) filter (where r.resposta = 'problema') as problemas,
           count(*) filter (where r.resposta in ('ok', 'problema')) as respostas
      from ck_respostas r
      join ck_execucoes e on e.id = r.execucao_id
      join ck_setores s on s.id = e.setor_id
     where e.data_ref between p_ini and p_fim
     group by r.pergunta_id
    having count(*) filter (where r.resposta = 'problema') > 0
     order by problemas desc, respostas desc
     limit 10
  ),
  pend as (
    select s.id as setor_id, s.nome,
      count(p.*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta')) as abertas,
      count(p.*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta') and p.prazo < now()) as vencidas,
      count(p.*) filter (where p.status = 'resolvida') as aguardando_confirmacao
    from setores s left join ck_pendencias p on p.setor_responsavel = s.id
    group by s.id, s.nome
  ),
  dias as (select d::date as dia from generate_series(p_ini, v_fim_ef, interval '1 day') d),
  esperado as (
    -- quantos envios eram esperados por checklist no período
    select ck.id as checklist_id, ck.setor_id,
      case ck.frequencia
        when 'diario' then (select count(*) from dias where extract(dow from dia)::smallint = any(ck.dias_semana))
        when 'semanal' then (select count(distinct date_trunc('week', dia)) from dias where extract(dow from dia)::smallint = any(ck.dias_semana))
        else (select count(distinct date_trunc('month', dia)) from dias where extract(dow from dia)::smallint = any(ck.dias_semana))
      end as qtd
    from ck_checklists ck where ck.ativo
  ),
  aderencia as (
    select s.id as setor_id, s.nome as setor, coalesce(g.nome, '—') as gestor,
      coalesce((select sum(qtd) from esperado x where x.setor_id = s.id), 0) as esperados,
      (select count(*) from ck_execucoes e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as enviados,
      (select count(*) from ck_execucoes e where e.setor_id = s.id and e.data_ref between p_ini and p_fim and e.dentro_janela) as no_horario
    from setores s left join ck_perfis g on g.id = s.gestor_id
  )
  select jsonb_build_object(
    'setores',   (select coalesce(jsonb_agg(to_jsonb(c) order by c.nome), '[]') from cartoes c),
    'evolucao',  (select coalesce(jsonb_agg(to_jsonb(e) order by e.data_ref), '[]') from evolucao e),
    'top_perguntas', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from top_perg t),
    'pendencias',(select coalesce(jsonb_agg(to_jsonb(p) order by p.nome), '[]') from pend p),
    'aderencia', (select coalesce(jsonb_agg(jsonb_build_object(
                      'setor', a.setor, 'gestor', a.gestor, 'esperados', a.esperados,
                      'enviados', a.enviados, 'no_horario', a.no_horario,
                      'percentual', case when a.esperados > 0
                                         then round(least(a.no_horario, a.esperados)::numeric / a.esperados * 100, 0) end)
                    order by a.setor), '[]') from aderencia a)
  ) into v;
  return v;
end $$;

-- permissões de execução das funções públicas
revoke execute on function ck_verificar_atrasos(), ck_verificar_vencidas() from public, anon, authenticated;
grant execute on function ck_enviar_execucao(jsonb), ck_pendencia_iniciar(uuid),
  ck_pendencia_resolver(uuid, text, text), ck_pendencia_confirmar(uuid),
  ck_pendencia_reabrir(uuid, text), ck_pendencia_alterar_prazo(uuid, timestamptz),
  ck_painel(date, date) to authenticated;
