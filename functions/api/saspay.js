// 🔔 Webhook SasPay : SasPay prévient SocialPages quand un paiement réussit ou échoue.
// Adresse à déclarer dans SasPay (app.saspay.me → Développeur → Webhooks) : https://VOTRE-SITE/api/saspay
// Événements : transaction.success, transaction.failed, transaction.cancelled
// Secrets Cloudflare : SASPAY_WEBHOOK_SECRET (signing secret), SASPAY_API_KEY, SUPABASE_SERVICE_ROLE_KEY.
// Sécurité : signature HMAC-SHA256 de « horodatage.corps » vérifiée, message de plus de 5 minutes refusé,
// et le paiement est toujours REVÉRIFIÉ chez SasPay avant de livrer (on ne croit jamais le message seul).
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const spBase = env => /^sk_test_/.test(env.SASPAY_API_KEY || "") ? "https://sandbox-api.saspay.me/api/v1" : "https://api.saspay.me/api/v1";
const svcH = env => { const k = env.SUPABASE_SERVICE_ROLE_KEY; const h = { apikey: k, "content-type": "application/json" }; if (/^eyJ/.test(k)) h.authorization = "Bearer " + k; return h; };
async function db(env, path, opt = {}) {
  const r = await fetch(SB + "/rest/v1/" + path, { ...opt, headers: { ...svcH(env), ...(opt.prefer ? { prefer: opt.prefer } : {}) } });
  if (!r.ok) throw new Error("base " + r.status); const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function sp(env, path) {
  const r = await fetch(spBase(env) + path, { headers: { authorization: "Bearer " + env.SASPAY_API_KEY, accept: "application/json" } });
  const j = await r.json().catch(() => null); if (!r.ok || j?.success === false) throw new Error("SasPay " + r.status); return j?.data ?? j;
}
async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))].map(b => b.toString(16).padStart(2, "0")).join("");
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function checkSig(secret, ts, sig, raw, now = Date.now()) {
  if (!secret || !/^\d{9,11}$/.test(ts || "") || !sig) return false;
  if (Math.abs(now / 1000 - +ts) > 300) return false;
  return same(await hmacHex(secret, `${ts}.${raw}`), String(sig).trim().toLowerCase());
}

async function settle(env, o) {
  const s = await sp(env, `/checkout-sessions/${encodeURIComponent(o.session_id)}/status/`);
  const st = String(s?.status || "").toUpperCase(), ts = String(s?.transaction_status || "").toUpperCase();
  let up = null;
  if (st === "PAID" && ts === "SUCCESS") {
    up = { status: "PAID", tx_id: s.transaction_id || null, paid_at: new Date().toISOString() };
    try { const v = await sp(env, `/payments/${encodeURIComponent(s.transaction_id)}/verify/`); const cur = String(v?.currency || "").toUpperCase(), am = +(v?.amount ?? v?.charged ?? NaN);
      if (String(v?.status || "").toUpperCase() !== "SUCCESS" || (cur && cur !== o.currency) || (isFinite(am) && am + 0.01 < +o.amount)) up = { note: `À vérifier : SasPay indique ${v?.status || "?"} ${isFinite(am) ? am : "?"} ${cur || "?"}` }; } catch (e) {}
  } else if (/EXPIRED|CANCEL/.test(st)) up = { status: "CANCELLED" };
  if (up) await db(env, `sp_orders?id=eq.${o.id}&status=eq.PENDING`, { method: "PATCH", body: JSON.stringify(up) });
  return { o: o.id, tx: s?.transaction_id, up: !!up };
}

export async function onRequestPost({ request, env }) {
  const raw = await request.text();
  const ok = await checkSig(env.SASPAY_WEBHOOK_SECRET, request.headers.get("x-webhook-timestamp"), request.headers.get("x-webhook-signature"), raw);
  if (!ok) return json({ ok: false }, 403);
  let ev; try { ev = JSON.parse(raw); } catch (e) { return json({ ok: false }, 400); }
  const name = ev?.event || request.headers.get("x-webhook-event") || "";
  if (!/^transaction\./.test(name)) return json({ ok: true, ignored: name });   // webhook.test, settlement.*…
  if (!env.SASPAY_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, why: "secrets" }, 503);
  const tx = String(ev?.data?.id || "");
  try {
    // 1) commande déjà liée à cette transaction ?
    let rows = tx ? await db(env, `sp_orders?tx_id=eq.${encodeURIComponent(tx)}&select=*`) : [];
    if (rows?.length) return json({ ok: true, known: true });
    // 2) sinon : on revérifie les commandes en attente récentes (48 h, 12 au plus : limite Cloudflare de 50 appels) et on prend celle qui a cette transaction
    const since = new Date(Date.now() - 48 * 3600e3).toISOString();
    rows = await db(env, `sp_orders?status=eq.PENDING&session_id=not.is.null&created_at=gt.${since}&select=*&order=created_at.desc&limit=12`) || [];
    for (const o of rows) { const r = await settle(env, o).catch(() => null); if (r && tx && r.tx === tx) return json({ ok: true, order: o.id }); }
    return json({ ok: true, matched: false });
  } catch (e) { return json({ ok: false }, 500); }   // SasPay réessaiera (30 s, 5 min, 30 min, 2 h)
}
