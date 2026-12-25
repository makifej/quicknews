// Hirdetés-banner kattintásszámláló (Heni 2026-11-16: „mérjük GA4-ben mindenhol, hányan kattintottak”).
// /api/hirdetes?h=<hirdetés>&hely=<web-asztali|web-mobil|app> → számol, majd átirányít a hirdető oldalára.
// Upstash: qn:hird:<h> (összesen), qn:hird:<h>:hely (helyenként), qn:hird:<h>:nap (naponként).
// GA4: a weben a böngésző küldi (gtag, hozzájárulással); az appból ide jön a kattintás, és ha van GA4_API_SECRET,
// Measurement Protocollal megy a GA4-be ugyanazzal az eseménynévvel (hirdetes_kattintas).
const HIRDETESEK = {
  "boo-nyertes-tudatos-ember": "https://ai.budalaszlo.hu/landing/aikonyv/quicknews",
  // Heni 2026-11-23: az Adverr applikációfejlesztés hirdetése a cikkoldalakon, a „Miért számít” doboz helyén
  "adverr-app": "https://adverr.hu/sajat_fejlesztesu_alkalmazasok",  // Heni 2026-11-23: „maradjon csak ez”
  // Heni 2026-11-29: a Scoop Chat két képe a cikkhelyen, az adverr mellett váltakozva
  "scoop-chat-fagyi": "https://quicknews.hu/scoop-chat",
  "scoop-chat-koltozes": "https://quicknews.hu/scoop-chat",
  // Heni 2026-11-30: „mérjük hányan kattintottak a scoop megveszem gombjára” (a landing gombja ezen át megy a Stripe-ra;
  // ha a build/scoop_chat.json vasarlas_url-je változik, itt is cserélni kell)
  "scoop-chat-megveszem": "https://buy.stripe.com/8x24gAgyobw0e8s3Rj5c406",
  // Heni 2026-12-25: a landing „Letöltés a Microsoft Store-ból” gombja (build/scoop_chat.json store_url)
  "scoop-chat-store": "https://apps.microsoft.com/detail/9MZ9W2Z57ML6",
  // Heni 2026-12-01: sikeres vásárlás (a fizetés utáni ?megvasarolva=1 oldal jelzi, keepalive fetch), nem vezet sehova
  "scoop-chat-vasarlas": "https://quicknews.hu/scoop-chat",
};
const HELYEK = ["web-asztali", "web-mobil", "app", "web-cikk", "web-fooldal", "web-rovat", "landing-fent", "landing-lent", "landing-en-fent", "landing-en-lent", "landing-koszi", "landing-en-koszi", "landing-hu", "landing-en"];
const GA_ID = "G-MXSE5QFHHY";
// Heni 2026-11-29: „mérjük eseményként hányan kattintanak a scoop hirdetésre, mindenhol”. Minden hirdetéskattintás
// (web cikkhely, web főoldal, app) ezen a végponton megy át, ezért innen megy az Umamiba egy esemény, hozzájárulástól
// és platformtól függetlenül.
const UMAMI_URL = "https://umami-analytics-eight-gules.vercel.app/api/send";
const UMAMI_WEBSITE = "c7372e5a-c3dd-4c0c-8ad9-58d780ef55ff";
const UMAMI_NEV = { "scoop-chat-fagyi": "Scoop Chat hirdetés", "scoop-chat-koltozes": "Scoop Chat hirdetés" };

async function umamiEsemeny(req, h, hely) {
  const nev = UMAMI_NEV[h];
  if (!nev) return;
  const ua = req.headers["user-agent"] || "";
  if (/bot|crawl|spider|preview|facebookexternalhit|slurp/i.test(ua)) return;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 2500);
  try {
    await fetch(UMAMI_URL, {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "User-Agent": ua || "Mozilla/5.0 (QuicknewsApp)" },
      body: JSON.stringify({ type: "event", payload: {
        website: UMAMI_WEBSITE, hostname: "quicknews.hu", language: "hu-HU", screen: "",
        url: "/api/hirdetes?h=" + h, referrer: req.headers.referer || "", title: "Hirdetés",
        name: nev, data: { kep: h.replace("scoop-chat-", ""), hely, platform: hely === "app" ? "app" : "web" } } }),
    });
  } catch (e) { /* a mérés elakadása ne akadályozza az átirányítást */ } finally { clearTimeout(t); }
}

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

function budapestNap() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

