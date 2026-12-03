-- Trilha de pendências, prazo com motivo, reatribuição, aviso de comentário e política do Storage.
begin;
create extension if not exists pgtap;
select plan(15);

create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'prod@teste'),
  ('00000000-0000-0000-0000-0000000000c2', 'manut@teste'),
  ('00000000-0000-0000-0000-0000000000c3', 'gerencia@teste'),
  ('00000000-0000-0000-0000-0000000000c4', 'qual@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000c1', 'Gestor Produção', 'gestor', ck_setor_por_codigo('producao')),
  ('00000000-0000-0000-0000-0000000000c2', 'Gestor Manutenção', 'gestor', ck_setor_por_codigo('manutencao')),
  ('00000000-0000-0000-0000-0000000000c3', 'Gerência', 'gerencia', null),
  ('00000000-0000-0000-0000-0000000000c4', 'Gestor Qualidade', 'gestor', ck_setor_por_codigo('qualidade'));

-- checklist de 1 pergunta, para montar o problema à mão
insert into ck_checklists (id, setor_id, nome, frequencia)
values ('30000000-0000-0000-0000-000000000001', ck_setor_por_codigo('producao'), 'Teste pendência', 'diario');
insert into ck_perguntas (id, checklist_id, ordem, texto, tipo, peso)
values ('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 1, 'Máquina limpa?', 'ok_problema', 1);
update ck_perguntas set criado_em = now() - interval '2 days';

select pg_temp.eu('00000000-0000-0000-0000-0000000000c1');
select ok(ck_enviar_execucao(jsonb_build_object(
  'id', '32000000-0000-0000-0000-000000000001', 'checklist_id', '30000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(jsonb_build_object(
    'pergunta_id', '31000000-0000-0000-0000-000000000001', 'resposta', 'problema', 'descricao', 'Sujeira na esteira',
    'resolvido_na_hora', false, 'setor_responsavel', ck_setor_por_codigo('manutencao'),
    'fotos', jsonb_build_array(jsonb_build_object('tipo', 'problema', 'url', 'x/p.jpg')))))) is not null,
  'checklist com problema é enviado');

create temp table pe as select id from ck_pendencias where execucao_id = '32000000-0000-0000-0000-000000000001';

-- 1) pendência nasce com evento "aberta"
select is((select count(*)::int from ck_pendencia_eventos where pendencia_id = (select id from pe) and tipo = 'aberta'), 1,
  'trilha: pendência registra o evento "aberta"');

-- 2) mudança de status entra na trilha
select pg_temp.eu('00000000-0000-0000-0000-0000000000c2');
select ck_pendencia_iniciar((select id from pe));
select is((select count(*)::int from ck_pendencia_eventos where pendencia_id = (select id from pe) and tipo = 'em_andamento'), 1,
  'trilha: "em andamento" registrado');
select is((select usuario_id from ck_pendencia_eventos where pendencia_id = (select id from pe) and tipo = 'em_andamento'),
  '00000000-0000-0000-0000-0000000000c2'::uuid, 'trilha: guarda quem mudou');

-- 3) só a gerência altera prazo
select throws_matching($$ select ck_pendencia_alterar_prazo((select id from pe), now() + interval '5 days', 'preciso de peça') $$,
  'Só a gerência', 'gestor não altera prazo');

-- 4) prazo exige motivo
select pg_temp.eu('00000000-0000-0000-0000-0000000000c3');
select throws_matching($$ select ck_pendencia_alterar_prazo((select id from pe), now() + interval '5 days', '  ') $$,
  'motivo', 'prazo sem motivo é recusado');

-- 5) prazo com motivo: muda, registra evento e comentário
select lives_ok($$ select ck_pendencia_alterar_prazo((select id from pe), now() + interval '5 days', 'Peça importada') $$,
  'gerência altera prazo com motivo');
select is((select count(*)::int from ck_pendencia_eventos where pendencia_id = (select id from pe) and tipo = 'prazo_alterado'), 1,
  'trilha: prazo alterado registrado');
select is((select count(*)::int from ck_comentarios where pendencia_id = (select id from pe) and texto like 'Prazo alterado%Peça importada'), 1,
  'motivo do prazo vira comentário');

-- 6) comentário gera aviso para quem abriu e para o setor responsável, não para o autor
insert into ck_comentarios (pendencia_id, usuario_id, texto) values ((select id from pe), '00000000-0000-0000-0000-0000000000c3', 'Preciso de atualização');
select is((select count(*)::int from ck_alertas where tipo = 'comentario' and usuario_id in
    ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2')), 2,
  'comentário avisa quem abriu e o setor responsável');
select is((select count(*)::int from ck_alertas where tipo = 'comentario' and usuario_id = '00000000-0000-0000-0000-0000000000c3'), 0,
  'autor não é avisado do próprio comentário');

-- 7) reatribuição
select pg_temp.eu('00000000-0000-0000-0000-0000000000c2');
select ck_pendencia_reatribuir((select id from pe), ck_setor_por_codigo('limpeza'), 'É trabalho da limpeza');
select is((select setor_responsavel from ck_pendencias where id = (select id from pe)), ck_setor_por_codigo('limpeza'),
  'pendência passou para o outro setor');
select is((select count(*)::int from ck_pendencia_eventos where pendencia_id = (select id from pe) and tipo = 'reatribuida'), 1,
  'trilha: reatribuição registrada');

-- 8) quem não participa não enxerga a trilha (RLS)
select pg_temp.eu('00000000-0000-0000-0000-0000000000c4');
set local role authenticated;
create temp table visto as select count(*)::int as n from ck_pendencia_eventos;
reset role;
select is((select n from visto), 0, 'RLS: setor sem relação com a pendência não vê a trilha');

-- 9) Storage: só a gerência sobrescreve arquivos
select ok(exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                    and policyname = 'ck_storage_atualizar' and qual like '%ck_eh_gerencia%' and qual not like '%ck_meu_setor%'),
  'Storage: sobrescrever arquivo é só da gerência');

select * from finish();
rollback;
