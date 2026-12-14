# Bildprompter för fristående speltillgångar

Hjälpkort för att generera de tre bildresurserna som webbappen behöver.
Varje tillgång ska vara fristående: ingen text, inga etiketter, inga
exempeltexter, inga koordinater, pilar eller markeringar. Det som
implementeras i CSS och SVG i stället (paneler, knappstatus, texter,
koordinater, spelmarkeringar) ska inte synas i bilderna.

Paletten nedan gäller framför äldre utkast. Knapptillstånden matchar
det implementerade temat i `styles.css` (`REQ: app_theme`).

## 1. Schackbräde

- Kvadratiskt 8 × 8-bräde, exakt kvadratiska rutor.
- Trätextur: ljus ruta cirka `#DDB785`, mörk ruta cirka `#71482F`.
- Mässingsram runt hela brädet.
- Tomt bräde: inga pjäser, inga koordinater (a–h, 1–8), inga pilar,
  inga markeringar eller överlägg.

Promptförslag:

> Top-down square 8x8 chessboard, photorealistic light and dark wood
> texture inlay, thin brass frame around the board, completely empty
> board with no pieces, no coordinates, no arrows, no highlights, no
> text, even studio lighting, straight-on view, game asset on a plain
> dark background.

## 2. Schackpjäser

- 12 pjäser på transparent bakgrund (PNG med alfa).
- Jämnt rutnät: sex kolumner och två rader.
- Ordning vänster till höger: kung, dam, torn, löpare, springare, bonde.
- Övre raden vita pjäser, undre raden svarta pjäser.
- 3D-renderad stil som matchar mockupen: elfenbensvita och mörkt
  träfärgade pjäser med mjuk skugga rakt under.
- Exakt en pjäs per cell, centrerad, med luft mellan cellerna så att
  rutnätet kan delas automatiskt i enskilda filer.
- Kontrollera efter generering: exakt pixelmått per cell, att
  bakgrunden verkligen är transparent och att inga pjäser är avklippta
  före en eventuell automatisk uppdelning.

Promptförslag:

> Twelve 3D-rendered chess pieces on a fully transparent background,
> arranged in an even grid of six columns and two rows: top row white
> pieces, bottom row black pieces, left to right king, queen, rook,
> bishop, knight, pawn. Ivory-white and dark-wood pieces, soft shadow
> directly beneath each piece, centered in its cell with clear gaps
> between cells, no board, no text, no watermark, game asset sprite
> sheet.

## 3. Knapptillstånd (tomma bakgrunder)

- Tomma knappbakgrunder utan ikoner och utan text. Ikoner läggs till
  separat som SVG i appen.
- Rundade hörn cirka 10 px, minst 44 × 44 CSS-pixlar tryckyta.
- Fem tillstånd, ett per bild (eller en sprite-remsa med fem lika
  stora fält):
  1. Normal: mörkgrön yta `#252C27` med diskret kant `#51594B`.
  2. Hover: ljusare yta `#2F3831` med guldfärgad kant `#E9C382`.
  3. Pressed: mörkare, försänkt yta `#1B211D` med diskret kant.
  4. Markerad (vald + fokus): guldkant `#E9C382`, svag guldfärgad
     glöd samt en tydlig yttre guldring för tangentbordsnavigering.
  5. Disabled: nedtonad yta utan glöd.
- Ingen text, inga ikoner, inga exempel på innehåll.

Promptförslag:

> Five empty rounded-rectangle game button backgrounds in a row on a
> transparent background, no icons, no text: 1) dark green button,
> 2) slightly lighter green button with thin gold border, 3) darker
> recessed green button, 4) dark green button with gold border, soft
> gold glow and an outer gold focus ring, 5) dimmed flat button with
> no glow. Consistent size and corner radius, flat UI game asset.
