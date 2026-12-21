-- Permissões (anônimo e usuário de outro sistema), pendência avulsa, push por aparelho,
-- ajustes vazios e avisos novos (lembrete, resumo da gerência, vencida diária).
begin;
create extension if not exists pgtap;
select plan(22);

create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'prod5@teste'),
  ('00000000-0000-0000-0000-0000000000e2', 'manut5@teste'),
  ('00000000-0000-0000-0000-0000000000e3', 'ger5@teste'),
  ('00000000-0000-0000-0000-0000000000e9', 'outro.sistema@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000e1', 'Gestor Produção', 'gestor', ck_setor_por_codigo('producao')),
  ('00000000-0000-0000-0000-0000000000e2', 'Gestor Manutenção', 'gestor', ck_setor_por_codigo('manutencao')),
  ('00000000-0000-0000-0000-0000000000e3', 'Gerência', 'gerencia', null);

-- ---------------------------------------------------------------- anônimo
select ok(not has_function_privilege('anon', 'ck_alertar(uuid[],text,text,text,text,text)', 'execute'),
  'anônimo não cria avisos');
select ok(not has_function_privilege('authenticated', 'ck_alertar(uuid[],text,text,text,text,text)', 'execute'),
  'usuário logado também não chama ck_alertar direto');
select ok(not has_function_privilege('anon', 'ck_destinatarios(uuid[],boolean)', 'execute'),
  'anônimo não lista destinatários');
select ok(not has_function_privilege('anon', 'ck_cr_atrasadas_tipo(text)', 'execute'),
  'anônimo não lê tarefas atrasadas');
select is((select count(*)::int
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'ck\_%'
              and has_function_privilege('anon', p.oid, 'execute')), 0,
  'nenhuma função ck_* executável pelo anônimo');
select is((select count(*)::int from pg_tables t
            where t.schemaname = 'public' and t.tablename like 'ck\_%'
              and (has_table_privilege('anon', format('public.%I', t.tablename), 'select')
                or has_table_privilege('anon', format('public.%I', t.tablename), 'insert'))), 0,
  'anônimo sem privilégio nas tabelas ck_*');
select ok(has_function_privilege('authenticated', 'ck_enviar_execucao(jsonb)', 'execute'),
  'app continua enviando checklist');

-- ---------------------------------------------------------------- usuário de outro sistema
set local role authenticated;
select pg_temp.eu('00000000-0000-0000-0000-0000000000e9');
select is((select count(*)::int from ck_perfis), 0, 'usuário de outro sistema não lê os perfis do checklist');
select is((select count(*)::int from ck_config), 0, 'usuário de outro sistema não lê os ajustes');
select throws_ok($$ select ck_cr_atrasadas_tipo('limpeza') $$, 'P0001', 'Sem permissão.',
  'usuário de outro sistema não lê tarefas atrasadas');
reset role;

-- ---------------------------------------------------------------- ajustes vazios
update ck_config set valor = '' where chave = 'limite_envio_horas';
select is(ck_config_num('limite_envio_horas', 48), 48::numeric, 'ajuste vazio usa o padrão');
update ck_config set valor = 'abc' where chave = 'limite_envio_horas';
select is(ck_config_num('limite_envio_horas', 48), 48::numeric, 'ajuste inválido usa o padrão');
update ck_config set valor = '0' where chave = 'limite_envio_horas';
select is(ck_config_num('limite_envio_horas', 48), 48::numeric, 'ajuste zero usa o padrão');

-- ---------------------------------------------------------------- pendência avulsa
select pg_temp.eu('00000000-0000-0000-0000-0000000000e1');
select is(ck_pendencia_criar(jsonb_build_object(
  'id', '50000000-0000-0000-0000-000000000001', 'setor_responsavel', ck_setor_por_codigo('manutencao'),
  'titulo', 'Lâmpada queimada na câmara 2', 'critico', false)),
  '50000000-0000-0000-0000-000000000001'::uuid, 'gestor abre pendência avulsa');
select is(ck_pendencia_criar(jsonb_build_object(
  'id', '50000000-0000-0000-0000-000000000001', 'setor_responsavel', ck_setor_por_codigo('manutencao'),
  'titulo', 'Lâmpada queimada na câmara 2')),
  '50000000-0000-0000-0000-000000000001'::uuid, 'reenvio da fila não duplica');
select is((select count(*)::int from ck_pendencias where id = '50000000-0000-0000-0000-000000000001'
             and setor_origem = ck_setor_por_codigo('producao') and status = 'aberta'), 1,
  'pendência avulsa nasce aberta com o setor de origem do gestor');
select is((select count(*)::int from ck_alertas where chave = 'pend:50000000-0000-0000-0000-000000000001'
             and usuario_id = '00000000-0000-0000-0000-0000000000e2'), 1,
  'setor responsável é avisado');
select throws_ok($$ select ck_pendencia_criar(jsonb_build_object(
  'setor_responsavel', ck_setor_por_codigo('manutencao'), 'titulo', 'x', 'foto_antes_url', 'outra-pasta/x.jpg')) $$,
  'P0001', 'Arquivo inválido.', 'não aceita arquivo de outra pasta');

-- ---------------------------------------------------------------- push por aparelho
select ck_push_inscrever('https://push.exemplo/aparelho-1', 'p', 'a');
select pg_temp.eu('00000000-0000-0000-0000-0000000000e2');
select ck_push_inscrever('https://push.exemplo/aparelho-1', 'p', 'a');
select ok(ck_push_meu('https://push.exemplo/aparelho-1'), 'celular compartilhado passa para quem entrou');
select pg_temp.eu('00000000-0000-0000-0000-0000000000e1');
select ok(not ck_push_meu('https://push.exemplo/aparelho-1'), 'e deixa de ser do usuário anterior');

-- ---------------------------------------------------------------- vencida avisa todo dia
update ck_pendencias set prazo = now() - interval '1 hour' where id = '50000000-0000-0000-0000-000000000001';
select ck_verificar_vencidas();
select is((select count(*)::int from ck_alertas
            where chave = 'venc:50000000-0000-0000-0000-000000000001:' || ck_hoje()
              and usuario_id = '00000000-0000-0000-0000-0000000000e2'), 
  case when (now() at time zone 'America/Fortaleza')::time between time '07:00' and time '18:00' then 1 else 0 end,
  'pendência vencida gera o aviso do dia para o setor responsável (só em horário comercial)');

-- ---------------------------------------------------------------- uso
select pg_temp.eu('00000000-0000-0000-0000-0000000000e3');
select is(jsonb_array_length(ck_usuarios_acesso()) >= 3, true, 'gerência vê o acesso de cada usuário');

select * from finish();
rollback;
