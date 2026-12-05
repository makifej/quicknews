// Biztonsági regressziós tesztek az api/ végpontokhoz (2026-10-11-es átvilágítás, build/SECURITY_AUDIT.md).
// Futtatás: node --test tests/
// Külső hívás nincs: a KV memóriában fut, a Gemini és a weboldal-lekérés el van fogva.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const API = path.join(__dirname, "..", "api");

// ---- memóriabeli Upstash és elfogott külső hívások ----
let tar, lejar, kulso;
function ujKv() { tar = new Map(); lejar = new Map(); kulso = []; }
function kvParancs(c) {
  const [p, k, ...a] = c.map((x) => (typeof x === "number" ? String(x) : x));
  const P = p.toUpperCase();
  const h = () => { if (!tar.has(k)) tar.set(k, new Map()); return tar.get(k); };
  switch (P) {
    case "GET": return tar.has(k) ? tar.get(k) : null;
    case "SET": {
      if (a.includes("NX") && tar.has(k)) return null;
      tar.set(k, a[0]); return "OK";
    }
    case "DEL": return tar.delete(k) ? 1 : 0;
    case "EXISTS": return tar.has(k) ? 1 : 0;
    case "INCR": { const v = Number(tar.get(k) || 0) + 1; tar.set(k, String(v)); return v; }
    case "EXPIRE": lejar.set(k, Number(a[0])); return 1;
    case "HGET": return (tar.get(k) || new Map()).get(a[0]) ?? null;
    case "HMGET": return a.map((f) => (tar.get(k) || new Map()).get(f) ?? null);
    case "HSET": { const m = h(); for (let i = 0; i < a.length; i += 2) m.set(a[i], a[i + 1]); return 1; }
    case "HSETNX": { const m = h(); if (m.has(a[0])) return 0; m.set(a[0], a[1]); return 1; }
    case "HDEL": return (tar.get(k) || new Map()).delete(a[0]) ? 1 : 0;
    case "HEXISTS": return (tar.get(k) || new Map()).has(a[0]) ? 1 : 0;
    case "HLEN": return (tar.get(k) || new Map()).size;
    case "HGETALL": { const m = tar.get(k) || new Map(); return [...m.entries()].flat(); }
    case "HINCRBYFLOAT": { const m = h(); const v = Number(m.get(a[0]) || 0) + Number(a[1]); m.set(a[0], String(v)); return String(v); }
    case "HINCRBY": { const m = h(); const v = Number(m.get(a[0]) || 0) + Number(a[1]); m.set(a[0], String(v)); return v; }
    case "SADD": { if (!tar.has(k)) tar.set(k, new Set()); const s = tar.get(k); const u = !s.has(a[0]); s.add(a[0]); return u ? 1 : 0; }
    case "SREM": { const s = tar.get(k); return s && s.delete(a[0]) ? 1 : 0; }
    case "ZADD": case "ZREMRANGEBYSCORE": case "ZINCRBY": case "ZREM": return 1;
    case "ZREVRANGE": return [];
    case "LPUSH": { if (!tar.has(k)) tar.set(k, []); tar.get(k).unshift(...a); return tar.get(k).length; }
    case "LTRIM": return "OK";
    default: throw new Error("ismeretlen KV-parancs a tesztben: " + P);
  }
}
const vartGemini = { valasz: null };
global.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url === "https://kv.teszt") return { json: async () => ({ result: kvParancs(JSON.parse(opt.body)) }) };
  kulso.push({ url, opt });
  if (url.includes("generativelanguage.googleapis.com")) {
    if (vartGemini.fv) return vartGemini.fv(url);
    if (vartGemini.valasz instanceof Error) throw vartGemini.valasz;
    return { ok: true, status: 200, json: async () => vartGemini.valasz || {} };
  }
  if (vartGemini.oldal && url.startsWith(vartGemini.oldal.url)) return vartGemini.oldal.valasz(url);
  throw new Error("nem engedett külső hívás a tesztben: " + url);
};
process.env.KV_REST_API_URL = "https://kv.teszt";
process.env.KV_REST_API_TOKEN = "teszt";
process.env.CHAT_SO = "so";
process.env.GEMINI_API_KEY = "teszt";

