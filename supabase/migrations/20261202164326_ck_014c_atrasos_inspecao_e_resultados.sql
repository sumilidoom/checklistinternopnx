-- ck_014c_atrasos_inspecao_e_resultados — texto exatamente como foi aplicado em produção (supabase_migrations.schema_migrations).
-- Os comentários explicativos estão na versão anterior do repo (git log).

create or replace function ck_verificar_atrasos() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje  date := v_agora::date;
  v_ger   numeric := ck_config_num('atraso_gerencia_horas', 2);
  c       record;
  v_n     int := 0;
begin
  for c in
    select ck.*, s.nome as setor_nome
      from ck_checklists ck join ck_setores s on s.id = ck.setor_id
     where ck.ativo and s.ativo and ck.tipo = 'checklist'
       and extract(dow from v_hoje)::smallint = any(ck.dias_semana)
       and v_agora::time > ck.janela_fim
       and not exists (
             select 1 from ck_execucoes e
              where e.checklist_id = ck.id
                and e.data_ref >= case ck.frequencia
                                   when 'diario'  then v_hoje
                                   when 'semanal' then date_trunc('week', v_hoje)::date
                                   else date_trunc('month', v_hoje)::date end)
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Checklist não enviado', c.setor_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso:' || c.id || ':' || v_hoje);
    if v_agora::time > c.janela_fim + make_interval(hours => v_ger::int) then
      perform ck_alertar(array(select ck_destinatarios(null, true)),
        'atraso', 'Checklist não enviado', c.setor_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
        '#/painel', 'atraso_ger:' || c.id || ':' || v_hoje);
    end if;
    v_n := v_n + 1;
  end loop;

  -- inspeção da Qualidade: cada área precisa ter sido inspecionada no período
  for c in
    select ck.id, ck.nome, ck.setor_id, ck.janela_fim, ck.frequencia, a.id as area_id, a.nome as area_nome
      from ck_checklists ck
      join ck_setores s on s.id = ck.setor_id and s.ativo
      cross join ck_areas a
     where ck.ativo and a.ativo and ck.tipo = 'inspecao' and ck.frequencia <> 'avulso'
       and extract(dow from v_hoje)::smallint = any(ck.dias_semana)
       and v_agora::time > ck.janela_fim
       and not exists (
             select 1 from ck_execucoes e
              where e.checklist_id = ck.id and e.area_id = a.id
                and e.data_ref >= case ck.frequencia
                                   when 'diario'  then v_hoje
                                   when 'semanal' then date_trunc('week', v_hoje)::date
                                   else date_trunc('month', v_hoje)::date end)
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Inspeção não feita', c.area_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso_insp:' || c.id || ':' || c.area_id || ':' || v_hoje);
    if v_agora::time > c.janela_fim + make_interval(hours => v_ger::int) then
      perform ck_alertar(array(select ck_destinatarios(null, true)),
        'atraso', 'Inspeção não feita', c.area_nome || ': ' || c.nome,
        '#/resultados', 'atraso_insp_ger:' || c.id || ':' || c.area_id || ':' || v_hoje);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function ck_verificar_atrasos() from public, anon, authenticated;

create or replace function ck_resultados(p_ini date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not ck_eh_usuario() then
    raise exception 'Faça login de novo.';
  end if;

  with ex as (
    select e.id, e.area_id, e.data_ref, e.nota, e.semaforo, e.usuario_id, e.enviado_em
      from ck_execucoes e join ck_checklists c on c.id = e.checklist_id
     where c.tipo = 'inspecao' and e.area_id is not null and e.data_ref between p_ini and p_fim
  ),
  areas as (select * from ck_areas where ativo),
  aspectos as (select * from ck_aspectos where ativo),
  medias as (
    select x.area_id, ea.aspecto_id, round(avg(ea.nota), 1) as nota, count(*) as qtd
      from ck_execucao_aspectos ea join ex x on x.id = ea.execucao_id
     where ea.nota is not null group by 1, 2
  ),
  ult as (
    select distinct on (x.area_id, ea.aspecto_id) x.area_id, ea.aspecto_id, ea.nota, ea.semaforo, x.data_ref
      from ck_execucao_aspectos ea join ex x on x.id = ea.execucao_id
     where ea.nota is not null
     order by x.area_id, ea.aspecto_id, x.data_ref desc, x.enviado_em desc
  ),
  pend as (
    select p.area_id, p.aspecto_id,
           count(*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta')) as abertas,
           count(*) filter (where p.status in ('aberta', 'em_andamento', 'reaberta') and p.prazo < now()) as vencidas
      from ck_pendencias p where p.area_id is not null group by 1, 2
  ),
  celulas as (
    select a.id as area_id, s.id as aspecto_id, m.nota as nota_media, coalesce(m.qtd, 0) as qtd,
           u.nota as ultima_nota, u.semaforo as ultimo_semaforo, u.data_ref as ultima_data,
           coalesce(p.abertas, 0) as pend_abertas, coalesce(p.vencidas, 0) as pend_vencidas
      from areas a cross join aspectos s
      left join medias m on m.area_id = a.id and m.aspecto_id = s.id
      left join ult u on u.area_id = a.id and u.aspecto_id = s.id
      left join pend p on p.area_id = a.id and p.aspecto_id = s.id
  ),
  resumo as (
    select a.id as area_id,
           (select round(avg(x.nota), 1) from ex x where x.area_id = a.id) as nota_media,
           (select count(*) from ex x where x.area_id = a.id) as qtd,
           (select x.data_ref from ex x where x.area_id = a.id order by x.data_ref desc, x.enviado_em desc limit 1) as ultima_data,
           (select x.nota from ex x where x.area_id = a.id order by x.data_ref desc, x.enviado_em desc limit 1) as ultima_nota,
           (select coalesce(sum(abertas), 0) from pend where pend.area_id = a.id) as pend_abertas,
           (select coalesce(sum(vencidas), 0) from pend where pend.area_id = a.id) as pend_vencidas
      from areas a
  ),
  evolucao as (
    select x.area_id, x.data_ref, round(avg(x.nota), 1) as nota
      from ex x where x.nota is not null group by 1, 2
  )
  select jsonb_build_object(
    'areas',    (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome, 'ordem', a.ordem) order by a.ordem, a.nome), '[]') from areas a),
    'aspectos', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome, 'ordem', s.ordem,
                    'setor_responsavel_id', s.setor_responsavel_id) order by s.ordem, s.nome), '[]') from aspectos s),
    'celulas',  (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from celulas c),
    'resumo',   (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from resumo r),
    'evolucao', (select coalesce(jsonb_agg(to_jsonb(e) order by e.data_ref), '[]') from evolucao e),
    'ultimas',  (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'area_id', x.area_id, 'data_ref', x.data_ref,
                    'nota', x.nota, 'semaforo', x.semaforo, 'inspetor', u.nome) order by x.data_ref desc, x.enviado_em desc), '[]')
                  from (select * from ex order by data_ref desc, enviado_em desc limit 10) x
                  join ck_perfis u on u.id = x.usuario_id
                 where ck_pode_ver_execucao(x.id))
  ) into v;
  return v;
end $$;
grant execute on function ck_resultados(date, date) to authenticated;