module.exports = async (req, res) => {
  const u = new URL(req.url, "https://quicknews.hu");
  const h = u.searchParams.get("h") || "";
  let cel = HIRDETESEK[h];
  // Heni 2026-12-01: az angol landing Megveszem gombja USD-s ($2.99) Stripe-linkre visz, a magyar marad a 990 Ft-os
  if (h === "scoop-chat-megveszem" && /^landing-en-/.test(u.searchParams.get("hely") || "")) cel = "https://buy.stripe.com/eVqaEY95W7fKfcw73v5c408";
  if (!cel) { res.statusCode = 404; res.end("nincs ilyen hirdetés"); return; }
  const hely = HELYEK.includes(u.searchParams.get("hely")) ? u.searchParams.get("hely") : "ismeretlen";
  // Heni 2026-12-07: a sikeres Scoop Chat-vásárlást csak a Stripe fizetési értesítése számolja (scoop-chat-license
  // webhookja, titokkal, Stripe-azonosítónként egyszer, tesztcímek nélkül). A köszönőoldal megnyitása már nem számít.
  if (h === "scoop-chat-vasarlas") {
    const titok = process.env.SCOOP_SZAMLALO_TITOK || "";
    const sid = u.searchParams.get("s") || "";
    if (req.method !== "POST" || !titok || req.headers["x-szamlalo-titok"] !== titok || !/^cs_[A-Za-z0-9_]{8,}$/.test(sid)
      || !["landing-hu", "landing-en"].includes(hely)) { res.statusCode = 302; res.setHeader("Location", cel); res.end(); return; }
    let uj = false;
    try {
      uj = (await kv("SET", `qn:hird:${h}:stripe:${sid}`, "1", "NX")) === "OK";
      if (uj) {
        await kv("INCR", `qn:hird:${h}`);
        await kv("HINCRBY", `qn:hird:${h}:hely`, hely, 1);
        await kv("HINCRBY", `qn:hird:${h}:nap`, budapestNap(), 1);
      }
    } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ ok: false })); return; }
    if (uj && process.env.GA4_API_SECRET) {
      const en = hely === "landing-en";
      await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${GA_ID}&api_secret=${process.env.GA4_API_SECRET}`, {
        method: "POST", body: JSON.stringify({ client_id: `web.${Date.now()}.${Math.floor(Math.random() * 1e9)}`,
          events: [{ name: "scoop_chat_purchase", params: { lang: en ? "en" : "hu", value: en ? 2.99 : 990, currency: en ? "USD" : "HUF", engagement_time_msec: 1 } }] }) }).catch(() => {});
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true, uj }));
    return;
  }
  if (req.method === "GET") {
    try {
      await kv("INCR", `qn:hird:${h}`);
      await kv("HINCRBY", `qn:hird:${h}:hely`, hely, 1);
      await kv("HINCRBY", `qn:hird:${h}:nap`, budapestNap(), 1);
    } catch (e) { /* a számláló elakadása ne akadályozza az átirányítást */ }
    await umamiEsemeny(req, h, hely);
    // Heni 2026-12-01: GA4-esemény a Scoop Chat vásárlás gombjára (mindkét nyelv) és a sikeres vásárlásra. Szerveroldalon,
    // Measurement Protocollal, az átirányítás előtt: így a sütihozzájárulás nélküli (pl. angol) látogatók kattintása is beér.
    const ga4 = (nev, param) => process.env.GA4_API_SECRET && fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${GA_ID}&api_secret=${process.env.GA4_API_SECRET}`, {
      method: "POST", body: JSON.stringify({ client_id: `web.${Date.now()}.${Math.floor(Math.random() * 1e9)}`,
        events: [{ name: nev, params: { ...param, engagement_time_msec: 1 } }] }) }).catch(() => {});
    const botE = /bot|crawl|spider|preview|facebookexternalhit|slurp/i.test(req.headers["user-agent"] || "");
    if (!botE && h === "scoop-chat-megveszem") {
      const en = /^landing-en-/.test(hely);
      await ga4("scoop_chat_buy_click", { lang: en ? "en" : "hu", position: /lent$/.test(hely) ? "lent" : "fent",
        price: en ? "2.99 USD" : "990 HUF", value: en ? 2.99 : 990, currency: en ? "USD" : "HUF" });
    }
    if (!botE && h === "scoop-chat-store") {
      await ga4("scoop_chat_store_click", { lang: /^landing-en-/.test(hely) ? "en" : "hu", position: hely.replace(/^landing-(en-)?/, "") });
    }
    if (hely === "app" && process.env.GA4_API_SECRET) {
      try {
        await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${GA_ID}&api_secret=${process.env.GA4_API_SECRET}`, {
          method: "POST",
          body: JSON.stringify({ client_id: `app.${Date.now()}.${Math.floor(Math.random() * 1e9)}`,
            events: [{ name: "hirdetes_kattintas", params: { hirdetes: h, hely } }] }),
        });
      } catch (e) { /* GA-hiba ne akadályozza az átirányítást */ }
    }
  }
  res.statusCode = 302;
  res.setHeader("Location", cel);
  res.setHeader("Cache-Control", "no-store");
  res.end();
};
