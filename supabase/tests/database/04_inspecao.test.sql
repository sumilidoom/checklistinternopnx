-- Inspeção da Qualidade por área e aspecto: perguntas por área, notas por aspecto, pendências e resultados.
begin;
create extension if not exists pgtap;
select plan(19);

create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

-- respostas de uma inspeção da área p_area; a pergunta p_problema (trecho do texto) vem com problema
create function pg_temp.insp(p_area text, p_id uuid, p_problema text default null) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'checklist_id', (select id from ck_checklists where tipo = 'inspecao'),
    'area_id', (select id from ck_areas where codigo = p_area), 'hora_aparelho', now() - interval '5 minutes',
    'respostas', jsonb_agg(
      case when p_problema is not null and q.texto like '%' || p_problema || '%'
             then jsonb_build_object('pergunta_id', q.id, 'resposta', 'problema', 'descricao', 'Sujeira encontrada',
                    'fotos', jsonb_build_array(jsonb_build_object('tipo', 'problema', 'url', 'x/p.jpg')))
           when q.tipo = 'numero'
             then jsonb_build_object('pergunta_id', q.id, 'valor_numerico', coalesce(q.valor_min, q.valor_max),
                    'fotos', jsonb_build_array(jsonb_build_object('tipo', 'evidencia', 'url', 'x/e.jpg')))
           else jsonb_build_object('pergunta_id', q.id, 'resposta', 'ok') end
      order by q.ordem))
  from ck_perguntas q
 where q.checklist_id = (select id from ck_checklists where tipo = 'inspecao') and q.ativo
   and (coalesce(cardinality(q.area_ids), 0) = 0 or (select id from ck_areas where codigo = p_area) = any(q.area_ids))
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'qual@teste'),
  ('00000000-0000-0000-0000-0000000000d2', 'prod@teste'),
  ('00000000-0000-0000-0000-0000000000d3', 'gerencia@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000d1', 'Qualidade', 'gestor', ck_setor_por_codigo('qualidade')),
  ('00000000-0000-0000-0000-0000000000d2', 'Produção', 'gestor', ck_setor_por_codigo('producao')),
  ('00000000-0000-0000-0000-0000000000d3', 'Gerência', 'gerencia', null);
update ck_perguntas set criado_em = now() - interval '2 days';

-- 1) carga inicial
select is((select count(*)::int from ck_areas where ativo), 5, 'cinco áreas cadastradas');
select is((select string_agg(codigo, ',' order by ordem) from ck_aspectos), 'higienizacao,bpf-pessoas,pragas,recebimento-estoque,cadeia-fria', 'cinco módulos cadastrados');
select ok((select count(*) from ck_perguntas where checklist_id = (select id from ck_checklists where tipo = 'inspecao') and aspecto_id is not null) >= 28,
  'inspeção das áreas veio com perguntas por aspecto');

-- 2) perguntas específicas de uma área não aparecem nas outras
select is((select count(*)::int from jsonb_array_elements(pg_temp.insp('pao', gen_random_uuid())->'respostas') r
            join ck_perguntas q on q.id = (r->>'pergunta_id')::uuid where q.texto like 'O transporte refrigerado%'), 0,
  'pergunta da Expedição não vale para o Pão');

-- 3) inspeção do Pão com uma não conformidade crítica de Pragas
select pg_temp.eu('00000000-0000-0000-0000-0000000000d1');
select lives_ok($$ select ck_enviar_execucao(pg_temp.insp('pao', '40000000-0000-0000-0000-000000000001', 'insetos, roedores')) $$,
  'Qualidade envia a inspeção do Pão');

select is((select count(*)::int from ck_execucao_aspectos where execucao_id = '40000000-0000-0000-0000-000000000001'), 5,
  'a inspeção gera uma nota por módulo');
select is((select nota from ck_execucao_aspectos ea join ck_aspectos a on a.id = ea.aspecto_id
            where ea.execucao_id = '40000000-0000-0000-0000-000000000001' and a.codigo = 'cadeia-fria'), 100.0,
  'módulo sem problema fica com 100');
select ok((select nota <= 74 and teve_critico from ck_execucao_aspectos ea join ck_aspectos a on a.id = ea.aspecto_id
            where ea.execucao_id = '40000000-0000-0000-0000-000000000001' and a.codigo = 'pragas'),
  'item crítico limita a nota do módulo a 74');

