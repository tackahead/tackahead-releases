// NYTT i v147: bygger appens kustfil för Östersjön och Västerhavet ur OpenStreetMaps landpolygoner (kustlinjen, steg 2).
// Körs: node kustdata/bygg_kustdata.js [--tol=<meter>] [--dec=<decimaler>] [--prova]
//   Källa: ../kustdata_kalla/land-polygons-complete-4326.zip (hämtad med kustdata/hamta_osm_landpolygoner.js, WGS84, "complete").
//   Ut:    vendor/osm/kust_ostersjon.json (GeoJSON FeatureCollection, samma form som Natural Earth-filen som appen läser) och
//          vendor/osm/kust_ostersjon.json.js (reservfilen för file://, samma form som vendor/naturalearth/*.json.js).
//   --prova: räknar storlek, polygoner och punkter för flera toleranser och decimaler, skriver ingen fil.
// Metod (kan göras om av vem som helst med samma källfil):
//   1. Shapefilen läses strömmande direkt ur zip-arkivet (kustdata/las_zip_shp.js). Bara poster vars rektangel når rutan läses.
//   2. Varje polygon klipps till rutan 9–31° O, 53,5–66° N (kustdata/klipp_rektangel.js, samma kod som appen använder för att
//      klippa Natural Earth till utsidan av rutan). Klippkanten blir kant bara där land ligger, aldrig tvärs över vatten.
//   3. Förenkling med Douglas–Peucker, avstånd i meter (lokal plan projektion). Punkter på rutans kant ligger fast.
//      Ingen ö eller insjö tas bort för att den är liten: en ring som förenklas till färre än tre punkter behåller sin triangel
//      (första punkten, punkten längst bort från den, punkten längst bort från linjen mellan dem).
//   4. Avrundning till --dec decimaler. Blir en ring ogiltig av avrundningen skrivs den ringen oavrundad.
// NYTT i v149 (HANDOFF_v149.md 3.1): utdata i kompakt format i stället för GeoJSON (formatet beskrivs i kustdata/README.md).
//   Öppen, okrypterad JSON. Varje koordinat är ett heltal i 1/10^dec grad (dec = 5 som standard), varje punkt utom ringens första
//   skrivs som skillnad mot den förra, och ringen skrivs utan upprepad slutpunkt. Filens huvud har källa, uttagsdatum, licens,
//   ruta och tolerans. Ringar som blir ogiltiga av avrundningen till 5 decimaler skrivs inte längre oavrundade: den ringen får
//   fler decimaler (6, 7, ...) tills den är giltig, och skrivs då som { "dec": n, "p": [...] }. Ingen ö tas bort.
//   Efter skrivningen läses filen tillbaka och tolkas; punkterna ska vara exakt desamma som de avrundade ringarna (annars avbryts
//   bygget). punktsumma = sha256 av JSON-texten för alla ringar som listor [[lng, lat], ...] (sluten ring), polygon för polygon.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const K = require('./klipp_rektangel.js');
const { lasShp } = require('./las_zip_shp.js');

const ROT = path.resolve(__dirname, '..');
const KALLA = path.resolve(ROT, '..', 'kustdata_kalla', 'land-polygons-complete-4326.zip');
const HAMTNING = path.resolve(ROT, '..', 'kustdata_kalla', 'hamtning.json');
const UT = (process.argv.find((x) => x.startsWith('--ut=')) || '').slice(5) || path.join(ROT, 'vendor', 'osm', 'kust_ostersjon.json');   // --ut=<fil> för provfiler utanför repot
const RUTA = { x0: 9, x1: 31, y0: 53.5, y1: 66 };
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? +a.split('=')[1] : d; };
const PROVA = process.argv.includes('--prova');
const TOL = arg('tol', 25), DEC = arg('dec', 5);
const M_PER_GRAD = 111320;