function keres(modul, { method = "POST", url = "/", body, headers = {} } = {}) {
  const h = require(path.join(API, modul));
  const req = { method, url, headers: { "x-forwarded-for": "198.51.100.7", ...(method === "POST" ? { "content-type": "application/json" } : {}), ...headers }, body: body === undefined ? {} : body };
  return new Promise((ok) => {
    const fej = {};
    const res = { statusCode: 200, setHeader: (k, v) => { fej[k.toLowerCase()] = v; }, getHeader: (k) => fej[k.toLowerCase()],
      end: (b) => { let adat = null; try { adat = b ? JSON.parse(b) : null; } catch { adat = { html: String(b) }; } ok({ kod: res.statusCode, fej, adat }); } };
    h(req, res);
  });
}

// ---- SEC-003: admin belépés korlátja; SEC-012: titok nélkül nincs érvényes süti ----
test("SEC-003: 10 hibás próba után a helyes jelszó sem enged be ugyanarról az IP-ről", async () => {
  ujKv(); process.env.ADMIN_JELSZO = "helyes-jelszo-123"; process.env.ADMIN_TITOK = "x".repeat(32);
  for (let i = 0; i < 10; i++) {
    const r = await keres("admin.js", { url: "/api/admin?mi=belep", body: { jelszo: "rossz" + i } });
    assert.strictEqual(r.kod, 401);
  }
  const r = await keres("admin.js", { url: "/api/admin?mi=belep", body: { jelszo: "helyes-jelszo-123" } });
  assert.strictEqual(r.kod, 429);
  const masik = await keres("admin.js", { url: "/api/admin?mi=belep", body: { jelszo: "helyes-jelszo-123" }, headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.strictEqual(masik.kod, 200, "más IP-ről a helyes jelszó működik");
  assert.match(masik.fej["set-cookie"], /HttpOnly; Secure; SameSite=Strict/);
});

test("SEC-003: párhuzamos próbákkal sem értékelhető ki 10-nél több jelszó, és a tulajdonos nem zárható ki", async () => {
  ujKv(); process.env.ADMIN_JELSZO = "helyes-jelszo-123"; process.env.ADMIN_TITOK = "x".repeat(32);
  const ki = await Promise.all(Array.from({ length: 60 }, (_, i) => keres("admin.js", { url: "/api/admin?mi=belep", body: { jelszo: "rossz" + i } })));
  assert.strictEqual(ki.filter((r) => r.kod === 401).length, 10);
  assert.strictEqual(ki.filter((r) => r.kod === 429).length, 50);
  const tulaj = await keres("admin.js", { url: "/api/admin?mi=belep", body: { jelszo: "helyes-jelszo-123" }, headers: { "x-forwarded-for": "203.0.113.50" } });
  assert.strictEqual(tulaj.kod, 200, "más hálózatról a tulajdonos be tud lépni");
});

test("ÚJ: az X-ág csak valódi x.com címre fut, az URL közepére írt minta nem kerüli meg a moderálást", async () => {
  ujKv();
  const szuro = require(path.join(API, "_szuro.js"));
  const eredeti = szuro.biztonsagosLekeres; const lekert = [];
  szuro.biztonsagosLekeres = async (u) => { lekert.push(u); throw new Error("teszt"); };
  await keres("bekuld.js", { body: { url: "https://adathalasz.example/promo/x.com/OpenAI/status/1234567890" } });
  szuro.biztonsagosLekeres = eredeti;
  assert.ok(!kulso.some((k) => k.url.includes("fxtwitter")), "nem a tweetet nézi meg helyette");
  assert.strictEqual(lekert.length, 1, "a beküldött oldalt magát kell megnyitni");
});

test("SEC-012: hiányzó ADMIN_TITOK mellett az üres kulccsal aláírt süti nem érvényes", async () => {
  ujKv(); const regi = process.env.ADMIN_TITOK; delete process.env.ADMIN_TITOK;
  const lejar = Date.now() + 864e5;
  const ures = crypto.createHmac("sha256", "").update(String(lejar)).digest("hex");
  const r = await keres("admin.js", { method: "GET", url: "/api/admin?mi=hirdetok", headers: { cookie: `qn_admin=${lejar}.${ures}` } });
  assert.strictEqual(r.kod, 401);
  process.env.ADMIN_TITOK = regi;
});

// ---- SEC-006: SSRF-szűrő ----
test("SEC-006: belső és fenntartott címek felismerése", () => {
  const { belsoCim } = require(path.join(API, "_szuro.js"));
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1",
    "0:0:0:0:0:0:0:1", "0::1", "::7f00:1", "::127.0.0.1", "0:0:0:0:0:ffff:127.0.0.1", "fec0::1", "2002:7f00:1::1", "100::1", "nem-ip"])
    assert.ok(belsoCim(ip), ip + " belső");
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert.ok(!belsoCim(ip), ip + " nyilvános");
});

