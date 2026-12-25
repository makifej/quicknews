"""A központi Gemini-költségvédelem és a tényellenőrzés korlátjának tesztjei (2026-12-05).

Fizetős hívás NINCS: a hálózati réteget (kozos._eredeti_urlopen) álválasz helyettesíti, minden állapot ideiglenes
mappában van. Futtatás:  python3 -I -m unittest tests/test_ai_vedelem.py -v
"""
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock
import urllib.error
import urllib.request

GYOKER = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(GYOKER, "build"))
os.environ["QN_AI_VEDELEM_CSENDES"] = "1"

import ai_vedelem  # noqa: E402
import kozos  # noqa: E402
import tenyellenor  # noqa: E402

URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent"


class Hamis:
    """Álválasz-gyár: minden hívást megszámol, a forgatókönyv szerint válaszol."""

    def __init__(self):
        self.hivasok = 0
        self.mod = "rendben"

    def __call__(self, req, *a, **kw):
        self.hivasok += 1
        if self.mod == "402":
            raise urllib.error.HTTPError(req.full_url, 402, "Payment Required", {}, io.BytesIO(b"{}"))
        if self.mod == "rossz":
            szoveg = "nem JSON"
        else:
            szoveg = json.dumps({"rendben": self.mod == "rendben", "ellenorizheto": True,
                                 "elsodleges_forrasok": ["https://pelda.hu"], "hibak": [] if self.mod == "rendben" else ["hiba"],
                                 "javitott": {}})
        valasz = {"candidates": [{"content": {"parts": [{"text": szoveg}]}}],
                  "usageMetadata": {"promptTokenCount": 1000, "candidatesTokenCount": 100}}
        return io.BytesIO(json.dumps(valasz).encode())


class Alap(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.tmp, "data", "helyi"))
        os.makedirs(os.path.join(self.tmp, "cikkek"))
        os.makedirs(os.path.join(self.tmp, "koltseg"))
        keret = json.load(open(os.path.join(GYOKER, "data", "ai_keret.json"), encoding="utf-8"))
        self.keret_ut = os.path.join(self.tmp, "ai_keret.json")
        self.keret_ir(keret)
        self.env = {"QN_AI_VEDELEM_DB": os.path.join(self.tmp, "data", "helyi", "v.db"),
                    "QN_AI_KERET": self.keret_ut,
                    "QN_GEMINI": "1",  # a védelem csak a kapcsolóval nyitott fizetős úton fut; a hálózat itt álválasz
                    "QN_KOLTSEG_MAPPA": os.path.join(self.tmp, "koltseg"),
                    "QN_AI_VEDELEM_NAPLO": os.path.join(self.tmp, "v.log")}
        self.regi_env = {k: os.environ.get(k) for k in self.env}
        os.environ.update(self.env)
        self.hamis = Hamis()
        self.mentett = (kozos._eredeti_urlopen, kozos.KOLTSEG_MAPPA, tenyellenor.CIKKEK, tenyellenor.GYOKER,
                        tenyellenor.gemini_kulcs, tenyellenor.naplo, tenyellenor.time.sleep, sys.argv)
        kozos._eredeti_urlopen = self.hamis
        kozos.KOLTSEG_MAPPA = self.env["QN_KOLTSEG_MAPPA"]
        tenyellenor.CIKKEK = os.path.join(self.tmp, "cikkek")
        tenyellenor.GYOKER = self.tmp
        tenyellenor.gemini_kulcs = lambda: "x"
        self.naplo = []
        tenyellenor.naplo = lambda s: self.naplo.append(s)
        tenyellenor.time.sleep = lambda s: None

    def tearDown(self):
        (kozos._eredeti_urlopen, kozos.KOLTSEG_MAPPA, tenyellenor.CIKKEK, tenyellenor.GYOKER,
         tenyellenor.gemini_kulcs, tenyellenor.naplo, tenyellenor.time.sleep, sys.argv) = self.mentett
        for k, v in self.regi_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.tmp)

    def keret_ir(self, k):
        json.dump(k, open(self.keret_ut, "w", encoding="utf-8"))

    def cikk(self, cid="teszt1", te=None, **mezok):
        c = {"id": cid, "cim": "Teszt cím a hírhez", "lead": "Rövid felvezető.", "osszefoglalo": "Szöveg **kiemelve**.",
             "miert_szamit": "Mert.", "relevans": True, "forditva": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime()),
             "eredeti_szoveg": "Eredeti forrásszöveg.", "fontossag": 2, "tenyellenorzes": te if te is not None else {"ok": None, "allapot": "var"}}
        c.update(mezok)
        ut = os.path.join(self.tmp, "cikkek", cid + ".json")
        json.dump(c, open(ut, "w", encoding="utf-8"), ensure_ascii=False)
        return ut

    def te(self, cid="teszt1"):
        return json.load(open(os.path.join(self.tmp, "cikkek", cid + ".json"), encoding="utf-8"))["tenyellenorzes"]

    def futtat(self, *arg):
        sys.argv = ["tenyellenor.py", *arg]
        tenyellenor.fo()

    def hivas(self, modell="gemini-3.5-flash", torzs=None):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{modell}:generateContent?key=x"
        t = torzs or {"contents": [{"parts": [{"text": f"kérdés {time.time()}"}]}]}
        req = urllib.request.Request(url, data=json.dumps(t).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=5) as v:
            return v.read()


