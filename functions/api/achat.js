// 🛒 Boutique SocialPages : paiement SasPay puis téléchargement automatique du fichier acheté.
// Pour l'instant : seulement les produits de l'administrateur qui ont un fichier dans le stockage privé « boutique ».
// AUCUNE clé secrète n'est dans l'app ni dans le chat : seulement dans Cloudflare.
// Cloudflare → Workers & Pages → votre projet → Paramètres → Variables et secrets → Ajouter (type « Secret ») :
//   SASPAY_API_KEY            = votre clé SasPay (sk_test_… pour essayer, sk_live_… pour les vrais paiements), portée PAYIN ou BOTH
//   SASPAY_WEBHOOK_SECRET     = le « signing secret » affiché UNE SEULE FOIS quand vous créez le webhook dans SasPay
//   SUPABASE_SERVICE_ROLE_KEY = Supabase → Project Settings → API Keys → clé secrète (service_role ou sb_secret_…)
// puis redéployer.
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const SB_PUB = "sb_publishable_N2mmzxODT7V09XFmdP2ZBA_IpX0Z-9j"; // clé publique (déjà dans index.html)
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NODEC = new Set(["XOF", "XAF", "GNF", "CDF", "RWF", "BIF", "UGX", "KMF", "MGA", "DJF", "JPY", "KRW", "VND"]);

