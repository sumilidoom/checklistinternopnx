-- Regras de envio: completude, limite de hora, unicidade por período, checklist desativado.
-- Rodar com:  supabase test db
begin;
create extension if not exists pgtap;
select plan(10);

-- ---------- apoio ----------
create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

create function pg_temp.payload(p_ck uuid, p_id uuid, p_hora timestamptz, p_base timestamptz default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'checklist_id', p_ck, 'hora_aparelho', p_hora, 'base_em', p_base,
    'respostas', coalesce(jsonb_agg(
      case when q.automatica is not null then jsonb_build_object('pergunta_id', q.id)
           when q.tipo = 'informativo' then jsonb_build_object('pergunta_id', q.id, 'valor_numerico', 0)
           when q.tipo = 'numero' then jsonb_build_object('pergunta_id', q.id, 'valor_numerico', coalesce(q.valor_min, q.valor_max),
                  'fotos', jsonb_build_array(jsonb_build_object('tipo', 'evidencia', 'url', 'x/y.jpg')))
           else jsonb_build_object('pergunta_id', q.id, 'resposta', 'ok',
                  'fotos', case when q.foto_obrigatoria = 'sempre'
                                then jsonb_build_array(jsonb_build_object('tipo', 'evidencia', 'url', 'x/y.jpg')) else '[]'::jsonb end)
      end order by q.ordem), '[]'::jsonb))
  from ck_perguntas q where q.checklist_id = p_ck and q.ativo
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'gestor.prod@teste'),
  ('00000000-0000-0000-0000-0000000000a2', 'gerencia@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000a1', 'Gestor Produção', 'gestor', ck_setor_por_codigo('producao')),
  ('00000000-0000-0000-0000-0000000000a2', 'Gerência', 'gerencia', null);

create temp table c as select
  (select id from ck_checklists where setor_id = ck_setor_por_codigo('producao') and nome = 'Início do turno') as inicio,
  (select id from ck_checklists where setor_id = ck_setor_por_codigo('producao') and nome = 'Durante e fim do turno') as durante,
  (select id from ck_checklists where setor_id = ck_setor_por_codigo('qualidade') and nome = 'Diário') as qualidade;
-- perguntas "antigas": existiam antes de qualquer aparelho baixar o cadastro
update ck_perguntas set criado_em = now() - interval '2 days';

select pg_temp.eu('00000000-0000-0000-0000-0000000000a1');

-- 1) envio completo é aceito
select lives_ok(
  $$ select ck_enviar_execucao(pg_temp.payload((select inicio from c), '10000000-0000-0000-0000-000000000001', now() - interval '5 minutes')) $$,
  'envio completo é aceito');

-- 2) atraso entre preencher e enviar fica registrado
select ok((select atraso_envio_min between 4 and 6 from ck_execucoes where id = '10000000-0000-0000-0000-000000000001'),
  'atraso do envio registrado (preencheu há 5 min)');

-- 3) o mesmo checklist não entra duas vezes no mesmo dia
select throws_matching(
  $$ select ck_enviar_execucao(pg_temp.payload((select inicio from c), '10000000-0000-0000-0000-000000000002', now() - interval '5 minutes')) $$,
  'já foi enviado neste período',
  'segundo envio do mesmo dia é recusado');

-- 4) preenchido há mais de 48 h não é aceito
select throws_matching(
  $$ select ck_enviar_execucao(pg_temp.payload((select durante from c), '10000000-0000-0000-0000-000000000003', now() - interval '3 days')) $$,
  'mais de 48 horas',
  'hora do aparelho muito antiga é recusada');

-- 5) pergunta faltando é recusada
select throws_matching(
  $$ select ck_enviar_execucao(jsonb_set(
       pg_temp.payload((select durante from c), '10000000-0000-0000-0000-000000000004', now() - interval '5 minutes'),
       '{respostas}', (pg_temp.payload((select durante from c), '10000000-0000-0000-0000-000000000004', now())->'respostas') - 0)) $$,
  'Faltam respostas',
  'envio sem todas as perguntas é recusado');

-- 6) pergunta criada depois que o aparelho baixou o cadastro não é obrigatória
insert into ck_perguntas (id, checklist_id, ordem, texto, tipo)
values ('11000000-0000-0000-0000-000000000099', (select durante from c), 99, 'Pergunta nova', 'ok_problema');
create function pg_temp.sem(p jsonb, qid uuid) returns jsonb language sql as
  $$ select jsonb_set(p, '{respostas}', (select jsonb_agg(e) from jsonb_array_elements(p->'respostas') e
                                           where (e->>'pergunta_id')::uuid <> qid)) $$;
select lives_ok(
  $$ select ck_enviar_execucao(pg_temp.sem(
       pg_temp.payload((select durante from c), '10000000-0000-0000-0000-000000000005', now() - interval '5 minutes', now() - interval '1 hour'),
       '11000000-0000-0000-0000-000000000099')) $$,
  'pergunta criada depois do cadastro do aparelho não é exigida');

-- 7) checklist desativado antes de ser preenchido é recusado (gerência envia por qualquer setor)
update ck_checklists set ativo = false, atualizado_em = now() - interval '1 day' where id = (select qualidade from c);
select pg_temp.eu('00000000-0000-0000-0000-0000000000a2');
select throws_matching(
  $$ select ck_enviar_execucao(pg_temp.payload((select qualidade from c), '10000000-0000-0000-0000-000000000006', now() - interval '5 minutes')) $$,
  'desativado',
  'checklist desativado não aceita envio');

-- 8) gestor não envia checklist de outro setor
update ck_checklists set ativo = true where id = (select qualidade from c);
select pg_temp.eu('00000000-0000-0000-0000-0000000000a1');
select throws_matching(
  $$ select ck_enviar_execucao(pg_temp.payload((select qualidade from c), '10000000-0000-0000-0000-000000000007', now() - interval '5 minutes')) $$,
  'outro setor',
  'gestor não envia checklist de outro setor');

-- 9) reenvio do mesmo id devolve o resultado anterior (fila offline)
select is((select (ck_enviar_execucao(pg_temp.payload((select inicio from c), '10000000-0000-0000-0000-000000000001', now() - interval '5 minutes'))->>'repetido')::boolean),
  true, 'reenvio do mesmo id é idempotente');

-- 10) checklist com pergunta respondida pelo sistema (Limpeza: cronograma em dia?) continua sendo aceito
select pg_temp.eu('00000000-0000-0000-0000-0000000000a2');
select lives_ok(
  $$ select ck_enviar_execucao(pg_temp.payload(
       (select id from ck_checklists where setor_id = ck_setor_por_codigo('limpeza') and nome = 'Diário'),
       '10000000-0000-0000-0000-000000000008', now() - interval '5 minutes')) $$,
  'checklist com pergunta automática é aceito');

select * from finish();
rollback;
