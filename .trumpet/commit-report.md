# Commit report

## Fas 4: adaptiv Maia-motståndare

- Nytt motståndarval "Maia – anpassad efter min profil" plus
  utmaningsväljare (Lättare −200 / Jämn +0 / Svårare +200).
  Vid partistart väljer servern närmaste Maia-nivå till ankare +
  resultatjustering + utmaning (600–2600, oavgjort uppåt): ankaret är
  profilens ratinguppskattning, justeringen +200 vid två raka vinster
  och −200 vid två raka förluster (remi räknas inte, max ±400,
  nollställs när ankaret flyttar en nivå). Utan ankare (<20 rena drag)
  används den manuella ratingen med "för lite data ännu". Den valda
  nivån bakas in i `maiaRating` så alla motorvägar fungerar oförändrat
  och nivån ligger fast hela partiet, även vid ångra/gör om.
- Räkneexempel: ankare 1400 + 0 + Jämn → 1400; två vinster → +200 →
  nästa parti 1600 (Svårare: 1800); utan ankare och manuell 1500 →
  1600 (närmaste, uppåt vid lika); ankare 2600 + 200 + Svårare → 2600
  (tak), ankare 600 − 200 + Lättare → 600 (golv).
- Avslutade partier (matt/patt; avbrutna och partier avslutade före
  första draget räknas inte, ångra+följt av gör om räknas en gång)
  sparas med resultat, nivå, ankare, justering, utmaning, halvdrag och
  tid i `data/adaptive.db` (nya tabeller `adaptive_games` och
  `adaptive_state`; befintlig data orörd). Spelvyn visar vid partistart
  t.ex. "Maia 800 – vald efter din profil (cirka 800, 93 rena drag)";
  profilsidan fick avsnittet Motståndare med de senaste partiernas
  nivå/resultat plus hur nästa nivå räknas ut; återkopplingen nämner
  anpassad Maia som ren fakta.
- Krav: nytt `adaptive_opponent`; `computer_opponent` och
  `engine_opponent` rättade (servern svarar sedan fas 3; adaptiv Maia
  nämnd). Tester: ren valfunktion (nivåer, avrundning, tak/golv,
  utmaning, streakar, nollställning, draw/ogiltigt ignoreras),
  lagring/justering/summering, end-to-end med seedad 1400-profil
  (1400 → två förluster → 1200; Jämn/Lättare/Svårare-varianter),
  avslutade-vs-avbrutna partier, ångra-säker nivå, inställning
  sparas/saknas, spel- och profilsida utan interna nycklar,
  feedback-faktum.
- Verifierat i riktiga appen (Playwright): nytt anpassat parti som vit
  visar "Maia 800 – vald efter din profil (cirka 800, 93 rena drag)";
  profilsidan visar Motståndare-avsnittet (ankare ~800, justering 0,
  inga avslutade anpassade partier, nästa nivå per utmaning).
  Skärmbilder: `game-adaptive.png`, `profile-adaptive.png`,
  registrerade i `views.json`. Inga drag spelades, så inga
  profilrader eller adaptiva resultat tillkom (adaptive.db: 0 rader).
- Din profil just nu: 93 rena drag, ankare 800 → Lättare 600,
  Jämn 800, Svårare 1000.

## Teckensnitt med schackglyfer: skärmbilder omtagna

- DejaVu med schackglyfer är installerat i VM:n. Alla skärmbilder som
  visar brädet är omtagna med riktiga pjäser: `game.png`,
  `game-black.png`, `game-feedback.png`, `game-hint.png` samt
  `profile.png` (som nu visar miniatyrbräden). `settings.png` är också
  omtagen och visar numera toggeln "Återkoppling efter draget".
  `views.json`-beskrivningarna för settings och profile är uppdaterade
  till det som faktiskt syns. Anteckningen om lådor i stället för
  glyfer är borttagen.

## Fas 3: återkoppling efter draget (A) och tipsknapp (B)

Coachen som gav automatiska råd per ställning är delad i två delar.

### A. Återkoppling efter draget

- När spelarens drag har besvarats och det är spelarens tur igen visar
  klienten 1–3 svenska meningar om draget: hur bra det var jämfört med
  motorns förstaval, vad det lämnade hängande eller sämre skyddat, vad
  det tillät motståndaren och om svaret utnyttjade det. Spelarens bättre
  alternativ före draget får nämnas (historia); svaga färdigheter ur
  profilen kopplas bara vid minst 10 tillfällen, aldrig som
  live-tillfällen.
