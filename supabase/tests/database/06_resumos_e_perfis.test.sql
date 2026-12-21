-- Resumo único da gerência (cresce = aviso novo; zera = some), lembrete sem "dar a volta" na
-- meia-noite, vencidas só em horário comercial e perfis criados só pela Edge Function.
begin;
create extension if not exists pgtap;
select plan(10);

create function pg_temp.eu(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f3', 'ger6@teste'),
  ('00000000-0000-0000-0000-0000000000f9', 'outro6@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000f3', 'Gerência', 'gerencia', null);

-- ---------------------------------------------------------------- resumo da gerência
select ck__resumo_gerencia('resumo_atrasos', 'resumo_teste', 'item', 'itens', array['A'], '#/painel');
update ck_alertas set enviado_em = now(), push_status = 'entregue', lido_em = now() where chave = 'resumo_teste';
select ck__resumo_gerencia('resumo_atrasos', 'resumo_teste', 'item', 'itens', array['A', 'B'], '#/painel');
select is((select titulo from ck_alertas where chave = 'resumo_teste'), '2 itens', 'resumo atualiza a contagem');
select ok((select enviado_em is null and lido_em is null and push_status is null from ck_alertas where chave = 'resumo_teste'),
  'lista que cresce volta a ser aviso novo (push de novo)');
update ck_alertas set enviado_em = now(), push_status = 'entregue' where chave = 'resumo_teste';
select ck__resumo_gerencia('resumo_atrasos', 'resumo_teste', 'item', 'itens', array['B'], '#/painel');
select ok((select enviado_em is not null and titulo = '1 item' from ck_alertas where chave = 'resumo_teste'),
  'lista que diminui só atualiza o texto, sem novo push');
select ck__resumo_gerencia('resumo_atrasos', 'resumo_teste', 'item', 'itens', '{}', '#/painel');
select is((select count(*)::int from ck_alertas where chave = 'resumo_teste'), 0, 'lista vazia apaga o resumo não lido');

-- ---------------------------------------------------------------- lembrete com antecedência grande
update ck_config set valor = '480' where chave = 'lembrete_antes_min';
insert into ck_checklists (id, setor_id, nome, frequencia, janela_inicio, janela_fim, dias_semana)
values ('60000000-0000-0000-0000-000000000001', ck_setor_por_codigo('limpeza'), 'Janela larga', 'diario',
        time '00:00', time '23:59', array[0,1,2,3,4,5,6]);
insert into ck_perguntas (checklist_id, ordem, texto, tipo, peso)
values ('60000000-0000-0000-0000-000000000001', 1, 'Piso limpo?', 'ok_problema', 1);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'limp6@teste');
insert into ck_perfis (id, nome, perfil, setor_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'Gestor Limpeza', 'gestor', ck_setor_por_codigo('limpeza'));
select ck_verificar_atrasos();
select is((select count(*)::int from ck_alertas where chave = 'lembrete:60000000-0000-0000-0000-000000000001:' || ck_hoje()),
  case when (now() at time zone 'America/Fortaleza')::time >= time '15:59' then 1 else 0 end,
  'lembrete só nas 8 h antes do fim (conta em timestamp, sem dar a volta na meia-noite)');

-- ---------------------------------------------------------------- vencidas
insert into ck_pendencias (id, setor_origem, setor_responsavel, aberta_por, titulo, prazo, status)
values ('61000000-0000-0000-0000-000000000001', ck_setor_por_codigo('limpeza'), ck_setor_por_codigo('limpeza'),
        '00000000-0000-0000-0000-0000000000f3', 'Ralo entupido', now() - interval '2 hours', 'aberta');
select ck_verificar_vencidas();
select is((select count(*)::int from ck_alertas where chave like 'venc:61000000-0000-0000-0000-000000000001:%'),
  case when (now() at time zone 'America/Fortaleza')::time between time '07:00' and time '18:00' then 1 else 0 end,
  'pendência vencida só avisa das 7h às 18h');
select is((select count(*)::int from ck_alertas
            where chave like 'venc:61000000-0000-0000-0000-000000000001:%' and usuario_id = '00000000-0000-0000-0000-0000000000f3'), 0,
  'gerência não recebe um aviso por pendência (recebe o resumo)');

-- ---------------------------------------------------------------- perfis
set local role authenticated;
select pg_temp.eu('00000000-0000-0000-0000-0000000000f3');
select throws_ok($$ insert into ck_perfis (id, nome, perfil) values ('00000000-0000-0000-0000-0000000000f9', 'X', 'gestor') $$,
  '42501', null, 'gerência não cria perfil direto (só pela Edge Function)');
select throws_ok($$ update ck_perfis set id = '00000000-0000-0000-0000-0000000000f9' where id = '00000000-0000-0000-0000-0000000000f1' $$,
  '42501', null, 'gerência não troca o id de um perfil');
select lives_ok($$ update ck_perfis set nome = 'Gestor da Limpeza' where id = '00000000-0000-0000-0000-0000000000f1' $$,
  'gerência continua editando nome, setor e ativo');
reset role;

select * from finish();
rollback;
