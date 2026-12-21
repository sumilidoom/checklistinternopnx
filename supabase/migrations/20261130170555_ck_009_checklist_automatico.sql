-- =====================================================================
-- 009 - Checklist: perguntas respondidas pelo sistema (cronograma em dia?)
-- Mesma função de envio da 003, com o tratamento da coluna "automatica".
-- =====================================================================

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
  v_atr_qtd    int;
  v_atr_txt    text;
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

    -- pergunta respondida pelo sistema (cronograma em dia?)
    if v_q.automatica is not null then
      select count(*), string_agg(t.titulo || ' (' || e.nome || ')', '; ' order by o.data_prevista)
        into v_atr_qtd, v_atr_txt
        from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
       where o.status = 'atrasada' and t.status = 'ativa' and e.status = 'ativo'
         and t.tipo = case v_q.automatica when 'cr_limpeza' then 'limpeza' else 'preventiva' end;
      v_resp := case when v_atr_qtd > 0 then 'problema' else 'ok' end;
      insert into ck_respostas (execucao_id, pergunta_id, ordem_copia, texto_pergunta_copia, tipo_copia,
                                unidade_copia, valor_min_copia, valor_max_copia, peso_copia, critico_copia,
                                resposta, descricao)
      values (v_exec_id, v_q.id, v_q.ordem, v_q.texto, v_q.tipo, v_q.unidade, v_q.valor_min, v_q.valor_max,
              v_q.peso, v_q.critico, v_resp,
              case when v_atr_qtd > 0 then 'Respondido pelo sistema: ' || v_atr_qtd || ' atrasada(s): ' || left(v_atr_txt, 600)
                   else 'Respondido pelo sistema: tudo em dia.' end);
      if v_resp = 'ok' then
        v_soma_ok := v_soma_ok + v_q.peso; v_soma_tot := v_soma_tot + v_q.peso; v_qtd_ok := v_qtd_ok + 1;
      else
        v_soma_tot := v_soma_tot + v_q.peso; v_qtd_prob := v_qtd_prob + 1;
        if v_q.critico then v_critico := true; end if;
      end if;
      continue;
    end if;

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