- Läckskydd byggt på servern, inte bara i instruktioner:
  återkopplingspromptens indata har inga fält för den aktuella
  ställningen (bara ställning före draget, draget, svaret, historik och
  svaga färdigheter). Dessutom filtrerar `filterFeedbackFacts` bort
  dragets följder som fortfarande gäller nu (vinnande slag, hot,
  hängande pjäser, matt motståndaren ännu kan sätta): bara avgjorda
  följder (utnyttjade eller upplösta av svaret) når modellen, och
  instruktionen förbjuder antydningar om nästa drag. Egen cache
  (`kind: "feedback"`) och egen `kind`-post i `logs/coach.jsonl`.
- Återkoppling sätter aldrig `coachShown`: drag förblir rena. Toggeln
  heter nu "Återkoppling efter draget" (`showFeedback`, migrerar gammal
  coach-toggle; saknat fält = av).
- `POST /api/sessions/:id/feedback` (400 utan drag att kommentera eller
  med obesvarat drag, 409 vid omsprungen analys); gamla `/coach` och
  `/api/coach` är borttagna.
- Exempelprompt (ur testerna): instruktion om att bara kommentera det
  spelade draget och aldrig nästa drag, `# Spelarprofil` med
  "Svaghet: Pjässäkerhet – missar i 15 av 20 fall den senaste tiden",
  `# Ditt senaste drag` med "Bedömning för vit: Ett misstag (ungefär 12
  procentenheter sämre än motorns förstaval d4...)", "Lämnade hängande:
  g5", `# Motståndarens svar` med "svart svarade Hxg5...", "Svaret
  utnyttjade ditt drag: slog springare på g5".

### B. Tipsknapp med två nivåer

- Knappen "Tips" i spelvyn (aktiverad på spelarens tur) hämtar nivå 1:
  en allmän ledtråd om tema/område som ALDRIG nämner pjäs, ruta eller
  drag. Knappen blir "Mer tips"; andra trycket hämtar nivå 2 som får
  nämna pjäs eller hot, men aldrig hela draget. Därefter "Tips visat"
  och inaktiverad. Varje nivå är ett eget anrop med egen cache
  (`kind: "hint"` + nivå) och egen loggpost.
- Exempel: nivå 1 svarade "Titta efter om du kan skapa plats och hålla
  trycket i centrum..." (tema, inga pjäser/rutor/drag); nivå 2 svarade
  "Springaren på f6 hotar din obevakade bonde på e4... Flytta bonden
  framåt till e5 och vinn tempo..." (konkret men motorn föreslår, hela
  draget avgörs av spelaren).
- Ett visat tips sätter `coachShown` för draget: draget blir orent och
  profilen påverkas inte. Begärt-men-aldrig-visat (fel, avbrott,
  positionsbyte) sätter inget och lämnar ingen rad. Tipset rensas efter
  drag, ångra, gör om och nytt spel, i båda klienterna. Både referens-
  och tunnklienten skickar nu hjälpflaggor med draget (referensklienten
  gjorde det inte förut).
- Debugvyn visar prompt och svar för båda sorterna.

### Definitionen av rent drag

- Rent = inga tips/hjälplager synliga, ingen visad hover-preview,
  inget visat tips (nivå 1 eller 2) och draget inte ångrat. Visad
  återkoppling smutsar aldrig. `coachShown`-fältet/flaggan/kolumnen
  behåller sitt namn (betyder nu "tips visat") så lagrade rader ändras
  inte; `data/` är orörd förutom normalt spel (testdragen ångrades).
- Krav: `coach_teacher` är ersatt av `coach_feedback` och `coach_hint`;
  `player_profile` beskriver tips-smutsning och att återkoppling inte
  smutsar. Delade promptbyggare citerar båda kraven.

### Verifierat

- Sviten grön: 588 tester, 0 fel (se testrapporten), `tsc --noEmit`
  ren. Nya tester: prompt utan läckor (vinnande slag nu syns inte),
  filterenhetstester, endpoint/cache/logg/400/404 för båda sorterna,
  klient: rader efter svar, nivå 1→2 med egna anrop, visat tips
  smutsar, misslyckat/avbrutet smutsar inte, debugvy, migrering;
  server: visat tips orent (isCleanMove via endpointflagg); tips:
  redigerade prompter utan läckor per nivå, avvisning med nytt försök
  och fallback utan cachning, målruts-/SAN-avvisning, annan ruta ok.
