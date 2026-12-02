-- =====================================================================
-- 012 - Trilha de pendências, reatribuição, prazo com motivo e avisos de comentário
--
--  * ck_pendencia_eventos: linha do tempo de cada pendência (aberta, em andamento,
--    resolvida, confirmada, reaberta, prazo alterado, reatribuída). Alimentada por
--    um gatilho em ck_pendencias, então vale para qualquer forma de mudar a pendência.
--  * ck_pendencia_alterar_prazo agora exige o motivo (fica registrado como comentário).
--  * ck_pendencia_reatribuir: passa a pendência para outro setor.
--  * Comentários (em checklist ou pendência) geram aviso para os envolvidos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Trilha de eventos
-- ---------------------------------------------------------------------
create table if not exists ck_pendencia_eventos (
  id           uuid primary key default gen_random_uuid(),
  pendencia_id uuid not null references ck_pendencias(id) on delete cascade,
  usuario_id   uuid references ck_perfis(id) on delete set null,
  tipo         text not null,   -- aberta | em_andamento | resolvida | confirmada | reaberta | prazo_alterado | reatribuida
  detalhe      text,
  criado_em    timestamptz not null default now()
);
create index if not exists ck_pend_eventos_pend_idx on ck_pendencia_eventos(pendencia_id, criado_em);
create index if not exists ck_pend_eventos_usuario_idx on ck_pendencia_eventos(usuario_id);

alter table ck_pendencia_eventos enable row level security;
drop policy if exists ck_pend_eventos_ler on ck_pendencia_eventos;
create policy ck_pend_eventos_ler on ck_pendencia_eventos for select to authenticated
  using ((select ck_pode_ver_pendencia(pendencia_id)));
-- sem política de escrita: só o gatilho (security definer) grava

create or replace function ck_tg_pendencia_eventos() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_quem  uuid := (select id from ck_perfis where id = auth.uid());
  v_fmt   text := 'DD/MM/YYYY HH24:MI';
begin
  if tg_op = 'INSERT' then
    insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe, criado_em)
    values (new.id, new.aberta_por, 'aberta',
            'Para: ' || (select nome from ck_setores where id = new.setor_responsavel), new.criado_em);
    -- resolvida na hora: já nasce fechada
    if new.status in ('resolvida', 'confirmada') then
      insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe, criado_em)
      values (new.id, coalesce(new.resolvida_por, new.aberta_por), 'resolvida', new.resolucao_texto,
              coalesce(new.resolvida_em, new.criado_em));
    end if;
    if new.status = 'confirmada' then
      insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, criado_em)
      values (new.id, coalesce(new.confirmada_por, new.aberta_por), 'confirmada', coalesce(new.confirmada_em, new.criado_em));
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe)
    values (new.id, v_quem, new.status,
            case when new.status = 'resolvida' then new.resolucao_texto else null end);
  end if;
  if new.prazo is distinct from old.prazo then
    insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe)
    values (new.id, v_quem, 'prazo_alterado',
            'De ' || to_char(old.prazo at time zone 'America/Fortaleza', v_fmt)
            || ' para ' || to_char(new.prazo at time zone 'America/Fortaleza', v_fmt));
  end if;
  if new.setor_responsavel is distinct from old.setor_responsavel then
    insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe)
    values (new.id, v_quem, 'reatribuida',
            'De ' || (select nome from ck_setores where id = old.setor_responsavel)
            || ' para ' || (select nome from ck_setores where id = new.setor_responsavel));
  end if;
  return new;
end $$;

drop trigger if exists ck_pendencias_eventos on ck_pendencias;
create trigger ck_pendencias_eventos
  after insert or update on ck_pendencias
  for each row execute function ck_tg_pendencia_eventos();

-- pendências que já existiam: monta a linha do tempo com os dados que há
insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe, criado_em)
select p.id, p.aberta_por, 'aberta', 'Para: ' || s.nome, p.criado_em
  from ck_pendencias p join ck_setores s on s.id = p.setor_responsavel
 where not exists (select 1 from ck_pendencia_eventos e where e.pendencia_id = p.id);
insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, detalhe, criado_em)
select p.id, p.resolvida_por, 'resolvida', p.resolucao_texto, p.resolvida_em
  from ck_pendencias p
 where p.resolvida_em is not null
   and not exists (select 1 from ck_pendencia_eventos e where e.pendencia_id = p.id and e.tipo = 'resolvida');
insert into ck_pendencia_eventos (pendencia_id, usuario_id, tipo, criado_em)
select p.id, p.confirmada_por, 'confirmada', p.confirmada_em
  from ck_pendencias p
 where p.confirmada_em is not null
   and not exists (select 1 from ck_pendencia_eventos e where e.pendencia_id = p.id and e.tipo = 'confirmada');

