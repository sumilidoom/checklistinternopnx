-- Questionários: criação, tipos de pergunta, validações e ausência de atraso/painel.
begin;
create extension if not exists pgtap;
select plan(12);

create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b1', 'gestor.qual@teste');
insert into ck_perfis (id, nome, perfil, setor_id)
values ('00000000-0000-0000-0000-0000000000b1', 'Gestor Qualidade', 'gestor', ck_setor_por_codigo('qualidade'));

-- questionário avulso com os quatro tipos novos
insert into ck_checklists (id, setor_id, nome, tipo, frequencia)
values ('20000000-0000-0000-0000-000000000001', ck_setor_por_codigo('qualidade'), 'Pesquisa de clima', 'questionario', 'avulso');
insert into ck_perguntas (id, checklist_id, ordem, texto, tipo, opcoes, valor_max, obrigatoria) values
  ('21000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 1, 'O que melhorar?', 'texto', null, null, true),
  ('21000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 2, 'Turno', 'escolha', '["Manhã","Tarde"]', null, true),
  ('21000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 3, 'Áreas', 'multipla', '["A","B","C"]', null, true),
  ('21000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', 4, 'Nota geral', 'escala', null, 5, false);
update ck_perguntas set criado_em = now() - interval '2 days';

-- 1) questionário não pode ter frequência de checklist
select throws_matching(
  $$ insert into ck_checklists (setor_id, nome, tipo, frequencia) values (ck_setor_por_codigo('qualidade'), 'x', 'questionario', 'diario') $$,
  'ck_checklists_tipo_freq', 'questionário precisa ser avulso');

-- 2) escolha exige pelo menos duas opções
select throws_matching(
  $$ insert into ck_perguntas (checklist_id, ordem, texto, tipo, opcoes) values ('20000000-0000-0000-0000-000000000001', 9, 'x', 'escolha', '["só uma"]') $$,
  'ck_perguntas_opcoes_check', 'escolha exige duas opções ou mais');

select pg_temp.eu('00000000-0000-0000-0000-0000000000b1');

-- 3) resposta válida (a escala é opcional e fica em branco)
select lives_ok($$ select ck_enviar_execucao(jsonb_build_object(
  'id', '22000000-0000-0000-0000-000000000001', 'checklist_id', '20000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000001', 'valor_texto', 'Mais ventilação'),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000002', 'opcoes_escolhidas', '["Manhã"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000003', 'opcoes_escolhidas', '["A","C"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000004')))) $$,
  'questionário respondido é aceito');

-- 4) pergunta opcional em branco não é gravada
select is((select count(*)::int from ck_respostas where execucao_id = '22000000-0000-0000-0000-000000000001'), 3,
  'pergunta opcional em branco não é gravada');

-- 5) texto e opções ficam guardados
select is((select valor_texto from ck_respostas where execucao_id = '22000000-0000-0000-0000-000000000001' and tipo_copia = 'texto'),
  'Mais ventilação', 'texto guardado');
select is((select opcoes_escolhidas from ck_respostas where execucao_id = '22000000-0000-0000-0000-000000000001' and tipo_copia = 'multipla'),
  '["A","C"]'::jsonb, 'opções guardadas');

-- 6) questionário avulso pode ser respondido mais de uma vez no mesmo dia
select lives_ok($$ select ck_enviar_execucao(jsonb_build_object(
  'id', '22000000-0000-0000-0000-000000000002', 'checklist_id', '20000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000001', 'valor_texto', 'Nada'),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000002', 'opcoes_escolhidas', '["Tarde"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000003', 'opcoes_escolhidas', '["B"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000004', 'valor_numerico', 5)))) $$,
  'questionário pode ser respondido de novo');

-- 7) opção que não existe é recusada
select throws_matching($$ select ck_enviar_execucao(jsonb_build_object(
  'id', '22000000-0000-0000-0000-000000000003', 'checklist_id', '20000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000001', 'valor_texto', 'x'),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000002', 'opcoes_escolhidas', '["Noite"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000003', 'opcoes_escolhidas', '["A"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000004')))) $$,
  'Opção que não existe', 'opção inexistente é recusada');

-- 8) escala fora do limite é recusada
select throws_matching($$ select ck_enviar_execucao(jsonb_build_object(
  'id', '22000000-0000-0000-0000-000000000004', 'checklist_id', '20000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000001', 'valor_texto', 'x'),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000002', 'opcoes_escolhidas', '["Manhã"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000003', 'opcoes_escolhidas', '["A"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000004', 'valor_numerico', 6)))) $$,
  'nota de 1 a 5', 'escala acima do limite é recusada');

-- 9) pergunta obrigatória em branco é recusada
select throws_matching($$ select ck_enviar_execucao(jsonb_build_object(
  'id', '22000000-0000-0000-0000-000000000005', 'checklist_id', '20000000-0000-0000-0000-000000000001',
  'hora_aparelho', now() - interval '1 minute',
  'respostas', jsonb_build_array(
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000001', 'valor_texto', '   '),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000002', 'opcoes_escolhidas', '["Manhã"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000003', 'opcoes_escolhidas', '["A"]'::jsonb),
    jsonb_build_object('pergunta_id', '21000000-0000-0000-0000-000000000004')))) $$,
  'Responda', 'pergunta obrigatória em branco é recusada');

-- 10) questionário não gera alerta de "checklist não enviado"
select lives_ok('select ck_verificar_atrasos()', 'rotina de atraso roda');
select is((select count(*)::int from ck_alertas where corpo like '%Pesquisa de clima%'), 0,
  'questionário nunca gera alerta de atraso');

select * from finish();
rollback;
