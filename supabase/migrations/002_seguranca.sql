-- =====================================================================
-- 002 - Funções de apoio, RLS e Storage
-- Regra: gestor só acessa o próprio setor e as pendências ligadas a ele;
-- gerência acessa tudo. Gravações sensíveis (envio de checklist e
-- mudança de status de pendência) só acontecem pelas funções da 003.
-- =====================================================================

-- ---------- funções de apoio ----------
create or replace function ck_eh_gerencia() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ck_perfis where id = auth.uid() and perfil = 'gerencia' and ativo);
$$;

create or replace function ck_meu_setor() returns uuid
language sql stable security definer set search_path = public as $$
  select setor_id from ck_perfis where id = auth.uid() and ativo;
$$;

create or replace function ck_setor_por_codigo(p_codigo text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from ck_setores where codigo = p_codigo;
$$;

create or replace function ck_hoje() returns date
language sql stable as $$
  select (now() at time zone 'America/Fortaleza')::date;
$$;

create or replace function ck_config_num(p_chave text, p_padrao numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select valor::numeric from ck_config where chave = p_chave), p_padrao);
$$;

-- Gestores ativos dos setores informados (+ gerência, se pedido)
create or replace function ck_destinatarios(p_setores uuid[], p_gerencia boolean)
returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from ck_perfis
   where ativo and (
         (perfil = 'gestor' and setor_id = any(coalesce(p_setores, '{}')))
      or (p_gerencia and perfil = 'gerencia'))
$$;

-- Grava um alerta para cada destinatário (sem repetir a mesma chave)
create or replace function ck_alertar(p_usuarios uuid[], p_tipo text, p_titulo text,
                                      p_corpo text, p_link text, p_chave text)
returns void
language sql security definer set search_path = public as $$
  insert into ck_alertas (usuario_id, tipo, titulo, corpo, link, chave)
  select distinct u, p_tipo, p_titulo, p_corpo, p_link, p_chave
    from unnest(p_usuarios) as u
   where u is not null
  on conflict (usuario_id, chave) do nothing;
$$;