class FizetosGeminiKi(Alap):
    def test_claude_es_kulcs_nelkul_sem_indul_fizetos_hivas(self):
        os.environ.pop("QN_GEMINI")
        with mock.patch.object(kozos.claude_hatter, "CLAUDE", "/nincs/claude"), \
                mock.patch.object(kozos.claude_hatter, "ujjlenyomat_kulcs", lambda: ""):
            for veg in ("models/gemini-3.5-flash:generateContent", "models/gemini-embedding-2:embedContent", "interactions"):
                req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/" + veg, data=b"{}")
                with self.assertRaises(ai_vedelem.Tiltva):
                    urllib.request.urlopen(req, timeout=5)
        self.assertEqual(self.hamis.hivasok, 0)


class Tenyellenorzes(Alap):
    def test_01_elso_kor_sikeres(self):
        self.cikk()
        self.futtat()
        self.assertTrue(self.te()["ok"])
        self.assertEqual(self.te()["allapot"], "rendben")
        self.assertEqual(self.hamis.hivasok, 1)

    def test_02_harom_sikertelen_kor_kezi_ellenorzes(self):
        self.cikk()
        self.hamis.mod = "rossz"  # fizetős, de használhatatlan válasz
        for _ in range(3):
            self.futtat()
        self.assertIs(self.te()["ok"], False)
        self.assertEqual(self.te()["allapot"], "kezi_ellenorzes")

    def test_03_negyedik_kiserlet_nincs_api_hivas(self):
        self.cikk()
        self.hamis.mod = "rossz"
        for _ in range(3):
            self.futtat()
        n = self.hamis.hivasok
        self.cikk(te={"ok": None})  # valami visszaírta a cikket ellenőrizetlenre
        self.futtat("teszt1")       # akár kifejezett azonosítóval is
        self.futtat()
        self.assertEqual(self.hamis.hivasok, n)
        self.assertEqual(self.te()["allapot"], "kezi_ellenorzes")

    def test_04_szamlalo_ujrainditas_utan_megmarad(self):
        self.cikk()
        self.hamis.mod = "rossz"
        self.futtat()
        kod = ("import sys; sys.path.insert(0, 'build'); import ai_vedelem; print(ai_vedelem.te_allapot('teszt1')[0])")
        ki = subprocess.run([sys.executable, "-c", kod], cwd=GYOKER, capture_output=True, text=True, env={**os.environ})
        self.assertEqual(ki.stdout.strip(), "1", ki.stderr)

    def test_06_automatikus_javitas_nem_kerul_meg(self):
        self.cikk()
        self.hamis.mod = "rossz"
        for _ in range(3):
            self.futtat()
        n = self.hamis.hivasok
        self.cikk(te={"ok": None, "allapot": "var"}, cim="Automatikusan átírt, új cím")  # új szöveg, új állapot
        self.futtat()
        self.assertEqual(self.hamis.hivasok, n)
        self.assertIs(self.te()["ok"], False)

    def test_07_parhuzamos_futas_kimarad(self):
        self.cikk()
        zar = tenyellenor._zar()
        try:
            self.futtat()
        finally:
            zar.close()
        self.assertEqual(self.hamis.hivasok, 0)
        self.assertTrue(any("másik futás" in s for s in self.naplo))

    def test_14_valasz_utani_osszeomlas_kort_fogyaszt(self):
        self.cikk()
        eredeti = tenyellenor.ellenoriz

        def osszeomlik(c, k):
            eredeti(c, k)  # a hívás megtörtént
            raise RuntimeError("leállt mentés előtt")
        tenyellenor.ellenoriz = osszeomlik
        try:
            with self.assertRaises(RuntimeError):
                self.futtat()
        finally:
            tenyellenor.ellenoriz = eredeti
        self.assertEqual(ai_vedelem.te_allapot("teszt1")[0], 1)

    def test_16_kesz_cikk_nem_modosul(self):
        ut = self.cikk(te={"ok": True, "allapot": "rendben"})
        elotte = open(ut, encoding="utf-8").read()
        self.futtat()
        self.assertEqual(open(ut, encoding="utf-8").read(), elotte)
        self.assertEqual(self.hamis.hivasok, 0)

    def test_17_visszairt_cikk_vegeredmenye_hivas_nelkul_visszaall(self):
        self.cikk()
        self.futtat()
        n = self.hamis.hivasok
        self.cikk(te={"ok": None, "allapot": "var"})  # ugyanaz a szöveg, állapot visszaírva (régi zár-hiba)
        self.futtat()
        self.assertEqual(self.hamis.hivasok, n)
        self.assertTrue(self.te()["ok"])

    def test_18_402_tenyellenorzesnel_nem_fogy_kor(self):
        self.cikk()
        self.hamis.mod = "402"
        self.futtat()
        self.assertEqual(ai_vedelem.te_allapot("teszt1")[0], 0)
        self.assertEqual(self.te()["allapot"], "fizetesre_var")
        self.hamis.mod = "rendben"
        n = self.hamis.hivasok
        self.futtat()  # a megszakító nyitva: nincs új hívás, nincs hibasor
        self.assertEqual(self.hamis.hivasok, n)