test("SEC-006: localhost, IP-literál, más port és belső címre mutató átirányítás tiltva", async () => {
  const { biztonsagosLekeres, nyilvanosHost } = require(path.join(API, "_szuro.js"));
  assert.strictEqual(await nyilvanosHost("localhost"), false);
  assert.strictEqual(await nyilvanosHost("2130706433"), false);
  assert.strictEqual(await nyilvanosHost("0x7f000001"), false);
  await assert.rejects(biztonsagosLekeres("http://127.0.0.1/"), /nem nyilvános/);
  await assert.rejects(biztonsagosLekeres("http://localhost/"), /nem nyilvános/);
  await assert.rejects(biztonsagosLekeres("https://pelda.hu:8080/"), /nem engedett/);
  await assert.rejects(biztonsagosLekeres("https://felhasznalo:jelszo@pelda.hu/"), /nem engedett/);
});

// ---- SEC-004: hosszkorlát a promptban; CQ-003: AI-hiba esetén Heni dönt ----
test("SEC-004 + CQ-003: óriási cím nem kerül a promptba, és Gemini-hiba esetén nincs csendes elutasítás", async () => {
  ujKv();
  const szuro = require(path.join(API, "_szuro.js"));
  const eredeti = szuro.biztonsagosLekeres;
  szuro.biztonsagosLekeres = async (u) => ({ vegso: u, valasz: { ok: true, headers: { get: () => "text/html" },
    text: async () => `<html><head><title>${"A".repeat(500000)}</title><meta name="description" content="${"B".repeat(100000)}"></head><body><p>${"mesterséges intelligencia hír ".repeat(50)}</p></body></html>` } });
  vartGemini.valasz = { error: { message: "kvóta" } };
  const r = await keres("bekuld.js", { body: { url: "https://pelda-ai-hir.hu/cikk" } });
  szuro.biztonsagosLekeres = eredeti;
  const g = kulso.filter((k) => k.url.includes("generativelanguage"));
  assert.strictEqual(g.length, 1);
  assert.ok(g[0].opt.body.length < 12000, "a prompt mérete korlátos: " + g[0].opt.body.length);
  assert.strictEqual(r.adat.allapot, "dontesre_var");
  const rek = [...tar.entries()].find(([k]) => /^qn:bek:[a-f0-9]{16}$/.test(k));
  assert.strictEqual(JSON.parse(rek[1]).ok, "ai_hiba");
  vartGemini.valasz = null;
});

