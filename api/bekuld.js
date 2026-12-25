// Hírbeküldés (közösségi): a látogató egy linket küld, a moderátor AI előszűri és javaslatot tesz, de a kézi hírlistába
// CSAK Heni pultbeli elfogadása után kerül (2026-10-11: „mindent ellenőriznem kell”).
// Env: CHAT_SO, KV_REST_API_URL, KV_REST_API_TOKEN.
//   POST /api/bekuld {url} -> {allapot: "dontesre_var"|"elutasitva"|"megvan"|"hiba"|"korlat", uzenet}
// Szűrés: tiltólista (pornó, szerencsejáték, átverés), itt helyben; azt, hogy AI-hír-e, tiltott vagy kéretlen-e,
// hiteles-e a forrás, a Mac dönti el a Claude-előfizetésről (Heni 2026-12-25: fizetős Gemini nincs). Korlát: látogatónként 10, összesen 300 beküldés naponta.
// Tárolás: qn:bek:<url-kulcs> (a link, a cím, a döntés és indoka, az időpont), qn:bek:lista (idő szerint),
// qn:bek:var (Heni elfogadta, a Mac még nem vette át). A beküldőről csak a napi IP-lenyomat marad, 24 óráig.
const crypto = require("crypto");
const szuro = require("./_szuro.js");
let INDEX = { hirek: [] };
try { INDEX = require("./_hirek.json"); } catch (e) { INDEX = { hirek: [] }; }

const P = "qn:bek:";
const NAPI_LATOGATO = 10;
const NAPI_OSSZES = 300;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// tiltott tartalmú oldalak a domain alapján (az AI-döntés előtt)
const TILTOTT_DOMAIN = /(porn|xxx|xvideo|xnxx|xhamster|redtube|youporn|onlyfans|fansly|escort|hentai|nsfw|camgirl|chaturbate|stripchat|\bsex|sexy|erotik|erotic|casino|kaszino|kaszinó|gambl|poker|slot|betting|\bbet\d*\.|sportsbook|lotto|lottery|bingo|roulette|blackjack|szerencsejat|tippmix|1xbet|bet365|unibet)/i;
const TILTOTT_TLD = /\.(xxx|sex|porn|adult|casino|bet|poker)$/i;

async function kv(...parancs) {
  const r = await fetch(process.env.KV_REST_API_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(parancs),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

function json(res, kod, adat) {
  res.statusCode = kod;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(adat));
}

async function torzs(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let s = "";
  for await (const d of req) s += d;
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}

function budapestNap() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function normal(u) {
  const x = new URL(u);
  x.hash = "";
  for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_src|igshid|si$|s$|t$)/i.test(k)) x.searchParams.delete(k);
  x.hostname = x.hostname.toLowerCase().replace(/^www\./, "");
  return x.toString().replace(/\/$/, "");
}

function tiltottHely(host) {
  return TILTOTT_DOMAIN.test(host) || TILTOTT_TLD.test(host) || szuro.tiltottDomain(host);
}