- Riktiga appen (Playwright, Chromium): återkoppling på, e4 spelat,
  svar emottaget, återkopplingsrad visad, Tips tryckt två gånger
  (nivå 1 allmän, nivå 2 konkret), knappen "Tips visat", dragen
  ångrade efteråt. Skärmbilder: `game-feedback.png` (återkoppling om
  e4 mot Sf6), `game-hint.png` (nivå-2-tips + återkoppling),
  registrerade i `views.json`.
- Rättning: nivå-2-tipset avslöjade hela draget ("Flytta bonden framåt
  till e5"). Skyddet är nu strukturellt på servern, som för
  återkoppling: nivå 1 får bara teman (lönsamt slag/matthot/hot från
  motståndaren som ja/nej, plus sida, status, material, värderingsord
  och dragantal) utan SAN, rutor, FEN, bästa linjen, Maia-drag,
  recents eller pjäs-fakta; nivå 2 behåller hot och hängande pjäser
  men aldrig bästa draget (ingen bestMove/bestLine/bestDetail, inga
  Maia-drag, engine-PV eller FEN-rad). Svaret kontrolleras också:
  nivå 1 avvisas vid ruta (a1–h8) eller rockad, nivå 2 vid bästa
  dragets målruta eller SAN (svensk/engelsk stavning). Vid avvisning
  ett nytt försök med skärpt instruktion som inte nämner något nytt;
  vid andra avvisningen en fast allmän text. Avvisade svar cachas
  aldrig och räknas aldrig som visade. Omverifierat i riktiga appen
  med nya prompter: nivå 1 utan rutor, nivå 2 konkret utan draget,
  nya skärmbilder tagna.
- Tunna klientens testsvit var tidvis flakig under utveckling (timer-
  och adoptionsrace i testharnesk); testerna skriver nu servern direkt
  och vakar på adopterade tillstånd i stället för anrop, och är gröna
  i upprepade helkörningar.

## Black-start screenshot captured; TMPDIR entry removed

- `.trumpet/open-issues.md` no longer lists the TMPDIR note: nothing in
  this VM sets `TMPDIR=$HOME/.cache/tmp`, and `ENVIRONMENT.md` already
  documents `/tmp/<project>-tmp` (used as `/tmp/chess-tmp`). That was
  documented behaviour, not an open issue.
- Captured `.trumpet/screenshots/game-black.png` (27 KiB, 1280x800) in
  the preinstalled headless Chromium through the running dev server:
  setup screen, "Play as black", New game. The shot shows the board
  from Black's side (first square `h1`, Black pawns at the bottom) with
  the computer's White opening move already played. Registered as the
  `game-black` view in `.trumpet/views.json` directly after `game`;
  all seven images exist and are far below 8 MiB. The screenshot gap
  from the previous report is resolved, so the open-issues list is now
  empty.
- Also committed the rebuilt `public/js/main.js` bundle (esbuild from
  current sources), which the served page needs for the new orientation
  behavior; no source change in this round.

## New computer game opens from the human's side

- `startNewGame` in `src/controller.ts` now sets the initial board
  orientation to the human color for vs-computer games (Black sees
  Black's point of view immediately, White sees White's) and keeps the
  current orientation for two-player games. `autoFlip` is never enabled
  or changed here; Auto turn still only re-orients after moves.
- The server state already carried this via `startNewGame`, but both
  clients discarded it: `adoptServerState` (reference client) and
  `adoptAnswer` (thin client) reapply the stale local view over every
  server answer. Both new-game handlers now take the server's fresh
  orientation for vs-computer games (and the thin client persists it);
  move/undo/redo adoption is untouched.
- `requirements.md` (`new_game`, `flip_board`) describes the starting
  orientation and keeps Auto turn behavior distinct; `REQ:` cites added
  in implementation and tests.
- New tests: unit coverage in `tests/screens.test.ts` (Black/White from
  either prior view, two-player preserved both ways, `autoFlip` kept),
  local UI in `tests/controller.test.ts`, server action in
  `tests/server_game.test.ts`, server-driven UI in
  `tests/thin_client.test.ts`. One test caught a real test bug during
  development (mode select must be set after boot sync, mirroring the
  existing pattern).
- Verified: `npx tsc --noEmit` clean; full suite 563 passed, 0 failed
  with coverage; `.trumpet/test-report.json` regenerated via
  `npm run test:report` (TMPDIR=/tmp/chess-tmp per open-issues.md).
  No new screen and no component change, so `architecture.json`,
  `views.json` and screenshots are untouched (default game screenshot
  still shows White to move from White's side).
- Remaining: no real-browser screenshot re-capture for the Black
  start view (behavior verified through DOM orientation asserts:
  first square `h1` for Black, `a8` for White).

## Flipped-board move animation mirrored

- Move glides went the wrong way when the board was flipped (black's
  point of view): the translate offset ignored the mirrored display
  coordinates. Fixed by negating dx/dy when flipped; covered by a new
  view test asserting exact keyframes, plus a real-Chromium check
  playing Black with a manually flipped board (e7-e5 glides +128px,
  the reply mirrors correctly).

## Old view saves keep their values without showPreview

- `loadViewPrefs` treated a missing `showPreview` as corrupt and threw
  away the whole setup, re-enabling Pins, Hanging and Smart against the
  user's choice. Missing now means off; the other fields are kept, and
  only a non-boolean value discards the setup. `loadGame` in
  controller.ts already defaulted missing flags to false (confirmed).
- Verified in the real app: an old-format `chess-view-prefs-v1` with
  all tips off survives reload with everything still off and Preview
  unchecked.

## Move animation replays and hover preview borders

- The opponent's last-move glide replayed on every later selection and
  hover: `adoptAnswer` restores the server's `animation`, and the
  undo/redo/new-game renders never cleared it (only move, computer
  reply, hint and coach renders did). Reproduced in real Chromium
  after undo (1 replay on select).
- Fix: each `render()` consumes the flight once (both clients), so no
  later render can replay it; the takeback and redo glides still play
  on their own render. Covered by new takeback tests in
  `tests/controller.test.js` and `tests/thin_client.test.js`, plus the
  existing "animates once" test.
- The red/green square borders are the hover preview's gain/loss
  outlines (`diff-gain`/`diff-lost`), which only render with the
  Preview setting on. Verified in the browser: off by default shows
  no preview outlines while selection and legal-move dots keep
  working; on shows the preview with no animation replay.

## Player profile: preview setting + only new or worse captures count

### A. The hover preview becomes a setting that counts as a tip

- New "Preview" toggle in Settings (Hints group), default off,
  persisted like the other view preferences (`showPreview` in
  `view_prefs.ts`, `GameState`, saves, and both clients).
- With it off, hovering never previews (selection and legal-move dots
  unaffected); toggling clears any lingering preview. `hoverCandidate`
  itself is unchanged so the server payload keeps all previews.
- A move is unclean when the preview was actually shown
  (`hoverShown: true`); setting on without hovering stays clean.
- Migration: rows stored before this rule with `hoverShown: true` are
  set unclean in one idempotent `UPDATE` at profiler startup (27 rows
  on the dev database: "profile migration: 27 shown-hover moves marked
  unclean"); profile rebuilds pick it up automatically.

### B. Piece safety: pre-existing threats do not count

- `pjassakerhet` now compares per square: a capture on a square the
  opponent already threatened does not count unless its SEE grew
  (such positions belong to `se_hot`). Only analysis reads; the filter
  lives in `server/profile.js`, matching squares via legal-move SANs.
- Kxh7 in `r1bqr1k1/p1p2ppB/2p2n2/8/1b6/1PN1Q3/PBP2PPP/2KR2NR b - - 0 1`
  is now a success (Rxd8 already threatened the queen for a net 4;
  taking the bishop nets 3, and nothing new appears), while its
  `se_hot` occasion (Rxd8+ before) is now correctly detected.
- d2-d3 (removing the only defender) still fails: dxc3 grows from
  SEE 2 to 3, so the worsened capture counts.

### Rebuild numbers (dev database)

- Before: 6 clean moves; pjassakerhet 5/6, se_hot 1/4,
  se_materialvinst 3/3, se_matt 0/0, precision 3/6; mean loss 114 cp;
  no Maia rating (old rows lack per-level probabilities).
- Migration marked 27 shown-hover rows unclean (dev-server log).
- After: 0 clean moves, all skills 0/0, mean loss null. The dev
  database keeps growing with dev play (now 36 rows, all unclean).

### Verified

- Full suite: 546 passed, 0 failed (`npm test`); typecheck and esbuild
  clean; dev server active.
- Real Chromium: the new Preview toggle renders off by default;
  hovering a legal target with it off shows no preview while the
  legal-move dots stay; Menu to profile page and back works.
- Six screenshots re-captured at 1280x800 and inspected; each far
  below 8 MiB; no secrets. `views.json` settings text mentions the
  Preview toggle.
- Rebuild output and the Kxh7/dx c3 tag details above.

### Remaining and unverified

- Maia rating against the real engine is still only covered with
  stubbed probabilities.
- The profile screenshot reflects the dev database; reproduce with
  the same database state.
- `TMPDIR=$HOME/.cache/tmp` is read-only in this sandbox (see
  open-issues.md); runs here use `/tmp/chess-tmp`.

## Fas 4, rättning (del 1–5)

- Mätning del 4: Maia3 skiljer på 600/700/800 (argmax e2e4/d2d4/g8f6
  med monotona toppsannolikheter 0.31/0.25/0.19). Adaptiv nivå går i
  100-steg (600, 700, …, 2600); justering ±100 per steg, tak ±400 kvar;
  utmaning Lättare/Jämn/Svårare = −100/0/+100. Profilens estimateRating
  behåller sitt 200-rutnät. Räkneexempel: ankare 1400 + 0 + Jämn → 1400;
  två vinster → +100 → nästa 1500 (Svårare 1600); ankare 2600 + 400 +
  Svårare → 2600 (tak); utan ankare manuell 1550 → 1600 (uppåt vid lika).
- Streak (del 1): `adaptive_state.decisive_since` räknar avgjorda partier
  sedan senaste justeringen (migrering, gamla stater börjar om). V,V,V
  stannar på +100, V,V,V,V ger +200, V,V,F,F ger +100 sedan 0.
- Ge upp/avbryt (del 2): ny `GameOutcome` "resigned" (brädet låser via
  befintliga playing-vakter); "Ge upp"-knapp i adaptiva partier (aktiv
  från första egna draget) + bekräftelse "Ge upp partiet? Det räknas
  som förlust."; nytt parti med 4+ egna drag i pågående adaptivt parti
  frågar "Partiet pågår. Avbryta och räkna det som förlust?"
  (Ja/Fortsätt spela). Båda sparas som förlust med reason
  resigned/abandoned och syns som "(uppgivet)"/"(avbrutet)" på
  profilsidan. Två uppgivna i rad ger ett steg ner.
- Ångra (del 5): `afterUndo` sätts serversidans när draget spelas med
  icke-tom redo-gren och gör draget orent (lagrade rader orörda; draget
  därefter kan bli rent). Parti med ångra sparas "(med ångra)": förlust
  räknas, vinst/remi flyttar varken justering eller streak och bryter
  inte en förlustsvit (ångravinster utanför streakparet).
- Layout (del 3): brädets spår är låsta (`minmax(0, 1fr)` + 8 rader) så
  breda pjästext inte trycker brädet över captured-raderna; roomy-max
  68→60px; adaptiv-raden har statusradens font. Omtagna spelvyer i
  1280x800: game, game-black, game-feedback, game-hint, game-adaptive
  samt nya game-resign (bekräftelserutan); ny vy i views.json. 375px
  kontrollerat utan överlapp.
- Rättad Fas 4-bugg funnen under verifiering: serverns `computerReply`
  kände inte "maia-adaptive" (400 invalid action) så datorn svarade
  aldrig i adaptiva partier; nu mappas det till Maia-motorn med den
  inbakade nivån. Test: adaptivt parti får svar med bibehållen nivå.

### Verified

- Full suite: 649 passed, 0 failed (`npm run test:report`);
  typecheck och esbuild rena; dev server active.
- Real Chromium: ge upp-flödet (dialog → Ja → "Resigned — Black
  wins."), feedback- och tipsflöden i adaptivt parti, layoutmätning
  (bräde 512x512, rutor 64x64, captured 4px under) i 1280x800 och
  375x800 utan överlapp. Skärmbilder granskade pixelvis.
- Användarens profil just nu: ankare ~800 (106 rena drag i senaste
  tagningen). Valda nivåer idag: Jämn 800, Lättare 700, Svårare 900
  (justering 0).

### Remaining and unverified

- Skärmbilderna visar den delade profilen vid tagningstillfället;
  omtesta vid annan profil som vanligt.
- Den bekräftade ge upp-förlusten i den riktiga appen landade i
  användarens data/adaptive.db som ett (korrekt) avslutat parti.
