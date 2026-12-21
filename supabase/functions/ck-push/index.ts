// Edge Function ck-push
// Envia como notificação push os alertas ainda não enviados (tabela ck_alertas).
// Chamada a cada minuto pelo pg_cron (job ck-push; ver migrações 017 e 020).
// Grava em ck_alertas.push_status o que aconteceu: entregue, sem_aparelho ou falhou.
// Não usa segredos de função: tudo vem do Vault (migração 016). Publicar com verify_jwt desligado (a função se autentica sozinha).
//
// Quando o alerta é dado como "enviado" (enviado_em preenchido):
//  - entregou em pelo menos um aparelho; ou
//  - o usuário não tem aparelho inscrito (o alerta continua na aba Avisos do app); ou
//  - todos os aparelhos estão desinscritos (404/410); ou
//  - falhou MAX_TENTATIVAS vezes seguidas (erro de rede, serviço de push fora do ar, chave errada...).
// Falha passageira NÃO perde mais o alerta: ele fica na fila e é tentado de novo no minuto seguinte.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_TENTATIVAS = 5;
const LOTE = 10; // alertas processados ao mesmo tempo

// As chaves VAPID e o segredo do agendador ficam no Vault (migração 016), próprios dos checklists.
// Na primeira execução a função gera o par de chaves: a privada nunca sai do Supabase.
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function gerarChaves() {
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", par.privateKey);
  const publica = b64u(new Uint8Array([4, ...deb64u(jwk.x!), ...deb64u(jwk.y!)])); // ponto não comprimido P-256
  return { publica, privada: jwk.d! };
}

type Alerta = { id: string; usuario_id: string; titulo: string; corpo: string | null; link: string | null; tipo: string; push_tentativas: number };
type Inscricao = { id: string; usuario_id: string; endpoint: string; p256dh: string; auth: string };

const statusDe = (e: unknown) => (e as { statusCode?: number }).statusCode;

Deno.serve(async (req) => {
  // só o agendador chama esta função, com o segredo guardado no Vault
  const segredo = req.headers.get("x-ck-push-secret") ?? "";
  if (!segredo) return new Response("Sem permissão", { status: 401 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: cfgBanco, error: erroCfg } = await db.rpc("ck_push_config", { p_secret: segredo });
  if (erroCfg) return new Response(erroCfg.message, { status: 500 });
  if (!cfgBanco) return new Response("Sem permissão", { status: 401 });
  let cfg = cfgBanco as { public: string | null; private: string | null; subject: string };
  if (!cfg.private || !cfg.public) {
    const k = await gerarChaves();
    const { error } = await db.rpc("ck_push_guardar_chaves", { p_secret: segredo, p_public: k.publica, p_private: k.privada });
    if (error) return new Response(error.message, { status: 500 });
    cfg = { ...cfg, public: k.publica, private: k.privada };
    console.log("chaves VAPID dos checklists geradas");
  }
  webpush.setVapidDetails(cfg.subject, cfg.public!, cfg.private!);

  const { data: alertas, error } = await db
    .from("ck_alertas")
    .select("id, usuario_id, titulo, corpo, link, tipo, push_tentativas")
    .is("enviado_em", null)
    .order("criado_em")
    .limit(200);
  if (error) return new Response(error.message, { status: 500 });
  if (!alertas?.length) return Response.json({ enviados: 0 });

  const usuarios = [...new Set(alertas.map((a) => a.usuario_id))];
  const { data: inscricoes } = await db
    .from("ck_push_inscricoes")
    .select("id, usuario_id, endpoint, p256dh, auth")
    .in("usuario_id", usuarios);

  const invalidas = new Set<string>(); // aparelhos desinscritos
  const concluidos: string[] = [];     // alertas que não precisam mais ser tentados
  const situacao = new Map<string, "entregue" | "sem_aparelho" | "falhou">(); // ck_alertas.push_status
  const repetir: Alerta[] = [];        // alertas para tentar de novo
  let enviados = 0;

  async function processar(a: Alerta) {
    const destinos = ((inscricoes ?? []) as Inscricao[]).filter((i) => i.usuario_id === a.usuario_id);
    if (!destinos.length) { concluidos.push(a.id); situacao.set(a.id, "sem_aparelho"); return; }

    const payload = JSON.stringify({
      title: a.titulo,
      body: a.corpo ?? "",
      url: "/" + (a.link ?? "#/alertas"),
      tag: a.tipo,
      urgente: a.tipo === "temperatura" || a.tipo === "critico",
    });
    const resultados = await Promise.allSettled(destinos.map((i) =>
      webpush.sendNotification(
        { endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } },
        payload,
        { TTL: 60 * 60 * 12 },
      )
    ));

    let entregou = 0;
    let transitorias = 0;
    resultados.forEach((r, idx) => {
      if (r.status === "fulfilled") { entregou++; return; }
      const status = statusDe(r.reason);
      if (status === 404 || status === 410) invalidas.add(destinos[idx].id); // aparelho desinscrito: some da lista
      else {
        transitorias++;
        console.error("push falhou", a.id, status ?? "", (r.reason as Error)?.message ?? r.reason);
      }
    });
    enviados += entregou;

    if (entregou > 0) { concluidos.push(a.id); situacao.set(a.id, "entregue"); }
    else if (transitorias === 0) { concluidos.push(a.id); situacao.set(a.id, "sem_aparelho"); } // todos desinscritos
    else repetir.push(a);
  }

  for (let i = 0; i < alertas.length; i += LOTE) {
    await Promise.all((alertas as Alerta[]).slice(i, i + LOTE).map(processar));
  }

  const agora = new Date().toISOString();
  // alertas com falha passageira: conta a tentativa; passou do limite, desiste (continua na aba Avisos)
  const desistir = repetir.filter((a) => a.push_tentativas + 1 >= MAX_TENTATIVAS).map((a) => a.id);
  const tentarDeNovo = repetir.filter((a) => a.push_tentativas + 1 < MAX_TENTATIVAS);
  await Promise.all(tentarDeNovo.map((a) =>
    db.from("ck_alertas").update({ push_tentativas: a.push_tentativas + 1 }).eq("id", a.id)
  ));

  desistir.forEach((id) => situacao.set(id, "falhou"));
  // grava enviado_em + push_status agrupado por situação
  for (const st of ["entregue", "sem_aparelho", "falhou"] as const) {
    const ids = [...situacao].filter(([, v]) => v === st).map(([id]) => id);
    if (ids.length) await db.from("ck_alertas").update({ enviado_em: agora, push_status: st }).in("id", ids);
  }
  if (invalidas.size) {
    await db.from("ck_push_inscricoes").delete().in("id", [...invalidas]);
  }
  return Response.json({
    alertas: alertas.length, enviados, concluidos: concluidos.length,
    para_repetir: tentarDeNovo.length, desistiu: desistir.length, aparelhos_removidos: invalidas.size,
  });
});