const spBase = env => /^sk_test_/.test(env.SASPAY_API_KEY || "") ? "https://sandbox-api.saspay.me/api/v1" : "https://api.saspay.me/api/v1";
const svcH = env => { const k = env.SUPABASE_SERVICE_ROLE_KEY; const h = { apikey: k, "content-type": "application/json" }; if (/^eyJ/.test(k)) h.authorization = "Bearer " + k; return h; };
async function db(env, path, opt = {}) {
  const r = await fetch(SB + "/rest/v1/" + path, { ...opt, headers: { ...svcH(env), ...(opt.prefer ? { prefer: opt.prefer } : {}) } });
  if (!r.ok) throw new Error("base " + r.status + " " + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function sp(env, method, path, body) {
  const r = await fetch(spBase(env) + path, { method, headers: { authorization: "Bearer " + env.SASPAY_API_KEY, "content-type": "application/json", accept: "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || j?.success === false) { const m = j?.error?.message || j?.message || (j?.error && JSON.stringify(j.error)) || ""; const e = new Error("SasPay " + r.status + (m ? " : " + String(m).slice(0, 200) : "")); e.status = r.status; throw e; }
  return j?.data ?? j;
}
async function who(request) {
  const tok = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tok) return null;
  const H = { apikey: SB_PUB, authorization: "Bearer " + tok };
  const u = await fetch(SB + "/auth/v1/user", { headers: H }); if (!u.ok) return null;
  const user = await u.json(); let admin = false;
  try { const r = await fetch(SB + "/rest/v1/rpc/is_admin", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: "{}" }); admin = r.ok && (await r.json()) === true; } catch (e) {}
  return { user, admin };
}
const cfgOf = async env => ((await db(env, "sp_shop_cfg?id=eq.1&select=data"))?.[0]?.data) || { rates: { USD: 1 }, maxdl: 10, days: 365 };
const amountOf = (usd, cur, rate) => { const a = usd * rate; return NODEC.has(cur) ? Math.ceil(a) : Math.ceil(a * 100) / 100; };

// Revérifie la session chez SasPay (jamais l'avis du navigateur) et met la commande à jour
async function refresh(env, o) {
  if (o.status !== "PENDING" || !o.session_id) return o;
  const s = await sp(env, "GET", `/checkout-sessions/${encodeURIComponent(o.session_id)}/status/`);
  const st = String(s?.status || "").toUpperCase(), ts = String(s?.transaction_status || "").toUpperCase();
  let up = null;
  if (st === "PAID" && ts === "SUCCESS") {
    up = { status: "PAID", tx_id: s.transaction_id || null, paid_at: new Date().toISOString() };
    // contrôle du montant quand SasPay le donne
    try { if (s.transaction_id) { const v = await sp(env, "GET", `/payments/${encodeURIComponent(s.transaction_id)}/verify/`); const cur = String(v?.currency || "").toUpperCase(), am = +(v?.amount ?? v?.charged ?? NaN);
      if (String(v?.status || "").toUpperCase() !== "SUCCESS" || (cur && cur !== o.currency) || (isFinite(am) && am + 0.01 < +o.amount)) up = { note: `À vérifier : SasPay indique ${v?.status || "?"} ${isFinite(am) ? am : "?"} ${cur || "?"}` }; } } catch (e) {}
  } else if (/EXPIRED|CANCEL/.test(st)) up = { status: "CANCELLED" };
  if (!up) return o;
  const rows = await db(env, `sp_orders?id=eq.${o.id}&status=eq.PENDING`, { method: "PATCH", body: JSON.stringify(up), prefer: "return=representation" });
  return rows?.[0] || { ...o, ...up };
}
const pub = o => ({ id: o.id, status: o.status, product_id: o.product_id, product_name: o.product_name, currency: o.currency, amount: +o.amount, downloads: o.downloads, paid_at: o.paid_at, note: o.status === "PAID" ? undefined : o.note });

// GET : la boutique est-elle prête ? (ne dit jamais rien des clés elles-mêmes)
export async function onRequestGet({ env }) {
  return json({ ready: !!(env.SASPAY_API_KEY && env.SUPABASE_SERVICE_ROLE_KEY), webhook: !!env.SASPAY_WEBHOOK_SECRET, test: /^sk_test_/.test(env.SASPAY_API_KEY || "") });
}

export async function onRequestPost({ request, env }) {
  if (!env.SASPAY_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Le paiement en ligne n'est pas encore installé (secrets Cloudflare manquants).", code: "nokey" }, 503);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "Demande invalide." }, 400); }
  const W = await who(request).catch(() => null);
  if (!W) return json({ error: "Connectez-vous d'abord.", code: "auth" }, 401);
  const uid = W.user.id;
  try {
    // 1) PAYER : crée (ou reprend) la commande et la page de paiement SasPay
    if (b.action === "payer") {
      const pid = String(b.product_id || ""), cur = String(b.currency || "").toUpperCase();
      if (!UUID.test(pid) || !/^[A-Z]{3}$/.test(cur)) return json({ error: "Demande invalide." }, 400);
      const [p] = await db(env, `products?id=eq.${pid}&select=id,name,price,status`) || [];
      const [f] = await db(env, `sp_shop_files?product_id=eq.${pid}&select=product_id`) || [];
      if (!p || !f) return json({ error: "Ce produit n'est pas en vente automatique." }, 404);
      if (p.status === "Gratuit" || p.status === "Vendu" || !(+p.price > 0)) return json({ error: "Ce produit ne peut pas être payé en ligne." }, 400);
      const C = await cfgOf(env), rate = +C.rates?.[cur];
      if (!(rate > 0)) return json({ error: "Cette monnaie n'est pas acceptée." }, 400);
      // déjà acheté ? → on le dit (pas de double paiement)
      const own = await db(env, `sp_orders?user_id=eq.${uid}&product_id=eq.${pid}&status=eq.PAID&select=id&limit=1`);
      if (own?.length) return json({ already: own[0].id });
      const amount = amountOf(+p.price, cur, rate);
      // même commande en attente depuis moins de 30 min → on reprend la même page (SasPay n'a pas d'anti-double pour les sessions)
      const since = new Date(Date.now() - 30 * 60e3).toISOString();
      const pend = await db(env, `sp_orders?user_id=eq.${uid}&product_id=eq.${pid}&currency=eq.${cur}&status=eq.PENDING&created_at=gt.${since}&checkout_url=not.is.null&select=*&order=created_at.desc&limit=1`);
      if (pend?.[0] && +pend[0].amount === amount) return json({ order: pend[0].id, checkout_url: pend[0].checkout_url });
      const email = W.user.email || "";
      if (!/^\S+@\S+\.\S+$/.test(email)) return json({ error: "Ajoutez une adresse e-mail à votre compte pour payer en ligne.", code: "email" }, 400);
      const [o] = await db(env, "sp_orders", { method: "POST", body: JSON.stringify({ user_id: uid, product_id: pid, product_name: p.name, usd: +p.price, currency: cur, amount }), prefer: "return=representation" });
      const origin = new URL(request.url).origin;
      let s;
      try {
        s = await sp(env, "POST", "/checkout-sessions/", { amount: amount.toFixed(2), currency: cur, description: String(p.name).slice(0, 120), customer_email: email,
          customer_name: String(b.name || W.user.user_metadata?.name || email.split("@")[0]).slice(0, 80), return_url: `${origin}/?achat=${o.id}`, metadata: { order_id: o.id, product_id: pid } });
      } catch (e) { await db(env, `sp_orders?id=eq.${o.id}`, { method: "PATCH", body: JSON.stringify({ status: "FAILED", note: String(e.message).slice(0, 200) }) }); throw e; }
      if (!s?.checkout_url) return json({ error: "SasPay n'a pas donné de page de paiement." }, 502);
      await db(env, `sp_orders?id=eq.${o.id}`, { method: "PATCH", body: JSON.stringify({ session_id: s.id || s.slug, checkout_url: s.checkout_url }) });
      return json({ order: o.id, checkout_url: s.checkout_url });
    }
    // 2) STATUT : où en est ma commande ? (revérifiée chez SasPay)
    if (b.action === "statut" || b.action === "telecharger") {
      const id = String(b.order || ""); if (!UUID.test(id)) return json({ error: "Commande invalide." }, 400);
      let [o] = await db(env, `sp_orders?id=eq.${id}&select=*`) || [];
      if (!o || (o.user_id !== uid && !W.admin)) return json({ error: "Commande introuvable." }, 404);
      try { o = await refresh(env, o); } catch (e) {}
      if (b.action === "statut") return json({ order: pub(o) });
      // 3) TÉLÉCHARGER : lien privé valable 10 minutes, nombre limité
      if (o.status !== "PAID") return json({ error: "Paiement pas encore confirmé.", order: pub(o) }, 402);
      const C = await cfgOf(env), max = +C.maxdl || 10, days = +C.days || 365;
      if (o.user_id === uid && o.downloads >= max) return json({ error: `Limite de ${max} téléchargements atteinte. Écrivez au vendeur.` }, 429);
      if (o.paid_at && Date.now() - Date.parse(o.paid_at) > days * 864e5) return json({ error: "Ce lien d'achat a expiré. Écrivez au vendeur." }, 410);
      const [f] = await db(env, `sp_shop_files?product_id=eq.${o.product_id}&select=path,name`) || [];
      if (!f) return json({ error: "Le fichier n'est plus disponible. Écrivez au vendeur." }, 404);
      const r = await fetch(`${SB}/storage/v1/object/sign/boutique/${f.path.split("/").map(encodeURIComponent).join("/")}`, { method: "POST", headers: svcH(env), body: JSON.stringify({ expiresIn: 600 }) });
      const j = await r.json().catch(() => ({}));
      const su = j.signedURL || j.signedUrl; if (!r.ok || !su) return json({ error: "Lien de téléchargement impossible pour le moment." }, 502);
      if (o.user_id === uid) await db(env, `sp_orders?id=eq.${o.id}&downloads=eq.${o.downloads}`, { method: "PATCH", body: JSON.stringify({ downloads: o.downloads + 1 }) });
      const url = (/^https?:/.test(su) ? su : SB + "/storage/v1" + su) + "&download=" + encodeURIComponent(f.name);
      return json({ url, left: Math.max(0, max - o.downloads - (o.user_id === uid ? 1 : 0)) });
    }
    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    return json({ error: /SasPay 401|SasPay 403/.test(e.message) ? "SasPay refuse la clé : vérifiez le secret SASPAY_API_KEY (portée PAYIN ou BOTH)." : "Paiement indisponible pour le moment (" + String(e.message).slice(0, 160) + ").", code: "err" }, 502);
  }
}
