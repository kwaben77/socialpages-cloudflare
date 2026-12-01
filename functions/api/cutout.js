// ✂️ Détourage HD (fond transparent) par l'IA en ligne de Cloudflare (Workers AI, modèle « bria/remove-background »).
// Coût pour SocialPages : environ 0,018 $ par image (prix Cloudflare).
// PÉRIODE D'ESSAI : GRATUIT pour les clients connectés (CHARGE = false). Pour faire payer plus tard en crédits :
// mettre CHARGE = true (et lancer une fois supabase/detourage_hd.sql pour le prix).
// Vérification rapide : ouvrir https://VOTRE-SITE/api/cutout dans le navigateur → doit afficher {"ok":true,...}.
const CHARGE = false;
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const SB_KEY = "sb_publishable_N2mmzxODT7V09XFmdP2ZBA_IpX0Z-9j"; // clé publique (déjà présente dans index.html)
const MODEL = "bria/remove-background";
const VERSION = "c71";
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
// la réponse de l'IA peut prendre plusieurs formes : on les accepte toutes
async function toPng(r) {
  if (!r) throw new Error("réponse vide");
  if (r instanceof ReadableStream) return new Uint8Array(await new Response(r).arrayBuffer());
  if (r instanceof ArrayBuffer) return new Uint8Array(r);
  if (r instanceof Uint8Array) return r;
  const st = r.state || r.status;
  if (st && !/^(completed|succeeded|success|done)$/i.test(String(st))) throw new Error("état de l'IA : " + st + (r.error ? " — " + JSON.stringify(r.error).slice(0, 120) : ""));
  const v = r.result?.image ?? r.image ?? r.result?.output ?? r.output ?? r.result;
  if (typeof v !== "string") throw new Error("forme inconnue : " + JSON.stringify(r).slice(0, 200));
  if (/^https?:\/\//.test(v)) { const f = await fetch(v); if (!f.ok) throw new Error("téléchargement HTTP " + f.status); return new Uint8Array(await f.arrayBuffer()); }
  return b64bytes(v);
}

export async function onRequestGet({ env }) { return json({ ok: true, ai: !!env.AI, model: MODEL, version: VERSION, payant: CHARGE }); }

export async function onRequestPost({ request, env }) {
  if (!env.AI) return json({ error: "L'IA de Cloudflare n'est pas branchée (liaison « AI » manquante)." }, 500);
  const tok = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tok) return json({ error: "Connectez-vous d'abord." }, 401);
  let body; try { body = await request.json(); } catch (e) { return json({ error: "Image manquante." }, 400); }
  const img = String(body?.image || "");
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(img)) return json({ error: "Format d'image non accepté (JPEG ou PNG)." }, 400);
  if (img.length > 7_000_000) return json({ error: "Image trop lourde (5 Mo au maximum)." }, 413);

  let sp = { cost: 0 };
  if (CHARGE) {
    try { sp = await rpc(env, tok, "sp_spend", { p_kind: "detourage", p_ref: "cut:" + crypto.randomUUID(), p_secs: 0 }); }
    catch (e) { return json({ error: "Vérification des crédits impossible. Reconnectez-vous." }, 401); }
    if (!sp?.ok) return json({ error: sp?.why === "solde" ? "Crédits insuffisants" : "Connexion requise", why: sp?.why, cost: sp?.cost, balance: sp?.balance }, 402);
    if (!sp.cost && !sp.why) return json({ error: "Le prix du détourage HD n'est pas encore réglé (administrateur : lancez supabase/detourage_hd.sql)." }, 503);
  } else if (!(await userOk(env, tok))) return json({ error: "Connexion expirée : déconnectez-vous puis reconnectez-vous." }, 401);
  const refund = async () => { if (sp.id) { try { await rpc(env, tok, "sp_refund", { p_id: sp.id }); } catch (e) {} } };

  const t0 = Date.now();
  try {
    let r;
    try { r = await env.AI.run(MODEL, { image: img, preserve_alpha: true }); }
    catch (e) { // certains modèles refusent le préfixe « data: » : on réessaie avec le base64 seul
      r = await env.AI.run(MODEL, { image: img.replace(/^data:[^,]*,/, ""), preserve_alpha: true }); }
    const png = await toPng(r);
    if (png.length < 100) throw new Error("image vide");
    return new Response(png, { headers: { "content-type": "image/png", "cache-control": "no-store", "x-sp-cost": String(sp.cost || 0), "x-sp-balance": String(sp.balance ?? ""), "x-sp-ms": String(Date.now() - t0) } });
  } catch (e) {
    await refund();
    return json({ error: "Le détourage HD n'a pas marché" + (CHARGE ? " (crédits rendus)" : "") + ". " + String(e?.message || e).slice(0, 220) }, 502);
  }
}
