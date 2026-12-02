-- =====================================================================
-- 011 - Regras de envio mais rígidas + Questionários
--
--  1) Completude: o servidor confere se TODAS as perguntas ativas foram respondidas
--     (perguntas criadas depois que o aparelho baixou o cadastro não contam).
--  2) Limite de hora: checklist preenchido há mais de 'limite_envio_horas' é recusado;
--     o atraso entre preencher e enviar fica registrado (atraso_envio_min).
--  3) Unicidade por período: um checklist diário/semanal/mensal só entra uma vez no período.
--  4) Checklist desativado antes do preenchimento não é mais aceito.
--  5) Questionários: formulários avulsos (sem janela de horário), com perguntas de
--     texto, escolha única, múltipla escolha e escala, criados no Admin.
--
-- Esta é a versão VIGENTE de ck_enviar_execucao (substitui as das migrações 003 e 009).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Estrutura
-- ---------------------------------------------------------------------
alter table ck_checklists add column if not exists tipo text not null default 'checklist';
alter table ck_checklists add column if not exists descricao text;
alter table ck_checklists add column if not exists valido_ate date;   -- questionário: último dia para responder

alter table ck_checklists drop constraint if exists ck_checklists_tipo_check;
alter table ck_checklists add constraint ck_checklists_tipo_check check (tipo in ('checklist', 'questionario'));
alter table ck_checklists drop constraint if exists ck_checklists_frequencia_check;
alter table ck_checklists add constraint ck_checklists_frequencia_check
  check (frequencia in ('diario', 'semanal', 'mensal', 'avulso'));
alter table ck_checklists drop constraint if exists ck_checklists_tipo_freq;
alter table ck_checklists add constraint ck_checklists_tipo_freq
  check ((tipo = 'questionario') = (frequencia = 'avulso'));

alter table ck_perguntas add column if not exists opcoes jsonb;                       -- ["Sim","Não"] (escolha / múltipla)
alter table ck_perguntas add column if not exists obrigatoria boolean not null default true;
alter table ck_perguntas drop constraint if exists ck_perguntas_tipo_check;
alter table ck_perguntas add constraint ck_perguntas_tipo_check
  check (tipo in ('ok_problema', 'numero', 'informativo', 'texto', 'escolha', 'multipla', 'escala'));
alter table ck_perguntas drop constraint if exists ck_perguntas_opcoes_check;
alter table ck_perguntas add constraint ck_perguntas_opcoes_check
  check (tipo not in ('escolha', 'multipla')
         or (jsonb_typeof(opcoes) = 'array' and jsonb_array_length(opcoes) >= 2));

alter table ck_respostas add column if not exists valor_texto text;
alter table ck_respostas add column if not exists opcoes_escolhidas jsonb;
alter table ck_execucoes add column if not exists atraso_envio_min int;

insert into ck_config (chave, valor, descricao) values
  ('limite_envio_horas', '48', 'Horas máximas entre preencher e enviar um checklist (depois disso o envio é recusado)')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------
