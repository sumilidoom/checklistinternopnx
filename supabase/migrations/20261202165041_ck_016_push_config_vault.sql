-- =====================================================================
-- 016 - Push sem segredo em texto: chaves VAPID e segredo do agendador ficam no Vault
--
-- Requer a extensão supabase_vault (já vem ligada no Supabase).
-- Nada precisa ser digitado: o segredo do agendador é sorteado aqui e as chaves VAPID são
-- geradas pela própria Edge Function ck-push na primeira execução (a privada nunca aparece).
--   ck_push_config(segredo)                  devolve chaves e assunto (só com o segredo certo)
--   ck_push_guardar_chaves(segredo, pub, priv) grava as chaves UMA vez
-- Só a Edge Function (service_role) chama estas funções.
-- Os segredos são próprios dos checklists (ck_*): não mexem nas chaves de push de outros sistemas.
-- =====================================================================
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ck_push_secret',
                           'Segredo do agendador do ck-push (checklists)')
 where not exists (select 1 from vault.secrets where name = 'ck_push_secret');

create or replace function ck_push_config(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  select exists (select 1 from vault.decrypted_secrets where name = 'ck_push_secret' and decrypted_secret = p_secret) into v_ok;
  if not v_ok then return null; end if;
  return jsonb_build_object(
    'public',  nullif((select valor from ck_config where chave = 'vapid_public_key'), ''),
    'private', (select decrypted_secret from vault.decrypted_secrets where name = 'ck_vapid_private' limit 1),
    'subject', 'mailto:ti@pannemix.com.br');
end $$;

create or replace function ck_push_guardar_chaves(p_secret text, p_public text, p_private text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'ck_push_secret' and decrypted_secret = p_secret) then
    raise exception 'Sem permissão.';
  end if;
  if exists (select 1 from vault.secrets where name = 'ck_vapid_private') then
    raise exception 'As chaves já foram geradas.';
  end if;
  if coalesce(length(p_public), 0) < 80 or coalesce(length(p_private), 0) < 40 then
    raise exception 'Chaves inválidas.';
  end if;
  perform vault.create_secret(p_private, 'ck_vapid_private', 'Chave privada VAPID das notificações push dos checklists');
  update ck_config set valor = p_public where chave = 'vapid_public_key';
end $$;

revoke execute on function ck_push_config(text), ck_push_guardar_chaves(text, text, text) from public, anon, authenticated;
grant execute on function ck_push_config(text), ck_push_guardar_chaves(text, text, text) to service_role;
