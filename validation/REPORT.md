# Validering av analysmodulen mot oberoende facit

Oberoende validering av `src/analysis/` (hint-spec: attacker, absoluta och
relativa bindningar, röntgen/batterier, SEE, effektiv kontroll, hängande
pjäser, hot via null-move, överbelastade försvarare, dragdiff) samt
draggenereringen i `src/model.ts`. Oraklen använder endast `src/model.ts`
och js-chess-engine — aldrig `src/analysis/*`. Inga nya detektorer byggdes
och inga externa förväntade värden ändrades.

## Källor

- Perft-tal: <https://chessprogramming.org/Perft_Results> (startposition,
  Kiwipete, position 3–6).
- js-chess-engine 2.4.6, endast publika API:et (`Game`/`moves`/`status`/
  `move`/`getFen`). Interna `AttackDetector` (isAttacked/getAttackers/…)
  är inte exporterad — därför inget attack-API-differential (kontroll 2,
  begränsning b/c).
- Lichess pusseldatabas (CC0), strömmad via `curl | zstd -dc`, 83 234 rader
  skannade. Hela filen sparades aldrig; endast miss-fixturer under
  `validation/fixtures/`.
- Modell-orakel: legala drag, `isInCheck`/`isSquareAttacked`/`gameStatus`
  ur `src/model.ts` plus egen minimax-SEE över enbart slag.

## Resultat per kontroll

| Kontroll | Testfall | Träff |
|---|---|---|
| 1. Perft noder | startpos d1–d4, kiwipete d1–d3, pos3 d1–d5, pos6 d1–d3 | 100 % |
| 1. Perft, dam-begränsning | pos4 d2 228 (std 264), pos5 d1 41 (std 44), d2 1373 (std 1486) | avvikelse (a), dokumenterad |
| 2. FEN/EP/rockad | EP-tal pos3, rockad-tal kiwipete, `toFen`-roundtrips | 100 % |
| 3–4. Angripare + bindningar | 512 kvadrat/kontroller, 20 absoluta pins över 7 FEN | 0 mismatch |
| 5. Effektiv kontroll | 192/198 ockuperade rutor båda håll; riddarsond 685 träff, 37 skippade (schackläge ändrades) | 97 % |
| 6. Röntgen | 246 rapporterade batterier | 220 mekaniskt verifierade (89 %), resten metodgränser (b) |
| 7. SEE | 198 ockuperade rutor; Bxf4 −2 = −2 | 185/198 (93 %) |
| 7. Hängande | 18 sidokontroller; f4 ej hängande i båda | 15/18 (83 %) |
| 8. Hot/matt | svart null-move [Qxd4+], matt-fixtur Qb7#/Qa6+ | överens |
| 9. Överlast | knight-fixtur exakt; mandatory vit [] / svart d7→[c7,e7,e6] | överens |
| 10. Dragdiff | d5 full linjemängd, Ng5 full hotmängd; 45/45 drag svepta | överens |

Committade tester: `tests/perft.test.ts` (kontrollerna 1–2) samt nya fall i
`tests/analysis.test.ts` (`see`-regressioner, `oracle contracts`,
hot-/överlast-/diff-literaler, pin-linje-invarianten). Lichess-mätningen är
separat: `validation/lichess_measure.ts` + `validation/lichess_oracle.ts`
(kvalitetsmått, ej pass/fail).

## Avvikelser

**(a) Vår kod — fixad i 4d669df:** stale-king-filtret i SEE exkluderade
kungen när rutan statiskt försvarades av den part som just slagit dit.
Pos5 Bxf7 gav +1 i stället för −2 (Kxf7 lagligt) och Nxd1 på d1 gav 9 i
stället för 6 (Kxd1 lagligt), plus falsk hängande f7. Fix: kungar bedöms
mot brädet med första slagarens ursprungsruta tömd (`see.ts`,
`effective.ts` fick en `kingBoard`-parameter; standardbeteendet för
kontrollräkning är oförändrat). Låst med regressionstester.

**(a) Vår kod — dokumenterat scope, ej fixat:** statiska pooler tar inte
hänsyn till schackläge (hela pos4-gapet: kontroll 5/6/7 samt hängande),
statisk SEE ser inte att Qc4 avpinnar Ne6 vid Qxd4 (vår −8 vs ref −5 på
d4) och generatorn promoverar endast till dam (`model.ts`, pos4 −36 och
pos5 −3 noder, kiwipete d4-delta 11 379). Låst med kontraktstester; kraven
säger att promotionsval är out of scope.

**(b) Orakel/definition:** relativt bundna exkluderas off-line per spec
(pos5 dxc8, pos6 Nxe5 m.fl.); engine-räkning 41-mot-44 är
uppräkningsdifferens; x-ray-verifiering ej tillämplig vid kungssäkerhet;
`keepChecks`-regeln i `diff.ts` är avsiktlig; mateIn2-konventioner delas;
"varje linje genom destinationsrutan stängs" gäller endast
blockeringsfallet (d5). **(c) Oförklarat:** 0 — varje avvikelse har
bekräftad mekanism.

## Lichess-mätning (500/tema)

| Tema | Recall | Not |
|---|---|---|
| mateIn1 | 500/500 (100 %) | mål uppnått |
| mateIn2 | 494/500 (98,8 %) | 6 missar är tysta förstadrag (söker per design bara schackande förstadrag; Ke3-matt verifierad) |
| hangingPiece | 477/500 (95,4 %) | missar är statisk-SEE mot taktisk vinst (t.ex. dxe6) |
| pin | 500/500 linje, 381/500 start | ej-100 % dokumenterat |
| overloading | inget Lichess-tema | proxies deflection 165/500, capturingDefender 178/500 |

Detektorkostnad ~1,7 ms i snitt, mateIn2 ~6,8 ms. Fem typiska missar per
tema med FEN finns i `validation/fixtures/*.misses.json`.

## Perf-status

Gränsen är **oförändrad**: `elapsed < 2000ms` för `diffAllMoves` på
mandatory-FEN, införd i `da56e9d`, aldrig ändrad. Inget "några ms"-krav
finns i repot; `requirements.md` anger uppmätt ~0,4 s fullt / ~8 ms
singeldrag. Uppmätt nu: startpos d4 197 281 noder på 0,35 s, kiwipete d3
97 862 på 0,25 s. Kiwipete d4 (5,15 s) och pos3 d5 (6,4 s) stannar utanför
den committade suiten — för långsamt för "några sekunder"-grinden.

## Återstår

- Stockfish-WASM-inkoppling (utanför promptens scope; `withEngineEval`
  redo) och LLM-förklaringslagret (aldrig beställt).
- Perft-subcounts (slag/EP/rockad/promovering/schack/matt) är ej
  differentialjämförda — endast noder.
- `controlOf`-vinnaren (hypotetisk-bonde-SEE på tomma rutor),
  EP-under-växling och underpromovering saknar orakel.
- Engine-korskontroll endast på grunda djup (engine ~50× långsammare).
