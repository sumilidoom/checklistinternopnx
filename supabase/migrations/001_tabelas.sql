-- =====================================================================
-- Checklist dos Gestores - Pannemix
-- 001 - Tabelas
-- Todas as tabelas usam o prefixo ck_ para poderem conviver com outros
-- sistemas no mesmo projeto Supabase (ex.: epi_* do Estoque PI).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Configurações gerais (prazos padrão das pendências etc.)
-- ---------------------------------------------------------------------
create table if not exists ck_config (
  chave       text primary key,
  valor       text not null,
  descricao   text
);

-- ---------------------------------------------------------------------
-- Setores
-- codigo é fixo (producao, qualidade, manutencao, limpeza) e é usado
-- pelas regras de alerta; o nome pode ser alterado no Admin.
-- ---------------------------------------------------------------------
create table if not exists ck_setores (
  id          uuid primary key default gen_random_uuid(),
  codigo      text not null unique,
  nome        text not null,
  gestor_id   uuid,                 -- preenchido depois que o perfil existir
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Perfis (1 por usuário do Supabase Auth)
-- ---------------------------------------------------------------------
create table if not exists ck_perfis (
  id          uuid primary key references auth.users(id) on delete cascade,
  nome        text not null,
  usuario     text,                 -- login curto (quando usa usuário/PIN)
  perfil      text not null default 'gestor' check (perfil in ('gestor','gerencia')),
  setor_id    uuid references ck_setores(id),
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now(),
  constraint ck_perfis_gestor_tem_setor check (perfil = 'gerencia' or setor_id is not null)
);

alter table ck_setores
  drop constraint if exists ck_setores_gestor_fk;
alter table ck_setores
  add constraint ck_setores_gestor_fk foreign key (gestor_id) references ck_perfis(id) on delete set null;

-- ---------------------------------------------------------------------
-- Checklists
-- dias_semana: 0=domingo ... 6=sábado (igual ao extract(dow))
-- ---------------------------------------------------------------------
create table if not exists ck_checklists (
  id            uuid primary key default gen_random_uuid(),
  setor_id      uuid not null references ck_setores(id),
  nome          text not null,
  frequencia    text not null default 'diario' check (frequencia in ('diario','semanal','mensal')),
  janela_inicio time not null default '06:00',
  janela_fim    time not null default '18:00',
  dias_semana   smallint[] not null default '{1,2,3,4,5,6}',
  ordem         int not null default 0,
  versao        int not null default 1,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint ck_checklists_janela check (janela_fim > janela_inicio)
);

-- ---------------------------------------------------------------------
-- Perguntas
-- ---------------------------------------------------------------------
create table if not exists ck_perguntas (
  id                  uuid primary key default gen_random_uuid(),
  checklist_id        uuid not null references ck_checklists(id) on delete cascade,
  ordem               int not null default 0,
  bloco               text,
  texto               text not null,
  como_conferir       text,
  foto_referencia_url text,            -- caminho no Storage (pasta referencia/)
  tipo                text not null default 'ok_problema'
                      check (tipo in ('ok_problema','numero','informativo')),
  unidade             text,
  valor_min           numeric,
  valor_max           numeric,
  texto_padrao        text,            -- ex.: "Precisa estar em -18 °C ou mais frio"
  peso                smallint not null default 1 check (peso between 1 and 3),
  critico             boolean not null default false,
  permite_na          boolean not null default false,
  foto_obrigatoria    text not null default 'se_problema'
                      check (foto_obrigatoria in ('nunca','se_problema','sempre')),
  mostra_pendencias   boolean not null default false, -- lista as pendências abertas do setor na tela
  ativo               boolean not null default true,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now()
);
create index if not exists ck_perguntas_checklist_idx on ck_perguntas(checklist_id, ordem);

-- ---------------------------------------------------------------------
-- Execuções (um checklist enviado). Não pode ser editado depois.
-- id é gerado no aparelho, o que torna o envio idempotente (offline).
-- ---------------------------------------------------------------------
create table if not exists ck_execucoes (
  id            uuid primary key,
  checklist_id  uuid not null references ck_checklists(id),
  versao        int not null,
  setor_id      uuid not null references ck_setores(id),
  usuario_id    uuid not null references ck_perfis(id),
  hora_aparelho timestamptz not null,           -- quando o gestor concluiu no celular
  enviado_em    timestamptz not null default now(), -- hora do servidor
  data_ref      date not null,                  -- dia (America/Fortaleza) a que o checklist se refere
  dentro_janela boolean not null,
  nota          numeric(5,1),                   -- null quando só há itens informativos / "não usamos"
  semaforo      text check (semaforo in ('verde','amarelo','vermelho')),
  teve_critico  boolean not null default false,
  qtd_ok        int not null default 0,
  qtd_problema  int not null default 0,
  qtd_na        int not null default 0
);
create index if not exists ck_execucoes_setor_data_idx on ck_execucoes(setor_id, data_ref desc);
create index if not exists ck_execucoes_checklist_data_idx on ck_execucoes(checklist_id, data_ref desc);

-- ---------------------------------------------------------------------
-- Respostas (guardam CÓPIA do texto/peso/crítico da pergunta)
-- ---------------------------------------------------------------------
create table if not exists ck_respostas (
  id                   uuid primary key default gen_random_uuid(),
  execucao_id          uuid not null references ck_execucoes(id) on delete cascade,
  pergunta_id          uuid not null references ck_perguntas(id),
  ordem_copia          int not null default 0,
  texto_pergunta_copia text not null,
  tipo_copia           text not null,
  unidade_copia        text,
  valor_min_copia      numeric,
  valor_max_copia      numeric,
  peso_copia           smallint not null,
  critico_copia        boolean not null,
  resposta             text check (resposta in ('ok','problema','na')), -- null em informativo
  valor_numerico       numeric,
  descricao            text,
  audio_url            text,
  resolvido_na_hora    boolean
);
create index if not exists ck_respostas_execucao_idx on ck_respostas(execucao_id);
create index if not exists ck_respostas_pergunta_idx on ck_respostas(pergunta_id);

-- ---------------------------------------------------------------------
-- Fotos (caminhos no bucket ck-evidencias)
-- ---------------------------------------------------------------------
create table if not exists ck_fotos (
  id          uuid primary key default gen_random_uuid(),
  resposta_id uuid not null references ck_respostas(id) on delete cascade,
  tipo        text not null check (tipo in ('problema','depois','evidencia')),
  url         text not null,
  criado_em   timestamptz not null default now()
);
create index if not exists ck_fotos_resposta_idx on ck_fotos(resposta_id);

-- ---------------------------------------------------------------------
-- Pendências (ações corretivas)
-- ---------------------------------------------------------------------
create table if not exists ck_pendencias (
  id                 uuid primary key default gen_random_uuid(),
  resposta_id        uuid references ck_respostas(id),
  execucao_id        uuid references ck_execucoes(id),
  setor_origem       uuid not null references ck_setores(id),
  setor_responsavel  uuid not null references ck_setores(id),
  aberta_por         uuid not null references ck_perfis(id),
  titulo             text not null,          -- cópia do texto da pergunta
  descricao          text,
  audio_url          text,
  foto_antes_url     text,
  prazo              timestamptz not null,
  status             text not null default 'aberta'
                     check (status in ('aberta','em_andamento','resolvida','confirmada','reaberta')),
  critico            boolean not null default false,
  resolucao_texto    text,
  foto_depois_url    text,
  resolvida_por      uuid references ck_perfis(id),
  resolvida_em       timestamptz,
  confirmada_por     uuid references ck_perfis(id),
  confirmada_em      timestamptz,
  referencia_externa text,                   -- fase 2: id do chamado no app de manutenção
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);
create index if not exists ck_pendencias_resp_idx on ck_pendencias(setor_responsavel, status);
create index if not exists ck_pendencias_orig_idx on ck_pendencias(setor_origem, status);

-- ---------------------------------------------------------------------
-- Comentários (em execução OU em pendência)
-- ---------------------------------------------------------------------
create table if not exists ck_comentarios (
  id           uuid primary key default gen_random_uuid(),
  execucao_id  uuid references ck_execucoes(id) on delete cascade,
  pendencia_id uuid references ck_pendencias(id) on delete cascade,
  usuario_id   uuid not null references ck_perfis(id) default auth.uid(),
  texto        text not null check (length(trim(texto)) > 0),
  criado_em    timestamptz not null default now(),
  constraint ck_comentarios_alvo check ((execucao_id is null) <> (pendencia_id is null))
);
create index if not exists ck_comentarios_exec_idx on ck_comentarios(execucao_id);
create index if not exists ck_comentarios_pend_idx on ck_comentarios(pendencia_id);

-- ---------------------------------------------------------------------
-- Alertas (caixa de saída: 1 linha por destinatário). O app mostra a
-- lista e a Edge Function ck-push envia como notificação push.
-- chave evita alertas repetidos (ex.: atraso do mesmo checklist no dia).
-- ---------------------------------------------------------------------
create table if not exists ck_alertas (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid not null references ck_perfis(id) on delete cascade,
  tipo        text not null,
  titulo      text not null,
  corpo       text,
  link        text,
  chave       text,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz,
  lido_em     timestamptz,
  unique (usuario_id, chave)
);
create index if not exists ck_alertas_pend_envio_idx on ck_alertas(enviado_em) where enviado_em is null;
create index if not exists ck_alertas_usuario_idx on ck_alertas(usuario_id, criado_em desc);

-- ---------------------------------------------------------------------
-- Inscrições de push (um aparelho por linha)
-- ---------------------------------------------------------------------
create table if not exists ck_push_inscricoes (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid not null references ck_perfis(id) on delete cascade default auth.uid(),
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  criado_em   timestamptz not null default now()
);