function szoveg(html) {
  const m = (re) => { const x = html.match(re); return x ? x[1].replace(/\s+/g, " ").trim() : ""; };
  const meta = (nev) => m(new RegExp(`<meta[^>]+(?:property|name)=["']${nev}["'][^>]+content=["']([^"']*)`, "i")) ||
    m(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${nev}["']`, "i"));
  const p = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((x) => x[1].replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 40).join("\n").slice(0, 3500);
  // SEC-004: minden promptba kerülő mező hosszkorlátos (a támadó oldal tetszőleges hosszú címet adhat)
  return { cim: (meta("og:title") || m(/<title[^>]*>([^<]*)<\/title>/i)).slice(0, 300), leiras: (meta("og:description") || meta("description")).slice(0, 600),
    oldal: meta("og:site_name").slice(0, 100), torzs: p };
}

async function oldalOlvas(u) {
  // X-poszt: a nyilvános fxtwitter végpont adja a szöveget (az x.com bejelentkezést kér)
  // ÚJ (ellenpróba): csak valódi x.com vagy twitter.com cím mehet az X-ágra; a minta nem illeszkedhet az URL közepére
  const xu = new URL(u);
  const xp = /^(www\.|mobile\.)?(x|twitter)\.com$/i.test(xu.hostname) && xu.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/);
  if (xp) {
    const r = await fetch(`https://api.fxtwitter.com/${xp[1]}/status/${xp[2]}`, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    const t = j.tweet || {};
    return { vegso: u, cim: `${(t.author || {}).name || xp[1]} (X)`, leiras: "", oldal: "X", torzs: String(t.text || "").slice(0, 3500) };
  }
  const { valasz: r, vegso } = await szuro.biztonsagosLekeres(u, { ido: 9000, headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  if (!/html/i.test(r.headers.get("content-type") || "")) throw new Error("nem HTML");
  const html = (await r.text()).slice(0, 800000);
  return { vegso, ...szoveg(html) };
}

const UZENET = {
  atnezes: "Köszönjük! Megkaptuk, és kézzel nézzük át.",
  tiltott: "Ezt az oldalt nem tudjuk elfogadni.",
  megvan: "Ezt a linket már beküldték, köszönjük!",
  hiba: "Ez nem tűnik érvényes linknek. Másold be a hír teljes címét (https://…).",
};

module.exports = async (req, res) => {
  // SEC-021: só vagy adattár nélkül nem futunk (különben sózatlan IP-lenyomat készülne, pl. preview környezetben)
  if (!process.env.CHAT_SO || !process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return json(res, 503, { hiba: "nincs beállítva" });
  // SEC-022: csak JSON-törzs (az "egyszerű" text/plain POST preflight nélkül is átmenne idegen oldalról)
  if (req.method === "POST" && !/^application\/json/i.test(req.headers["content-type"] || "")) return json(res, 415, { hiba: "application/json kell" });
  try {
    if (req.method !== "POST") return json(res, 405, { hiba: "Nem támogatott." });
    const { url } = await torzs(req);
    let u;
    try {
      u = normal(String(url || "").trim());
      const h = new URL(u);
      if (!/^https?:$/.test(h.protocol) || !h.hostname.includes(".") || /^(localhost|\d+\.\d+\.\d+\.\d+|\[)/.test(h.hostname) || u.length > 500) throw new Error();
    } catch { return json(res, 200, { allapot: "hiba", uzenet: UZENET.hiba }); }
    const host = new URL(u).hostname;
    if (/(^|\.)quicknews\.hu$/.test(host)) return json(res, 200, { allapot: "hiba", uzenet: "Ez a mi oldalunk :) Egy másik oldalon megjelent AI-hír linkjét küldd be." });

    // napi korlát: látogatónként (IP-lenyomat, 24 óra) és összesen
    const nap = budapestNap();
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "?";
    const lenyomat = crypto.createHash("sha256").update(`${process.env.CHAT_SO || ""}|bek|${nap}|${ip}`).digest("hex").slice(0, 24);
    const sajat = await kv("INCR", P + "ip:" + lenyomat);
    if (sajat === 1) await kv("EXPIRE", P + "ip:" + lenyomat, 86400);
    if (sajat > NAPI_LATOGATO) return json(res, 200, { allapot: "korlat", uzenet: `Mára elérted a ${NAPI_LATOGATO} beküldést, holnap újra küldhetsz. Köszönjük!` });
    const ossz = await kv("INCR", P + "nap:" + nap);
    if (ossz === 1) await kv("EXPIRE", P + "nap:" + nap, 2 * 86400);
    if (ossz > NAPI_OSSZES) return json(res, 200, { allapot: "korlat", uzenet: "Mára betelt a beküldések kerete, holnap újra küldhetsz. Köszönjük!" });

    const kulcs = crypto.createHash("sha256").update(u).digest("hex").slice(0, 16);
    if (await kv("EXISTS", P + kulcs)) return json(res, 200, { allapot: "megvan", uzenet: UZENET.megvan });
    const mar = (INDEX.hirek || []).find((h) => h.eredeti && normal(h.eredeti) === u);
    if (mar) return json(res, 200, { allapot: "megvan", uzenet: "Ez a hír már megjelent nálunk, köszönjük!", link: mar.url });

    const rekord = { id: kulcs, url: u, ido: new Date().toISOString(), cim: "", allapot: "", indok: "" };
    const ment = async () => {
      await kv("SET", P + kulcs, JSON.stringify(rekord), "EX", 90 * 86400);
      await kv("ZADD", P + "lista", Date.now(), kulcs);
      await kv("ZREMRANGEBYSCORE", P + "lista", 0, Date.now() - 90 * 864e5);
    };
    if (tiltottHely(host) || szuro.tiltottSzoveg((() => { try { return decodeURIComponent(new URL(u).pathname); } catch { return new URL(u).pathname; } })().replace(/[/_-]/g, " "))) {
      Object.assign(rekord, { allapot: "elutasitva", ok: "tiltott", indok: "Tiltólistás domain." });
      await ment();
      return json(res, 200, { allapot: "elutasitva", uzenet: UZENET.tiltott });
    }
    let adat;
    try { adat = await oldalOlvas(u); } catch (e) {
      Object.assign(rekord, { allapot: "dontesre_var", ok: "nem_olvashato", indok: `Az oldal nem nyitható meg automatikusan (${String(e.message || e).slice(0, 60)}).` });
      await ment();
      return json(res, 200, { allapot: "dontesre_var", uzenet: UZENET.atnezes });
    }
    const vh = new URL(adat.vegso).hostname.toLowerCase();
    if (tiltottHely(vh)) {
      Object.assign(rekord, { allapot: "elutasitva", ok: "tiltott", indok: "Tiltólistás domainre irányít át." });
      await ment();
      return json(res, 200, { allapot: "elutasitva", uzenet: UZENET.tiltott });
    }
    // az AI-döntést a Mac hozza meg a Claude-előfizetésről (build/bekuldes_atvesz.py --elbiral); a kivonat csak addig marad itt
    Object.assign(rekord, { cim: String(adat.cim || "").slice(0, 140), vegso: String(adat.vegso || "").slice(0, 500), allapot: "dontesre_var", ok: "ai_var",
      indok: "Az AI-ellenőrzés a következő körben készül el.", nyers: { cim: adat.cim, leiras: adat.leiras, oldal: adat.oldal, torzs: adat.torzs } });
    await ment();
    return json(res, 200, { allapot: "dontesre_var", uzenet: UZENET.atnezes });
  } catch (err) {
    return json(res, 500, { allapot: "hiba", uzenet: "Most nem sikerült elküldeni, próbáld újra kicsit később!" });
  }
};