-- ---------------------------------------------------------------------
-- Alterar prazo (gerência) - agora com motivo
-- ---------------------------------------------------------------------
drop function if exists ck_pendencia_alterar_prazo(uuid, timestamptz);
create or replace function ck_pendencia_alterar_prazo(p_id uuid, p_prazo timestamptz, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
begin
  if not ck_eh_gerencia() then
    raise exception 'Só a gerência altera prazo.';
  end if;
  if v.status not in ('aberta', 'em_andamento', 'reaberta') then
    raise exception 'Só dá para mudar o prazo de pendência em aberto.';
  end if;
  if p_prazo is null or p_prazo <= now() then
    raise exception 'O novo prazo precisa ser no futuro.';
  end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escreva o motivo da mudança de prazo.';
  end if;
  update ck_pendencias set prazo = p_prazo, atualizado_em = now() where id = p_id;
  insert into ck_comentarios (pendencia_id, usuario_id, texto)
  values (p_id, auth.uid(), 'Prazo alterado para ' || to_char(p_prazo at time zone 'America/Fortaleza', 'DD/MM/YYYY HH24:MI')
                            || ': ' || trim(p_motivo));
end $$;

-- ---------------------------------------------------------------------
-- Reatribuir para outro setor (gerência ou setor responsável atual)
-- ---------------------------------------------------------------------
create or replace function ck_pendencia_reatribuir(p_id uuid, p_setor uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v ck_pendencias%rowtype := ck__pendencia_para_mudar(p_id);
  v_nome text;
begin
  if not ck_eh_gerencia() and ck_meu_setor() is distinct from v.setor_responsavel then
    raise exception 'Só a gerência ou o setor responsável pode passar a pendência para outro setor.';
  end if;
  if v.status not in ('aberta', 'em_andamento', 'reaberta') then
    raise exception 'Só dá para reatribuir pendência em aberto.';
  end if;
  select nome into v_nome from ck_setores where id = p_setor and ativo;
  if v_nome is null then
    raise exception 'Escolha um setor válido.';
  end if;
  if p_setor = v.setor_responsavel then
    raise exception 'A pendência já está com este setor.';
  end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escreva por que está passando para outro setor.';
  end if;
  update ck_pendencias
     set setor_responsavel = p_setor, status = 'aberta', atualizado_em = now()
   where id = p_id;
  insert into ck_comentarios (pendencia_id, usuario_id, texto)
  values (p_id, auth.uid(), 'Reatribuída para ' || v_nome || ': ' || trim(p_motivo));
  perform ck_alertar(array(select ck_destinatarios(array[p_setor], false)),
    'pendencia_aberta', 'Pendência passada para o seu setor', v.titulo, '#/pendencias/' || p_id,
    'reat:' || p_id || ':' || extract(epoch from now())::bigint);
end $$;

grant execute on function ck_pendencia_alterar_prazo(uuid, timestamptz, text),
  ck_pendencia_reatribuir(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Aviso de comentário
-- Pendência: quem abriu + gestor do setor responsável. Checklist: gestor do setor e quem enviou
-- (e a gerência, quando o comentário não é dela). O autor nunca é avisado do próprio comentário.
-- Comentários automáticos do sistema (reabrir, prazo, reatribuir) já têm aviso próprio.
-- ---------------------------------------------------------------------
create or replace function ck_tg_comentario_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_autor   ck_perfis%rowtype;
  v_dest    uuid[];
  v_link    text;
  v_titulo  text;
  v_contexto text;
  v_p       ck_pendencias%rowtype;
  v_e       ck_execucoes%rowtype;
begin
  if new.texto ~ '^(Reaberta|Prazo alterado|Reatribuída)' then
    return new;
  end if;
  select * into v_autor from ck_perfis where id = new.usuario_id;

  if new.pendencia_id is not null then
    select * into v_p from ck_pendencias where id = new.pendencia_id;
    if not found then return new; end if;
    v_dest := array(select ck_destinatarios(array[v_p.setor_responsavel], false)) || v_p.aberta_por;
    v_link := '#/pendencias/' || v_p.id;
    v_titulo := 'Novo comentário na pendência';
    v_contexto := v_p.titulo;
  elsif new.execucao_id is not null then
    select * into v_e from ck_execucoes where id = new.execucao_id;
    if not found then return new; end if;
    v_dest := array(select ck_destinatarios(array[v_e.setor_id], coalesce(v_autor.perfil, '') <> 'gerencia')) || v_e.usuario_id;
    v_link := '#/execucao/' || v_e.id;
    v_titulo := 'Novo comentário no checklist';
    v_contexto := (select nome from ck_checklists where id = v_e.checklist_id);
  else
    return new; -- comentário de execução do cronograma: sem aviso
  end if;

  v_dest := array(select distinct u from unnest(v_dest) u where u is not null and u is distinct from new.usuario_id);
  if coalesce(array_length(v_dest, 1), 0) = 0 then
    return new;
  end if;
  perform ck_alertar(v_dest, 'comentario', v_titulo,
    coalesce(v_autor.nome, 'Alguém') || ' em "' || left(v_contexto, 60) || '": ' || left(new.texto, 140),
    v_link, 'coment:' || new.id);
  return new;
end $$;

drop trigger if exists ck_comentarios_aviso on ck_comentarios;
create trigger ck_comentarios_aviso
  after insert on ck_comentarios
  for each row execute function ck_tg_comentario_aviso();