// ---- SEC-007: a hirdetői űrlap a korlát után nem kér le weboldalt ----
test("SEC-007: a korláton túl a weboldal ellenőrzése (DNS, lekérés) már nem fut le", async () => {
  ujKv();
  const szuro = require(path.join(API, "_szuro.js"));
  const eredeti = szuro.weboldal; let hivas = 0;
  szuro.weboldal = async () => { hivas++; return { ok: false, uzenet: "nincs" }; };
  for (let i = 0; i < 20; i++) await keres("hirdetes.js", { body: { nev: "Teszt Elek", telefon: "+36 30 123 4567", weboldal: "pelda" + i + ".hu" } });
  szuro.weboldal = eredeti;
  assert.strictEqual(hivas, 15, "látogatónként legfeljebb 15 drága ellenőrzés naponta");
});

// ---- SEC-008: a chatbot globális kerete egy IP-ről nem meríthető ki ----
test("SEC-008: egyetlen IP legfeljebb a saját 10 kérdésével terheli a napi globális keretet", async () => {
  ujKv(); vartGemini.valasz = new Error("nincs hálózat a tesztben");
  for (let i = 0; i < 30; i++) await keres("kerdez.js", { body: { kerdes: "Mi újság az AI-ban? " + i } });
  const nap = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  assert.strictEqual(Number(tar.get("qn:chat:nap:" + nap)), 10);
  vartGemini.valasz = null;
});

// ---- SEC-010: párhuzamos szavazás ----
test("SEC-010: ugyanarról az IP-ről párhuzamosan küldött szavazatok legfeljebb 1-gyel növelik a pontot", async () => {
  ujKv();
  // SEC-023 óta csak létező hírre lehet szavazni: az index első híre, ha van index
  let id = "abcdef123456";
  try { id = require("../api/_hirek.json").hirek[0].id; } catch {}
  const lat = (i) => crypto.createHash("sha256").update("lat" + i).digest("hex").slice(0, 24);
  const ki = await Promise.all(Array.from({ length: 8 }, (_, i) => keres("szavaz.js", { body: { id, l: lat(i), ertek: 1 } })));
  assert.ok(ki.some((r) => r.kod === 200), "legalább egy szavazat átmegy");
  assert.ok(Number(tar.get("qn:sz:pont").get(id)) <= 1, "a pont nem fújható fel");
  // rendes működés: a szavazat visszavonható, utána újra lehet szavazni
  const nyero = ki.findIndex((r) => r.kod === 200);
  const vissza = await keres("szavaz.js", { body: { id, l: lat(nyero), ertek: 0 } });
  assert.strictEqual(vissza.adat.pont, 0);
});

