-- =====================================================================
-- 006 - Desempenho
-- Regras de segurança calculando usuário/setor UMA vez por consulta
-- (select ...) em vez de a cada linha, uma política de leitura por tabela
-- e índices nas chaves estrangeiras.
-- =====================================================================

-- ---------- índices ----------
create index if not exists ck_checklists_setor_idx    on ck_checklists(setor_id);
create index if not exists ck_comentarios_usuario_idx on ck_comentarios(usuario_id);
create index if not exists ck_execucoes_usuario_idx   on ck_execucoes(usuario_id);
create index if not exists ck_pendencias_aberta_idx   on ck_pendencias(aberta_por);
create index if not exists ck_pendencias_exec_idx     on ck_pendencias(execucao_id);
create index if not exists ck_pendencias_respid_idx   on ck_pendencias(resposta_id);
create index if not exists ck_pendencias_confpor_idx  on ck_pendencias(confirmada_por);
create index if not exists ck_pendencias_resolpor_idx on ck_pendencias(resolvida_por);
create index if not exists ck_perfis_setor_idx        on ck_perfis(setor_id);
create index if not exists ck_push_usuario_idx        on ck_push_inscricoes(usuario_id);
create index if not exists ck_setores_gestor_idx      on ck_setores(gestor_id);

-- ---------- tabelas de cadastro: leitura + escrita da gerência separadas ----------
do $$
declare t text;
begin
  foreach t in array array['ck_config','ck_setores','ck_perfis','ck_checklists','ck_perguntas'] loop
    execute format('drop policy if exists %I on %I', t || '_gerencia', t);
    execute format('drop policy if exists %I on %I', t || '_ger_ins', t);
    execute format('drop policy if exists %I on %I', t || '_ger_upd', t);
    execute format('drop policy if exists %I on %I', t || '_ger_del', t);
    execute format('create policy %I on %I for insert to authenticated with check ((select ck_eh_gerencia()))', t || '_ger_ins', t);
    execute format('create policy %I on %I for update to authenticated using ((select ck_eh_gerencia())) with check ((select ck_eh_gerencia()))', t || '_ger_upd', t);
    execute format('create policy %I on %I for delete to authenticated using ((select ck_eh_gerencia()))', t || '_ger_del', t);
  end loop;
end $$;

drop policy if exists ck_checklists_ler on ck_checklists;
create policy ck_checklists_ler on ck_checklists for select to authenticated
  using ((select ck_eh_gerencia()) or setor_id = (select ck_meu_setor()));

drop policy if exists ck_perguntas_ler on ck_perguntas;
create policy ck_perguntas_ler on ck_perguntas for select to authenticated
  using ((select ck_eh_gerencia())
      or checklist_id in (select c.id from ck_checklists c where c.setor_id = (select ck_meu_setor())));

-- ---------- execuções, respostas e fotos ----------
drop policy if exists ck_execucoes_ler on ck_execucoes;
create policy ck_execucoes_ler on ck_execucoes for select to authenticated
  using ((select ck_eh_gerencia())
      or setor_id = (select ck_meu_setor())
      or exists (select 1 from ck_pendencias p
                  where p.execucao_id = ck_execucoes.id
                    and (select ck_meu_setor()) in (p.setor_origem, p.setor_responsavel)));

drop policy if exists ck_respostas_ler on ck_respostas;
create policy ck_respostas_ler on ck_respostas for select to authenticated
  using (exists (select 1 from ck_execucoes e where e.id = ck_respostas.execucao_id));

drop policy if exists ck_fotos_ler on ck_fotos;
create policy ck_fotos_ler on ck_fotos for select to authenticated
  using (exists (select 1 from ck_respostas r where r.id = ck_fotos.resposta_id));

drop policy if exists ck_pendencias_ler on ck_pendencias;
create policy ck_pendencias_ler on ck_pendencias for select to authenticated
  using ((select ck_eh_gerencia()) or (select ck_meu_setor()) in (setor_origem, setor_responsavel));

-- ---------- comentários, avisos, push ----------
drop policy if exists ck_comentarios_ler on ck_comentarios;
create policy ck_comentarios_ler on ck_comentarios for select to authenticated
  using ((execucao_id is not null and exists (select 1 from ck_execucoes e where e.id = ck_comentarios.execucao_id))
      or (pendencia_id is not null and exists (select 1 from ck_pendencias p where p.id = ck_comentarios.pendencia_id)));
drop policy if exists ck_comentarios_criar on ck_comentarios;
create policy ck_comentarios_criar on ck_comentarios for insert to authenticated
  with check (usuario_id = (select auth.uid())
     and ((execucao_id is not null and exists (select 1 from ck_execucoes e where e.id = execucao_id))
       or (pendencia_id is not null and exists (select 1 from ck_pendencias p where p.id = pendencia_id))));

drop policy if exists ck_alertas_ler on ck_alertas;
create policy ck_alertas_ler on ck_alertas for select to authenticated using (usuario_id = (select auth.uid()));
drop policy if exists ck_alertas_marcar on ck_alertas;
create policy ck_alertas_marcar on ck_alertas for update to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

drop policy if exists ck_push_proprio on ck_push_inscricoes;
create policy ck_push_proprio on ck_push_inscricoes for all to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

-- ---------- Storage ----------
drop policy if exists ck_storage_enviar on storage.objects;
create policy ck_storage_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'ck-evidencias'
    and ((select ck_eh_gerencia()) or (storage.foldername(name))[1] = (select ck_meu_setor())::text));
drop policy if exists ck_storage_atualizar on storage.objects;
create policy ck_storage_atualizar on storage.objects for update to authenticated
  using (bucket_id = 'ck-evidencias'
    and ((select ck_eh_gerencia()) or (storage.foldername(name))[1] = (select ck_meu_setor())::text));
drop policy if exists ck_storage_ler on storage.objects;
create policy ck_storage_ler on storage.objects for select to authenticated
  using (bucket_id = 'ck-evidencias' and (
        (select ck_eh_gerencia())
     or (storage.foldername(name))[1] in ('referencia', (select ck_meu_setor())::text)
     or exists (select 1 from ck_pendencias p
                 where storage.objects.name in (p.foto_antes_url, p.foto_depois_url, p.audio_url))));
