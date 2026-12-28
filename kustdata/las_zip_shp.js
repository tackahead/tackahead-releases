// NYTT i v147: läser en shapefil (.shp) direkt ur zip-arkivet, strömmande, utan att packa upp något på disk och utan att köra
// något ur arkivet. Bara Node:s egna moduler (fs, zlib). Används av bygg_kustdata.js.
'use strict';
const fs = require('fs');
const zlib = require('zlib');

// Zip-katalogen: hittar posten vars namn slutar på `slut` och ger { namn, metod, komprimerad, okomprimerad, dataStart }.
function zipPost(fil, slut) {
  const fd = fs.openSync(fil, 'r');
  try {
    const storlek = fs.fstatSync(fd).size;
    const svans = Buffer.alloc(Math.min(storlek, 65536 + 22));
    fs.readSync(fd, svans, 0, svans.length, storlek - svans.length);
    let eocd = -1;
    for (let i = svans.length - 22; i >= 0; i--) if (svans.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('zip: hittar inte katalogens slut');
    let antal = svans.readUInt16LE(eocd + 10), kStorlek = svans.readUInt32LE(eocd + 12), kStart = svans.readUInt32LE(eocd + 16);
    if (kStart === 0xFFFFFFFF || antal === 0xFFFF) {   // zip64
      const loc = eocd - 20;
      if (svans.readUInt32LE(loc) !== 0x07064b50) throw new Error('zip64: saknar lokaliserare');
      const z64 = Number(svans.readBigUInt64LE(loc + 8));
      const b = Buffer.alloc(56); fs.readSync(fd, b, 0, 56, z64);
      antal = Number(b.readBigUInt64LE(32)); kStorlek = Number(b.readBigUInt64LE(40)); kStart = Number(b.readBigUInt64LE(48));
    }
    const kat = Buffer.alloc(kStorlek); fs.readSync(fd, kat, 0, kStorlek, kStart);
    const poster = [];
    for (let p = 0, i = 0; i < antal; i++) {
      if (kat.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: trasig katalog');
      const metod = kat.readUInt16LE(p + 10);
      let komp = kat.readUInt32LE(p + 20), okomp = kat.readUInt32LE(p + 24);
      const nl = kat.readUInt16LE(p + 28), el = kat.readUInt16LE(p + 30), cl = kat.readUInt16LE(p + 32);
      let lokal = kat.readUInt32LE(p + 42);
      const namn = kat.toString('utf8', p + 46, p + 46 + nl);
      // zip64-tillägg
      let e = p + 46 + nl;
      const eSlut = e + el;
      while (e + 4 <= eSlut) {
        const id = kat.readUInt16LE(e), len = kat.readUInt16LE(e + 2);
        if (id === 1) {
          let q = e + 4;
          if (okomp === 0xFFFFFFFF) { okomp = Number(kat.readBigUInt64LE(q)); q += 8; }
          if (komp === 0xFFFFFFFF) { komp = Number(kat.readBigUInt64LE(q)); q += 8; }
          if (lokal === 0xFFFFFFFF) { lokal = Number(kat.readBigUInt64LE(q)); q += 8; }
        }
        e += 4 + len;
      }
      poster.push({ namn, metod, komp, okomp, lokal });
      p += 46 + nl + el + cl;
    }
    const post = poster.find((x) => x.namn.toLowerCase().endsWith(slut));
    if (!post) throw new Error('zip: ingen post slutar på ' + slut + ' (finns: ' + poster.map((x) => x.namn).join(', ') + ')');
    const lh = Buffer.alloc(30); fs.readSync(fd, lh, 0, 30, post.lokal);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('zip: trasigt lokalt huvud');
    post.dataStart = post.lokal + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    post.allaNamn = poster.map((x) => x.namn);
    return post;
  } finally { fs.closeSync(fd); }
}

// Byteläsare över en ström: las(n) ger en Buffer med exakt n byte, hoppa(n) slänger n byte. Båda asynkrona.
function byteLasare(strom) {
  const it = strom[Symbol.asyncIterator]();
  let bit = Buffer.alloc(0), pos = 0, slut = false;
  async function fyll() {
    if (slut) return false;
    const r = await it.next();
    if (r.done) { slut = true; return false; }
    bit = pos < bit.length ? Buffer.concat([bit.subarray(pos), r.value]) : r.value;
    pos = 0;
    return true;
  }
  return {
    async las(n) {
      while (bit.length - pos < n) if (!(await fyll())) return null;
      const b = bit.subarray(pos, pos + n); pos += n; return b;
    },
    async hoppa(n) {
      while (n > 0) {
        const har = bit.length - pos;
        if (har >= n) { pos += n; return true; }
        n -= har; pos = bit.length;
        if (!(await fyll())) return false;
      }
      return true;
    },
  };
}

// Går igenom alla polygonposter. For varje post anropas valj(bbox) -> sant om posten ska läsas; i så fall anropas
// post(info, delar, punkter) där punkter(fn) matar fn(delIndex, x, y) för varje punkt i ordning, och slutDel(delIndex) efter varje del.
async function lasShp(fil, valj, post) {
  const z = zipPost(fil, '.shp');
  if (z.metod !== 8 && z.metod !== 0) throw new Error('zip: okänd komprimering ' + z.metod);
  const rå = fs.createReadStream(fil, { start: z.dataStart, end: z.dataStart + z.komp - 1, highWaterMark: 1 << 20 });
  const strom = z.metod === 8 ? rå.pipe(zlib.createInflateRaw({ chunkSize: 1 << 20 })) : rå;
  const L = byteLasare(strom);
  const huvud = await L.las(100);
  if (!huvud || huvud.readInt32BE(0) !== 9994) throw new Error('shp: inte en shapefil');
  const typ = huvud.readInt32LE(32);
  let antal = 0, lasta = 0;
  for (;;) {
    const rh = await L.las(8);
    if (!rh) break;
    const len = rh.readInt32BE(4) * 2;
    const b = await L.las(Math.min(len, 44));
    const st = b.readInt32LE(0);
    antal++;
    if (st !== 5 || len < 44) { await L.hoppa(len - b.length); continue; }
    const bbox = [b.readDoubleLE(4), b.readDoubleLE(12), b.readDoubleLE(20), b.readDoubleLE(28)];   // xmin ymin xmax ymax
    const nDelar = b.readInt32LE(36), nPunkter = b.readInt32LE(40);
    if (!valj(bbox)) { await L.hoppa(len - 44); continue; }
    lasta++;
    const db = await L.las(4 * nDelar);
    const delar = []; for (let i = 0; i < nDelar; i++) delar.push(db.readInt32LE(4 * i));
    await post({ nr: antal, bbox, nDelar, nPunkter }, delar, async (fn, slutDel) => {
      let i = 0, del = 0, nasta = nDelar > 1 ? delar[1] : nPunkter;
      const BLOCK = 4096;
      while (i < nPunkter) {
        const m = Math.min(BLOCK, nPunkter - i);
        const pb = await L.las(16 * m);
        for (let k = 0; k < m; k++, i++) {
          while (i >= nasta) { slutDel(del); del++; nasta = del + 1 < nDelar ? delar[del + 1] : nPunkter; }
          fn(del, pb.readDoubleLE(16 * k), pb.readDoubleLE(16 * k + 8));
        }
      }
      slutDel(del);
    });
  }
  return { typ, antal, lasta, zip: z };
}

module.exports = { zipPost, lasShp };