// ── Douglas–Peucker på en del av en Float64-ring (index a..b, punktindex), behåller-markering i keep ──
function dp(f, a, b, tol2, keep) {
  const stack = [a, b];
  while (stack.length) {
    const j = stack.pop(), i = stack.pop();
    if (j - i < 2) continue;
    const ax = f[2 * i], ay = f[2 * i + 1], bx = f[2 * j], by = f[2 * j + 1];
    const k = Math.cos(((ay + by) / 2) * Math.PI / 180) * M_PER_GRAD;
    const ex = (bx - ax) * k, ey = (by - ay) * M_PER_GRAD, L2 = ex * ex + ey * ey;
    let best = -1, bestD = -1;
    for (let m = i + 1; m < j; m++) {
      const px = (f[2 * m] - ax) * k, py = (f[2 * m + 1] - ay) * M_PER_GRAD;
      let d2;
      if (L2 === 0) d2 = px * px + py * py;
      else { let u = (px * ex + py * ey) / L2; u = u < 0 ? 0 : (u > 1 ? 1 : u); const qx = px - u * ex, qy = py - u * ey; d2 = qx * qx + qy * qy; }
      if (d2 > bestD) { bestD = d2; best = m; }
    }
    if (bestD > tol2) { keep[best] = 1; stack.push(i, best, best, j); }
  }
}
function avstand2(f, i, j) {
  const k = Math.cos(f[2 * i + 1] * Math.PI / 180) * M_PER_GRAD;
  const dx = (f[2 * j] - f[2 * i]) * k, dy = (f[2 * j + 1] - f[2 * i + 1]) * M_PER_GRAD;
  return dx * dx + dy * dy;
}
// Förenklar en sluten ring (sista = första). Ger Float64Array, sluten.
function forenkla(f, tol) {
  const n = f.length / 2 - 1;   // utan slutpunkten
  if (n <= 3) return f;
  const keep = new Uint8Array(n + 1);
  const ankare = [];
  for (let i = 0; i < n; i++) if (K.kustKlippPaKant(RUTA, f[2 * i], f[2 * i + 1])) { keep[i] = 1; ankare.push(i); }
  const tol2 = tol * tol;
  if (ankare.length === 0) {
    // Ingen fast punkt: första punkten och punkten längst bort från den
    let far = 0, fd = -1;
    for (let i = 1; i < n; i++) { const d = avstand2(f, 0, i); if (d > fd) { fd = d; far = i; } }
    keep[0] = 1; keep[far] = 1; keep[n] = 1;
    dp(f, 0, far, tol2, keep); dp(f, far, n, tol2, keep);
  } else {
    keep[n] = keep[0];
    for (let q = 0; q + 1 < ankare.length; q++) dp(f, ankare[q], ankare[q + 1], tol2, keep);
    // Från sista ankaret runt till det första (över ringens skarv): kopiera ut och förenkla
    const a = ankare[ankare.length - 1], b = ankare[0];
    const len = (n - a) + b + 1;
    const g = new Float64Array(2 * len);
    for (let m = 0; m < len; m++) { const idx = (a + m) % n; g[2 * m] = f[2 * idx]; g[2 * m + 1] = f[2 * idx + 1]; }
    const kg = new Uint8Array(len); kg[0] = 1; kg[len - 1] = 1;
    dp(g, 0, len - 1, tol2, kg);
    for (let m = 1; m < len - 1; m++) if (kg[m]) keep[(a + m) % n] = 1;
  }
  let antal = 0;
  for (let i = 0; i < n; i++) if (keep[i]) antal++;
  if (antal < 3) {
    // Liten ö: behåll triangeln (punkten längst från linjen mellan de två som finns)
    const har = []; for (let i = 0; i < n; i++) if (keep[i]) har.push(i);
    const i0 = har[0], i1 = har.length > 1 ? har[1] : (() => { let far = 0, fd = -1; for (let i = 0; i < n; i++) { const d = avstand2(f, i0, i); if (d > fd) { fd = d; far = i; } } return far; })();
    keep[i1] = 1;
    let best = -1, bestA = -1;
    for (let i = 0; i < n; i++) {
      if (i === i0 || i === i1) continue;
      const a2 = Math.abs((f[2 * i1] - f[2 * i0]) * (f[2 * i + 1] - f[2 * i0 + 1]) - (f[2 * i1 + 1] - f[2 * i0 + 1]) * (f[2 * i] - f[2 * i0]));
      if (a2 > bestA) { bestA = a2; best = i; }
    }
    if (best >= 0) keep[best] = 1;
  }
  const ut = [];
  for (let i = 0; i < n; i++) if (keep[i]) ut.push(f[2 * i], f[2 * i + 1]);
  ut.push(ut[0], ut[1]);
  return Float64Array.from(ut);
}
// Avrundar och ger en lista [[x, y], ...] (sluten) eller null om ringen blir ogiltig
function avrunda(f, dec) {
  const s = Math.pow(10, dec);
  const L = [];
  for (let i = 0; i < f.length; i += 2) {
    const x = Math.round(f[i] * s) / s, y = Math.round(f[i + 1] * s) / s;
    if (L.length && L[L.length - 1][0] === x && L[L.length - 1][1] === y) continue;
    L.push([x, y]);
  }
  if (L.length && (L[0][0] !== L[L.length - 1][0] || L[0][1] !== L[L.length - 1][1])) L.push(L[0].slice());
  const g = new Float64Array(L.length * 2); L.forEach((q, i) => { g[2 * i] = q[0]; g[2 * i + 1] = q[1]; });
  const st = K.kustKlippStada(g);
  if (!st || st.length < 8) return null;
  const ut = []; for (let i = 0; i < st.length; i += 2) ut.push([st[i], st[i + 1]]);
  return ut;
}
function tillLista(f) { const ut = []; for (let i = 0; i < f.length; i += 2) ut.push([f[i], f[i + 1]]); return ut; }

