-- =====================================================================
-- 020 - Ajustes da auditoria de 21/12/2026
--
--  * ck_config_num tolera valor vazio ou inválido (antes: um campo vazio em Ajustes
--    derrubava todos os envios).
--  * Push: inscrição pelo servidor (ck_push_inscrever / ck_push_cancelar / ck_push_meu),
--    resolve o celular compartilhado; ck_alertas.push_status diz o que aconteceu com cada aviso.
--  * Avisos: lembrete antes de a janela fechar, resumo diário de atrasos para a gerência
--    (em vez de um aviso por checklist), lembrete diário de pendência vencida e limpeza
--    dos avisos antigos.
--  * Gerência vê o último acesso de cada usuário e quem está sem avisos no celular.
--  * Pendência avulsa (sem checklist): ck_pendencia_criar.
--  * Storage: limite de tamanho e de tipos no bucket; quem enxerga uma execução enxerga
--    as fotos e áudios dela.
--  * Versão do checklist sobe uma vez por transação, não uma vez por pergunta alterada.
--  * Job ck-push com timeout explícito.
-- =====================================================================

-- ---------------------------------------------------------------- ajustes
create or replace function ck_config_num(p_chave text, p_padrao numeric) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v text; n numeric;
begin
  select nullif(trim(valor), '') into v from ck_config where chave = p_chave;
  if v is null then return p_padrao; end if;
  begin n := v::numeric; exception when others then return p_padrao; end;
  if n <= 0 then return p_padrao; end if;
  return n;
end $$;
revoke execute on function ck_config_num(text, numeric) from public, anon, authenticated;

insert into ck_config (chave, valor, descricao) values
  ('lembrete_antes_min', '60', 'Minutos antes do fim da janela para lembrar o gestor do checklist não enviado'),
  ('alertas_retencao_dias', '90', 'Dias que os avisos lidos ou enviados ficam guardados')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------- push
alter table ck_alertas add column if not exists push_status text
  check (push_status in ('entregue', 'sem_aparelho', 'falhou'));

create or replace function ck_push_inscrever(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not ck_eh_usuario() then raise exception 'Sem permissão.'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'Inscrição inválida.';
  end if;
  -- o aparelho passa a ser de quem está logado nele agora (celular compartilhado)
  insert into ck_push_inscricoes (usuario_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
     set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
end $$;

create or replace function ck_push_cancelar(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from ck_push_inscricoes where endpoint = p_endpoint and usuario_id = auth.uid();
$$;

create or replace function ck_push_meu(p_endpoint text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ck_push_inscricoes where endpoint = p_endpoint and usuario_id = auth.uid());
$$;

-- ---------------------------------------------------------------- uso
create or replace function ck_usuarios_acesso() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not ck_eh_gerencia() then raise exception 'Sem permissão.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id,
             'ultimo_acesso', greatest(u.last_sign_in_at,
                                       (select max(coalesce(s.refreshed_at, s.updated_at, s.created_at))
                                          from auth.sessions s where s.user_id = p.id)),
             'tem_push', exists (select 1 from ck_push_inscricoes i where i.usuario_id = p.id))), '[]')
      from ck_perfis p left join auth.users u on u.id = p.id);
end $$;

-- ---------------------------------------------------------------- pendência avulsa
create or replace function ck_pendencia_criar(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_id    uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid());
  v_resp  uuid := nullif(p->>'setor_responsavel', '')::uuid;
  v_orig  uuid := ck_meu_setor();
  v_titulo text := nullif(trim(p->>'titulo'), '');
  v_prazo timestamptz;
  v_crit  boolean := coalesce((p->>'critico')::boolean, false);
  v_setor_nome text;
  v_pasta text;