-- Envio do checklist / questionário
-- p = {
--   id, checklist_id, hora_aparelho, base_em,
--   respostas: [{ pergunta_id, resposta, valor_numerico, valor_texto, opcoes_escolhidas,
--                 descricao, audio_url, resolvido_na_hora, setor_responsavel,
--                 fotos: [{tipo, url}] }]
-- }
-- base_em = quando o aparelho baixou o cadastro (define quais perguntas eram obrigatórias)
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
  v_corte      timestamptz;
  v_limite     numeric;
  v_ini_per    date;
  v_fim_per    date;
  v_dup        record;
  v_atraso     int;
  v_r          jsonb;
  v_f          jsonb;
  v_q          ck_perguntas%rowtype;
  v_resp       text;
  v_valor      numeric;
  v_desc       text;
  v_audio      text;
  v_texto      text;
  v_escolhas   jsonb;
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
  v_falta      text;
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
              from ck_execucoes where id = v_exec_id and (usuario_id = v_uid or ck_eh_gerencia()));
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

  -- limite de tempo entre preencher e enviar (impede preencher "para trás" mudando a hora do celular)
  v_limite := ck_config_num('limite_envio_horas', 48);
  if v_hora < now() - make_interval(hours => v_limite::int) then
    raise exception 'Este % foi preenchido há mais de % horas e não pode mais ser enviado. Fale com a gerência.',
      case when v_ck.tipo = 'questionario' then 'questionário' else 'checklist' end, v_limite::int;
  end if;
  v_atraso := greatest(0, round(extract(epoch from (now() - v_hora)) / 60))::int;

  -- desativado antes de ser preenchido: não aceita
  if not v_ck.ativo and v_hora >= v_ck.atualizado_em then
    raise exception 'Este % foi desativado pela gerência.',
      case when v_ck.tipo = 'questionario' then 'questionário' else 'checklist' end;
  end if;
  if v_ck.tipo = 'questionario' and v_ck.valido_ate is not null and v_local::date > v_ck.valido_ate then
    raise exception 'Este questionário foi encerrado em %.', to_char(v_ck.valido_ate, 'DD/MM/YYYY');
  end if;

  -- um envio por período (diário: dia; semanal: semana; mensal: mês). Questionário avulso não tem limite.
  if v_ck.frequencia <> 'avulso' then
    perform pg_advisory_xact_lock(hashtextextended(v_ck.id::text, 0));
    v_ini_per := case v_ck.frequencia
                   when 'diario'  then v_local::date
                   when 'semanal' then date_trunc('week', v_local)::date
                   else date_trunc('month', v_local)::date end;
    v_fim_per := case v_ck.frequencia
                   when 'diario'  then v_ini_per + 1
                   when 'semanal' then v_ini_per + 7
                   else (v_ini_per + interval '1 month')::date end;
    select e.enviado_em, u.nome into v_dup
      from ck_execucoes e join ck_perfis u on u.id = e.usuario_id
     where e.checklist_id = v_ck.id and e.data_ref >= v_ini_per and e.data_ref < v_fim_per
     limit 1;
    if found then
      raise exception 'Este checklist já foi enviado neste período por % (%).',
        v_dup.nome, to_char(v_dup.enviado_em at time zone 'America/Fortaleza', 'DD/MM "às" HH24:MI');
    end if;
  end if;

  -- perguntas criadas depois que o aparelho baixou o cadastro não eram obrigatórias
  v_corte := least(coalesce(nullif(p->>'base_em', '')::timestamptz, v_hora), v_hora);

  insert into ck_execucoes (id, checklist_id, versao, setor_id, usuario_id, hora_aparelho,
                            data_ref, dentro_janela, atraso_envio_min)
  values (v_exec_id, v_ck.id, v_ck.versao, v_ck.setor_id, v_uid, v_hora, v_local::date,
          v_ck.frequencia = 'avulso'
            or (v_local::time between v_ck.janela_inicio and v_ck.janela_fim
                and extract(dow from v_local)::smallint = any(v_ck.dias_semana)),
          v_atraso);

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

    -- perguntas de questionário: texto, escolha, múltipla escolha e escala (não entram na nota)
    if v_q.tipo in ('texto', 'escolha', 'multipla', 'escala') then
      v_texto := null; v_escolhas := null; v_valor := null;
      if v_q.tipo = 'texto' then
        v_texto := left(nullif(trim(coalesce(v_r->>'valor_texto', '')), ''), 2000);
      elsif v_q.tipo = 'escala' then
        v_valor := nullif(v_r->>'valor_numerico', '')::numeric;
        if v_valor is not null and (v_valor <> trunc(v_valor) or v_valor < 1 or v_valor > coalesce(v_q.valor_max, 5)) then
          raise exception 'Escolha uma nota de 1 a % em: %', coalesce(v_q.valor_max, 5)::int, v_q.texto;
        end if;
      else
        v_escolhas := coalesce(v_r->'opcoes_escolhidas', '[]'::jsonb);
        if jsonb_typeof(v_escolhas) <> 'array' then
          raise exception 'Resposta inválida em: %', v_q.texto;
        end if;
        if jsonb_array_length(v_escolhas) = 0 then
          v_escolhas := null;
        elsif exists (select 1 from jsonb_array_elements_text(v_escolhas) o where not (v_q.opcoes ? o)) then
          raise exception 'Opção que não existe em: %', v_q.texto;
        elsif v_q.tipo = 'escolha' and jsonb_array_length(v_escolhas) > 1 then
          raise exception 'Escolha só uma opção em: %', v_q.texto;
        end if;
      end if;

      if v_texto is null and v_valor is null and v_escolhas is null then
        if v_q.obrigatoria then
          raise exception 'Responda: %', v_q.texto;
        end if;
        continue; -- opcional e em branco: não grava
      end if;

      insert into ck_respostas (execucao_id, pergunta_id, ordem_copia, texto_pergunta_copia, tipo_copia,
                                unidade_copia, valor_min_copia, valor_max_copia, peso_copia, critico_copia,
                                resposta, valor_numerico, valor_texto, opcoes_escolhidas)
      values (v_exec_id, v_q.id, v_q.ordem, v_q.texto, v_q.tipo, v_q.unidade, v_q.valor_min, v_q.valor_max,
              v_q.peso, false, null, v_valor, v_texto, v_escolhas);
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

  -- completude: toda pergunta ativa e obrigatória (que já existia no cadastro do aparelho) precisa ter vindo
  select string_agg(q.texto, '; ' order by q.ordem) into v_falta
    from ck_perguntas q
   where q.checklist_id = v_ck.id and q.ativo and q.obrigatoria
     and q.criado_em <= v_corte and not (q.id = any(v_vistos));
  if v_falta is not null then
    raise exception 'Faltam respostas (o cadastro foi atualizado). Abra o checklist de novo e responda: %', left(v_falta, 400);
  end if;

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

  return jsonb_build_object('id', v_exec_id, 'nota', v_nota, 'semaforo', v_semaforo, 'repetido', false,
                            'atraso_min', v_atraso);
