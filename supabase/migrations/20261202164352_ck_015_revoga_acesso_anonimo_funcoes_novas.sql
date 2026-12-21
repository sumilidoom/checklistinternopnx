-- =====================================================================
-- 015 - Funções novas: sem acesso anônimo
-- Gatilhos não são chamados pelo app; as demais só por usuários logados.
-- =====================================================================
revoke execute on function ck_tg_pendencia_eventos(), ck_tg_comentario_aviso() from public, anon, authenticated;
revoke execute on function ck_resultados(date, date), ck_pendencia_alterar_prazo(uuid, timestamptz, text),
  ck_pendencia_reatribuir(uuid, uuid, text), ck_enviar_execucao(jsonb) from public, anon;
grant execute on function ck_resultados(date, date), ck_pendencia_alterar_prazo(uuid, timestamptz, text),
  ck_pendencia_reatribuir(uuid, uuid, text), ck_enviar_execucao(jsonb) to authenticated;
