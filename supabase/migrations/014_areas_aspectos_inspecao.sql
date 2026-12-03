-- =====================================================================
-- 014 - Inspeção da Qualidade por ÁREA e ASPECTO
--
-- A Qualidade inspeciona cada ÁREA (Pão, Salgado, Confeitaria/Bolos, Estoque geral, Expedição)
-- avaliando 4 ASPECTOS (Limpeza, Organização, Manutenção, Produção). Cada inspeção gera:
--   * uma nota por aspecto (ck_execucao_aspectos) e uma nota geral;
--   * uma pendência para cada não conformidade, já direcionada ao setor responsável pelo aspecto.
--
--  ck_areas / ck_aspectos        cadastros editáveis no Admin
--  ck_perguntas.aspecto_id       a que aspecto a pergunta pertence
--  ck_perguntas.area_ids         em quais áreas vale (vazio = todas)
--  ck_checklists.tipo = 'inspecao'
--  ck_resultados(ini, fim)       matriz áreas x aspectos (todos os usuários veem)
--
-- Esta é a versão VIGENTE de ck_enviar_execucao e ck_verificar_atrasos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Cadastros
-- ---------------------------------------------------------------------
create table if not exists ck_areas (
  id        uuid primary key default gen_random_uuid(),
  codigo    text not null unique,
  nome      text not null,
  ordem     int not null default 0,
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);

create table if not exists ck_aspectos (
  id                   uuid primary key default gen_random_uuid(),
  codigo               text not null unique,
  nome                 text not null,
  setor_responsavel_id uuid references ck_setores(id) on delete set null,  -- quem resolve por padrão
  ordem                int not null default 0,
  ativo                boolean not null default true,
  criado_em            timestamptz not null default now()
);
create index if not exists ck_aspectos_setor_idx on ck_aspectos(setor_responsavel_id);

alter table ck_perguntas  add column if not exists aspecto_id uuid references ck_aspectos(id);
alter table ck_perguntas  add column if not exists area_ids uuid[];
alter table ck_respostas  add column if not exists aspecto_id uuid references ck_aspectos(id);
alter table ck_execucoes  add column if not exists area_id uuid references ck_areas(id);
alter table ck_pendencias add column if not exists area_id uuid references ck_areas(id);
alter table ck_pendencias add column if not exists aspecto_id uuid references ck_aspectos(id);
create index if not exists ck_perguntas_aspecto_idx on ck_perguntas(aspecto_id);
create index if not exists ck_respostas_aspecto_idx on ck_respostas(aspecto_id);
create index if not exists ck_execucoes_area_idx on ck_execucoes(area_id, data_ref desc);
create index if not exists ck_pendencias_area_idx on ck_pendencias(area_id, aspecto_id, status);
create index if not exists ck_pendencias_aspecto_idx on ck_pendencias(aspecto_id);

-- nota de cada aspecto em cada inspeção
create table if not exists ck_execucao_aspectos (
  execucao_id  uuid not null references ck_execucoes(id) on delete cascade,
  aspecto_id   uuid not null references ck_aspectos(id),
  nota         numeric(5,1),
  semaforo     text check (semaforo in ('verde', 'amarelo', 'vermelho')),
  qtd_ok       int not null default 0,
  qtd_problema int not null default 0,
  qtd_na       int not null default 0,
  teve_critico boolean not null default false,
  primary key (execucao_id, aspecto_id)
);
create index if not exists ck_exec_aspectos_aspecto_idx on ck_execucao_aspectos(aspecto_id);

-- tipos de checklist: checklist, questionario (avulso) e inspecao (por área)
alter table ck_checklists drop constraint if exists ck_checklists_tipo_check;
alter table ck_checklists add constraint ck_checklists_tipo_check check (tipo in ('checklist', 'questionario', 'inspecao'));
alter table ck_checklists drop constraint if exists ck_checklists_tipo_freq;
alter table ck_checklists add constraint ck_checklists_tipo_freq
  check ((tipo <> 'questionario' or frequencia = 'avulso') and (tipo <> 'checklist' or frequencia <> 'avulso'));