end $$;

grant execute on function ck_enviar_execucao(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Atrasos: só checklists (questionário avulso não tem janela nem atraso)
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
     where ck.ativo and s.ativo and ck.tipo = 'checklist'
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
revoke execute on function ck_verificar_atrasos() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Painel da Gerência: só conta checklists (questionários ficam de fora das notas e da aderência);
-- o dia de hoje só entra em "esperados" depois que a janela do checklist fecha.
-- ---------------------------------------------------------------------
create or replace function ck_painel(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_hoje date := ck_hoje();
  v_hora time := (now() at time zone 'America/Fortaleza')::time;
  v_fim_ef date := least(p_fim, v_hoje);
  v jsonb;
begin
  if not ck_eh_gerencia() then
    raise exception 'Painel disponível só para a gerência.';
  end if;

  with setores as (select * from ck_setores where ativo),
  ex as (
    select e.* from ck_execucoes e join ck_checklists c on c.id = e.checklist_id where c.tipo = 'checklist'
  ),
  cartoes as (
    select s.id, s.nome, s.codigo,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref = v_hoje) as nota_dia,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref >= date_trunc('week', v_hoje)::date) as nota_semana,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref >= date_trunc('month', v_hoje)::date) as nota_mes,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as nota_periodo
    from setores s
  ),
  evolucao as (
    select e.setor_id, e.data_ref, round(avg(e.nota), 1) as nota
      from ex e
     where e.data_ref between p_ini and p_fim and e.nota is not null
     group by 1, 2
  ),
  top_perg as (
    select r.pergunta_id, max(r.texto_pergunta_copia) as texto, max(s.nome) as setor,
           count(*) filter (where r.resposta = 'problema') as problemas,
           count(*) filter (where r.resposta in ('ok', 'problema')) as respostas
      from ck_respostas r
      join ex e on e.id = r.execucao_id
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
    -- quantos envios eram esperados por checklist no período (hoje só conta depois que a janela fecha)
    select ck.id as checklist_id, ck.setor_id,
      case ck.frequencia
        when 'diario' then (select count(*) from dias
                             where extract(dow from dia)::smallint = any(ck.dias_semana)
                               and (dia < v_hoje or v_hora > ck.janela_fim))
        when 'semanal' then (select count(distinct date_trunc('week', dia)) from dias
                              where extract(dow from dia)::smallint = any(ck.dias_semana)
                                and (dia < v_hoje or v_hora > ck.janela_fim))
        else (select count(distinct date_trunc('month', dia)) from dias
               where extract(dow from dia)::smallint = any(ck.dias_semana)
                 and (dia < v_hoje or v_hora > ck.janela_fim))
      end as qtd
    from ck_checklists ck where ck.ativo and ck.tipo = 'checklist'
  ),
  aderencia as (
    select s.id as setor_id, s.nome as setor, coalesce(g.nome, '—') as gestor,
      coalesce((select sum(qtd) from esperado x where x.setor_id = s.id), 0) as esperados,
      (select count(*) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as enviados,
      (select count(*) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim and e.dentro_janela) as no_horario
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
grant execute on function ck_painel(date, date) to authenticated;
