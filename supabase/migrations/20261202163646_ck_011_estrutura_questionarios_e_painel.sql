-- ck_011_estrutura_questionarios_e_painel — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

alter table ck_checklists add column if not exists tipo text not null default 'checklist';
alter table ck_checklists add column if not exists descricao text;
alter table ck_checklists add column if not exists valido_ate date;

alter table ck_checklists drop constraint if exists ck_checklists_tipo_check;
alter table ck_checklists add constraint ck_checklists_tipo_check check (tipo in ('checklist', 'questionario'));
alter table ck_checklists drop constraint if exists ck_checklists_frequencia_check;
alter table ck_checklists add constraint ck_checklists_frequencia_check
  check (frequencia in ('diario', 'semanal', 'mensal', 'avulso'));
alter table ck_checklists drop constraint if exists ck_checklists_tipo_freq;
alter table ck_checklists add constraint ck_checklists_tipo_freq
  check ((tipo = 'questionario') = (frequencia = 'avulso'));

alter table ck_perguntas add column if not exists opcoes jsonb;
alter table ck_perguntas add column if not exists obrigatoria boolean not null default true;
alter table ck_perguntas drop constraint if exists ck_perguntas_tipo_check;
alter table ck_perguntas add constraint ck_perguntas_tipo_check
  check (tipo in ('ok_problema', 'numero', 'informativo', 'texto', 'escolha', 'multipla', 'escala'));
alter table ck_perguntas drop constraint if exists ck_perguntas_opcoes_check;
alter table ck_perguntas add constraint ck_perguntas_opcoes_check
  check (tipo not in ('escolha', 'multipla')
         or (jsonb_typeof(opcoes) = 'array' and jsonb_array_length(opcoes) >= 2));

alter table ck_respostas add column if not exists valor_texto text;
alter table ck_respostas add column if not exists opcoes_escolhidas jsonb;
alter table ck_execucoes add column if not exists atraso_envio_min int;

insert into ck_config (chave, valor, descricao) values
  ('limite_envio_horas', '48', 'Horas máximas entre preencher e enviar um checklist (depois disso o envio é recusado)')
on conflict (chave) do nothing;

create or replace function ck_painel(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_hoje date := ck_hoje();
  v_hora time := (now() at time zone 'America/Fortaleza')::time;
  v_fim_ef date := least(p_fim, v_hoje);
  v jsonb;
begin
  if not ck_eh_gerencia() then
    raise exception 'Painel disponível só para a gerência.';
  end if;

  with setores as (select * from ck_setores where ativo),
  ex as (
    select e.* from ck_execucoes e join ck_checklists c on c.id = e.checklist_id where c.tipo = 'checklist'
  ),
  cartoes as (
    select s.id, s.nome, s.codigo,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref = v_hoje) as nota_dia,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref >= date_trunc('week', v_hoje)::date) as nota_semana,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref >= date_trunc('month', v_hoje)::date) as nota_mes,
      (select round(avg(nota), 1) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as nota_periodo
    from setores s
  ),
  evolucao as (
    select e.setor_id, e.data_ref, round(avg(e.nota), 1) as nota
      from ex e
     where e.data_ref between p_ini and p_fim and e.nota is not null
     group by 1, 2
  ),
  top_perg as (
    select r.pergunta_id, max(r.texto_pergunta_copia) as texto, max(s.nome) as setor,
           count(*) filter (where r.resposta = 'problema') as problemas,
           count(*) filter (where r.resposta in ('ok', 'problema')) as respostas
      from ck_respostas r
      join ex e on e.id = r.execucao_id
      join ck_setores s on s.id = e.setor_id
     where e.data_ref between p_ini and p_fim
     group by r.pergunta_id
    having count(*) filter (where r.resposta = 'problema') > 0
     order by problemas desc, respostas desc
     limit 10
  ),
  pend as (
    select s.id as setor_id, s.nome,
      count(p.*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta')) as abertas,
      count(p.*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta') and p.prazo < now()) as vencidas,
      count(p.*) filter (where p.status = 'resolvida') as aguardando_confirmacao
    from setores s left join ck_pendencias p on p.setor_responsavel = s.id
    group by s.id, s.nome
  ),
  dias as (select d::date as dia from generate_series(p_ini, v_fim_ef, interval '1 day') d),
  esperado as (
    select ck.id as checklist_id, ck.setor_id,
      case ck.frequencia
        when 'diario' then (select count(*) from dias
                             where extract(dow from dia)::smallint = any(ck.dias_semana)
                               and (dia < v_hoje or v_hora > ck.janela_fim))
        when 'semanal' then (select count(distinct date_trunc('week', dia)) from dias
                              where extract(dow from dia)::smallint = any(ck.dias_semana)
                                and (dia < v_hoje or v_hora > ck.janela_fim))
        else (select count(distinct date_trunc('month', dia)) from dias
               where extract(dow from dia)::smallint = any(ck.dias_semana)
                 and (dia < v_hoje or v_hora > ck.janela_fim))
      end as qtd
    from ck_checklists ck where ck.ativo and ck.tipo = 'checklist'
  ),
  aderencia as (
    select s.id as setor_id, s.nome as setor, coalesce(g.nome, '—') as gestor,
      coalesce((select sum(qtd) from esperado x where x.setor_id = s.id), 0) as esperados,
      (select count(*) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim) as enviados,
      (select count(*) from ex e where e.setor_id = s.id and e.data_ref between p_ini and p_fim and e.dentro_janela) as no_horario
    from setores s left join ck_perfis g on g.id = s.gestor_id
  )
  select jsonb_build_object(
    'setores',   (select coalesce(jsonb_agg(to_jsonb(c) order by c.nome), '[]') from cartoes c),
    'evolucao',  (select coalesce(jsonb_agg(to_jsonb(e) order by e.data_ref), '[]') from evolucao e),
    'top_perguntas', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from top_perg t),
    'pendencias',(select coalesce(jsonb_agg(to_jsonb(p) order by p.nome), '[]') from pend p),
    'aderencia', (select coalesce(jsonb_agg(jsonb_build_object(
                      'setor', a.setor, 'gestor', a.gestor, 'esperados', a.esperados,
                      'enviados', a.enviados, 'no_horario', a.no_horario,
                      'percentual', case when a.esperados > 0
                                         then round(least(a.no_horario, a.esperados)::numeric / a.esperados * 100, 0) end)
                    order by a.setor), '[]') from aderencia a)
  ) into v;
  return v;
end $$;
grant execute on function ck_painel(date, date) to authenticated;