-- ---------------------------------------------------------------------
-- Segurança
-- ---------------------------------------------------------------------
alter table ck_areas              enable row level security;
alter table ck_aspectos           enable row level security;
alter table ck_execucao_aspectos  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['ck_areas', 'ck_aspectos'] loop
    execute format('drop policy if exists %I on %I', t || '_ler', t);
    execute format('create policy %I on %I for select to authenticated using (true)', t || '_ler', t);
    execute format('drop policy if exists %I on %I', t || '_ger_ins', t);
    execute format('create policy %I on %I for insert to authenticated with check ((select ck_eh_gerencia()))', t || '_ger_ins', t);
    execute format('drop policy if exists %I on %I', t || '_ger_upd', t);
    execute format('create policy %I on %I for update to authenticated using ((select ck_eh_gerencia())) with check ((select ck_eh_gerencia()))', t || '_ger_upd', t);
    execute format('drop policy if exists %I on %I', t || '_ger_del', t);
    execute format('create policy %I on %I for delete to authenticated using ((select ck_eh_gerencia()))', t || '_ger_del', t);
  end loop;
end $$;

drop policy if exists ck_exec_aspectos_ler on ck_execucao_aspectos;
create policy ck_exec_aspectos_ler on ck_execucao_aspectos for select to authenticated
  using ((select ck_pode_ver_execucao(execucao_id)));

-- ---------------------------------------------------------------------
-- Carga inicial (tudo editável no Admin; pode rodar mais de uma vez)
-- ---------------------------------------------------------------------
insert into ck_areas (codigo, nome, ordem) values
  ('pao',        'Pão',               1),
  ('salgado',    'Salgado',           2),
  ('confeitaria','Confeitaria/Bolos', 3),
  ('estoque',    'Estoque geral',     4),
  ('expedicao',  'Expedição',         5)
on conflict (codigo) do nothing;

-- quem resolve por padrão: Limpeza -> setor Limpeza; Manutenção -> setor Manutenção;
-- Organização e Produção -> setor Produção (a Qualidade pode escolher outro setor na hora)
insert into ck_aspectos (codigo, nome, ordem, setor_responsavel_id) values
  ('limpeza',    'Limpeza',     1, ck_setor_por_codigo('limpeza')),
  ('organizacao','Organização', 2, ck_setor_por_codigo('producao')),
  ('manutencao', 'Manutenção',  3, ck_setor_por_codigo('manutencao')),
  ('producao',   'Produção',    4, ck_setor_por_codigo('producao'))
on conflict (codigo) do nothing;

-- a inspeção em si: um checklist do setor Qualidade. Frequência "avulso" = sem exigir periodicidade;
-- mude para diário/semanal/mensal no Admin para exigir uma inspeção por área no período (e avisar atraso).
insert into ck_checklists (setor_id, nome, descricao, tipo, frequencia, janela_inicio, janela_fim, dias_semana, ordem)
select ck_setor_por_codigo('qualidade'), 'Inspeção das áreas',
       'Avalie Limpeza, Organização, Manutenção e Produção da área escolhida.',
       'inspecao', 'avulso', '00:00', '23:59', '{0,1,2,3,4,5,6}', 0
 where not exists (select 1 from ck_checklists where tipo = 'inspecao' and nome = 'Inspeção das áreas');

-- perguntas iniciais (provisórias: a Qualidade ajusta no Admin)
-- aspecto, ordem, texto, como conferir, tipo, unidade, mín, máx, texto do padrão, peso, crítico, foto, áreas (vazio = todas)
insert into ck_perguntas (checklist_id, aspecto_id, area_ids, ordem, bloco, texto, como_conferir, tipo, unidade,
                          valor_min, valor_max, texto_padrao, peso, critico, permite_na, foto_obrigatoria)
