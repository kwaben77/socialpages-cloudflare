// 🔗 IMPORT D'UN LIEN (produit, boutique en ligne, site) — GRATUIT, sans clé payante.
// Le téléphone ne peut pas lire les autres sites (le navigateur l'interdit) : ce « facteur » lit la page
// à sa place et renvoie seulement l'utile : nom, prix, photos, description, logo, couleur et WhatsApp du site.
//   GET /api/import                      → {"ok":true,...} (vérification)
//   GET /api/import?url=…                → la fiche du produit / du site
//   GET /api/import?mode=shop&url=…      → plusieurs produits d'une boutique (pour la Vitrine)
//   GET /api/import?mode=img&url=…       → une image du site (pour le détourage et la vidéo)
// Sécurité : compte SocialPages connecté obligatoire, liens http/https publics seulement,
// pages de 3 Mo et images de 8 Mo au plus, 9 s au plus par lecture.
const SB = "https://ynmbzivljnyaovdppsrz.supabase.co";
const SB_KEY = "sb_publishable_N2mmzxODT7V09XFmdP2ZBA_IpX0Z-9j"; // clé publique (déjà présente dans index.html)
const VERSION = "c110";
const UA = "Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

// ---------- sécurité : seulement des adresses publiques
export function urlOk(s) {
  let u; try { u = new URL(String(s || "").trim()); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const h = u.hostname.toLowerCase();
  if (!h || h.startsWith("[") || h === "localhost" || !h.includes(".") || /\.(local|localhost|internal|lan|home|arpa)$/.test(h)) return null;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) { const [a, b] = [+m[1], +m[2]]; if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null; }
  if (/^\d+$/.test(h) || /^0x/i.test(h)) return null;
  return u;
}
async function userOk(env, tok) {
  if (!tok) return false;
  try { const r = await fetch(SB + "/auth/v1/user", { headers: { apikey: env?.SUPABASE_KEY || SB_KEY, authorization: "Bearer " + tok } }); return r.ok; } catch (e) { return false; }
}
// lecture prudente : redirections vérifiées une par une, taille et temps limités
export async function grab(url, { max = 3e6, accept = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", fetcher = fetch } = {}) {
  let u = urlOk(url); if (!u) throw new Error("lien refusé");
  const ac = new AbortController(), kill = setTimeout(() => ac.abort(), 9000);
  try {
    for (let hop = 0; hop < 5; hop++) {
      const r = await fetcher(u.href, { redirect: "manual", signal: ac.signal, headers: { "user-agent": UA, accept, "accept-language": "fr,en;q=0.8" } });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { u = urlOk(new URL(r.headers.get("location"), u).href); if (!u) throw new Error("redirection refusée"); continue; }
      if (!r.ok) throw new Error("le site répond " + r.status);
      const len = +(r.headers.get("content-length") || 0); if (len > max) throw new Error("page trop lourde");
      const reader = r.body?.getReader?.(); let size = 0; const parts = [];
      if (reader) { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > max) { try { reader.cancel(); } catch (e) {} throw new Error("page trop lourde"); } parts.push(value); } }
      else { const b = new Uint8Array(await r.arrayBuffer()); if (b.length > max) throw new Error("page trop lourde"); parts.push(b); size = b.length; }
      const bytes = new Uint8Array(size); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
      return { url: u.href, type: (r.headers.get("content-type") || "").toLowerCase(), bytes };
    }
    throw new Error("trop de redirections");
  } catch (e) { if (e.name === "AbortError") throw new Error("le site est trop lent"); throw e; } finally { clearTimeout(kill); }
}

