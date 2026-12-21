-- ck_014a_areas_aspectos_estrutura_e_carga — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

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
  setor_responsavel_id uuid references ck_setores(id) on delete set null,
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

alter table ck_checklists drop constraint if exists ck_checklists_tipo_check;
alter table ck_checklists add constraint ck_checklists_tipo_check check (tipo in ('checklist', 'questionario', 'inspecao'));
alter table ck_checklists drop constraint if exists ck_checklists_tipo_freq;
alter table ck_checklists add constraint ck_checklists_tipo_freq
  check ((tipo <> 'questionario' or frequencia = 'avulso') and (tipo <> 'checklist' or frequencia <> 'avulso'));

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

insert into ck_areas (codigo, nome, ordem) values
  ('pao',        'Pão',               1),
  ('salgado',    'Salgado',           2),
  ('confeitaria','Confeitaria/Bolos', 3),
  ('estoque',    'Estoque geral',     4),
  ('expedicao',  'Expedição',         5)
on conflict (codigo) do nothing;

insert into ck_aspectos (codigo, nome, ordem, setor_responsavel_id) values
  ('limpeza',    'Limpeza',     1, ck_setor_por_codigo('limpeza')),
  ('organizacao','Organização', 2, ck_setor_por_codigo('producao')),
  ('manutencao', 'Manutenção',  3, ck_setor_por_codigo('manutencao')),
  ('producao',   'Produção',    4, ck_setor_por_codigo('producao'))
on conflict (codigo) do nothing;

insert into ck_checklists (setor_id, nome, descricao, tipo, frequencia, janela_inicio, janela_fim, dias_semana, ordem)
select ck_setor_por_codigo('qualidade'), 'Inspeção das áreas',
       'Avalie Limpeza, Organização, Manutenção e Produção da área escolhida.',
       'inspecao', 'avulso', '00:00', '23:59', '{0,1,2,3,4,5,6}', 0
 where not exists (select 1 from ck_checklists where tipo = 'inspecao' and nome = 'Inspeção das áreas');

insert into ck_perguntas (checklist_id, aspecto_id, area_ids, ordem, bloco, texto, como_conferir, tipo, unidade,
                          valor_min, valor_max, texto_padrao, peso, critico, permite_na, foto_obrigatoria)
select ck.id, a.id,
       case when v.areas is null then null else array(select id from ck_areas where codigo = any(string_to_array(v.areas, ','))) end,
       v.ordem::int, a.nome, v.texto, v.como, v.tipo, v.unid, v.vmin::numeric, v.vmax::numeric, v.padrao,
       v.peso::smallint, v.crit::boolean, true, v.foto
  from (values
    ('limpeza', 101, 'Piso, ralos e rodapés estão limpos, sem resíduos e sem poça d''água?', 'Olhe também os cantos e embaixo dos equipamentos.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 102, 'Bancadas, mesas e utensílios estão higienizados?', 'Sem massa, farinha ou gordura grudada.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 103, 'Os equipamentos estão limpos, por fora e nas partes que encostam no alimento?', 'Abra ou olhe as partes de contato com a massa/produto.', 'ok_problema', null, null, null, null, 3, false, 'se_problema', null),
    ('limpeza', 104, 'Paredes, forro e luminárias estão sem sujeira, mofo ou teia?', 'Olhe para cima.', 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('limpeza', 105, 'As lixeiras têm tampa, estão limpas e não estão transbordando?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 106, 'Não há sinal de pragas (insetos, roedores, fezes)?', 'Cantos, atrás de equipamentos e perto das portas.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('limpeza', 107, 'Produtos de limpeza estão identificados e guardados longe dos alimentos?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('limpeza', 190, 'Caixas, carrinhos e veículos de entrega estão limpos?', 'Por dentro e por fora.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'expedicao'),
    ('organizacao', 201, 'Materiais, ferramentas e utensílios estão no lugar certo e identificados?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('organizacao', 202, 'Corredores, saídas e extintores estão livres?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 203, 'Nada está apoiado direto no chão (matéria-prima, caixas, embalagens)?', 'Tudo em estrado, prateleira ou carrinho.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 204, 'Os produtos têm etiqueta com nome, data e validade, e o que vence primeiro sai primeiro?', 'Confira 3 produtos ao acaso.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('organizacao', 205, 'Não há objetos pessoais ou estranhos na área (celular, bolsa, comida)?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('organizacao', 206, 'Produto pronto e produto em processo estão separados e identificados?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('organizacao', 290, 'Os produtos estão afastados da parede e do teto, com espaço para circular?', 'Pelo menos um palmo de distância.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'estoque'),
    ('manutencao', 301, 'As máquinas funcionam sem barulho estranho, vazamento ou improviso?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 302, 'Proteções e botão de emergência estão no lugar e funcionando?', 'Teste o botão de emergência.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('manutencao', 303, 'Piso, paredes, portas e forro estão sem rachadura, ferrugem, infiltração ou buraco?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 304, 'As lâmpadas funcionam e têm proteção?', null, 'ok_problema', null, null, null, null, 1, false, 'se_problema', null),
    ('manutencao', 305, 'Fios, tomadas e painéis estão sem gambiarra e fechados?', null, 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('manutencao', 306, 'Telas, vedações e portas fecham bem (barreira contra pragas)?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 307, 'Termômetros e balanças estão funcionando e dentro da calibração?', 'Veja a etiqueta de calibração.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('manutencao', 390, 'As portas das câmaras e freezers vedam bem e estão sem gelo em excesso?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', 'estoque,expedicao'),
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
