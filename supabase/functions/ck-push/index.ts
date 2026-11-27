// Edge Function ck-push
// Envia como notificação push os alertas ainda não enviados (tabela ck_alertas).
// Chamada a cada minuto pelo pg_cron (ver 005_agendamentos.sql).
// Segredos necessários: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (ex.: mailto:ti@pannemix.com.br)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:ti@pannemix.com.br",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

Deno.serve(async (req) => {
  // só o agendador (service_role) chama esta função
  if (req.headers.get("Authorization") !== `Bearer ${serviceKey}`) {
    return new Response("Sem permissão", { status: 401 });
  }
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: alertas, error } = await db
    .from("ck_alertas")
    .select("id, usuario_id, titulo, corpo, link, tipo")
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

  const invalidas = new Set<string>();
  let enviados = 0;
  for (const a of alertas) {
    const destinos = (inscricoes ?? []).filter((i) => i.usuario_id === a.usuario_id);
    const payload = JSON.stringify({
      title: a.titulo,
      body: a.corpo ?? "",
      url: "/" + (a.link ?? "#/alertas"),
      tag: a.tipo,
      urgente: a.tipo === "temperatura" || a.tipo === "critico",
    });
    for (const i of destinos) {
      try {
        await webpush.sendNotification(
          { endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } },
          payload,
          { TTL: 60 * 60 * 12 },
        );
        enviados++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) invalidas.add(i.id); // aparelho desinscrito
      }
    }
  }

  // marca todos como processados (mesmo quem não tem aparelho inscrito: o alerta fica na lista do app)
  await db.from("ck_alertas").update({ enviado_em: new Date().toISOString() })
    .in("id", alertas.map((a) => a.id));
  if (invalidas.size) {
    await db.from("ck_push_inscricoes").delete().in("id", [...invalidas]);
  }
  return Response.json({ alertas: alertas.length, enviados });
});