async function lasOchKlipp() {
  const polys = [];
  const stat = { poster: 0, flerdel: 0, punkterIn: 0 };
  const t0 = Date.now();
  const info = await lasShp(KALLA, (b) => !(b[2] < RUTA.x0 || b[0] > RUTA.x1 || b[3] < RUTA.y0 || b[1] > RUTA.y1), async (inf, delar, punkter) => {
    stat.poster++;
    if (inf.nDelar === 1) {
      const k = K.kustKlippRing(RUTA, true);
      await punkter((d, x, y) => { k.punkt(x, y); stat.punkterIn++; }, () => {});
      const r = k.slut();
      for (const p of K.kustKlippBygg([r], RUTA, true, stat)) polys.push(p);
      return;
    }
    // Flera delar: läs hela ringarna, dela upp i yttre ringar (medurs i shapefilen) och hål, klipp varje yttre ring med sina hål
    stat.flerdel++;
    const ringar = []; let akt = [];
    await punkter((d, x, y) => { akt.push(x, y); stat.punkterIn++; }, () => { ringar.push(Float64Array.from(akt)); akt = []; });
    const yttre = [], hal = [];
    for (const f of ringar) (K.kustKlippArea(f) < 0 ? yttre : hal).push(f);
    const grupper = yttre.map((f) => [f]);
    for (const h of hal) {
      const g = grupper.find((gr) => K.kustKlippIRing(gr[0], h[0], h[1]));
      if (g) g.push(h); else stat.halUtanYttreKalla = (stat.halUtanYttreKalla || 0) + 1;
    }
    stat.flerdelYttre = yttre.length; stat.flerdelHal = hal.length;
    for (const gr of grupper) {
      const res = gr.map((f) => { const k = K.kustKlippRing(RUTA, true); for (let i = 0; i < f.length; i += 2) k.punkt(f[i], f[i + 1]); return k.slut(); });
      for (const p of K.kustKlippBygg(res, RUTA, true, stat)) polys.push(p);
    }
  });
  stat.sekLas = (Date.now() - t0) / 1000;
  stat.posterTotalt = info.antal;
  return { polys, stat };
}

