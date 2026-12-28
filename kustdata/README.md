# Kustdata för Östersjön (TackAhead)

TackAheads landkontroll ("Undvik land") använder från v149 kustlinjer från OpenStreetMap inom en ruta som täcker Östersjön,
Kattegatt och Skagerrak. Utanför rutan används Natural Earth 1:50m som förut. Den här mappen innehåller skripten som gör
kustfilen, så att vem som helst kan göra om den från samma källa.

Kustlinjer från OpenStreetMap, © OpenStreetMaps bidragsgivare, under Open Database License (ODbL) 1.0
(https://opendatacommons.org/licenses/odbl/1-0/, https://www.openstreetmap.org/copyright).

## Källa
- Fil: `land-polygons-complete-4326.zip` från https://osmdata.openstreetmap.de/download/land-polygons-complete-4326.zip
  (landpolygoner, WGS84, "complete", inte "split").
- Uttag: 2026-12-27T10:50:09Z. Serverns Last-Modified: Sun, 27 Dec 2026 01:52:51 GMT.
- Storlek 929 932 727 byte, sha256 `c9890bbba23c544214a97bb21fa0323be0e86db982ab3ceac5ed284f48969cfe`.
- Hämtas med `node kustdata/hamta_osm_landpolygoner.js` (bara https, bara värden `osmdata.openstreetmap.de`) till
  `../kustdata_kalla/`, utanför repot. Inget ur arkivet körs eller packas upp.

## Bearbetning (`node kustdata/bygg_kustdata.js`)
1. **Läsning:** shapefilen läses strömmande direkt ur zip-arkivet (`las_zip_shp.js`, bara Node:s egna moduler). Bara poster vars
   rektangel når rutan läses.
2. **Utklippning:** varje polygon klipps till rutan 9–31° O, 53,5–66° N (`klipp_rektangel.js`). Rutan räknas sluten. Varje ring
   delas i kedjor, och kedjorna binds ihop längs rutans kant bara där polygonens insida ligger, så ingen kant går tvärs över vatten.
   Appen klipper Natural Earth till utsidan av samma ruta med samma kod (texten mellan `KLIPP-START` och `KLIPP-SLUT` är ordagrant
   densamma i appfilen).
3. **Förenkling:** Douglas–Peucker med tolerans 25 m (avstånd i meter i lokal plan projektion). Punkter på rutans kant ligger fast.
   Ingen ö tas bort för att den är liten: en ring som förenklas till färre än tre punkter behåller en triangel.
4. **Avrundning:** till 5 decimaler (cirka 1 m). En ring som blir ogiltig av avrundningen får fler decimaler (6, 7, ...) tills den
   är giltig. I uttaget ovan gällde det 42 ringar, alla med 6 decimaler.
5. **Kontroll:** filen läses tillbaka och tolkas; punkterna ska vara exakt desamma som de avrundade ringarna, annars avbryts bygget.

Resultat för uttaget ovan: 188 901 polygoner (lika många ringar), 1 382 862 positioner, 138 501 öar som blev trianglar,
11 071 909 byte, sha256 `bf89d0347a226ea47749e7f18bb0b52e425642089389bd4c214b954a00b75cbf`.

## Filformat (`vendor/osm/kust_ostersjon.json`, format `tackahead-kust-1`)
Öppen, okrypterad JSON. Ett objekt med:

| fält | innehåll |
|---|---|
| `format` | `"tackahead-kust-1"` |
| `beskrivning`, `kalla`, `kallaSha256`, `uttag`, `kallaLastModified`, `licens`, `bearbetning` | källa, uttagsdatum och licens i klartext |
| `ruta` | `{ "vast": 9, "ost": 31, "syd": 53.5, "nord": 66 }` (grader) |
| `toleransM` | förenklingens tolerans i meter (25) |
| `decimaler` | standardnoggrannheten (5) |
| `polygoner`, `ringar`, `punkter` | antal (positioner räknas med ringens upprepade slutpunkt) |
| `punktsumma` | sha256 av JSON-texten för alla tolkade ringar som listor `[[lng, lat], ...]` (sluten ring), polygon för polygon |
| `data` | lista med polygoner; varje polygon är en lista med ringar, yttre ring först (moturs), sedan hål (medurs) |

En ring är en lista med heltal `[x0, y0, dx1, dy1, dx2, dy2, ...]`: koordinaterna i 1/10^5 grad (longitud x, latitud y), första
punkten absolut och varje följande punkt som skillnad mot den förra. Ringens första punkt upprepas inte sist. En ring med egen
noggrannhet skrivs `{ "dec": 6, "p": [...] }`, med heltal i 1/10^6 grad.

Tolkning: summera skillnaderna och dela med 10^dec (`x / 100000`), lägg till första punkten sist. Det ger exakt samma tal som
byggskriptets avrundade koordinater.

Exempel: `[1830000, 5895000, 120, -40, -60, 90]` är ringen 18,30000/58,95000 → 18,30120/58,94960 → 18,30060/58,95050 → tillbaka
till första punkten.

Bredvid ligger `kust_ostersjon.json.js` med samma text, för appen öppnad som fil (`file://`).