// ---- SEC-001: a kliens escape-segédei ----
test("SEC-001: a feed.json mezői escape-elve, a kép és a slug csak biztonságos formában", () => {
  // a három segédfüggvény sorát keressük ki (az app.js elejére később más kód is került)
  const js = fs.readFileSync(path.join(__dirname, "..", "site", "assets", "app.js"), "utf8").split("\n")
    .filter((s) => /^function qn(Esc|Slug|Kep)\(/.test(s)).join("\n");
  const { qnEsc, qnSlug, qnKep } = new Function(js + "\nreturn { qnEsc, qnSlug, qnKep };")();
  assert.strictEqual(qnEsc('<img src=x onerror="a">\''), "&lt;img src=x onerror=&quot;a&quot;&gt;&#39;");
  assert.strictEqual(qnKep('x" onerror="alert(1)'), "");
  assert.strictEqual(qnKep("javascript:alert(1)"), "");
  assert.strictEqual(qnKep("/assets/kep/abc.webp"), "/assets/kep/abc.webp");
  assert.strictEqual(qnKep("https://kep.pelda.hu/a.jpg"), "https://kep.pelda.hu/a.jpg");
  assert.ok(!qnSlug('x" onclick="a'));
  assert.ok(qnSlug("dania-humanoid-robotokat-tesztel"));
});

// ---- SEC-015: külön gépkulcs, külön hírlevél-kulcs, közös süti-ellenőrzés ----
test("SEC-015: a gépkulcs a GEP_KULCS, a süti kulcsa (ADMIN_TITOK) gépkulcsként nem fogadható el", async () => {
  ujKv(); process.env.ADMIN_TITOK = "a".repeat(40); process.env.GEP_KULCS = "g".repeat(40); delete process.env.GEP_REGI_IS;
  const jo = await keres("admin.js", { method: "GET", url: "/api/admin?mi=kitenni", headers: { "x-gep-kulcs": "g".repeat(40) } });
  assert.strictEqual(jo.kod, 200);
  const regi = await keres("admin.js", { method: "GET", url: "/api/admin?mi=kitenni", headers: { "x-gep-kulcs": "a".repeat(40) } });
  assert.strictEqual(regi.kod, 401, "az ADMIN_TITOK nem lehet gépkulcs");
  process.env.GEP_REGI_IS = "1";
  const atmenet = await keres("admin.js", { method: "GET", url: "/api/admin?mi=kitenni", headers: { "x-gep-kulcs": "a".repeat(40) } });
  assert.strictEqual(atmenet.kod, 200, "átmenetileg a régi is mehet");
  delete process.env.GEP_REGI_IS;
});

test("SEC-015: a hírlevél leiratkozó tokenje a HIRLEVEL_TITOK-kal készül, a régi kulccsal csak átmenetileg érvényes", async () => {
  ujKv(); process.env.ADMIN_TITOK = "a".repeat(40); process.env.HIRLEVEL_TITOK = "h".repeat(40); process.env.HIRLEVEL_REGI_IS = "0";
  const cim = "olvaso@quicknews.hu";
  const tok = (k) => crypto.createHmac("sha256", k).update("leiratkozas|" + cim).digest("hex").slice(0, 32);
  tar.set("qn:hirlevel", new Map([[cim, "{}"]]));
  const regi = await keres("hirlevel.js", { method: "GET", url: `/api/hirlevel?e=${encodeURIComponent(cim)}&t=${tok("a".repeat(40))}` });
  assert.strictEqual(regi.kod, 400, "a régi kulccsal készült token átmenet nélkül nem érvényes");
  assert.ok(tar.get("qn:hirlevel").has(cim));
  const uj = await keres("hirlevel.js", { method: "GET", url: `/api/hirlevel?e=${encodeURIComponent(cim)}&t=${tok("h".repeat(40))}` });
  assert.strictEqual(uj.kod, 200);
  assert.ok(!tar.get("qn:hirlevel").has(cim), "az új kulccsal leiratkozik");
});

test("SEC-015: a chat felismeri az új formátumú admin-sütit (közös _suti.js)", async () => {
  ujKv(); process.env.ADMIN_TITOK = "a".repeat(40);
  const suti = require(path.join(API, "_suti.js"));
  const lejar = Date.now() + 86400e3, gen = "0";
  const kvFn = async (...c) => kvParancs(c);
  const req = { headers: { cookie: `qn_admin=${lejar}.${gen}.${suti.alair(lejar, gen)}` } };
  assert.strictEqual(await suti.belepve(req, kvFn), true);
  const regiForma = { headers: { cookie: `qn_admin=${lejar}.${crypto.createHmac("sha256", "a".repeat(40)).update(String(lejar)).digest("hex")}` } };
  assert.strictEqual(await suti.belepve(regiForma, kvFn), false, "a régi formátum már nem érvényes");
});

// ---- Audit 2026-11-03 (Gittus): a csevegő szabad kérdésre ne adjon 502-t ----
function chatGemini({ beagyazas = true, modell }) {
  const vektor = (() => { try { return require("../api/_hirek.json").hirek[0].v; } catch { return Array(768).fill(0.1); } })();
  return (url) => {
    if (url.includes("embedContent")) {
      if (!beagyazas) throw new Error("beágyazás nem elérhető");
      return { ok: true, status: 200, json: async () => ({ embedding: { values: vektor } }) };
    }
    return modell(url);
  };
}

test("CHAT: ha a modell kétszer is hibát ad, 200-as tartalék válasz jön hírekkel, nem 502", async () => {
  ujKv();
  vartGemini.fv = chatGemini({ modell: () => ({ ok: false, status: 503, json: async () => ({ error: { message: "túlterhelt" } }) }) });
  const r = await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  vartGemini.fv = null;
  assert.strictEqual(r.kod, 200);
  assert.strictEqual(r.adat.tartalek, true);
  assert.ok(r.adat.forrasok.length >= 1 && r.adat.forrasok[0].url && r.adat.forrasok[0].datum, "a tartalékban dátumozott, linkelt hírek vannak");
  assert.strictEqual(kulso.filter((k) => k.url.includes("generateContent")).length, 2, "egyszer újrapróbálja");
  assert.ok((tar.get("qn:chat:hibak") || []).length >= 2, "a hiba naplózva");
});

test("CHAT: levágott, nem értelmezhető JSON után az újrapróbálás érvényes választ ad", async () => {
  ujKv(); let n = 0;
  const jo = { candidates: [{ content: { parts: [{ text: JSON.stringify({ temaban: true, bevezeto: "A héten 1 hír jelent meg.", pontok: [{ szoveg: "Új modell jelent meg.", forras: [1], reszek: [] }] }) }] } }] };
  vartGemini.fv = chatGemini({ modell: () => (++n === 1
    ? { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"temaban": true, "bevezeto": "A hé' }] } }] }) }
    : { ok: true, status: 200, json: async () => jo }) });
  const r = await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  vartGemini.fv = null;
  assert.strictEqual(r.kod, 200);
  assert.ok(!r.adat.tartalek);
  assert.strictEqual(r.adat.bevezeto, "A héten 1 hír jelent meg.");
});

test("CHAT: ha a beágyazás nem elérhető, a kérdés kulcsszavas rangsorral akkor is választ kap", async () => {
  ujKv();
  const jo = { candidates: [{ content: { parts: [{ text: JSON.stringify({ temaban: true, bevezeto: "Van ilyen hír.", pontok: [] }) }] } }] };
  vartGemini.fv = chatGemini({ beagyazas: false, modell: () => ({ ok: true, status: 200, json: async () => jo }) });
  const r = await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  vartGemini.fv = null;
  assert.strictEqual(r.kod, 200);
  assert.strictEqual(r.adat.bevezeto, "Van ilyen hír.");
});

// ---- 2026-12-05 költségaudit: a nyilvános végpontok Gemini-hívásai a közös védelmen (api/_ai_vedelem.js) mennek ----
const joValasz = (szoveg) => ({ ok: true, status: 200, json: async () => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify({ temaban: true, bevezeto: szoveg, pontok: [{ szoveg: "Új modell jelent meg.", forras: [1], reszek: [] }] }) }] } }],
  usageMetadata: { promptTokenCount: 10000, candidatesTokenCount: 400 } }) });