begin
  if not ck_eh_usuario() then raise exception 'Sem permissão.'; end if;
  -- reenvio da fila: já existe, devolve o mesmo id
  if exists (select 1 from ck_pendencias where id = v_id) then return v_id; end if;
  if v_titulo is null then raise exception 'Escreva o que está errado.'; end if;
  if length(v_titulo) > 200 then raise exception 'Título muito longo (máximo 200 letras).'; end if;
  select nome into v_setor_nome from ck_setores where id = v_resp and ativo;
  if v_setor_nome is null then raise exception 'Escolha o setor responsável.'; end if;
  v_prazo := coalesce(nullif(p->>'prazo', '')::timestamptz,
                      now() + make_interval(hours => case when v_crit
                        then ck_config_num('prazo_critico_horas', 24)::int
                        else ck_config_num('prazo_normal_horas', 72)::int end));
  -- aberta sem internet e sincronizada depois: vale a hora em que foi aberta no aparelho
  if v_prazo < least(now(), coalesce(nullif(p->>'criado_em', '')::timestamptz, now())) - interval '5 minutes' then
    raise exception 'O prazo já passou.';
  end if;
  -- arquivos só da pasta de quem abriu (mesma regra do storage)
  v_pasta := coalesce(v_orig::text, 'null') || '/';
  if not ck_eh_gerencia() and (
       (nullif(p->>'foto_antes_url', '') is not null and left(p->>'foto_antes_url', length(v_pasta)) <> v_pasta)
    or (nullif(p->>'audio_url', '') is not null and left(p->>'audio_url', length(v_pasta)) <> v_pasta)) then
    raise exception 'Arquivo inválido.';
  end if;

  insert into ck_pendencias (id, setor_origem, setor_responsavel, aberta_por, titulo, descricao,
                             audio_url, foto_antes_url, prazo, status, critico)
  values (v_id, coalesce(v_orig, v_resp), v_resp, v_uid, v_titulo, nullif(trim(p->>'descricao'), ''),
          nullif(p->>'audio_url', ''), nullif(p->>'foto_antes_url', ''), v_prazo, 'aberta', v_crit);

  perform ck_alertar(array(select ck_destinatarios(array[v_resp], v_crit)),
    case when v_crit then 'critico' else 'pendencia_aberta' end,
    case when v_crit then 'Pendência crítica para o seu setor' else 'Nova pendência para o seu setor' end,
    v_setor_nome || ': ' || v_titulo, '#/pendencias/' || v_id, 'pend:' || v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------- avisos
-- Um aviso por dia para a gerência com a lista do momento. Se a lista CRESCE, o aviso volta a
-- ser "novo" (push de novo); se diminui, só atualiza o texto; se zera, some (se ainda não lido).
create or replace function ck__resumo_gerencia(p_tipo text, p_chave text, p_singular text, p_plural text,
                                               p_itens text[], p_link text) returns void
language plpgsql security definer set search_path = public as $$
declare v_n int := coalesce(array_length(p_itens, 1), 0);
begin
  if v_n = 0 then
    delete from ck_alertas where chave = p_chave and lido_em is null;
    return;
  end if;
  insert into ck_alertas (usuario_id, tipo, titulo, corpo, link, chave)
  select u, p_tipo, v_n || ' ' || case when v_n = 1 then p_singular else p_plural end,
         array_to_string(p_itens, ' · '), p_link, p_chave
    from ck_destinatarios(null, true) as u
  on conflict (usuario_id, chave) do update
     set titulo = excluded.titulo, corpo = excluded.corpo,
         lido_em        = case when ck__resumo_qtd(excluded.titulo) > ck__resumo_qtd(ck_alertas.titulo) then null else ck_alertas.lido_em end,
         enviado_em     = case when ck__resumo_qtd(excluded.titulo) > ck__resumo_qtd(ck_alertas.titulo) then null else ck_alertas.enviado_em end,
         push_status    = case when ck__resumo_qtd(excluded.titulo) > ck__resumo_qtd(ck_alertas.titulo) then null else ck_alertas.push_status end,
         push_tentativas = case when ck__resumo_qtd(excluded.titulo) > ck__resumo_qtd(ck_alertas.titulo) then 0 else ck_alertas.push_tentativas end,
         criado_em      = case when ck__resumo_qtd(excluded.titulo) > ck__resumo_qtd(ck_alertas.titulo) then now() else ck_alertas.criado_em end
   where ck_alertas.corpo is distinct from excluded.corpo;
end $$;
create or replace function ck__resumo_qtd(p_titulo text) returns int
language sql immutable set search_path = public as $$
  select coalesce(nullif(substring(p_titulo from '^(\d+)'), '')::int, 0);
$$;

create or replace function ck_verificar_atrasos() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje  date := v_agora::date;
  v_ger   interval := make_interval(hours => ck_config_num('atraso_gerencia_horas', 2)::int);
  v_lemb  interval := make_interval(mins => ck_config_num('lembrete_antes_min', 60)::int);
  c       record;
  v_n     int := 0;
  v_resumo text[] := '{}';
begin
  -- lembrete: janela aberta, faltando pouco para fechar e nada enviado
  for c in
    select ck.*, s.nome as setor_nome
      from ck_checklists ck join ck_setores s on s.id = ck.setor_id
     where ck.ativo and s.ativo and ck.tipo = 'checklist'
       and extract(dow from v_hoje)::smallint = any(ck.dias_semana)
       and v_agora >= v_hoje + ck.janela_inicio
       and v_agora <= v_hoje + ck.janela_fim
       -- conta em timestamp: '07:00' - 8 h não pode "dar a volta" para 23:00
       and v_agora >= v_hoje + ck.janela_fim - v_lemb
       and not exists (
             select 1 from ck_execucoes e
              where e.checklist_id = ck.id
                and e.data_ref >= case ck.frequencia
                                   when 'diario'  then v_hoje
                                   when 'semanal' then date_trunc('week', v_hoje)::date
                                   else date_trunc('month', v_hoje)::date end)
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'lembrete', 'Checklist perto de fechar', c.setor_nome || ': ' || c.nome || ' fecha às ' || to_char(c.janela_fim, 'HH24:MI'),
      '#/inicio', 'lembrete:' || c.id || ':' || v_hoje);
  end loop;

  -- atrasados: aviso para o setor; a gerência recebe um resumo do dia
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
     order by s.nome, ck.janela_fim
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Checklist não enviado', c.setor_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso:' || c.id || ':' || v_hoje);
    if v_agora > v_hoje + c.janela_fim + v_ger then
      v_resumo := v_resumo || (c.setor_nome || ': ' || c.nome);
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
     order by a.nome
  loop
    perform ck_alertar(array(select ck_destinatarios(array[c.setor_id], false)),
      'atraso', 'Inspeção não feita', c.area_nome || ': ' || c.nome || ' (até ' || to_char(c.janela_fim, 'HH24:MI') || ')',
      '#/inicio', 'atraso_insp:' || c.id || ':' || c.area_id || ':' || v_hoje);
    if v_agora > v_hoje + c.janela_fim + v_ger then
      v_resumo := v_resumo || ('Inspeção ' || c.area_nome);
    end if;
    v_n := v_n + 1;
  end loop;

  -- um único aviso por dia para a gerência, atualizado quando a lista muda
  perform ck__resumo_gerencia('resumo_atrasos', 'resumo_ger:' || v_hoje,
    'checklist atrasado hoje', 'checklists atrasados hoje', v_resumo, '#/painel');
  return v_n;
