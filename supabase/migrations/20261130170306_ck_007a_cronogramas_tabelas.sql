-- ck_007a_cronogramas_tabelas — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

create sequence if not exists ck_equip_seq;
create sequence if not exists ck_tarefa_seq;
insert into ck_config (chave, valor, descricao) values
  ('cr_gestor_pode_editar', 'true', 'Gestores de Limpeza e Manutenção podem adicionar e editar tarefas do próprio setor'),
  ('cr_motivos_reprogramacao', '["Máquina em produção","Falta de peça","Falta de produto","Falta de equipe","Outro"]', 'Motivos para reprogramar uma data do cronograma'),
  ('cr_horizonte_dias', '400', 'Até quantos dias à frente a agenda é gerada')
on conflict (chave) do nothing;
create table if not exists ck_equipamentos (
  id            uuid primary key default gen_random_uuid(),
  codigo        text not null unique default ('EQ-' || lpad(nextval('ck_equip_seq')::text, 4, '0')),
  nome          text not null,
  tipo          text not null default 'maquina' check (tipo in ('maquina','area')),
  setor_id      uuid references ck_setores(id),
  local         text,
  foto_url      text,
  status        text not null default 'ativo' check (status in ('ativo','pausado','arquivado')),
  pausado_ate   date,
  arquivado_em  timestamptz,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists ck_equip_setor_idx on ck_equipamentos(setor_id);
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
create table if not exists ck_exec_cron (
  id                 uuid primary key,
  ocorrencia_id      uuid not null references ck_ocorrencias(id) on delete cascade,
  registrado_por     uuid not null references ck_perfis(id),
  registrado_em      timestamptz not null default now(),
  executado_em       timestamptz not null,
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
alter table ck_comentarios add column if not exists exec_cron_id uuid references ck_exec_cron(id) on delete cascade;
create index if not exists ck_comentarios_execcron_idx on ck_comentarios(exec_cron_id);
alter table ck_comentarios drop constraint if exists ck_comentarios_alvo;
alter table ck_comentarios add constraint ck_comentarios_alvo
  check (num_nonnulls(execucao_id, pendencia_id, exec_cron_id) = 1);
alter table ck_perguntas add column if not exists automatica text check (automatica in ('cr_limpeza','cr_preventiva'));
create or replace function ck_eh_usuario() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ck_perfis where id = auth.uid() and ativo);
$$;
create or replace function ck_meu_setor_codigo() returns text
language sql stable security definer set search_path = public as $$
  select s.codigo from ck_perfis p join ck_setores s on s.id = p.setor_id where p.id = auth.uid() and p.ativo;
$$;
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