-- Pode ver uma execução?
create or replace function ck_pode_ver_execucao(p_execucao uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select ck_eh_gerencia()
      or exists (select 1 from ck_execucoes e where e.id = p_execucao and e.setor_id = ck_meu_setor())
      or exists (select 1 from ck_pendencias p
                  where p.execucao_id = p_execucao
                    and ck_meu_setor() in (p.setor_origem, p.setor_responsavel));
$$;

create or replace function ck_pode_ver_pendencia(p_pendencia uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select ck_eh_gerencia()
      or exists (select 1 from ck_pendencias p
                  where p.id = p_pendencia
                    and ck_meu_setor() in (p.setor_origem, p.setor_responsavel));
$$;

-- Editar pergunta/checklist sobe a versão do checklist (histórico fica intacto
-- porque as respostas guardam cópia do texto, peso e crítico)
create or replace function ck_tg_versao_pergunta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update ck_checklists
     set versao = versao + 1, atualizado_em = now()
   where id = coalesce(new.checklist_id, old.checklist_id);
  if tg_op <> 'DELETE' then
    new.atualizado_em := now();
    return new;
  end if;
  return old;
end $$;

drop trigger if exists ck_perguntas_versao on ck_perguntas;
create trigger ck_perguntas_versao
  before insert or update or delete on ck_perguntas
  for each row execute function ck_tg_versao_pergunta();

-- ---------- RLS ----------
alter table ck_config          enable row level security;
alter table ck_setores         enable row level security;
alter table ck_perfis          enable row level security;
alter table ck_checklists      enable row level security;
alter table ck_perguntas       enable row level security;
alter table ck_execucoes       enable row level security;
alter table ck_respostas       enable row level security;
alter table ck_fotos           enable row level security;
alter table ck_pendencias      enable row level security;
alter table ck_comentarios     enable row level security;
alter table ck_alertas         enable row level security;
alter table ck_push_inscricoes enable row level security;

-- config: todos leem, gerência altera
drop policy if exists ck_config_ler on ck_config;
create policy ck_config_ler on ck_config for select to authenticated using (true);
drop policy if exists ck_config_gerencia on ck_config;
create policy ck_config_gerencia on ck_config for all to authenticated
  using (ck_eh_gerencia()) with check (ck_eh_gerencia());

-- setores: todos leem (nomes aparecem em "Quem precisa resolver?"), gerência altera
drop policy if exists ck_setores_ler on ck_setores;
create policy ck_setores_ler on ck_setores for select to authenticated using (true);
drop policy if exists ck_setores_gerencia on ck_setores;
create policy ck_setores_gerencia on ck_setores for all to authenticated
  using (ck_eh_gerencia()) with check (ck_eh_gerencia());

-- perfis: todos leem nome/setor (para mostrar quem abriu/resolveu), gerência altera
drop policy if exists ck_perfis_ler on ck_perfis;
create policy ck_perfis_ler on ck_perfis for select to authenticated using (true);
drop policy if exists ck_perfis_gerencia on ck_perfis;
create policy ck_perfis_gerencia on ck_perfis for all to authenticated
  using (ck_eh_gerencia()) with check (ck_eh_gerencia());

-- checklists e perguntas: gestor lê os do seu setor; gerência tudo
drop policy if exists ck_checklists_ler on ck_checklists;
create policy ck_checklists_ler on ck_checklists for select to authenticated
  using (ck_eh_gerencia() or setor_id = ck_meu_setor());
drop policy if exists ck_checklists_gerencia on ck_checklists;
create policy ck_checklists_gerencia on ck_checklists for all to authenticated
  using (ck_eh_gerencia()) with check (ck_eh_gerencia());

drop policy if exists ck_perguntas_ler on ck_perguntas;
create policy ck_perguntas_ler on ck_perguntas for select to authenticated
  using (ck_eh_gerencia() or exists (select 1 from ck_checklists c
                                      where c.id = checklist_id and c.setor_id = ck_meu_setor()));
drop policy if exists ck_perguntas_gerencia on ck_perguntas;
create policy ck_perguntas_gerencia on ck_perguntas for all to authenticated
  using (ck_eh_gerencia()) with check (ck_eh_gerencia());

-- execuções, respostas e fotos: só leitura (gravação pela função ck_enviar_execucao).
-- Não existe política de update/delete: checklist enviado não pode ser editado.
drop policy if exists ck_execucoes_ler on ck_execucoes;
create policy ck_execucoes_ler on ck_execucoes for select to authenticated
  using (ck_pode_ver_execucao(id));

drop policy if exists ck_respostas_ler on ck_respostas;
create policy ck_respostas_ler on ck_respostas for select to authenticated
  using (ck_pode_ver_execucao(execucao_id));

drop policy if exists ck_fotos_ler on ck_fotos;
create policy ck_fotos_ler on ck_fotos for select to authenticated
  using (exists (select 1 from ck_respostas r where r.id = resposta_id and ck_pode_ver_execucao(r.execucao_id)));

-- pendências: lê se é do setor que abriu ou do responsável; mudanças pelas funções
drop policy if exists ck_pendencias_ler on ck_pendencias;
create policy ck_pendencias_ler on ck_pendencias for select to authenticated
  using (ck_eh_gerencia() or ck_meu_setor() in (setor_origem, setor_responsavel));

-- comentários: lê e escreve onde pode ver
drop policy if exists ck_comentarios_ler on ck_comentarios;
create policy ck_comentarios_ler on ck_comentarios for select to authenticated
  using ((execucao_id is not null and ck_pode_ver_execucao(execucao_id))
      or (pendencia_id is not null and ck_pode_ver_pendencia(pendencia_id)));
drop policy if exists ck_comentarios_criar on ck_comentarios;
create policy ck_comentarios_criar on ck_comentarios for insert to authenticated
  with check (usuario_id = auth.uid()
     and ((execucao_id is not null and ck_pode_ver_execucao(execucao_id))
       or (pendencia_id is not null and ck_pode_ver_pendencia(pendencia_id))));

-- alertas: cada um vê e marca como lido os seus
drop policy if exists ck_alertas_ler on ck_alertas;
create policy ck_alertas_ler on ck_alertas for select to authenticated using (usuario_id = auth.uid());
drop policy if exists ck_alertas_marcar on ck_alertas;
create policy ck_alertas_marcar on ck_alertas for update to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

-- push: cada um cuida dos seus aparelhos
drop policy if exists ck_push_proprio on ck_push_inscricoes;
create policy ck_push_proprio on ck_push_inscricoes for all to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

-- ---------- Storage: fotos e áudios ----------
-- Caminho dos arquivos: {setor_id}/{execucao_ou_pendencia}/{arquivo}
-- Fotos "Assim é o certo": referencia/{pergunta_id}.jpg
insert into storage.buckets (id, name, public)
values ('ck-evidencias', 'ck-evidencias', false)
on conflict (id) do nothing;

drop policy if exists ck_storage_enviar on storage.objects;
create policy ck_storage_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'ck-evidencias'
    and (ck_eh_gerencia() or (storage.foldername(name))[1] = ck_meu_setor()::text));

drop policy if exists ck_storage_atualizar on storage.objects;
create policy ck_storage_atualizar on storage.objects for update to authenticated
  using (bucket_id = 'ck-evidencias'
    and (ck_eh_gerencia() or (storage.foldername(name))[1] = ck_meu_setor()::text));

drop policy if exists ck_storage_ler on storage.objects;
create policy ck_storage_ler on storage.objects for select to authenticated
  using (bucket_id = 'ck-evidencias' and (
        ck_eh_gerencia()
     or (storage.foldername(name))[1] in ('referencia', ck_meu_setor()::text)
     or exists (select 1 from ck_pendencias p
                 where name in (p.foto_antes_url, p.foto_depois_url, p.audio_url)
                   and ck_meu_setor() in (p.setor_origem, p.setor_responsavel))));