end $$;

-- pendência vencida: o setor é lembrado uma vez por dia (das 7h às 18h de Fortaleza, nunca de
-- madrugada); a gerência recebe um resumo único do dia em vez de um aviso por pendência.
create or replace function ck_verificar_vencidas() returns integer
language plpgsql security definer set search_path = public as $$
declare p record; v_n int := 0;
  v_agora timestamp := now() at time zone 'America/Fortaleza';
  v_hoje date := v_agora::date;
  v_lista text[] := '{}';
begin
  if v_agora::time < time '07:00' or v_agora::time > time '18:00' then return 0; end if;
  for p in
    select pe.*, s.nome as setor_nome from ck_pendencias pe join ck_setores s on s.id = pe.setor_responsavel
     where pe.status in ('aberta', 'em_andamento', 'reaberta') and pe.prazo < now()
     order by pe.critico desc, pe.prazo
  loop
    perform ck_alertar(array(select ck_destinatarios(array[p.setor_responsavel], false)),
      'pendencia_vencida', 'Pendência vencida', p.setor_nome || ': ' || p.titulo,
      '#/pendencias/' || p.id, 'venc:' || p.id || ':' || v_hoje);
    v_lista := v_lista || (p.setor_nome || ': ' || p.titulo);
    v_n := v_n + 1;
  end loop;
  perform ck__resumo_gerencia('resumo_vencidas', 'resumo_venc:' || v_hoje,
    'pendência vencida', 'pendências vencidas', v_lista, '#/pendencias');
  return v_n;
end $$;

create or replace function ck_limpar_alertas() returns integer
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  delete from ck_alertas
   where criado_em < now() - make_interval(days => ck_config_num('alertas_retencao_dias', 90)::int)
     and (lido_em is not null or enviado_em is not null);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------- versão das perguntas
create or replace function ck_tg_versao_pergunta() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ck uuid := coalesce(new.checklist_id, old.checklist_id);
        v_marca text := 'ck_versao.c' || replace(v_ck::text, '-', '');
begin
  -- sobe a versão uma vez por transação (salvar 30 perguntas = 1 versão nova)
  if coalesce(current_setting(v_marca, true), '') <> txid_current()::text then
    update ck_checklists set versao = versao + 1, atualizado_em = now() where id = v_ck;
    perform set_config(v_marca, txid_current()::text, true);
  end if;
  if tg_op <> 'DELETE' then
    new.atualizado_em := now();
    return new;
  end if;
  return old;
end $$;

