// Közös Gemini-költségvédelem a nyilvános végpontokhoz (kerdez.js, bekuld.js), 2026-12-05 (költségaudit).
// A Mac/felhő oldali párja: build/ai_vedelem.py. Itt a tartós állapot az Upstash KV-ban van:
//   qn:ai:zar            nyitott áramkör-megszakító ("fizetes" 402-re, "hitelesites" 401/403-ra); lejártakor a következő
//                        hívás a próba: ha az is elbukik, újra zár (fokozatos újraindulás)
//   qn:ai:usd:<nap>      a nap becsült költése (USD), hash: ossz és végpontonként; qn:ai:db:<nap> a hívások száma
//   qn:ai:riasztas       riasztások (utolsó 50); a napi figyelőküszöb átlépése naponta egyszer kerül bele
// A költési küszöb csak figyel (nem tilt): Heni 2026-12-05 „Maradjon figyelő”. A tiltó korlátok a végpontok
// meglévő darabszám-korlátai (chat: napi 50 kérdés, beküldés: napi 300).
const P = "qn:ai:";
// USD / 1M token (bemenet, kimenet). Forrás: data/modell_arak.json (gemini-3.5-flash 2026-10-10-től ellenőrzött)
const ARAK = { "gemini-3.5-flash": [0.75, 3.75], "gemini-embedding-2": [0.2, 0] };
const ISMERETLEN_AR = [3.0, 15.0];
const ZAR_MP = { fizetes: 900, hitelesites: 3600 };
const NAPI_FIGYELO_USD = 1.0;

function budapestNap() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

class Tiltva extends Error {
  constructor(ok) { super("AI-védelem: " + ok); this.tiltva = true; this.ok = ok; this.status = 503; }
}

function usd(modell, be, ki) {
  const [a, b] = ARAK[modell] || ISMERETLEN_AR;
  return (be * a + ki * b) / 1e6;
}

async function riaszt(kv, adat) {
  await kv("LPUSH", P + "riasztas", JSON.stringify({ ido: new Date().toISOString(), ...adat }));
  await kv("LTRIM", P + "riasztas", 0, 49);
}

// Egy Gemini-hívás a védelmen át. A zárt áramkör vagy a KV hibája esetén NEM hív (fail-closed), Tiltva-t dob.
// Visszaad: { r, j } (a fetch-válasz és a JSON-törzs). A hívó a meglévő hibakezelésével dolgozik tovább.
async function hiv(kv, vegpont, modell, url, opciok, becsultBe = 0) {
  let zar;
  try { zar = await kv("GET", P + "zar"); } catch (e) { throw new Tiltva("allapot_nem_olvashato"); }
  if (zar) throw new Tiltva(zar);
  const r = await fetch(url, opciok);
  const j = await r.json().catch(() => ({}));
  try {
    if (r.status === 402 || r.status === 401 || r.status === 403) {
      const ok = r.status === 402 ? "fizetes" : "hitelesites";
      // NX: csak az első bukás nyitja és riaszt; a lejárat után a következő hívás a próba
      if (await kv("SET", P + "zar", ok, "EX", ZAR_MP[ok], "NX")) await riaszt(kv, { tipus: "zar", ok, vegpont, status: r.status });
    } else if (r.ok) {
      const u = j.usageMetadata || {};
      const be = u.promptTokenCount || becsultBe, ki = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      const nap = budapestNap(), k = P + "usd:" + nap;
      const ossz = Number(await kv("HINCRBYFLOAT", k, "ossz", usd(modell, be, ki).toFixed(6)));
      await kv("HINCRBYFLOAT", k, vegpont, usd(modell, be, ki).toFixed(6));
      await kv("HINCRBY", P + "db:" + nap, vegpont, 1);
      await kv("EXPIRE", k, 40 * 86400);
      await kv("EXPIRE", P + "db:" + nap, 40 * 86400);
      if (ossz >= NAPI_FIGYELO_USD && (await kv("SET", P + "kuszob:" + nap, "1", "EX", 2 * 86400, "NX")))
        await riaszt(kv, { tipus: "napi_kuszob", nap, usd: Number(ossz.toFixed(4)), kuszob: NAPI_FIGYELO_USD });
    }
  } catch { /* a naplózás hibája nem rontja el a már kifizetett választ */ }
  return { r, j };
}

module.exports = { hiv, Tiltva, usd, budapestNap, NAPI_FIGYELO_USD, P };