// NYTT i v149: en avrundad, sluten ring [[x, y], ...] i kompakt form: heltal, första punkten absolut, resten som skillnader, utan slutpunkt.
function kodaRing(r, dec) {
  const s = Math.pow(10, dec);
  const ut = [];
  let px = 0, py = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const x = Math.round(r[i][0] * s), y = Math.round(r[i][1] * s);
    if (x / s !== r[i][0] || y / s !== r[i][1]) throw new Error('kodaRing: koordinaten går inte att skriva exakt med ' + dec + ' decimaler');
    ut.push(x - px, y - py); px = x; py = y;
  }
  return dec === DEC_STANDARD ? ut : { dec, p: ut };
}
// NYTT i v149: tolkning av en kodad ring, samma regler som kustOsmTolka() i appen (prov_v149.js jämför dem). Ger [[x, y], ...] sluten.
function tolkaRing(k, decStd) {
  const dec = Array.isArray(k) ? decStd : k.dec, p = Array.isArray(k) ? k : k.p;
  const s = Math.pow(10, dec);
  const r = [];
  let x = 0, y = 0;
  for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; r.push([x / s, y / s]); }
  r.push([r[0][0], r[0][1]]);
  return r;
}
let DEC_STANDARD = 5;
function bygg(polys, tol, dec, kompakt) {
  DEC_STANDARD = dec;
  const ut = [], kod = [];
  let punkter = 0, ringar = 0, oavrundade = 0, smaOar = 0, hogreDec = 0;
  const decAntal = {};
  for (const p of polys) {
    const rr = [], kk = [];
    for (const f of p.rings) {
      const s = forenkla(f, tol);
      if (s.length / 2 - 1 === 3 && f.length / 2 - 1 > 3) smaOar++;
      let r = avrunda(s, dec), d = dec;
      if (!r && kompakt) {
        // NYTT i v149: fler decimaler för just den här ringen tills den är giltig (aldrig oavrundad, aldrig borttagen)
        for (d = dec + 1; d <= 12 && !r; d++) r = avrunda(s, d);
        d--;
        if (!r) throw new Error('en ring blev ogiltig även med 12 decimaler');
        hogreDec++; decAntal[d] = (decAntal[d] || 0) + 1;
      }
      if (!r) { r = tillLista(s); oavrundade++; }
      rr.push(r); punkter += r.length; ringar++;
      if (kompakt) kk.push(kodaRing(r, d));
    }
    ut.push(rr); kod.push(kk);
  }
  if (kompakt) return { ut, kod, polygoner: ut.length, ringar, punkter, oavrundade, smaOar, hogreDec, decAntal };
  const geo = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {
    kalla: 'OpenStreetMap (land polygons, osmdata.openstreetmap.de), © OpenStreetMap-bidragsgivare, ODbL 1.0',
    ruta: '9–31° O, 53,5–66° N', toleransM: tol, decimaler: dec }, geometry: { type: 'MultiPolygon', coordinates: ut } }] };
  const text = JSON.stringify(geo);
  return { text, polygoner: ut.length, ringar, punkter, oavrundade, smaOar, byte: Buffer.byteLength(text) };
}

