// ✂️ Détourage (fond transparent) côté serveur — GRATUIT.
// 1) Cloudflare Images (liaison « IMAGES », option segment: "foreground") : 5 000 transformations gratuites par mois.
//    Si la liaison IMAGES n'existe pas ou refuse, l'app passe toute seule à l'IA du téléphone (gratuite aussi).
// 2) (Éteint) Bria RMBG 2.0 payant via Workers AI : mettre USE_BRIA = true quand l'app rapporte
//    (il faut alors des crédits AI Gateway, et CHARGE = true + supabase/detourage_hd.sql pour faire payer les clients).
// Vérification : ouvrir https://VOTRE-SITE/api/cutout → {"ok":true,"images":true|false,...}
const USE_BRIA = false, CHARGE = false;
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const SB_KEY = "sb_publishable_N2mmzxODT7V09XFmdP2ZBA_IpX0Z-9j"; // clé publique (déjà présente dans index.html)
const VERSION = "c72";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const b64bytes = s => Uint8Array.from(atob(s.replace(/^data:[^,]*,/, "")), c => c.charCodeAt(0));

async function rpc(env, tok, fn, body) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: env.SUPABASE_KEY || SB_KEY, authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  if (!r.ok) throw new Error(fn + " HTTP " + r.status);
  return r.json();
}
async function userOk(env, tok) {
  try { const r = await fetch(SB + "/auth/v1/user", { headers: { apikey: env.SUPABASE_KEY || SB_KEY, authorization: "Bearer " + tok } }); return r.ok; } catch (e) { return false; }
}
async function toPng(r) { // réponse de Bria : plusieurs formes possibles
  if (!r) throw new Error("réponse vide");
  if (r instanceof ReadableStream) return new Uint8Array(await new Response(r).arrayBuffer());
  if (r instanceof ArrayBuffer) return new Uint8Array(r);
  if (r instanceof Uint8Array) return r;
  const st = r.state || r.status;
  if (st && !/^(completed|succeeded|success|done)$/i.test(String(st))) throw new Error("état de l'IA : " + st);
  const v = r.result?.image ?? r.image ?? r.result?.output ?? r.output ?? r.result;
  if (typeof v !== "string") throw new Error("forme inconnue : " + JSON.stringify(r).slice(0, 200));
  if (/^https?:\/\//.test(v)) { const f = await fetch(v); if (!f.ok) throw new Error("téléchargement HTTP " + f.status); return new Uint8Array(await f.arrayBuffer()); }
  return b64bytes(v);
}
const png = (bytes, how, t0) => new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "no-store", "x-sp-how": how, "x-sp-ms": String(Date.now() - t0) } });

export async function onRequestGet({ env }) { return json({ ok: true, images: !!env.IMAGES, ai: !!env.AI, bria: USE_BRIA, version: VERSION }); }

export async function onRequestPost({ request, env }) {
  const tok = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tok) return json({ error: "Connectez-vous d'abord." }, 401);
  let body; try { body = await request.json(); } catch (e) { return json({ error: "Image manquante." }, 400); }
  const img = String(body?.image || "");
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(img)) return json({ error: "Format d'image non accepté (JPEG ou PNG)." }, 400);
  if (img.length > 7_000_000) return json({ error: "Image trop lourde (5 Mo au maximum)." }, 413);
  if (!env.IMAGES && !USE_BRIA) return json({ code: "noserver", error: "Pas de détourage côté serveur (liaison IMAGES absente)." }, 501);
  if (!(await userOk(env, tok))) return json({ error: "Connexion expirée : déconnectez-vous puis reconnectez-vous." }, 401);
  const t0 = Date.now(); let why = "";

  // 1) Cloudflare Images (gratuit jusqu'à 5 000 / mois)
  if (env.IMAGES) {
    try {
      const out = await env.IMAGES.input(new Blob([b64bytes(img)]).stream()).transform({ segment: "foreground" }).output({ format: "image/png" });
      const bytes = new Uint8Array(await out.response().arrayBuffer());
      if (bytes.length > 100) return png(bytes, "images", t0);
      why = "Images : réponse vide";
    } catch (e) { why = "Images : " + String(e?.message || e).slice(0, 160); }
  }
  // 2) Bria (payant, éteint par défaut)
  if (USE_BRIA && env.AI) {
    let sp = { cost: 0 };
    if (CHARGE) {
      try { sp = await rpc(env, tok, "sp_spend", { p_kind: "detourage", p_ref: "cut:" + crypto.randomUUID(), p_secs: 0 }); } catch (e) { return json({ error: "Vérification des crédits impossible." }, 401); }
      if (!sp?.ok) return json({ error: "Crédits insuffisants", why: sp?.why, cost: sp?.cost, balance: sp?.balance }, 402);
    }
    try { return png(await toPng(await env.AI.run("bria/remove-background", { image: img, preserve_alpha: true })), "bria", t0); }
    catch (e) { if (sp.id) { try { await rpc(env, tok, "sp_refund", { p_id: sp.id }); } catch (_) {} } why += " ; Bria : " + String(e?.message || e).slice(0, 160); }
  }
  return json({ code: "serverfail", error: "Détourage serveur impossible. " + why }, 502);
}