// ---------- petits outils de lecture
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê", ocirc: "ô", ucirc: "û", icirc: "î", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", ndash: "–", mdash: "—", euro: "€", laquo: "«", raquo: "»", deg: "°", times: "×" };
export const dec = s => String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
const clean = s => dec(String(s ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
const attrs = tag => { const o = {}; tag.replace(/([a-zA-Z_:][-\w:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g, (m, k, v, a, b, c) => { o[k.toLowerCase()] = dec(a ?? b ?? c ?? ""); return m; }); return o; };
const abs = (s, base) => { try { const u = new URL(dec(String(s || "").trim()), base); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch (e) { return ""; } };
const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];
const firstStr = v => { for (const x of arr(v)) { if (typeof x === "string" && x.trim()) return x.trim(); if (x && typeof x === "object") { const y = x.url || x.contentUrl || x["@id"] || x.name; if (typeof y === "string" && y.trim()) return y.trim(); } } return ""; };
const num = v => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null; let t = String(v).replace(/[^\d.,]/g, ""); if (!t) return null; if (/,\d{1,2}$/.test(t) && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", "."); else t = t.replace(/,/g, ""); const n = parseFloat(t); return isFinite(n) ? n : null; };
const CUR = { USD: "$", EUR: "€", CDF: "FC", FC: "FC", GBP: "£", KES: "KSh", RWF: "FRw", UGX: "USh", TZS: "TSh", XAF: "FCFA", XOF: "FCFA", NGN: "₦", ZAR: "R", CAD: "$ CA", CHF: "CHF", MAD: "DH", AED: "AED", CNY: "¥", BIF: "FBu", ZMW: "ZK", BRL: "R$", INR: "₹" };
export function money(n, cur) { if (n == null) return ""; const c = String(cur || "").toUpperCase(), sym = CUR[c] || c || "", r = Math.abs(n - Math.round(n)) < 0.005 ? Math.round(n) : Math.round(n * 100) / 100; const s = (r >= 1000 ? r.toLocaleString("fr-FR").replace(/ | /g, " ") : String(r).replace(".", ",")); return `${s} ${sym}`.trim(); }
const curGuess = html => { const m = html.match(/["']?(?:priceCurrency|currency|currency_code)["']?\s*[:=]\s*["']([A-Z]{3})["']/); return m ? m[1] : ""; };

// ---------- les « fiches cachées » JSON-LD (schema.org)
function ldNodes(html) {
  const out = []; const re = /<script[^>]+type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { let t = m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, ""); let j; try { j = JSON.parse(t); } catch (e) { try { j = JSON.parse(t.replace(/[\u0000-\u001f]+/g, " ")); } catch (e2) { continue; } }
    const walk = x => { if (!x || typeof x !== "object") return; if (Array.isArray(x)) return x.forEach(walk); out.push(x); if (x["@graph"]) walk(x["@graph"]); if (x.mainEntity) walk(x.mainEntity); if (x.itemListElement) walk(arr(x.itemListElement).map(e => e.item || e)); if (x.hasVariant) walk(x.hasVariant); };
    walk(j); }
  return out;
}
const isT = (n, t) => arr(n["@type"]).some(x => String(x).toLowerCase() === t);
function ldOffer(p) { const offs = arr(p.offers).flatMap(o => isT(o, "aggregateoffer") ? [o, ...arr(o.offers)] : [o]); for (const o of offs) { const ps = arr(o.priceSpecification); const price = num(o.price ?? o.lowPrice ?? ps[0]?.price); if (price != null && price > 0) { const old = num(ps.find(s => /strikethrough|listprice|msrp/i.test(String(s.priceType || "")))?.price ?? o.highPrice); return { price, old: old && old > price ? old : null, cur: o.priceCurrency || ps[0]?.priceCurrency || "" }; } } return null; }

// ---------- meta (Open Graph, Twitter, produit), liens, images
function metas(html) { const M = {}; for (const m of html.matchAll(/<meta\b[^>]*>/gi)) { const a = attrs(m[0]), k = (a.property || a.name || a.itemprop || "").toLowerCase(); if (k && a.content != null) (M[k] ||= []).push(a.content); } return M; }
const m1 = (M, ...ks) => { for (const k of ks) if (M[k]?.[0]) return M[k][0]; return ""; };
function icons(html, base) { const L = []; for (const m of html.matchAll(/<link\b[^>]*>/gi)) { const a = attrs(m[0]), rel = (a.rel || "").toLowerCase(); if (/(^|\s)(apple-touch-icon|icon|shortcut icon|mask-icon)(\s|$)/.test(rel) && a.href) { const sz = +(String(a.sizes || "").match(/(\d+)/)?.[1] || (/apple/.test(rel) ? 180 : 32)); L.push({ url: abs(a.href, base), size: sz, svg: /\.svg(\?|$)/i.test(a.href) || /svg/.test(a.type || "") }); } } return L.filter(x => x.url).sort((x, y) => y.size - x.size); }
function imgTags(html, base) { const L = []; for (const m of html.matchAll(/<img\b[^>]*>/gi)) { const a = attrs(m[0]); let src = a["data-src"] || a["data-lazy-src"] || a["data-original"] || a["data-zoom-image"] || a["data-large_image"] || a.src || ""; const ss = a["data-srcset"] || a.srcset; if (ss) { const best = ss.split(",").map(x => x.trim().split(/\s+/)).map(([u, w]) => ({ u, w: parseInt(w) || 0 })).sort((x, y) => y.w - x.w)[0]; if (best?.u) src = best.u; } if (!src || /^data:/.test(src)) continue; const u = abs(src, base); if (!u) continue; const alt = a.alt || "", cls = (a.class || "") + " " + (a.id || ""); L.push({ url: u, w: +a.width || 0, h: +a.height || 0, alt, logo: /logo/i.test(cls + " " + alt + " " + u) }); } return L; }
const junk = u => /\.(svg|gif)(\?|$)|sprite|placeholder|loader|spinner|pixel|tracking|1x1|blank\.|spacer|avatar|icon[-_]|\/icons?\/|flag|payment|visa|mastercard|paypal|badge|rating|star[-_]/i.test(u);
function phoneOf(html) { const m = html.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\/?\?(?:[^"']*&)?phone=|whatsapp:\/\/send\?phone=)\+?(\d{8,15})/i); if (m) return "+" + m[1]; const t = html.match(/href=["']tel:([+\d][\d\s().-]{7,})["']/i); return t ? t[1].replace(/[^\d+]/g, "") : ""; }
function themeCol(M) { const c = m1(M, "theme-color", "msapplication-tilecolor"); return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c.trim()) ? c.trim() : ""; }
export function bullets(desc, html) { const L = []; const li = String(html || "").matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi); for (const m of li) { const t = clean(m[1]).replace(/\s+/g, " "); if (t.length >= 3 && t.length <= 60 && !/http|©|cookie|panier|cart|menu|connexion|login|compte|account/i.test(t)) L.push(t); if (L.length >= 8) break; }
  if (L.length < 3 && desc) String(desc).split(/\n|[•·▪✓✔]|(?<=[.!])\s+/).map(x => x.replace(/^[-*–\s]+/, "").trim()).filter(x => x.length >= 4 && x.length <= 60).forEach(x => L.length < 8 && L.push(x));
  return [...new Set(L.map(x => x.replace(/[.;:]+$/, "")))].slice(0, 6); }

// ---------- les blocs de données cachés des sites modernes (Next.js, Nuxt, React…) : on y cherche ce qui ressemble à un produit
const IMGK = /^(image|images|imageurl|image_url|img|imgurl|thumbnail|thumb|mainimage|primaryimage|picture|photo|photos|media|squarishurl|portraiturl|landscapeurl|src|url|colorwayimages|productimage|productimages|gallery|defaultimage)$/i;
const NAMEK = /^(title|name|productname|product_name|displayname|fulltitle|label|subtitle)$/i;
const PRICEK = /^(price|currentprice|saleprice|fullprice|finalprice|pricevalue|amount|value|sellingprice|offerprice|current|now|discountedprice|employeeprice)$/i;
const OLDK = /^(initialprice|fullprice|listprice|originalprice|regularprice|compareatprice|compare_at_price|wasprice|oldprice|rrp|msrp|before)$/i;
const URLK = /^(url|pdpurl|producturl|product_url|link|href|canonicalurl|slug|path)$/i;
const isImgUrl = v => typeof v === "string" && /^(https?:)?\/\/|^\//.test(v) && (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(v) || /\/(images?|media|static|assets|cdn|t_|w_\d|h_\d)/i.test(v)) && !/\.svg(\?|$)/i.test(v) && !/logo/i.test(v);
function imgsIn(o, base, depth = 0, out = [], inside = false) { if (!o || depth > 6 || out.length >= 10) return out; if (typeof o === "string") { if (isImgUrl(o)) { const u = abs(o.replace(/^\/\//, "https://"), base); if (u && !out.includes(u)) out.push(u); } return out; }
  if (Array.isArray(o)) { for (const x of o.slice(0, 20)) imgsIn(x, base, depth + 1, out, inside); return out; } if (typeof o === "object") for (const [k, v] of Object.entries(o)) { const hit = IMGK.test(k) || /image|img|photo|picture|media|gallery/i.test(k); if (hit || inside || /url/i.test(k)) imgsIn(v, base, depth + 1, out, inside || hit); } return out; }
function priceIn(o, re, depth = 0) { if (!o || typeof o !== "object" || depth > 3) return null; for (const [k, v] of Object.entries(o)) { if (re.test(k)) { if (typeof v === "number" && v > 0) return v; if (typeof v === "string" && /\d/.test(v) && v.length < 24) { const n = num(v); if (n > 0) return n; } if (v && typeof v === "object") { const n = priceIn(v, PRICEK, depth + 1); if (n) return n; } } }
  for (const [k, v] of Object.entries(o)) if (v && typeof v === "object" && !Array.isArray(v) && /price|prices|pricing|offer|offers|cost|merch|product/i.test(k)) { const n = priceIn(v, re, depth + 1); if (n) return n; } return null; }
function curIn(o, depth = 0) { if (!o || typeof o !== "object" || depth > 3) return ""; for (const [k, v] of Object.entries(o)) { if (/^(currency|currencycode|pricecurrency|currency_code)$/i.test(k) && typeof v === "string" && /^[A-Z]{3}$/.test(v)) return v; if (v && typeof v === "object" && !Array.isArray(v)) { const c = curIn(v, depth + 1); if (c) return c; } } return ""; }
export function embeddedProducts(html, base) {
  const blobs = []; for (const m of html.matchAll(/<script\b[^>]*type=["']application\/(?:json|ld\+json)["'][^>]*>([\s\S]*?)<\/script>/gi)) blobs.push(m[1]);
  for (const m of html.matchAll(/<script\b[^>]*>\s*(?:window\.)?(?:__[A-Z_]+__|__NUXT__|__APOLLO_STATE__|INITIAL_STATE|__PRELOADED_STATE__)\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/g)) blobs.push(m[1]);
  const found = [], seen = new Set(); let budget = 60000;
  const walk = (o, depth) => { if (!o || typeof o !== "object" || depth > 14 || --budget < 0 || found.length >= 40) return; if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
    const keys = Object.keys(o); const nk = keys.find(k => NAMEK.test(k) && typeof o[k] === "string" && o[k].trim().length >= 3 && o[k].length <= 140);
    if (nk) { const price = priceIn(o, PRICEK), imgs = imgsIn(o, base); if (price && imgs.length) { let old = priceIn(o, OLDK); if (old && old <= price) old = null; const uk = keys.find(k => URLK.test(k) && typeof o[k] === "string" && /^(https?:\/\/|\/)/.test(o[k])); const name = clean(o[nk]), key = name + "|" + imgs[0];
        if (!seen.has(key)) { seen.add(key); found.push({ name: name.slice(0, 100), price, old, cur: curIn(o), images: imgs, url: uk ? abs(o[uk], base) : "" }); } } }
    for (const k of keys) { const v = o[k]; if (v && typeof v === "object") walk(v, depth + 1); } };
  for (const b of blobs) { let j; try { j = JSON.parse(b.trim().replace(/^<!\[CDATA\[|\]\]>$/g, "")); } catch (e) { continue; } walk(j, 0); }
  return found;
}
// liens vers des pages de produit (page d'accueil, catégorie)
const PRODLINK = /\/(t|p|pd|dp|product|products|produit|produits|item|items|article|shop\/p|prd|gp\/product)\/[^?#]{3,}|-p-\d+|\/\d{5,}\.html|[?&](product_id|productid|pid)=/i;
export function productLinks(html, base) { const out = [], b = new URL(base); for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) { const u = abs(m[1], base); if (!u) continue; let x; try { x = new URL(u); } catch (e) { continue; } if (x.hostname.replace(/^www\./, "") !== b.hostname.replace(/^www\./, "")) continue; if (!PRODLINK.test(x.pathname + x.search)) continue; x.hash = ""; const h = x.href; if (!out.includes(h) && h !== b.href) out.push(h); if (out.length >= 24) break; } return out; }
const homePath = u => { try { const p = new URL(u).pathname.replace(/\/+$/, ""); return p === "" || /^\/[a-z]{2}([-_][a-z]{2})?$/i.test(p) || /^\/(index\.html?|home|accueil|shop|boutique|store)$/i.test(p); } catch (e) { return false; } };

// ---------- la fiche complète
export function parsePage(html, base) {
  const M = metas(html), N = ldNodes(html), prods = N.filter(n => isT(n, "product") || isT(n, "productgroup")), P = prods.find(p => p.offers) || prods[0] || null;
  const org = N.find(n => isT(n, "organization") || isT(n, "store") || isT(n, "localbusiness") || isT(n, "onlinestore")) || null, site = N.find(n => isT(n, "website")) || null;
  const out = { url: base, kind: "product", site: { name: "", logo: "", logos: [], color: themeCol(M), phone: phoneOf(html), lang: (html.match(/<html[^>]*\blang=["']?([a-z]{2})/i)?.[1] || "").toLowerCase() }, product: null, images: [], items: [], how: [] };
  out.site.name = clean(m1(M, "og:site_name", "application-name", "apple-mobile-web-app-title") || org?.name || site?.name || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").split(/\s[|–—-]\s/).pop());
  const L1 = firstStr(org?.logo) || m1(M, "og:logo"), tags = imgTags(html, base), logoTag = tags.find(t => t.logo && !/footer|payment/i.test(t.url));
  out.site.logos = [L1 && abs(L1, base), logoTag?.url, ...icons(html, base).filter(i => i.size >= 96 || i.svg).map(i => i.url)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 4);
  out.site.logo = out.site.logos[0] || "";
  const E = embeddedProducts(html, base), here = E.find(e => e.url && e.url.split("?")[0].replace(/\/$/, "") === base.split("?")[0].replace(/\/$/, ""));
  let name = "", desc = "", price = null, old = null, cur = "", brand = "", imgs = [], signal = false;
  if (P) { signal = true; out.how.push("fiche cachée"); name = clean(P.name); desc = clean(P.description); brand = clean(firstStr(P.brand)); imgs = arr(P.image).map(firstStr).filter(Boolean); const O = ldOffer(P) || arr(P.hasVariant).map(ldOffer).find(Boolean); if (O) ({ price, old, cur } = O); if (!imgs.length) imgs = arr(P.hasVariant).flatMap(v => arr(v.image).map(firstStr)).filter(Boolean); }
  const ogType = m1(M, "og:type").toLowerCase(), ogT = clean(m1(M, "og:title", "twitter:title")), ogD = clean(m1(M, "og:description", "description", "twitter:description")), ogI = [...(M["og:image"] || []), ...(M["og:image:secure_url"] || []), ...(M["twitter:image"] || []), ...(M["image"] || [])];
  if (price == null) { const pa = num(m1(M, "product:price:amount", "og:price:amount", "twitter:data1")); if (pa) { price = pa; cur = m1(M, "product:price:currency", "og:price:currency", "pricecurrency") || cur; signal = true; out.how.push("prix de partage"); } }
  if (price == null) { const ip = html.match(/itemprop=["']price["'][^>]*content=["']([\d.,]+)["']/i) || html.match(/content=["']([\d.,]+)["'][^>]*itemprop=["']price["']/i); if (ip) { price = num(ip[1]); signal = true; out.how.push("prix microdonnées"); } }
  if (!P && here) { signal = true; out.how.push("données de la page"); name = here.name; price = price ?? here.price; old = here.old; cur = cur || here.cur; imgs = here.images; }
  if (!P && !here && E.length && !homePath(base) && (/product/.test(ogType + " " + base) || PRODLINK.test(new URL(base).pathname))) { const e0 = E[0]; signal = true; out.how.push("données de la page"); name = e0.name; price = price ?? e0.price; old = e0.old; cur = cur || e0.cur; imgs = e0.images; }
  if (/product/.test(ogType)) signal = true;
  if (signal && !name && ogT) { name = ogT; out.how.push("titre de partage"); }
  if (!desc) desc = ogD;
  if (old == null) { const o2 = num(m1(M, "product:original_price:amount", "og:original_price:amount")); if (o2 && price && o2 > price) old = o2; }
  if (!cur) cur = curGuess(html);
  const logoSet = new Set(out.site.logos), notLogo = u => !logoSet.has(u) && !/logo|favicon|apple-touch|brand-?mark/i.test(u);
  if (signal) { imgs = [...imgs, ...ogI].map(u => abs(u, base)).filter(Boolean); const big = tags.filter(t => !t.logo && !junk(t.url) && (!(t.w || t.h) || t.w >= 300 || t.h >= 300)).map(t => t.url); if (imgs.length < 6) imgs = [...imgs, ...big]; }
  out.images = imgs.filter((x, i, a) => a.indexOf(x) === i && !junk(x) && notLogo(x)).slice(0, 12);
  if (signal && name) out.product = { name: name.slice(0, 120), price: price != null ? money(price, cur) : "", old: old != null ? money(old, cur) : "", currency: cur, brand, desc: desc.slice(0, 1200), bullets: bullets(desc, P ? "" : html.match(/<(?:div|section)[^>]*(?:description|product-?detail|features)[^>]*>[\s\S]{0,6000}/i)?.[0] || "") };
  // page sans produit (accueil, catégorie, application…) : on propose les produits trouvés dedans
  if (!out.product) { out.kind = homePath(base) ? "home" : "list"; out.items = E.filter(e => e !== here).slice(0, 12).map(e => ({ name: e.name, price: money(e.price, e.cur || cur), old: e.old ? money(e.old, e.cur || cur) : "", image: e.images[0], url: e.url })); }
  out.links = out.product ? [] : productLinks(html, base);
  out.shopify = /cdn\.shopify\.com|Shopify\.theme|shopify-section/i.test(html);
  return out;
}
// Shopify : le fichier .js du produit donne toutes les photos, le prix et l'ancien prix
export function fromShopifyJs(j, base) { const cur = ""; const imgs = arr(j.images).map(u => abs(String(u).replace(/^\/\//, "https://"), base)).filter(Boolean); const v = arr(j.variants)[0] || {};
  const price = (v.price ?? j.price) != null ? (v.price ?? j.price) / 100 : null, old = (v.compare_at_price ?? j.compare_at_price) ? (v.compare_at_price ?? j.compare_at_price) / 100 : null;
  return { name: clean(j.title), desc: clean(j.description).slice(0, 1200), price, old: old && price && old > price ? old : null, images: imgs, bullets: bullets(clean(j.description), j.description), brand: clean(j.vendor), cur }; }
export function shopList(html, base) { const N = ldNodes(html).filter(n => isT(n, "product")); return N.map(p => { const O = ldOffer(p); return { name: clean(p.name).slice(0, 80), price: O ? money(O.price, O.cur) : "", old: O?.old ? money(O.old, O.cur) : "", image: abs(firstStr(p.image), base), url: abs(firstStr(p.url || p.offers?.url), base) }; }).filter(x => x.name && x.image).slice(0, 12); }

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams, url = q.get("url"), mode = q.get("mode") || "page";
  if (!url) return json({ ok: true, version: VERSION });
  const tok = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!(await userOk(env, tok))) return json({ error: "Connectez-vous à SocialPages pour importer un lien." }, 401);
  if (!urlOk(url)) return json({ error: "Ce lien n’est pas accepté (seulement des sites publics en http ou https)." }, 400);
  try {
    if (mode === "img") {
      const g = await grab(url, { max: 8e6, accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8" });
      const t = g.type.split(";")[0]; if (!/^image\//.test(t) && !/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(g.url)) return json({ error: "ce n’est pas une image" }, 415);
      return new Response(g.bytes, { headers: { "content-type": /^image\//.test(t) ? t : "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
    }
    const g = await grab(url), html = new TextDecoder("utf-8").decode(g.bytes), base = g.url;
    if (/^application\/json/.test(g.type)) return json({ error: "ce lien n’est pas une page" }, 415);
    const out = parsePage(html, base);
    const isProdPath = /\/products\/[^/?#]+/.test(new URL(base).pathname);
    if (out.shopify && isProdPath) { try { const u = new URL(base); u.pathname = u.pathname.replace(/\/$/, "") + ".js"; u.search = ""; const s = await grab(u.href, { max: 2e6, accept: "application/json" }); const j = JSON.parse(new TextDecoder().decode(s.bytes)), S = fromShopifyJs(j, base);
        const cur = out.product?.currency || ""; out.product = { name: S.name || out.product?.name || "", price: S.price != null ? money(S.price, cur) : out.product?.price || "", old: S.old != null ? money(S.old, cur) : out.product?.old || "", currency: cur, brand: S.brand, desc: S.desc || out.product?.desc || "", bullets: S.bullets.length ? S.bullets : out.product?.bullets || [] }; out.images = [...S.images, ...out.images].filter((x, i, a) => a.indexOf(x) === i).slice(0, 12); out.how.push("boutique Shopify"); } catch (e) {} }
    if (mode === "shop") {
      let items = [];
      if (out.shopify) { try { const u = new URL(base); const s = await grab(u.origin + "/products.json?limit=12", { max: 3e6, accept: "application/json" }); const j = JSON.parse(new TextDecoder().decode(s.bytes)); const cur = out.product?.currency || curGuess(html);
          items = arr(j.products).map(p => { const v = arr(p.variants)[0] || {}, pr = num(v.price), ol = num(v.compare_at_price); return { name: clean(p.title).slice(0, 80), price: pr != null ? money(pr, cur) : "", old: ol && pr && ol > pr ? money(ol, cur) : "", image: abs(firstStr(arr(p.images).map(i => i.src)), base), url: p.handle ? u.origin + "/products/" + p.handle : "" }; }).filter(x => x.image).slice(0, 12); } catch (e) {} }
      if (!items.length) items = shopList(html, base);
      if (!items.length) items = out.items || [];
      out.items = items;
    }
    // page d'accueil ou catégorie sans données : on ouvre jusqu'à 6 pages de produit trouvées dans ses liens
    if (!out.product && !(out.items || []).length && (out.links || []).length) {
      const R = await Promise.allSettled(out.links.slice(0, 6).map(async l => { const g2 = await grab(l, { max: 3e6 }); const o2 = parsePage(new TextDecoder("utf-8").decode(g2.bytes), g2.url); return o2.product ? { name: o2.product.name.slice(0, 80), price: o2.product.price, old: o2.product.old, image: o2.images[0] || "", url: g2.url } : null; }));
      out.items = R.map(r => r.status === "fulfilled" ? r.value : null).filter(x => x && x.image); if (out.items.length) out.how.push("pages de produit ouvertes");
    }
    delete out.links;
    if (!out.product && !(out.items || []).length) out.warn = out.kind === "home" ? "C’est la page d’accueil du site : aucun produit n’a pu être lu dedans. Ouvrez UN produit sur le site et collez le lien de SA page. (Le logo et la couleur du site sont quand même là.)" : "Aucun produit trouvé sur cette page : ce site bloque peut-être l’import. Collez le lien d’un produit, ou ajoutez vos photos à la main. (Le logo et la couleur du site sont quand même là.)";
    if (!out.product && !(out.items || []).length && !(out.site.logos || []).length) return json({ error: out.warn }, 404);
    return json(out);
  } catch (e) { return json({ error: "Import impossible : " + (e.message || e) + ". Ajoutez vos photos à la main." }, 502); }
}
