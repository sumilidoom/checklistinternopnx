// Edge Function ck-admin-usuarios
// Cria usuários e redefine senha/PIN. Só a gerência pode chamar.
// O login por "usuário" vira o e-mail interno <usuario>@checklist.pannemix.local
// O projeto Supabase é compartilhado com outros sistemas: esta função só mexe em usuários
// que têm perfil no checklist (ck_perfis). Nunca redefine senha de usuário de outro sistema.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DOMINIO = "checklist.pannemix.local";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resposta = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // confere se quem chama é da gerência
  const quem = createClient(url, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: ehGerencia } = await quem.rpc("ck_eh_gerencia");
  if (!ehGerencia) return resposta({ erro: "Só a gerência cadastra usuários." }, 403);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const corpo = await req.json().catch(() => ({}));

  if (corpo.acao === "criar") {
    const { nome, usuario, email, senha, perfil, setor_id } = corpo;
    if (!nome || !senha || (!usuario && !email)) {
      return resposta({ erro: "Informe nome, usuário (ou e-mail) e senha/PIN." }, 400);
    }
    if (String(senha).length < 6) return resposta({ erro: "A senha ou PIN precisa ter pelo menos 6 dígitos." }, 400);
    if (perfil !== "gerencia" && !setor_id) return resposta({ erro: "Escolha o setor do gestor." }, 400);
    if (perfil !== "gerencia") {
      const { data: setor } = await admin.from("ck_setores").select("id").eq("id", setor_id).eq("ativo", true).maybeSingle();
      if (!setor) return resposta({ erro: "Setor não encontrado." }, 400);
    }
    if (usuario && !/^[a-z0-9._-]{3,40}$/i.test(String(usuario).trim())) {
      return resposta({ erro: "Usuário só pode ter letras, números, ponto, traço e sublinhado (3 a 40)." }, 400);
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email).trim())) {
      return resposta({ erro: "E-mail inválido." }, 400);
    }
    const login = (email ? String(email).trim() : `${String(usuario).trim()}@${DOMINIO}`).toLowerCase();
    const { data, error } = await admin.auth.admin.createUser({
      email: login, password: String(senha), email_confirm: true, user_metadata: { nome },
      app_metadata: { ck_checklist: true }, // marca de usuário criado pelo checklist (só o servidor grava)
    });
    if (error) return resposta({ erro: error.message.includes("already") ? "Esse usuário já existe." : error.message }, 400);
    const { error: e2 } = await admin.from("ck_perfis").insert({
      id: data.user.id, nome, usuario: usuario ?? null,
      perfil: perfil === "gerencia" ? "gerencia" : "gestor",
      setor_id: perfil === "gerencia" ? null : setor_id,
    });
    if (e2) {
      await admin.auth.admin.deleteUser(data.user.id);
      return resposta({ erro: e2.message }, 400);
    }
    return resposta({ id: data.user.id, login });
  }

  if (corpo.acao === "redefinir_senha") {
    if (!corpo.id || String(corpo.senha ?? "").length < 6) {
      return resposta({ erro: "A senha ou PIN precisa ter pelo menos 6 dígitos." }, 400);
    }
    // só usuários do checklist
    const { data: perfil, error: ePerfil } = await admin.from("ck_perfis").select("id").eq("id", corpo.id).maybeSingle();
    if (ePerfil) return resposta({ erro: ePerfil.message }, 400);
    if (!perfil) return resposta({ erro: "Usuário não é do checklist." }, 404);
    // e precisa ter sido criado pelo checklist: login interno ou marca gravada na criação
    const { data: alvo, error: eAlvo } = await admin.auth.admin.getUserById(corpo.id);
    if (eAlvo || !alvo?.user) return resposta({ erro: "Usuário não encontrado." }, 404);
    const doChecklist = (alvo.user.email ?? "").toLowerCase().endsWith(`@${DOMINIO}`) || alvo.user.app_metadata?.ck_checklist === true;
    if (!doChecklist) return resposta({ erro: "Este usuário é de outro sistema: a senha dele não é trocada por aqui." }, 403);
    const { error } = await admin.auth.admin.updateUserById(corpo.id, { password: String(corpo.senha) });
    if (error) return resposta({ erro: error.message }, 400);
    return resposta({ ok: true });
  }

  return resposta({ erro: "Ação desconhecida." }, 400);
});