select ck.id, a.id,
       case when v.areas is null then null else array(select id from ck_areas where codigo = any(string_to_array(v.areas, ','))) end,
       v.ordem::int, a.nome, v.texto, v.como, v.tipo, v.unid, v.vmin::numeric, v.vmax::numeric, v.padrao,
       v.peso::smallint, v.crit::boolean, true, v.foto
  from (values
    -- ---------------- LIMPEZA ----------------
    ('limpeza', 101, 'Piso, ralos e rodapés estão limpos, sem resíduos e sem poça d''água?', 'Olhe também os cantos e embaixo dos equipamentos.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 102, 'Bancadas, mesas e utensílios estão higienizados?', 'Sem massa, farinha ou gordura grudada.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 103, 'Os equipamentos estão limpos, por fora e nas partes que encostam no alimento?', 'Abra ou olhe as partes de contato com a massa/produto.', 'ok_problema', null, null, null, null, 3, false, 'se_problema', null),
    ('limpeza', 104, 'Paredes, forro e luminárias estão sem sujeira, mofo ou teia?', 'Olhe para cima.', 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('limpeza', 105, 'As lixeiras têm tampa, estão limpas e não estão transbordando?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 106, 'Não há sinal de pragas (insetos, roedores, fezes)?', 'Cantos, atrás de equipamentos e perto das portas.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('limpeza', 107, 'Produtos de limpeza estão identificados e guardados longe dos alimentos?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 190, 'Caixas, carrinhos e veículos de entrega estão limpos?', 'Por dentro e por fora.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'expedicao'),
    -- ---------------- ORGANIZAÇÃO ----------------
    ('organizacao', 201, 'Materiais, ferramentas e utensílios estão no lugar certo e identificados?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('organizacao', 202, 'Corredores, saídas e extintores estão livres?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 203, 'Nada está apoiado direto no chão (matéria-prima, caixas, embalagens)?', 'Tudo em estrado, prateleira ou carrinho.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 204, 'Os produtos têm etiqueta com nome, data e validade, e o que vence primeiro sai primeiro?', 'Confira 3 produtos ao acaso.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('organizacao', 205, 'Não há objetos pessoais ou estranhos na área (celular, bolsa, comida)?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('organizacao', 206, 'Produto pronto e produto em processo estão separados e identificados?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 290, 'Os produtos estão afastados da parede e do teto, com espaço para circular?', 'Pelo menos um palmo de distância.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'estoque'),
    -- ---------------- MANUTENÇÃO ----------------
    ('manutencao', 301, 'As máquinas funcionam sem barulho estranho, vazamento ou improviso?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 302, 'Proteções e botão de emergência estão no lugar e funcionando?', 'Teste o botão de emergência.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('manutencao', 303, 'Piso, paredes, portas e forro estão sem rachadura, ferrugem, infiltração ou buraco?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 304, 'As lâmpadas funcionam e têm proteção?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('manutencao', 305, 'Fios, tomadas e painéis estão sem gambiarra e fechados?', null, 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('manutencao', 306, 'Telas, vedações e portas fecham bem (barreira contra pragas)?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 307, 'Termômetros e balanças estão funcionando e dentro da calibração?', 'Veja a etiqueta de calibração.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 390, 'As portas das câmaras e freezers vedam bem e estão sem gelo em excesso?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'estoque,expedicao'),
    -- ---------------- PRODUÇÃO ----------------
    ('producao', 401, 'Todos estão com farda completa, touca, sem brinco, anel e relógio, e com unhas curtas?', 'Olhe cada pessoa da área.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('producao', 402, 'A higiene das mãos está sendo feita (ao entrar e depois de sujar)?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('producao', 403, 'Ninguém com sinal de doença ou ferida aberta está mexendo com alimento?', null, 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('producao', 404, 'A receita e a pesagem estão sendo seguidas?', 'Confira uma pesagem na balança.', 'ok_problema', null, null, null, null, 3, false, 'se_problema', 'pao,salgado,confeitaria'),
    ('producao', 405, 'Lote e validade estão saindo certos nas embalagens e etiquetas?', 'Tire foto de uma embalagem.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('producao', 406, 'Não há risco de contaminação cruzada (cru perto do pronto, alérgenos misturados)?', null, 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('producao', 410, 'A fermentação respeita o tempo e a temperatura definidos?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'pao'),
    ('producao', 411, 'O óleo de fritura está sem fumaça, escurecimento forte ou resíduos?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'salgado'),
    ('producao', 412, 'Temperatura dos cremes, recheios e coberturas', 'Meça com o termômetro e tire foto do visor.', 'numero', '°C', 0, 5, 'Precisa estar entre 0 °C e 5 °C', 3, true, 'sempre', 'confeitaria'),
    ('producao', 413, 'Temperatura da câmara de congelados', 'Leia o termômetro da câmara e tire foto do visor.', 'numero', '°C', null, -18, 'Precisa estar em -18 °C ou mais frio', 3, true, 'sempre', 'estoque'),
    ('producao', 414, 'Temperatura do produto congelado na expedição', 'Meça o produto e tire foto do visor.', 'numero', '°C', null, -18, 'Precisa estar em -18 °C ou mais frio', 3, true, 'sempre', 'expedicao')
  ) as v(aspecto, ordem, texto, como, tipo, unid, vmin, vmax, padrao, peso, crit, foto, areas)
  join ck_aspectos a on a.codigo = v.aspecto
  cross join (select id from ck_checklists where tipo = 'inspecao' and nome = 'Inspeção das áreas' limit 1) ck
 where not exists (select 1 from ck_perguntas p where p.checklist_id = ck.id and p.texto = v.texto);

-- ---------------------------------------------------------------------
-- Envio do checklist / questionário / inspeção (versão vigente)
-- p tem também: area_id (obrigatório na inspeção)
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
  v_insp       boolean;
  v_area_id    uuid;
  v_area_nome  text;
  v_asp_nome   text;
  v_asp_setor  uuid;
  v_titulo     text;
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

  -- inspeção da Qualidade: avalia uma ÁREA (Pão, Salgado...). Checklist e questionário não têm área.
  v_insp := v_ck.tipo = 'inspecao';
  if v_insp then
    v_area_id := nullif(p->>'area_id', '')::uuid;
    select nome into v_area_nome from ck_areas where id = v_area_id and ativo;
    if v_area_nome is null then
      raise exception 'Escolha a área que está sendo inspecionada.';
    end if;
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
       and e.area_id is not distinct from v_area_id
     limit 1;
    if found then
      raise exception 'Este % já foi enviado neste período por % (%).',
        case when v_insp then 'checklist da área ' || v_area_nome else 'checklist' end, v_dup.nome, to_char(v_dup.enviado_em at time zone 'America/Fortaleza', 'DD/MM "às" HH24:MI');
    end if;
  end if;

  -- perguntas criadas depois que o aparelho baixou o cadastro não eram obrigatórias
  v_corte := least(coalesce(nullif(p->>'base_em', '')::timestamptz, v_hora), v_hora);

  insert into ck_execucoes (id, checklist_id, versao, setor_id, usuario_id, hora_aparelho,
                            data_ref, dentro_janela, atraso_envio_min, area_id)
  values (v_exec_id, v_ck.id, v_ck.versao, v_ck.setor_id, v_uid, v_hora, v_local::date,
          v_ck.frequencia = 'avulso' or v_insp
            or (v_local::time between v_ck.janela_inicio and v_ck.janela_fim
                and extract(dow from v_local)::smallint = any(v_ck.dias_semana)),
          v_atraso, v_area_id);

  select nome into v_setor_nome from ck_setores where id = v_ck.setor_id;

  for v_r in select * from jsonb_array_elements(p->'respostas') loop
    select * into v_q from ck_perguntas where id = (v_r->>'pergunta_id')::uuid and checklist_id = v_ck.id;
    if not found then
      raise exception 'Pergunta % não pertence a este checklist.', v_r->>'pergunta_id';
    end if;
    if v_insp and coalesce(cardinality(v_q.area_ids), 0) > 0 and not (v_area_id = any(v_q.area_ids)) then
      raise exception 'A pergunta "%" não vale para a área %.', v_q.texto, v_area_nome;
    end if;
    v_asp_nome := null; v_asp_setor := null;
    if v_q.aspecto_id is not null then
      select a.nome, a.setor_responsavel_id into v_asp_nome, v_asp_setor from ck_aspectos a where a.id = v_q.aspecto_id;
    end if;
    v_titulo := case when v_insp then v_area_nome || coalesce(' · ' || v_asp_nome, '') || ': ' || v_q.texto else v_q.texto end;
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
      if v_insp then
        v_resolvido := false;                                   -- quem inspeciona não resolve: abre pendência
        v_setor_resp := coalesce(v_setor_resp, v_asp_setor);    -- padrão: setor responsável pelo aspecto
      end if;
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
                              resposta, valor_numerico, descricao, audio_url, resolvido_na_hora, aspecto_id)
    values (v_exec_id, v_q.id, v_q.ordem, v_q.texto, v_q.tipo, v_q.unidade, v_q.valor_min, v_q.valor_max,
            v_q.peso, v_q.critico, v_resp, v_valor, v_desc, v_audio, v_resolvido, v_q.aspecto_id)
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
                v_titulo, v_desc, v_audio, v_foto_prob, now(), 'confirmada', v_q.critico,
                'Resolvido na hora pelo gestor.', v_foto_dep, v_uid, now(), v_uid, now());
      else
        v_prazo := now() + make_interval(hours => case when v_q.critico
                     then ck_config_num('prazo_critico_horas', 24)::int
                     else ck_config_num('prazo_normal_horas', 72)::int end);
        insert into ck_pendencias (resposta_id, execucao_id, setor_origem, setor_responsavel, aberta_por,
                                   titulo, descricao, audio_url, foto_antes_url, prazo, status, critico)
        values (v_resp_id, v_exec_id, v_ck.setor_id, v_setor_resp, v_uid,
                v_titulo, v_desc, v_audio, v_foto_prob, v_prazo, 'aberta', v_q.critico)
        returning id into v_pend_id;

        perform ck_alertar(array(select ck_destinatarios(array[v_setor_resp], false)),
          'pendencia_aberta', 'Nova pendência para o seu setor',
          v_setor_nome || ': ' || v_q.texto, '#/pendencias/' || v_pend_id, 'pend:' || v_pend_id);
      end if;

      if v_insp then
        update ck_pendencias set area_id = v_area_id, aspecto_id = v_q.aspecto_id where resposta_id = v_resp_id;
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
        perform ck_alertar(array(select ck_destinatarios(array[v_ck.setor_id, v_setor_resp], true)),
          'critico', 'Item crítico com problema',
          case when v_insp then v_titulo else v_setor_nome || ': ' || v_q.texto end, v_link, 'crit:' || v_resp_id);
      end if;
    end if;
  end loop;

  -- completude: toda pergunta ativa e obrigatória (que já existia no cadastro do aparelho) precisa ter vindo
  select string_agg(q.texto, '; ' order by q.ordem) into v_falta
    from ck_perguntas q
   where q.checklist_id = v_ck.id and q.ativo and q.obrigatoria
     and q.criado_em <= v_corte and not (q.id = any(v_vistos))
     and (not v_insp or coalesce(cardinality(q.area_ids), 0) = 0 or v_area_id = any(q.area_ids));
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

  -- nota de cada aspecto (Limpeza, Organização...) da inspeção
  if v_insp then
    insert into ck_execucao_aspectos (execucao_id, aspecto_id, nota, semaforo, qtd_ok, qtd_problema, qtd_na, teve_critico)
    select v_exec_id, x.aspecto_id,
           case when x.tot > 0 then x.nota end,
           case when x.tot = 0 then null when x.nota >= 90 then 'verde' when x.nota >= 75 then 'amarelo' else 'vermelho' end,
           x.qtd_ok, x.qtd_prob, x.qtd_na, x.crit
      from (select r.aspecto_id,
                   coalesce(sum(r.peso_copia) filter (where r.resposta in ('ok', 'problema')), 0) as tot,
                   case when bool_or(r.critico_copia and r.resposta = 'problema')
                        then least(74, round(coalesce(sum(r.peso_copia) filter (where r.resposta = 'ok'), 0)::numeric
                             / nullif(sum(r.peso_copia) filter (where r.resposta in ('ok', 'problema')), 0) * 100, 1))
                        else round(coalesce(sum(r.peso_copia) filter (where r.resposta = 'ok'), 0)::numeric
                             / nullif(sum(r.peso_copia) filter (where r.resposta in ('ok', 'problema')), 0) * 100, 1) end as nota,
                   count(*) filter (where r.resposta = 'ok') as qtd_ok,
                   count(*) filter (where r.resposta = 'problema') as qtd_prob,
                   count(*) filter (where r.resposta = 'na') as qtd_na,
                   coalesce(bool_or(r.critico_copia and r.resposta = 'problema'), false) as crit
              from ck_respostas r where r.execucao_id = v_exec_id and r.aspecto_id is not null
             group by r.aspecto_id) x;
  end if;

  return jsonb_build_object('id', v_exec_id, 'nota', v_nota, 'semaforo', v_semaforo, 'repetido', false,
                            'atraso_min', v_atraso, 'area_id', v_area_id);
end $$;


grant execute on function ck_enviar_execucao(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Atrasos: checklists (como antes) + inspeções por área (quando a frequência não é "avulso")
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

  -- inspeção da Qualidade: cada área precisa ter sido inspecionada no período
  for c in
    select ck.id, ck.nome, ck.setor_id, ck.janela_fim, ck.frequencia, a.id as area_id, a.nome as area_nome
      from ck_checklists ck
      join ck_setores s on s.id = ck.setor_id and s.ativo
      cross join ck_areas a
     where ck.ativo and a.ativo and ck.tipo = 'inspecao' and ck.frequencia <> 'avulso'
       and extract(dow from v_hoje)::smallint = any(ck.dias_semana)
       and v_agora::time > ck.janela_fim
       and not exists (
             select 1 from ck_execucoes e
              where e.checklist_id = ck.id and e.area_id = a.id
                and e.data_ref >= case ck.frequencia
                                   when 'diario'  then v_hoje
                                   when 'semanal' then date_trunc('week', v_hoje)::date
                                   else date_trunc('month', v_hoje)::date end)
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Inspeção não feita', c.area_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso_insp:' || c.id || ':' || c.area_id || ':' || v_hoje);
    if v_agora::time > c.janela_fim + make_interval(hours => v_ger::int) then
      perform ck_alertar(array(select ck_destinatarios(null, true)),
        'atraso', 'Inspeção não feita', c.area_nome || ': ' || c.nome,
        '#/resultados', 'atraso_insp_ger:' || c.id || ':' || c.area_id || ':' || v_hoje);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function ck_verificar_atrasos() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Resultados: matriz áreas x aspectos. Qualquer usuário do sistema vê as notas e as pendências
-- em aberto (são números agregados); o detalhe de cada inspeção segue as regras de acesso normais.
-- ---------------------------------------------------------------------
create or replace function ck_resultados(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not ck_eh_usuario() then
    raise exception 'Faça login de novo.';
  end if;

  with ex as (
    select e.id, e.area_id, e.data_ref, e.nota, e.semaforo, e.usuario_id, e.enviado_em
      from ck_execucoes e join ck_checklists c on c.id = e.checklist_id
     where c.tipo = 'inspecao' and e.area_id is not null and e.data_ref between p_ini and p_fim
  ),
  areas as (select * from ck_areas where ativo),
  aspectos as (select * from ck_aspectos where ativo),
  medias as (
    select x.area_id, ea.aspecto_id, round(avg(ea.nota), 1) as nota, count(*) as qtd
      from ck_execucao_aspectos ea join ex x on x.id = ea.execucao_id
     where ea.nota is not null group by 1, 2
  ),
  ult as (
    select distinct on (x.area_id, ea.aspecto_id) x.area_id, ea.aspecto_id, ea.nota, ea.semaforo, x.data_ref
      from ck_execucao_aspectos ea join ex x on x.id = ea.execucao_id
     where ea.nota is not null
     order by x.area_id, ea.aspecto_id, x.data_ref desc, x.enviado_em desc
  ),
  pend as (
    select p.area_id, p.aspecto_id,
           count(*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta')) as abertas,
           count(*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta') and p.prazo < now()) as vencidas
      from ck_pendencias p where p.area_id is not null group by 1, 2
  ),
  celulas as (
    select a.id as area_id, s.id as aspecto_id, m.nota as nota_media, coalesce(m.qtd, 0) as qtd,
           u.nota as ultima_nota, u.semaforo as ultimo_semaforo, u.data_ref as ultima_data,
           coalesce(p.abertas, 0) as pend_abertas, coalesce(p.vencidas, 0) as pend_vencidas
      from areas a cross join aspectos s
      left join medias m on m.area_id = a.id and m.aspecto_id = s.id
      left join ult u on u.area_id = a.id and u.aspecto_id = s.id
      left join pend p on p.area_id = a.id and p.aspecto_id = s.id
  ),
  resumo as (
    select a.id as area_id,
           (select round(avg(x.nota), 1) from ex x where x.area_id = a.id) as nota_media,
           (select count(*) from ex x where x.area_id = a.id) as qtd,
           (select x.data_ref from ex x where x.area_id = a.id order by x.data_ref desc, x.enviado_em desc limit 1) as ultima_data,
           (select x.nota from ex x where x.area_id = a.id order by x.data_ref desc, x.enviado_em desc limit 1) as ultima_nota,
           (select coalesce(sum(abertas), 0) from pend where pend.area_id = a.id) as pend_abertas,
           (select coalesce(sum(vencidas), 0) from pend where pend.area_id = a.id) as pend_vencidas
      from areas a
  ),
  evolucao as (
    select x.area_id, x.data_ref, round(avg(x.nota), 1) as nota
      from ex x where x.nota is not null group by 1, 2
  )
  select jsonb_build_object(
    'areas',    (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome, 'ordem', a.ordem) order by a.ordem, a.nome), '[]') from areas a),
    'aspectos', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome, 'ordem', s.ordem,
                    'setor_responsavel_id', s.setor_responsavel_id) order by s.ordem, s.nome), '[]') from aspectos s),
    'celulas',  (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from celulas c),
    'resumo',   (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from resumo r),
    'evolucao', (select coalesce(jsonb_agg(to_jsonb(e) order by e.data_ref), '[]') from evolucao e),
    'ultimas',  (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'area_id', x.area_id, 'data_ref', x.data_ref,
                    'nota', x.nota, 'semaforo', x.semaforo, 'inspetor', u.nome) order by x.data_ref desc, x.enviado_em desc), '[]')
                  from (select * from ex order by data_ref desc, enviado_em desc limit 10) x
                  join ck_perfis u on u.id = x.usuario_id
                 where ck_pode_ver_execucao(x.id))
  ) into v;
  return v;
end $$;
grant execute on function ck_resultados(date, date) to authenticated;
