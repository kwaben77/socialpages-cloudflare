// 💎 Voix pro (OpenAI, payante à l'usage) pour la Vidéo animée.
// La clé OpenAI n'est JAMAIS dans l'app ni dans le chat : seulement dans Cloudflare.
// Réglage à faire une seule fois : Cloudflare → Workers & Pages → votre projet → Paramètres → Variables et secrets
// → Ajouter → Type « Secret » → nom : OPENAI_API_KEY → valeur : votre clé sk-… → Enregistrer, puis redéployer.
// Par défaut, réservé à l'administrateur (c'est votre crédit qui paie). Pour l'ouvrir à tous les comptes connectés :
// ajoutez la variable VOIX_PRO_TOUS = 1.
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const SB_KEY = "sb_publishable_N2mmzxODT7V09XFmdP2ZBA_IpX0Z-9j"; // clé publique (déjà présente dans index.html)
const VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function who(request, env) {
  const tok = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tok) return { ok: false, why: "connectez-vous d'abord" };
  const H = { apikey: env.SUPABASE_KEY || SB_KEY, authorization: "Bearer " + tok };
  try {
    const u = await fetch(SB + "/auth/v1/user", { headers: H });
    if (!u.ok) return { ok: false, why: "connexion expirée : reconnectez-vous" };
    const user = await u.json();
    if (env.VOIX_PRO_TOUS === "1") return { ok: true, user };
    const r = await fetch(SB + "/rest/v1/rpc/is_admin", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: "{}" });
    if (r.ok && (await r.json()) === true) return { ok: true, user };
    const p = await fetch(`${SB}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=is_admin`, { headers: H });
    if (p.ok) { const rows = await p.json(); if (rows?.[0]?.is_admin === true) return { ok: true, user }; }
    return { ok: false, why: "voix pro réservée à l'administrateur" };
  } catch (e) { return { ok: false, why: "vérification impossible" }; }
}

// GET : la voix pro est-elle prête ? (ne dit jamais rien de la clé elle-même)
export async function onRequestGet({ env }) { return json({ ready: !!env.OPENAI_API_KEY, model: env.VOIX_MODELE || "gpt-4o-mini-tts" }); }

export async function onRequestPost({ request, env }) {
  if (!env.OPENAI_API_KEY) return json({ error: "La voix pro n'est pas encore installée : ajoutez le secret OPENAI_API_KEY dans Cloudflare.", code: "nokey" }, 503);
  const W = await who(request, env);
  if (!W.ok) return json({ error: "Voix pro : " + W.why + ".", code: "auth" }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "Demande invalide." }, 400); }
  const text = String(b.text || "").replace(/\s+/g, " ").trim().slice(0, 3000);
  if (!text) return json({ error: "Texte vide." }, 400);
  const voice = VOICES.includes(b.voice) ? b.voice : "coral";
  const instructions = String(b.instructions || "").slice(0, 500);
  let r;
  try {
    r = await fetch("https://api.openai.com/v1/audio/speech", { method: "POST", headers: { authorization: "Bearer " + env.OPENAI_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({ model: env.VOIX_MODELE || "gpt-4o-mini-tts", voice, input: text, instructions: instructions || undefined, response_format: "mp3" }) });
  } catch (e) { return json({ error: "OpenAI injoignable. Réessayez.", code: "net" }, 502); }
  if (!r.ok) {
    let m = ""; try { const j = await r.json(); m = j?.error?.code || j?.error?.message || ""; } catch (e) {}
    if (r.status === 401) return json({ error: "La clé OpenAI est refusée : vérifiez le secret OPENAI_API_KEY dans Cloudflare.", code: "key" }, 502);
    if (r.status === 429 || /quota|billing|insufficient/i.test(m)) return json({ error: /quota|billing|insufficient/i.test(m) ? "Crédit OpenAI épuisé : rechargez votre compte OpenAI (Billing)." : "Trop de demandes en même temps : réessayez dans une minute.", code: "quota" }, 429);
    return json({ error: "OpenAI a refusé la demande (" + r.status + (m ? " : " + String(m).slice(0, 120) : "") + ").", code: "ai" }, 502);
  }
  return new Response(r.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
}
