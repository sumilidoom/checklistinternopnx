-- =====================================================================
-- 007 - Módulo CRONOGRAMAS (limpeza programada + manutenção preventiva)
-- Tudo editável pela tela: equipamentos, tarefas, frequências.
-- Gravações passam pelas funções ck_cr_* (permissões e recálculo das datas).
-- =====================================================================

create sequence if not exists ck_equip_seq;
create sequence if not exists ck_tarefa_seq;

insert into ck_config (chave, valor, descricao) values
  ('cr_gestor_pode_editar', 'true', 'Gestores de Limpeza e Manutenção podem adicionar e editar tarefas do próprio setor'),
  ('cr_motivos_reprogramacao', '["Máquina em produção","Falta de peça","Falta de produto","Falta de equipe","Outro"]', 'Motivos para reprogramar uma data do cronograma'),
  ('cr_horizonte_dias', '400', 'Até quantos dias à frente a agenda é gerada')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------
-- Equipamentos e áreas
-- ---------------------------------------------------------------------
create table if not exists ck_equipamentos (
  id            uuid primary key default gen_random_uuid(),
  codigo        text not null unique default ('EQ-' || lpad(nextval('ck_equip_seq')::text, 4, '0')),
  nome          text not null,
  tipo          text not null default 'maquina' check (tipo in ('maquina','area')),
  setor_id      uuid references ck_setores(id),        -- setor onde fica
  local         text,
  foto_url      text,
  status        text not null default 'ativo' check (status in ('ativo','pausado','arquivado')),
  pausado_ate   date,
  arquivado_em  timestamptz,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists ck_equip_setor_idx on ck_equipamentos(setor_id);

-- ---------------------------------------------------------------------
-- Tarefas do plano
-- frequencia: unica | semanal | quinzenal | mensal | bimestral | trimestral |
--             semestral | anual | dias | semanas | meses (as 3 últimas usam intervalo N)
-- dia_preferido: dia da semana (0=dom..6=sáb) nas semanais; dia do mês (1..31) nas mensais
-- ---------------------------------------------------------------------
create table if not exists ck_tarefas (
  id                  uuid primary key default gen_random_uuid(),
  codigo              text not null unique default ('TP-' || lpad(nextval('ck_tarefa_seq')::text, 4, '0')),
  equipamento_id      uuid not null references ck_equipamentos(id) on delete cascade,
  tipo                text not null check (tipo in ('limpeza','preventiva')),
  titulo              text not null,
  passos              jsonb not null default '[]',
  produtos_epi        text,
  frequencia          text not null check (frequencia in ('unica','semanal','quinzenal','mensal','bimestral','trimestral','semestral','anual','dias','semanas','meses')),
  intervalo           int not null default 1 check (intervalo between 1 and 999),
  data_inicio         date not null,
  data_fim            date,
  dia_preferido       smallint,
  tolerancia_dias     int not null default 0 check (tolerancia_dias between 0 and 90),
  base_calculo        text not null default 'prevista' check (base_calculo in ('prevista','ultima_execucao')),
  tempo_estimado_min  int,
  setor_executor_id   uuid not null references ck_setores(id),
  para_maquina        boolean not null default false,
  terceirizada        boolean not null default false,
  exige_verificacao   boolean not null default false,
  foto_referencia_url text,
  status              text not null default 'ativa' check (status in ('ativa','pausada','arquivada')),
  pausado_ate         date,
  arquivado_em        timestamptz,
  arquivada_com_equip boolean not null default false,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  constraint ck_tarefas_fim check (data_fim is null or data_fim >= data_inicio)
);
create index if not exists ck_tarefas_equip_idx on ck_tarefas(equipamento_id);
create index if not exists ck_tarefas_setor_idx on ck_tarefas(setor_executor_id);

-- ---------------------------------------------------------------------
-- Ocorrências (agenda gerada automaticamente)
-- ---------------------------------------------------------------------
create table if not exists ck_ocorrencias (
  id               uuid primary key default gen_random_uuid(),
  tarefa_id        uuid not null references ck_tarefas(id) on delete cascade,
  data_original    date not null,
  data_prevista    date not null,
  status           text not null default 'prevista'
                   check (status in ('prevista','feita','feita_atraso','atrasada','nao_feita','pausada')),
  verificacao      text check (verificacao in ('pendente','aprovada','reprovada')),
  reprogramacoes   int not null default 0,
  motivo_nao_feita text,
  criado_em        timestamptz not null default now(),
  unique (tarefa_id, data_original)
);
create index if not exists ck_ocorr_data_idx on ck_ocorrencias(data_prevista);
create index if not exists ck_ocorr_status_idx on ck_ocorrencias(status);

create table if not exists ck_reprogramacoes (
  id            uuid primary key default gen_random_uuid(),
  ocorrencia_id uuid not null references ck_ocorrencias(id) on delete cascade,
  data_anterior date not null,
  nova_data     date not null,
  motivo        text not null,
  usuario_id    uuid references ck_perfis(id),
  criado_em     timestamptz not null default now()
);
create index if not exists ck_reprog_ocorr_idx on ck_reprogramacoes(ocorrencia_id);
create index if not exists ck_reprog_usuario_idx on ck_reprogramacoes(usuario_id);

-- ---------------------------------------------------------------------
-- Execuções (registro do que foi feito; não pode ser editado)
-- ---------------------------------------------------------------------
create table if not exists ck_exec_cron (
  id                 uuid primary key,                      -- gerado no aparelho (envio offline)
  ocorrencia_id      uuid not null references ck_ocorrencias(id) on delete cascade,
  registrado_por     uuid not null references ck_perfis(id),
  registrado_em      timestamptz not null default now(),    -- hora do servidor
  executado_em       timestamptz not null,                  -- hora do aparelho
  executado_por      text not null,
  passos_marcados    jsonb not null default '[]',
  observacao         text,
  teve_problema      boolean not null default false,
  problema_descricao text,
  problema_audio_url text,
  copia_titulo       text not null,
  copia_passos       jsonb not null default '[]',
  no_prazo           boolean not null
);
create index if not exists ck_exec_cron_ocorr_idx on ck_exec_cron(ocorrencia_id);
create index if not exists ck_exec_cron_por_idx on ck_exec_cron(registrado_por);

create table if not exists ck_cr_anexos (
  id        uuid primary key default gen_random_uuid(),
  exec_id   uuid not null references ck_exec_cron(id) on delete cascade,
  tipo      text not null check (tipo in ('antes','depois','problema','certificado')),
  url       text not null,
  criado_em timestamptz not null default now()
);
create index if not exists ck_cr_anexos_exec_idx on ck_cr_anexos(exec_id);

create table if not exists ck_verificacoes (
  id             uuid primary key default gen_random_uuid(),
  exec_id        uuid not null references ck_exec_cron(id) on delete cascade,
  resultado      text not null check (resultado in ('aprovada','reprovada')),
  motivo         text,
  foto_url       text,
  verificado_por uuid not null references ck_perfis(id),
  verificado_em  timestamptz not null default now()
);
create index if not exists ck_verif_exec_idx on ck_verificacoes(exec_id);
create index if not exists ck_verif_por_idx on ck_verificacoes(verificado_por);

-- ---------------------------------------------------------------------
-- Histórico de alterações do plano
-- ---------------------------------------------------------------------
create table if not exists ck_historico (
  id          uuid primary key default gen_random_uuid(),
  tabela      text not null,
  registro_id uuid not null,
  acao        text not null check (acao in ('criou','editou','pausou','reativou','arquivou','restaurou','excluiu')),
  antes       jsonb,
  depois      jsonb,
  usuario_id  uuid,
  criado_em   timestamptz not null default now()
);
create index if not exists ck_historico_data_idx on ck_historico(criado_em desc);
create index if not exists ck_historico_reg_idx on ck_historico(registro_id);

-- comentários também em execução do cronograma
alter table ck_comentarios add column if not exists exec_cron_id uuid references ck_exec_cron(id) on delete cascade;
create index if not exists ck_comentarios_execcron_idx on ck_comentarios(exec_cron_id);
alter table ck_comentarios drop constraint if exists ck_comentarios_alvo;
alter table ck_comentarios add constraint ck_comentarios_alvo
  check (num_nonnulls(execucao_id, pendencia_id, exec_cron_id) = 1);

-- pergunta do checklist respondida pelo sistema
alter table ck_perguntas add column if not exists automatica text check (automatica in ('cr_limpeza','cr_preventiva'));

-- =====================================================================
-- Funções de apoio
-- =====================================================================
create or replace function ck_eh_usuario() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ck_perfis where id = auth.uid() and ativo);
$$;