(async () => {
  if (!fs.existsSync(KALLA)) { console.error('Källfilen saknas: ' + KALLA); process.exit(1); }
  const h = fs.existsSync(HAMTNING) ? JSON.parse(fs.readFileSync(HAMTNING, 'utf8')) : null;
  const sha = await new Promise((ok, fel) => { const x = crypto.createHash('sha256'); fs.createReadStream(KALLA).on('data', (b) => x.update(b)).on('end', () => ok(x.digest('hex'))).on('error', fel); });
  console.log('Källa', KALLA, 'sha256', sha, h ? (h.sha256 === sha ? '(samma som vid hämtningen ' + h.uttag + ', Last-Modified ' + h.lastModified + ')' : 'AVVIKER från hamtning.json') : '');
  if (h && h.sha256 !== sha) process.exit(1);
  const { polys, stat } = await lasOchKlipp();
  let pIn = 0; for (const p of polys) for (const f of p.rings) pIn += f.length / 2;
  console.log('Läst och klippt:', JSON.stringify(stat), 'polygoner efter klippning', polys.length, 'punkter', pIn);
  if (PROVA) {
    for (const dec of [5, 4]) for (const tol of [5, 10, 15, 20, 25]) {
      const r = bygg(polys, tol, dec);
      console.log(`tol ${tol} m, ${dec} dec: ${(r.byte / 1e6).toFixed(2)} MB, ${r.polygoner} polygoner, ${r.ringar} ringar, ${r.punkter} punkter, oavrundade ringar ${r.oavrundade}, öar som blev trianglar ${r.smaOar}`);
    }
    return;
  }
  // NYTT i v149: kompakt format (HANDOFF_v149.md 3.1)
  const r = bygg(polys, TOL, DEC, true);
  const sh = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const punktsumma = sh(JSON.stringify(r.ut));
  const huvud = {
    format: 'tackahead-kust-1',
    beskrivning: 'Landpolygoner (kustlinjer) för Östersjön, Kattegatt och Skagerrak inom rutan. Formatet beskrivs i kustdata/README.md.',
    kalla: 'OpenStreetMap, land polygons (WGS84, complete) från osmdata.openstreetmap.de, ' + (h ? h.adress : 'land-polygons-complete-4326.zip'),
    kallaSha256: sha,
    uttag: h ? h.uttag : null,
    kallaLastModified: h ? h.lastModified : null,
    licens: 'Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/. © OpenStreetMaps bidragsgivare, https://www.openstreetmap.org/copyright',
    bearbetning: 'Klippt till rutan, förenklad med Douglas–Peucker (tolerans i meter), avrundad. Ingen ö borttagen. Skript: kustdata/bygg_kustdata.js',
    ruta: { vast: RUTA.x0, ost: RUTA.x1, syd: RUTA.y0, nord: RUTA.y1 },
    toleransM: TOL,
    decimaler: DEC,
    polygoner: r.polygoner, ringar: r.ringar, punkter: r.punkter,
    punktsumma,
  };
  const text = JSON.stringify(Object.assign({}, huvud, { data: r.kod }));
  // Kontroll: läs tillbaka och tolka, punkterna ska vara exakt desamma
  const tillbaka = JSON.parse(text);
  const tolkat = tillbaka.data.map((pp) => pp.map((k) => tolkaRing(k, tillbaka.decimaler)));
  const tolkatText = JSON.stringify(tolkat);
  if (tolkatText !== JSON.stringify(r.ut) || sh(tolkatText) !== punktsumma) { console.error('KONTROLL MISSLYCKADES: tolkad fil skiljer sig från de avrundade ringarna'); process.exit(1); }
  fs.mkdirSync(path.dirname(UT), { recursive: true });
  fs.writeFileSync(UT, text);
  const namn = path.basename(UT);
  const js = 'window.TA_JSON_TEXT = window.TA_JSON_TEXT || {};\nwindow.TA_JSON_TEXT[' + JSON.stringify(namn) + '] = ' + JSON.stringify(text) + ';\n';
  fs.writeFileSync(UT + '.js', js);
  console.log(JSON.stringify({ tol: TOL, dec: DEC, polygoner: r.polygoner, ringar: r.ringar, punkter: r.punkter, oavrundade: r.oavrundade, smaOar: r.smaOar,
    ringarMedFlerDecimaler: r.hogreDec, decimalerPerRing: r.decAntal, kontroll: 'tolkad fil = avrundade ringar (exakt)', punktsumma,
    byte: Buffer.byteLength(text), sha256: sh(text), jsByte: Buffer.byteLength(js), jsSha256: sh(js) }, null, 1));
})().catch((e) => { console.error('BYGGET MISSLYCKADES:', e.stack || e.message); process.exit(1); });