const generalas = () => kulso.filter((k) => k.url.includes("generateContent")).length;

test("AI-VÉDELEM: 402-re nincs újrapróba, a zár nyit, és a következő kérdés már nem hívja a Geminit", async () => {
  ujKv();
  vartGemini.fv = chatGemini({ modell: () => ({ ok: false, status: 402, json: async () => ({ error: { message: "prepay depleted" } }) }) });
  const r1 = await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  assert.strictEqual(r1.adat.tartalek, true, "a látogató tartalék hírlistát kap");
  assert.strictEqual(generalas(), 1, "402 után nincs második kör");
  assert.strictEqual(tar.get("qn:ai:zar"), "fizetes");
  assert.ok((tar.get("qn:ai:riasztas") || []).some((x) => JSON.parse(x).tipus === "zar"));
  const r2 = await keres("kerdez.js", { body: { kerdes: "Milyen új videógeneráló modell jelent meg a héten?" }, headers: { "x-forwarded-for": "203.0.113.20" } });
  assert.strictEqual(r2.kod, 200);
  assert.strictEqual(generalas(), 1, "zárt áramkörnél nem megy ki hívás");
  assert.strictEqual(kulso.filter((k) => k.url.includes("embedContent")).length, 1, "a beágyazás sem");
  vartGemini.fv = null;
});

