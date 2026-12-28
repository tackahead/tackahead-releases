// NYTT i v147: hämtar OpenStreetMaps landpolygoner (WGS84, "complete", inte "split") från osmdata.openstreetmap.de.
// Körs: node kustdata/hamta_osm_landpolygoner.js
// Filen hamnar UTANFÖR repot, i ../kustdata_kalla/ (räknat från repots rot). Bara https och bara värden osmdata.openstreetmap.de,
// även vid omdirigering. Filen skrivs strömmande och sha256 räknas under tiden; inget i arkivet körs.
// Resultatet (adress, tid, storlek, sha256, Last-Modified) skrivs till ../kustdata_kalla/hamtning.json.
'use strict';
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VARD = 'osmdata.openstreetmap.de';
const ADRESS = 'https://osmdata.openstreetmap.de/download/land-polygons-complete-4326.zip';
const MAPP = path.resolve(__dirname, '..', '..', 'kustdata_kalla');
const MAL = path.join(MAPP, 'land-polygons-complete-4326.zip');

function hamta(adress, varv) {
  return new Promise((ok, fel) => {
    const u = new URL(adress);
    if (u.protocol !== 'https:' || u.hostname !== VARD) return fel(new Error('Vägrar annan källa än https://' + VARD + ': ' + adress));
    if (varv > 5) return fel(new Error('För många omdirigeringar'));
    https.get(u, { headers: { 'User-Agent': 'kustdata-hamtning/1.0' } }, (svar) => {
      if (svar.statusCode >= 300 && svar.statusCode < 400 && svar.headers.location) {
        svar.resume();
        return ok(hamta(new URL(svar.headers.location, u).toString(), varv + 1));
      }
      if (svar.statusCode !== 200) { svar.resume(); return fel(new Error('HTTP ' + svar.statusCode + ' från ' + adress)); }
      fs.mkdirSync(MAPP, { recursive: true });
      const tmp = MAL + '.del';
      const ut = fs.createWriteStream(tmp);
      const hash = crypto.createHash('sha256');
      const total = +svar.headers['content-length'] || 0;
      let n = 0, senast = 0;
      svar.on('data', (b) => {
        hash.update(b); n += b.length;
        if (n - senast > 50e6) { senast = n; console.log(new Date().toISOString(), 'hämtat', (n / 1e6).toFixed(0), 'MB', total ? '(' + (100 * n / total).toFixed(1) + ' %)' : ''); }
      });
      svar.pipe(ut);
      ut.on('finish', () => {
        if (total && n !== total) return fel(new Error('Ofullständig fil: ' + n + ' av ' + total + ' byte'));
        fs.renameSync(tmp, MAL);
        ok({ adress, slutadress: u.toString(), uttag: new Date().toISOString(), lastModified: svar.headers['last-modified'] || null,
             byte: n, sha256: hash.digest('hex'), fil: MAL });
      });
      svar.on('error', fel); ut.on('error', fel);
    }).on('error', fel);
  });
}

hamta(ADRESS, 0).then((r) => {
  fs.writeFileSync(path.join(MAPP, 'hamtning.json'), JSON.stringify(r, null, 2));
  console.log('KLAR', JSON.stringify(r, null, 2));
}).catch((e) => { console.error('HÄMTNINGEN MISSLYCKADES:', e.message); process.exit(1); });