-- ---------------------------------------------------------------- storage
update storage.buckets
   set file_size_limit = 26214400, -- 25 MB
       allowed_mime_types = array['image/*', 'audio/*', 'video/webm', 'application/pdf']
 where id = 'ck-evidencias';

drop policy if exists ck_storage_ler on storage.objects;
create policy ck_storage_ler on storage.objects for select to authenticated
  using (bucket_id = 'ck-evidencias' and (
        (select ck_eh_gerencia())
     or ((storage.foldername(name))[1] = 'referencia' and (select ck_eh_usuario()))
     or (storage.foldername(name))[1] = (select ck_meu_setor())::text
     or ((storage.foldername(name))[1] = 'cron' and (select ck_eh_usuario()))
     or exists (select 1 from ck_pendencias p
                 where storage.objects.name in (p.foto_antes_url, p.foto_depois_url, p.audio_url)
                   and (select ck_pode_ver_pendencia(p.id)))
     -- fotos e áudios de uma execução que o usuário pode ver (ex.: setor responsável pela pendência)
     -- (só arquivos da pasta do setor que fez a execução: um caminho de outra pasta citado numa
     --  resposta não abre o arquivo de outro setor)
     or exists (select 1 from ck_respostas r join ck_fotos f on f.resposta_id = r.id
                  join ck_execucoes e on e.id = r.execucao_id
                 where f.url = storage.objects.name
                   and (storage.foldername(storage.objects.name))[1] = e.setor_id::text
                   and (select ck_pode_ver_execucao(r.execucao_id)))
     or exists (select 1 from ck_respostas r join ck_execucoes e on e.id = r.execucao_id
                 where r.audio_url = storage.objects.name
                   and (storage.foldername(storage.objects.name))[1] = e.setor_id::text
                   and (select ck_pode_ver_execucao(r.execucao_id)))));

-- ---------------------------------------------------------------- perfis
-- Antes a gerência podia inserir um perfil com o id de um usuário de OUTRO sistema e depois
-- redefinir a senha dele pela ck-admin-usuarios. Agora perfil novo só nasce pela Edge Function.
revoke insert, update on ck_perfis from authenticated;
grant update (nome, usuario, perfil, setor_id, ativo) on ck_perfis to authenticated;

-- ---------------------------------------------------------------- permissões das funções novas
revoke execute on function ck_push_inscrever(text, text, text), ck_push_cancelar(text), ck_push_meu(text),
  ck_usuarios_acesso(), ck_pendencia_criar(jsonb), ck_verificar_atrasos(), ck_verificar_vencidas(),
  ck_limpar_alertas(), ck_tg_versao_pergunta(), ck__resumo_gerencia(text, text, text, text, text[], text),
  ck__resumo_qtd(text) from public, anon, authenticated;
grant execute on function ck_push_inscrever(text, text, text), ck_push_cancelar(text), ck_push_meu(text),
  ck_usuarios_acesso(), ck_pendencia_criar(jsonb) to authenticated;

-- ---------------------------------------------------------------- agendamentos
-- ck-cronogramas e ck-verificacoes existiam em produção mas não estavam em nenhuma migração
-- registrada (antigas 005/010, rodadas à mão): ficam aqui, iguais aos atuais.
select cron.unschedule(jobname) from cron.job where jobname in ('ck-cronogramas', 'ck-verificacoes');
select cron.schedule('ck-cronogramas', '5 * * * *', $$ select public.ck_cr_rotina(); $$);
select cron.schedule('ck-verificacoes', '*/10 * * * *', $$ select public.ck_verificar_atrasos(); select public.ck_verificar_vencidas(); $$);

select cron.unschedule('ck-limpeza') where exists (select 1 from cron.job where jobname = 'ck-limpeza');
select cron.schedule('ck-limpeza', '17 6 * * *', $$ select public.ck_limpar_alertas(); $$);

-- ck-push com timeout explícito (lê a URL do projeto do próprio job atual; nada fixo aqui)
do $$
declare v_url text;
begin
  select substring(command from 'url\s*:=\s*''([^'']+)''') into v_url from cron.job where jobname = 'ck-push';
  if v_url is null or v_url like '%<PROJETO>%' then
    raise notice 'ck-push não reagendado: job atual não encontrado.';
    return;
  end if;
  perform cron.unschedule('ck-push');
  perform cron.schedule('ck-push', '* * * * *', format($job$
  select net.http_post(
    url     := %L,
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-ck-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ck_push_secret' limit 1)),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000)
  where exists (select 1 from public.ck_alertas where enviado_em is null);
$job$, v_url));
end $$;