test("AI-VÉDELEM: zárt áramkörnél a beküldés kézi átnézésre kerül, Gemini-hívás nélkül", async () => {
  ujKv(); tar.set("qn:ai:zar", "fizetes");
  const szuro = require(path.join(API, "_szuro.js"));
  const eredeti = szuro.biztonsagosLekeres;
  szuro.biztonsagosLekeres = async (u) => ({ vegso: u, valasz: { ok: true, headers: { get: () => "text/html" },
    text: async () => `<html><head><title>AI hír</title></head><body><p>${"mesterséges intelligencia hír ".repeat(5)}</p></body></html>` } });
  const r = await keres("bekuld.js", { body: { url: "https://pelda-ai-hir.hu/vedelem" } });
  szuro.biztonsagosLekeres = eredeti;
  assert.strictEqual(r.adat.allapot, "dontesre_var");
  assert.strictEqual(kulso.filter((k) => k.url.includes("generativelanguage")).length, 0);
});

test("AI-VÉDELEM: a sikeres hívás költsége naplózódik, az azonos kérdés 15 percig tárolt választ kap", async () => {
  ujKv();
  vartGemini.fv = chatGemini({ modell: () => joValasz("A héten 1 hír jelent meg.") });
  const r1 = await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  assert.strictEqual(r1.adat.bevezeto, "A héten 1 hír jelent meg.");
  const nap = require(path.join(API, "_ai_vedelem.js")).budapestNap();
  const k = tar.get("qn:ai:usd:" + nap);
  assert.ok(Number(k.get("kerdez")) >= (10000 * 0.75 + 400 * 3.75) / 1e6, "a generálás költsége a napi összegben");
  assert.strictEqual(tar.get("qn:ai:db:" + nap).get("kerdez"), "2", "beágyazás + generálás");
  const r2 = await keres("kerdez.js", { body: { kerdes: "mi történt az openai-jal a héten" }, headers: { "x-forwarded-for": "203.0.113.21" } });
  assert.strictEqual(r2.adat.tarolt, true);
  assert.strictEqual(r2.adat.bevezeto, "A héten 1 hír jelent meg.");
  assert.strictEqual(generalas(), 1, "az ismételt kérdés nem hívja újra a modellt");
  vartGemini.fv = null;
});

test("AI-VÉDELEM: a napi figyelőküszöb átlépése egyszer riaszt, de nem tilt", async () => {
  ujKv();
  const v = require(path.join(API, "_ai_vedelem.js"));
  const nap = v.budapestNap();
  tar.set("qn:ai:usd:" + nap, new Map([["ossz", String(v.NAPI_FIGYELO_USD)]]));
  vartGemini.fv = chatGemini({ modell: () => joValasz("Van ilyen hír.") });
  await keres("kerdez.js", { body: { kerdes: "Mi történt az OpenAI-jal a héten?" } });
  await keres("kerdez.js", { body: { kerdes: "Milyen új képgeneráló eszköz jelent meg a héten?" } });
  vartGemini.fv = null;
  assert.strictEqual(generalas(), 2, "figyelő mód: a küszöb felett is mennek a hívások");
  assert.strictEqual((tar.get("qn:ai:riasztas") || []).filter((x) => JSON.parse(x).tipus === "napi_kuszob").length, 1);
});

test("AI-VÉDELEM: ha a védelem állapota nem olvasható, nem megy ki hívás (fail-closed)", async () => {
  ujKv();
  const v = require(path.join(API, "_ai_vedelem.js"));
  const hibasKv = async (...c) => { if (c[0] === "GET") throw new Error("KV nem elérhető"); return kvParancs(c); };
  await assert.rejects(v.hiv(hibasKv, "teszt", "gemini-3.5-flash", "https://generativelanguage.googleapis.com/x", {}), (e) => e.tiltva);
  assert.strictEqual(kulso.length, 0);
});