-- 4) a não conformidade vira pendência para o setor do aspecto, com área e aspecto
select is((select count(*)::int from ck_pendencias p
            where p.execucao_id = '40000000-0000-0000-0000-000000000001' and p.setor_responsavel = ck_setor_por_codigo('limpeza')
              and p.area_id = (select id from ck_areas where codigo = 'pao') and p.titulo like 'Pão · Pragas: %' and p.status = 'aberta'), 1,
  'pendência de Pragas vai para o setor Limpeza, com a área e o módulo no título');

-- 5) pergunta de outra área é recusada
select throws_matching($$
  select ck_enviar_execucao(
    jsonb_set(
      pg_temp.insp('pao', '40000000-0000-0000-0000-000000000002'),
      '{respostas}',
      (pg_temp.insp('pao', gen_random_uuid())->'respostas')
        || jsonb_build_array(jsonb_build_object(
             'pergunta_id', (select id from ck_perguntas where texto like 'O transporte refrigerado%'), 'valor_numerico', 3))
    )
  ) $$,
  'não vale para a área', 'pergunta de outra área é recusada');

-- 6) sem área não há inspeção
select throws_matching($$ select ck_enviar_execucao(pg_temp.insp('pao', '40000000-0000-0000-0000-000000000003') - 'area_id') $$,
  'Escolha a área', 'inspeção sem área é recusada');

-- 7) a Expedição exige a pergunta de transporte refrigerado
select throws_matching($$ select ck_enviar_execucao(jsonb_set(pg_temp.insp('expedicao', '40000000-0000-0000-0000-000000000004'), '{respostas}',
    (select jsonb_agg(r) from jsonb_array_elements(pg_temp.insp('expedicao', gen_random_uuid())->'respostas') r
      where (r->>'pergunta_id')::uuid <> (select id from ck_perguntas where texto like 'O transporte refrigerado%')))) $$,
  'Faltam respostas', 'falta pergunta específica da área');

-- 8) frequência diária: uma inspeção por área por dia (outra área pode)
update ck_checklists set frequencia = 'diario' where tipo = 'inspecao';
select throws_matching($$ select ck_enviar_execucao(pg_temp.insp('pao', '40000000-0000-0000-0000-000000000005')) $$,
  'já foi enviado neste período', 'mesma área no mesmo dia é recusada');
select lives_ok($$ select ck_enviar_execucao(pg_temp.insp('salgado', '40000000-0000-0000-0000-000000000006')) $$,
  'outra área no mesmo dia é aceita');

-- 9) só a Qualidade inspeciona
select pg_temp.eu('00000000-0000-0000-0000-0000000000d2');
select throws_matching($$ select ck_enviar_execucao(pg_temp.insp('estoque', '40000000-0000-0000-0000-000000000007')) $$,
  'outro setor', 'gestor de outro setor não envia inspeção');

-- 10) resultados: matriz 5 áreas x 4 aspectos, visível para qualquer usuário
select is(jsonb_array_length(ck_resultados(current_date - 7, current_date + 1)->'celulas'), 25, 'matriz com 25 células (5 áreas x 5 módulos)');

select is((select (c->>'pend_abertas')::int from jsonb_array_elements(ck_resultados(current_date - 7, current_date + 1)->'celulas') c
            where c->>'area_id' = (select id::text from ck_areas where codigo = 'pao')
              and c->>'aspecto_id' = (select id::text from ck_aspectos where codigo = 'pragas')), 1,
  'a célula Pão x Pragas mostra a pendência em aberto');

-- 11) inspeção semanal: as áreas que ainda não foram inspecionadas geram aviso de atraso para a Qualidade
update ck_checklists set frequencia = 'semanal', janela_fim = '00:01', dias_semana = '{0,1,2,3,4,5,6}' where tipo = 'inspecao';
select ok(ck_verificar_atrasos() >= 3, 'rotina de atrasos roda com inspeção semanal');
select is((select count(*)::int from ck_alertas where titulo = 'Inspeção não feita' and usuario_id = '00000000-0000-0000-0000-0000000000d1'), 3,
  'aviso de atraso para as 3 áreas ainda não inspecionadas');

select * from finish();
rollback;