class Vedelem(Alap):
    def test_08_402_megnyitja_a_megszakitot(self):
        self.hamis.mod = "402"
        with self.assertRaises(urllib.error.HTTPError):
            self.hivas()
        c = ai_vedelem.kapcsolat()
        m = ai_vedelem._allapot(c, "megszakito")
        c.close()
        self.assertEqual(m["allapot"], "nyitott")
        self.assertEqual(m["kategoria"], "fizetes")

    def test_09_ismetelt_402_nincs_kontrollalatlan_retry(self):
        self.hamis.mod = "402"
        with self.assertRaises(urllib.error.HTTPError):
            self.hivas()
        for _ in range(20):
            with self.assertRaises(ai_vedelem.Tiltva):
                self.hivas()
        self.assertEqual(self.hamis.hivasok, 1)

    def test_15_feltoltes_utan_fokozatos_ujraindulas(self):
        k = json.load(open(self.keret_ut))
        k["megszakito"] = {"proba_perc": 0, "felfutas_perc": 60, "felfutas_max_hivas_10_percben": 3}
        self.keret_ir(k)
        self.hamis.mod = "402"
        with self.assertRaises(urllib.error.HTTPError):
            self.hivas()
        self.hamis.mod = "rendben"
        self.hivas()  # próbahívás sikerül → felfutás
        c = ai_vedelem.kapcsolat()
        self.assertEqual(ai_vedelem._allapot(c, "megszakito")["allapot"], "felfutas")
        c.close()
        ok = tiltva = 0
        for _ in range(6):
            try:
                self.hivas()
                ok += 1
            except ai_vedelem.Tiltva:
                tiltva += 1
        self.assertGreater(tiltva, 0)
        self.assertLessEqual(ok, 3)

    def test_10_napi_keret_elfogy_kemeny_modban(self):
        k = json.load(open(self.keret_ut))
        k.update(mod="kemeny", napi_usd=0.01)
        self.keret_ir(k)
        with self.assertRaises(ai_vedelem.Tiltva) as e:
            self.hivas()
        self.assertEqual(e.exception.kategoria, "keret")
        self.assertEqual(self.hamis.hivasok, 0)

    def test_10b_figyelo_mod_nem_allit_meg_de_naploz(self):
        k = json.load(open(self.keret_ut))
        k.update(mod="figyel", napi_usd=0.01)
        self.keret_ir(k)
        self.hivas()
        self.assertEqual(self.hamis.hivasok, 1)
        c = ai_vedelem.kapcsolat()
        n = c.execute("SELECT COUNT(*) FROM esemeny WHERE tipus='keret_figyelo'").fetchone()[0]
        c.close()
        self.assertGreater(n, 0)

    def test_11_parhuzamos_koltes_nem_kerul_meg(self):
        k = json.load(open(self.keret_ut))
        k.update(mod="kemeny", napi_usd=0.06, hivasonkent_max_becsult_usd=1, orai_usd=1,
                 lepesenkent_napi_usd={"*": 1})
        self.keret_ir(k)
        torzs = json.dumps({"contents": [{"parts": [{"text": "a"}]}]}).encode()
        j1 = ai_vedelem.elotte("teszt", "gemini-3.5-flash", URL, torzs)  # ~0,031 USD foglalva, még fut
        with self.assertRaises(ai_vedelem.Tiltva):
            ai_vedelem.elotte("teszt", "gemini-3.5-flash", URL, torzs + b" ")
        ai_vedelem.utana(j1, True, 200, b"{}")

    def test_12_ismeretlen_modellar_nem_nulla(self):
        u, ismert = ai_vedelem.usd("gemini-99-ismeretlen", 1_000_000, 0)
        self.assertFalse(ismert)
        self.assertGreater(u, 0)
        k = json.load(open(self.keret_ut))
        k.update(mod="kemeny", hivasonkent_max_becsult_usd=0.05)
        self.keret_ir(k)
        with self.assertRaises(ai_vedelem.Tiltva):  # óvatos ár → a hívásonkénti plafon megfogja
            self.hivas(modell="gemini-99-ismeretlen")

    def test_13_adatbazis_hiba_eseten_nincs_vedtelen_hivas(self):
        os.environ["QN_AI_VEDELEM_DB"] = "/nem/letezo/irhatatlan/hely/v.db"
        with self.assertRaises(ai_vedelem.Tiltva) as e:
            self.hivas()
        self.assertEqual(e.exception.kategoria, "vedelem_hiba")
        self.assertEqual(self.hamis.hivasok, 0)

    def test_13b_hibas_keretfajl_eseten_sincs_hivas(self):
        open(self.keret_ut, "w").write("{hibás")
        with self.assertRaises(ai_vedelem.Tiltva):
            self.hivas()
        self.assertEqual(self.hamis.hivasok, 0)

    def test_19_azonos_keres_harom_utan_tarolt_valasz(self):
        torzs = {"contents": [{"parts": [{"text": "mindig ugyanaz"}]}]}
        for _ in range(5):
            self.hivas(torzs=torzs)
        self.assertEqual(self.hamis.hivasok, 3)

    def test_20_koltsegnaplo_verziozott_arral(self):
        self.hivas()
        sor = json.loads(open(os.path.join(self.env["QN_KOLTSEG_MAPPA"], os.listdir(self.env["QN_KOLTSEG_MAPPA"])[0])).readline())
        self.assertAlmostEqual(sor["usd"], 1000 / 1e6 * 0.75 + 100 / 1e6 * 3.75, places=6)

    def test_21_2027_januari_ar(self):
        self.assertEqual(ai_vedelem.ar("gemini-3.5-flash", "2026-12-31")[:2], (0.75, 3.75))
        self.assertEqual(ai_vedelem.ar("gemini-3.5-flash", "2027-01-01")[:2], (1.5, 7.5))


if __name__ == "__main__":
    unittest.main()
