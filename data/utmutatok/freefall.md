A **Freefall** ingyenes, nyílt forráskódú program: elmondod, mit szeretnél, ő pedig **kattint, gépel, görget és megnyitja az alkalmazásokat** helyetted. 2026. december 15-én jelent meg, egy nappal az OpenAI hasonló funkciója, a Skydive után. Fejlesztője Walid Boulanouar. Az útmutató a freefall.run és a projekt GitHub-oldalának leírása alapján készült, 2026. december 16-i állapot szerint, saját tesztet nem futtattunk.

## Mi kell hozzá?

- **Apple-chipes Mac** (M1 vagy újabb), macOS 14 vagy frissebb. Inteles Macen nem megy. Windowsra és Linuxra csak előzetes változat van.
- **Egy AI-modell**, ezek közül egy elég:

| Mivel használnád? | Mi kell hozzá? | Költség |
|---|---|---|
| **ChatGPT** | meglévő ChatGPT-előfizetés és a Codex CLI, kulcs nem kell | az előfizetésed kerete |
| **Claude vagy Gemini** | saját API-kulcs (a szolgáltató fejlesztői oldalán kéred) | használat szerint |
| **OpenRouter** | egy API-kulcs, sok modell | használat szerint |
| **Helyi modell** (Ollama, LM Studio) | elég erős Mac, kulcs nem kell | ingyenes |

## 1. Telepítsd

Töltsd le a **Freefall-macOS.dmg** fájlt a freefall.run oldalról, és húzd a programot az **Applications** mappába. Nyisd meg egyszer. A Mac valószínűleg megállít, mert a programot nem az Apple fejlesztői azonosítójával írták alá. Ha a hivatalos oldalról töltötted le, és megbízol benne: **System Settings > Privacy & Security > Open Anyway**. Terminálból ugyanez egy sor:

```
curl -fsSL https://freefall.run/install.sh | sh
```

## 2. Add meg az engedélyeket

Az első indításkor hármat kér: **Screen Recording** (lássa a képernyőt), **Accessibility** (tudjon kattintani és gépelni), **Microphone** (halljon téged). A képernyőfelvétel engedélyezése után indítsd újra a programot.

## 3. Kösd be az AI-t

- **ChatGPT-előfizetéssel:** telepítsd a Codex CLI-t (`npm install -g @openai/codex`, ehhez Node.js kell), a terminálba írd be, hogy `codex login`, és lépj be. Utána a Freefallban: **Settings > Models > Use my ChatGPT plan**.
- **Claude, Gemini vagy OpenRouter:** válaszd ki a modellt, és másold be a saját API-kulcsodat. A program a Mac Kulcskarikájában tárolja. A szolgáltatónál állíts be havi költési korlátot.
- **Csak kipróbálnád?** A Demo mód kulcs és internet nélkül is megy.

## 4. Próbáld ki veszély nélkül

Kezdd a **Dry-run** móddal: megmutatja, mit tenne, de semmihez sem nyúl. Tartsd nyomva a **Control + Szóköz** gombokat, beszélj, majd engedd el. (Ha több billentyűzetkiosztásod van, alapból Control + Shift + Szóköz.) Gépelhetsz is a menüsori ablakba. Kezdő kérések:

```
Nyisd meg a Safarit, és keresd meg a holnapi időjárást.
Görgess le, és foglald össze, mi van ezen az oldalon.
Írj választ erre az e-mailre, de ne küldd el.
```

| Mód | Mit csinál? |
|---|---|
| **Dry-run** | csak megmutatja a tervet, semmit nem nyom meg |
| **Background** (alap) | a háttérben dolgozik, a saját egered nem mozdul |
| **Drive** | a valódi egeret mozgatja, a beállításokban kell engedélyezni |
| **Guide** | elmagyarázza és rámutat, hova kattints, de nem kattint |

## 5. Állítsd be a magyar beszédet

A beszédedet alapból egy OpenAI-modell írja át, ahhoz **külön OpenAI API-kulcs** kell, a ChatGPT-előfizetés erre nem elég. Van viszont ingyenes megoldás is, kulcs nélkül: **Settings > Voice**, és tölts le egy helyi beszédfelismerőt. A **Parakeet v3** (kb. 670 MB) 25 európai nyelvet ismer, a **Whisper** 99-et, és mindkettő a saját gépeden fut. A felületet és a gyorsparancsokat (például „scroll down”, „next tab”) angolul használd. A magyar felismerés pontosságát nem próbáltuk.

## 6. Haladóknak: kösd össze a Claude Code-dal

Ha forrásból telepítetted, a Claude Code is irányíthatja a képernyőt a Freefallon át. Ugyanez a kapcsolat Codexszel és Cursorral is működik:

```
claude mcp add freefall -- freefall mcp
```

## Skydive vagy Freefall?

| | Skydive (OpenAI) | Freefall |
|---|---|---|
| Ár | ChatGPT Pro (havi 100 dollártól) vagy Business Premium | ingyenes, csak az AI használatát fizeted |
| Melyik AI-jal megy? | csak az OpenAI modelljeivel | ChatGPT, Claude, Gemini, OpenRouter, helyi modell |
| Magyarországon | induláskor csak Business Premiummal, Próval nem | igen |
| Nyílt forráskód | nem | igen (MIT-licenc) |

## Amire figyelj

- **Vészleállító: kétszer gyorsan Esc.** Minden azonnal megáll.
- **Küldés, törlés, fizetés és jelszó előtt rákérdez.** Olvasd el, mielőtt jóváhagyod. Bankolást ne bízz rá.
- **Alapból a teljes képernyődet elküldi a választott AI-nak.** Zárd be a privát ablakokat, vagy kapcsold be a **Private mode**-ot, akkor csak egy alkalmazást lát. Helyi modellel minden a gépeden marad.
- **Nagyon friss program.** Lehetnek benne hibák, ezért eleinte csak visszavonható feladatot adj neki.