create or replace function ck_meu_setor_codigo() returns text
language sql stable security definer set search_path = public as $$
  select s.codigo from ck_perfis p join ck_setores s on s.id = p.setor_id where p.id = auth.uid() and p.ativo;
$$;

-- Gerência sempre; gestor de Limpeza/Manutenção se a chave estiver ligada (e, para tarefa, só do próprio setor)
create or replace function ck_cr_pode_editar(p_setor_executor uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select ck_eh_gerencia() or (
    coalesce((select valor from ck_config where chave = 'cr_gestor_pode_editar'), 'true') = 'true'
    and ck_meu_setor_codigo() in ('limpeza','manutencao')
    and (p_setor_executor is null or p_setor_executor = ck_meu_setor()));
$$;

create or replace function ck_cr_passo(p_freq text, p_intervalo int) returns interval
language sql immutable as $$
  select case p_freq
    when 'semanal'    then interval '1 week'
    when 'quinzenal'  then interval '2 weeks'
    when 'mensal'     then interval '1 month'
    when 'bimestral'  then interval '2 months'
    when 'trimestral' then interval '3 months'
    when 'semestral'  then interval '6 months'
    when 'anual'      then interval '1 year'
    when 'dias'       then make_interval(days => greatest(coalesce(p_intervalo, 1), 1))
    when 'semanas'    then make_interval(weeks => greatest(coalesce(p_intervalo, 1), 1))
    when 'meses'      then make_interval(months => greatest(coalesce(p_intervalo, 1), 1))
  end;
$$;

-- Datas do plano entre p_de e p_ate (no máximo p_limite)
create or replace function ck_cr_datas(p_freq text, p_intervalo int, p_inicio date, p_fim date, p_dia int,
                                       p_de date, p_ate date, p_limite int default 500)
returns setof date language plpgsql immutable as $$
declare
  v_passo  interval := ck_cr_passo(p_freq, p_intervalo);
  v_mensal boolean := p_freq in ('mensal','bimestral','trimestral','semestral','anual','meses');
  v_base   date := p_inicio;
  v_d      date;
  v_ult    int;
  k        int := 0;
  n        int := 0;
begin
  if p_inicio is null then return; end if;
  if p_freq = 'unica' then
    if p_inicio between p_de and p_ate then return next p_inicio; end if;
    return;
  end if;
  if v_passo is null then return; end if;
  if not v_mensal and p_dia is not null and p_freq in ('semanal','quinzenal','semanas') then
    v_base := p_inicio + ((p_dia - extract(dow from p_inicio)::int + 7) % 7);
  end if;
  loop
    exit when k > 20000;
    if v_mensal then
      v_d := (date_trunc('month', p_inicio) + v_passo * k)::date;
      v_ult := extract(day from (date_trunc('month', v_d) + interval '1 month - 1 day'))::int;
      v_d := v_d + (least(coalesce(p_dia, extract(day from p_inicio)::int), v_ult) - 1);
      k := k + 1;
      continue when v_d < p_inicio;
    else
      v_d := (v_base + v_passo * k)::date;
      k := k + 1;
    end if;
    exit when p_fim is not null and v_d > p_fim;
    exit when v_d > p_ate;
    if v_d >= p_de then
      return next v_d;
      n := n + 1;
      exit when n >= p_limite;
    end if;
  end loop;
end $$;

-- Gera a agenda de uma tarefa.
-- p_recalcular = true: apaga as datas futuras ainda não registradas e refaz (mudou o plano).
-- p_recalcular = false: só acrescenta datas novas no fim (rotina diária; mantém as existentes).
create or replace function ck_cr_gerar(p_tarefa uuid, p_recalcular boolean default true) returns int
language plpgsql security definer set search_path = public as $$
declare
  t       ck_tarefas%rowtype;
  e       ck_equipamentos%rowtype;
  v_hoje  date := ck_hoje();
  v_ate   date := ck_hoje() + ck_config_num('cr_horizonte_dias', 400)::int;
  v_livre date := ck_hoje();
  v_ult   date;
  v_exec  date;
  v_prox  date;
  v_n     int := 0;
  d       date;
begin
  select * into t from ck_tarefas where id = p_tarefa;
  if not found then return 0; end if;
  select * into e from ck_equipamentos where id = t.equipamento_id;

  if p_recalcular then
    delete from ck_ocorrencias o
     where o.tarefa_id = p_tarefa and o.status in ('prevista','pausada') and o.data_prevista >= v_hoje
       and not exists (select 1 from ck_exec_cron x where x.ocorrencia_id = o.id);
  end if;

  if t.status = 'arquivada' or e.status = 'arquivado' then return 0; end if;
  -- pausa: sem data = não gera nada; com data = só depois dela
  if t.status = 'pausada' then
    if t.pausado_ate is null then return 0; end if;
    v_livre := greatest(v_livre, t.pausado_ate + 1);
  end if;
  if e.status = 'pausado' then
    if e.pausado_ate is null then return 0; end if;
    v_livre := greatest(v_livre, e.pausado_ate + 1);
  end if;

  if t.frequencia = 'unica' then
    if not exists (select 1 from ck_ocorrencias where tarefa_id = p_tarefa) then
      v_prox := case when t.status = 'pausada' or e.status = 'pausado' then greatest(t.data_inicio, v_livre) else t.data_inicio end;
      insert into ck_ocorrencias (tarefa_id, data_original, data_prevista) values (p_tarefa, v_prox, v_prox)
      on conflict do nothing;
      return 1;
    end if;
    return 0;
  end if;

  if t.base_calculo = 'ultima_execucao' then
    -- uma data por vez: a próxima conta da última execução
    if exists (select 1 from ck_ocorrencias where tarefa_id = p_tarefa and status in ('prevista','atrasada')) then
      return 0;
    end if;
    select max((x.executado_em at time zone 'America/Fortaleza')::date) into v_exec
      from ck_exec_cron x join ck_ocorrencias o on o.id = x.ocorrencia_id where o.tarefa_id = p_tarefa;
    v_prox := case when v_exec is null then t.data_inicio else (v_exec + ck_cr_passo(t.frequencia, t.intervalo))::date end;
    v_prox := greatest(v_prox, v_livre);
    if t.data_fim is not null and v_prox > t.data_fim then return 0; end if;
    insert into ck_ocorrencias (tarefa_id, data_original, data_prevista) values (p_tarefa, v_prox, v_prox)
    on conflict do nothing;
    return 1;
  end if;

  select max(data_original) into v_ult from ck_ocorrencias where tarefa_id = p_tarefa;
  for d in select * from ck_cr_datas(t.frequencia, t.intervalo, t.data_inicio, t.data_fim, t.dia_preferido,
                                     greatest(v_livre, coalesce(v_ult + 1, v_livre)), v_ate, 60) loop
    insert into ck_ocorrencias (tarefa_id, data_original, data_prevista) values (p_tarefa, d, d)
    on conflict do nothing;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Histórico automático de tarefas e equipamentos
create or replace function ck_tg_historico() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_acao  text;
  v_antes jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'atualizado_em' end;
  v_dep   jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'atualizado_em' end;
  v_nome  text;
begin
  if tg_op = 'INSERT' then v_acao := 'criou';
  elsif tg_op = 'DELETE' then v_acao := 'excluiu';
  else
    if v_antes = v_dep then return new; end if;
    if old.status is distinct from new.status then
      v_acao := case
        when new.status in ('arquivada','arquivado') then 'arquivou'
        when old.status in ('arquivada','arquivado') then 'restaurou'
        when new.status in ('pausada','pausado') then 'pausou'
        else 'reativou' end;
    else
      v_acao := 'editou';
    end if;
  end if;
  insert into ck_historico (tabela, registro_id, acao, antes, depois, usuario_id)
  values (tg_table_name, coalesce(new.id, old.id), v_acao, v_antes, v_dep, auth.uid());

  if v_acao in ('arquivou','excluiu') then
    v_nome := coalesce(v_dep, v_antes)->>(case when tg_table_name = 'ck_tarefas' then 'titulo' else 'nome' end);
    perform ck_alertar(array(select ck_destinatarios(null, true)), 'cr_arquivado',
      case when tg_table_name = 'ck_tarefas' then 'Tarefa do cronograma ' else 'Equipamento ' end
        || case when v_acao = 'arquivou' then 'arquivado' else 'excluído' end,
      v_nome, '#/cronogramas/alteracoes', 'cr_hist:' || coalesce(new.id, old.id) || ':' || v_acao || ':' || extract(epoch from now())::bigint);
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists ck_equipamentos_hist on ck_equipamentos;
create trigger ck_equipamentos_hist after insert or update or delete on ck_equipamentos
  for each row execute function ck_tg_historico();
drop trigger if exists ck_tarefas_hist on ck_tarefas;
create trigger ck_tarefas_hist after insert or update or delete on ck_tarefas
  for each row execute function ck_tg_historico();

-- =====================================================================
-- Cadastro: equipamentos
-- =====================================================================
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
    -- atrasadas não contam enquanto pausado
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

-- exclui de vez se nunca teve execução; senão arquiva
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

-- =====================================================================
-- Cadastro: tarefas
-- =====================================================================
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

  -- mudou o calendário: recalcula só o futuro ainda não registrado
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

-- Prévia das próximas datas (antes de salvar)
create or replace function ck_cr_previa(p jsonb, p_qtd int default 6) returns date[]
language sql stable as $$
  select coalesce(array_agg(d order by d), '{}') from ck_cr_datas(
    p->>'frequencia', coalesce(nullif(p->>'intervalo', '')::int, 1), nullif(p->>'data_inicio', '')::date,
    nullif(p->>'data_fim', '')::date, nullif(p->>'dia_preferido', '')::int,
    ck_hoje(), ck_hoje() + 3660, p_qtd) d;
$$;

-- =====================================================================
-- Agenda: reprogramar, não feita, execução, verificação
-- =====================================================================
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

-- p = { id, ocorrencia_id, executado_em, executado_por, passos_marcados, observacao,
--       teve_problema, problema_descricao, problema_audio_url, anexos: [{tipo, url}] }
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
  -- o indicador usa a data ORIGINAL do plano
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
    -- volta para atrasada até ser refeita
    update ck_ocorrencias set verificacao = 'reprovada', status = 'atrasada' where id = o.id;
    perform ck_alertar(array(select ck_destinatarios(array[(select setor_executor_id from ck_tarefas where id = o.tarefa_id)], true)),
      'cr_atraso', 'Tarefa reprovada pela Qualidade', (select titulo from ck_tarefas where id = o.tarefa_id) || ': ' || trim(p_motivo),
      '#/cronogramas/ocorrencia/' || o.id, 'cr_reprov:' || p_exec);
  end if;
end $$;

-- =====================================================================
-- Rotina (pg_cron, de hora em hora)
-- =====================================================================
create or replace function ck_cr_rotina() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje  date := v_agora::date;
  r       record;
  v_atr   int := 0;
begin
  -- pausas com data vencida voltam sozinhas
  for r in select id from ck_equipamentos where status = 'pausado' and pausado_ate is not null and pausado_ate < v_hoje loop
    update ck_equipamentos set status = 'ativo', pausado_ate = null, atualizado_em = now() where id = r.id;
    perform ck_cr_gerar(t.id, true) from ck_tarefas t where t.equipamento_id = r.id;
  end loop;
  for r in select id from ck_tarefas where status = 'pausada' and pausado_ate is not null and pausado_ate < v_hoje loop
    update ck_tarefas set status = 'ativa', pausado_ate = null, atualizado_em = now() where id = r.id;
    perform ck_cr_gerar(r.id, true);
  end loop;

  -- estende a agenda (sem mexer nas datas que já existem)
  perform ck_cr_gerar(t.id, false) from ck_tarefas t join ck_equipamentos e on e.id = t.equipamento_id
   where t.status <> 'arquivada' and e.status <> 'arquivado';

  -- passou da tolerância: atrasada + aviso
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

  -- de manhã: tarefas do dia para cada setor que executa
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

    -- tarefa que para máquina: aviso 2 dias antes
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

-- =====================================================================
-- Leituras prontas para as telas
-- =====================================================================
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

-- indicadores do período (cumprimento usa a data ORIGINAL)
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

-- =====================================================================
-- Importação em lote (planilha). p_aplicar = false só confere.
-- Cada linha já vem normalizada pelo app: codigo, acao, equipamento, setor_local_id, tipo, titulo,
-- passos[], produtos_epi, frequencia, intervalo, data_inicio, data_fim, dia_preferido, tolerancia_dias,
-- tempo_estimado_min, setor_executor_id, para_maquina, terceirizada, exige_verificacao, linha
-- =====================================================================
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

-- =====================================================================
-- Checklist: pergunta respondida pelo sistema
-- =====================================================================
create or replace function ck_cr_atrasadas_tipo(p_tipo text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('titulo', t.titulo, 'equip', e.nome, 'data', o.data_prevista) order by o.data_prevista), '[]')
    from ck_ocorrencias o join ck_tarefas t on t.id = o.tarefa_id join ck_equipamentos e on e.id = t.equipamento_id
   where o.status = 'atrasada' and t.status = 'ativa' and e.status = 'ativo' and t.tipo = p_tipo;
$$;

-- =====================================================================
-- Segurança (leitura para todos os usuários do checklist; escrita só pelas funções)
-- =====================================================================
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

-- comentários em execução do cronograma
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

-- arquivos do cronograma ficam em cron/... e todos os usuários do checklist podem ver e enviar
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
