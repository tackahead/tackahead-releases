// NYTT i v147: klippning av landpolygoner mot en rektangel (kustdatan, steg 2). Ren JS, inga beroenden.
// Samma text (mellan markeringarna KLIPP-START och KLIPP-SLUT) ligger ordagrant i boss-offshore-routing_125.html (NYTT i v149: var
// planerat för _124 i v147); prov_v149.js kontrollerar att de är lika. Byggskriptet klipper OSM-datan till INSIDAN av rutan, appen klipper Natural Earth till UTSIDAN
// av samma ruta. Rutan räknas sluten: en punkt på rutans kant hör till insidan.
// Varför inte Sutherland–Hodgman: den metoden binder ihop landbitar längs klipplinjen med kanter tvärs över vattnet (t.ex.
// Skagerrak vid 9° O), och en sådan kant skulle landkontrollen läsa som kust. Här klipps varje ring i kedjor (de delar som
// ska behållas), och kedjorna binds ihop längs rutans kant bara där polygonens insida ligger, i den riktning som håller insidan
// till vänster (moturs runt rutan för insidan, medurs för utsidan). Resultatet är riktiga polygoner utan kanter genom vatten.
// KLIPP-START
// NYTT i v147: växande Float64-lista (x, y växelvis).
function kustKlippLista() { return { a: new Float64Array(64), n: 0 }; }
function kustKlippLagg(L, x, y) {
  if (L.n >= 2 && L.a[L.n - 2] === x && L.a[L.n - 1] === y) return;   // samma punkt två gånger i rad läggs inte till
  if (L.n + 2 > L.a.length) { const b = new Float64Array(L.a.length * 2); b.set(L.a); L.a = b; }
  L.a[L.n++] = x; L.a[L.n++] = y;
}
// NYTT i v147: läget längs rutans kant (0 i sydvästra hörnet, ökar moturs: syd, ost, nord, väst). Punkten måste ligga på kanten.
function kustKlippOmkrets(R, x, y) {
  const W = R.x1 - R.x0, H = R.y1 - R.y0;
  if (y === R.y0) return x - R.x0;
  if (x === R.x1) return W + (y - R.y0);
  if (y === R.y1) return W + H + (R.x1 - x);
  if (x === R.x0) return 2 * W + H + (R.y1 - y);
  return NaN;
}
function kustKlippPaKant(R, x, y) {
  return ((x === R.x0 || x === R.x1) && y >= R.y0 && y <= R.y1) || ((y === R.y0 || y === R.y1) && x >= R.x0 && x <= R.x1);
}
// NYTT i v147: punkten vid t längs A→B, lagd exakt på rutans sida `sida` (0 väst, 1 ost, 2 syd, 3 nord).
function kustKlippPunkt(R, ax, ay, bx, by, t, sida, ut) {
  if (t === 0) { ut[0] = ax; ut[1] = ay; return; }
  if (t === 1) { ut[0] = bx; ut[1] = by; return; }
  const kl = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  if (sida === 0) { ut[0] = R.x0; ut[1] = kl(ay + t * (by - ay), R.y0, R.y1); }
  else if (sida === 1) { ut[0] = R.x1; ut[1] = kl(ay + t * (by - ay), R.y0, R.y1); }
  else if (sida === 2) { ut[1] = R.y0; ut[0] = kl(ax + t * (bx - ax), R.x0, R.x1); }
  else { ut[1] = R.y1; ut[0] = kl(ax + t * (bx - ax), R.x0, R.x1); }
}
// NYTT i v147: klipper EN ring strömmande. Punkterna läggs in en i taget med punkt(x, y), ringen sluten (sista = första).
// inne = true behåller delen i rutan, false delen utanför. slut() ger { hel, kedjor, area, test, paritet }:
//   hel     Float64Array med hela ringen om allt behålls, annars null
//   kedjor  [{ p: Float64Array, sIn, sUt }] delarna som behålls, från en punkt på rutans kant till en annan
//   area    ringens dubbla signerade area (positiv = moturs i planet longitud, latitud)
//   paritet sant om testpunkten (rutans sydkant, mitten) ligger innanför ringen (jämnt/udda, samma regel som pointInRing())
function kustKlippRing(R, inne) {
  const tx = (R.x0 + R.x1) / 2, ty = R.y0;
  const kedjor = [];
  let akt = null, forstaOppen = false, forsta = null, n = 0, ax = 0, ay = 0, x0 = 0, y0 = 0, area = 0, paritet = false;
  let hela = kustKlippLista(), helaOk = true;   // hela ringen sparas bara så länge allt behålls
  const P = [0, 0];
  const startaKedja = (x, y, oppen) => {
    akt = { L: kustKlippLista(), sIn: oppen ? NaN : kustKlippOmkrets(R, x, y), sUt: NaN };
    if (!oppen && !(akt.sIn === akt.sIn)) throw new Error('kustKlipp: kedjan börjar inte på rutans kant');
    kustKlippLagg(akt.L, x, y);
    if (kedjor.length === 0 && oppen) forstaOppen = true;
    kedjor.push(akt);
  };
  const slutaKedja = (x, y) => {
    akt.sUt = kustKlippOmkrets(R, x, y);
    if (!(akt.sUt === akt.sUt)) throw new Error('kustKlipp: kedjan slutar inte på rutans kant');
    akt = null;
  };
  const kant = (bx, by) => {
    // Delen av A→B som ligger i den slutna rutan (Liang–Barsky), [t0, t1] med sidorna s0 och s1
    let t0 = 0, t1 = 1, s0 = -1, s1 = -1, inneDel = true;
    if ((ax < R.x0 && bx < R.x0) || (ax > R.x1 && bx > R.x1) || (ay < R.y0 && by < R.y0) || (ay > R.y1 && by > R.y1)) inneDel = false;   // snabbväg: långt från rutan
    else if (!(ax > R.x0 && ax < R.x1 && bx > R.x0 && bx < R.x1 && ay > R.y0 && ay < R.y1 && by > R.y0 && by < R.y1)) {   // inte helt inne: räkna
      const dx = bx - ax, dy = by - ay;
      const pp = [-dx, dx, -dy, dy], qq = [ax - R.x0, R.x1 - ax, ay - R.y0, R.y1 - ay];
      for (let i = 0; i < 4; i++) {
        if (pp[i] === 0) { if (qq[i] < 0) { inneDel = false; break; } continue; }
        const r = qq[i] / pp[i];
        if (pp[i] < 0) { if (r > t0) { t0 = r; s0 = i; } } else if (r < t1) { t1 = r; s1 = i; }
      }
    }
    if (inneDel && !(t0 < t1)) inneDel = false;   // ingen del eller bara en punkt (hörn som nuddas) räknas som utanför
    // Delarna som behålls, i ordning längs kanten: [ta, sa, tb, sb]
    const delar = [];
    if (inne) { if (inneDel) delar.push([t0, s0, t1, s1]); }
    else if (!inneDel) delar.push([0, -1, 1, -1]);
    else { if (t0 > 0) delar.push([0, -1, t0, s0]); if (t1 < 1) delar.push([t1, s1, 1, -1]); }
    if (akt && !(delar.length && delar[0][0] === 0)) slutaKedja(ax, ay);
    for (const [ta, sa, tb, sb] of delar) {
      // En kedja som börjar i ringens första punkt kan fortsätta från ringens slut: den räknas som öppen tills ringen är slut
      if (!akt) { kustKlippPunkt(R, ax, ay, bx, by, ta, sa, P); startaKedja(P[0], P[1], n === 1 && ta === 0); }
      kustKlippPunkt(R, ax, ay, bx, by, tb, sb, P);
      kustKlippLagg(akt.L, P[0], P[1]);
      if (tb < 1) slutaKedja(P[0], P[1]);
    }
    if (helaOk && !(delar.length === 1 && delar[0][0] === 0 && delar[0][2] === 1)) helaOk = false;
  };
  return {
    punkt(x, y) {
      if (n === 0) { x0 = x; y0 = y; }
      else {
        area += ax * y - x * ay;
        if (((ay > ty) !== (y > ty)) && (tx < (x - ax) * (ty - ay) / (y - ay) + ax)) paritet = !paritet;
        kant(x, y);
      }
      if (helaOk) kustKlippLagg(hela, x, y);
      ax = x; ay = y; n++;
    },
    slut() {
      if (n > 0 && (ax !== x0 || ay !== y0)) this.punkt(x0, y0);   // stäng ringen om den inte var sluten
      let hel = null, ut = [];
      if (helaOk && kedjor.length === 1 && akt === kedjor[0] && forstaOppen) {
        hel = hela.a.slice(0, hela.n);
        if (hel.length >= 2 && (hel[0] !== hel[hel.length - 2] || hel[1] !== hel[hel.length - 1])) { const h2 = new Float64Array(hel.length + 2); h2.set(hel); h2[hel.length] = hel[0]; h2[hel.length + 1] = hel[1]; hel = h2; }
      } else {
        if (akt) {
          // Ringen slutade mitt i en kedja: den hör ihop med den första kedjan (som då började mitt i ringen)
          if (forstaOppen && kedjor[0] !== akt) {
            const f = kedjor.shift();
            for (let i = 0; i < f.L.n; i += 2) kustKlippLagg(akt.L, f.L.a[i], f.L.a[i + 1]);
            akt.sUt = f.sUt;
            akt = null;
          } else if (!forstaOppen) {
            slutaKedja(x0, y0);   // första punkten ligger på rutans kant och första kanten går ut: kedjan slutar där
          } else throw new Error('kustKlipp: ringen slutade mitt i en kedja utan början');
        } else if (forstaOppen) {
          kedjor[0].sIn = kustKlippOmkrets(R, x0, y0);
          if (!(kedjor[0].sIn === kedjor[0].sIn)) throw new Error('kustKlipp: första kedjan börjar inte på rutans kant');
        }
        for (const k of kedjor) ut.push({ p: k.L.a.slice(0, k.L.n), sIn: k.sIn, sUt: k.sUt });
      }
      return { hel, kedjor: ut, area, paritet };
    },
  };
}
// NYTT i v147: dubbla signerade arean och punkt-i-ring (samma halvöppna regel som pointInRing()) för en Float64-ring.
function kustKlippArea(f) { let a = 0; for (let i = 0; i + 3 < f.length; i += 2) a += f[i] * f[i + 3] - f[i + 2] * f[i + 1]; return a; }
function kustKlippIRing(f, x, y) {
  let inne = false;
  for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
    const xi = f[i], yi = f[i + 1], xj = f[j], yj = f[j + 1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inne = !inne;
  }
  return inne;
}
function kustKlippVand(f) { const g = new Float64Array(f.length); for (let i = 0; i < f.length; i += 2) { g[i] = f[f.length - 2 - i]; g[i + 1] = f[f.length - 1 - i]; } return g; }
// NYTT i v147: tar bort upprepade punkter och spetsar (A, B, A) i en sluten ring. Ger null om ringen blir för liten eller utan area.
function kustKlippStada(f) {
  const L = [];
  for (let i = 0; i + 1 < f.length - 2; i += 2) {   // utan slutpunkten
    const x = f[i], y = f[i + 1];
    if (L.length >= 2 && L[L.length - 2] === x && L[L.length - 1] === y) continue;
    L.push(x, y);
    while (L.length >= 6 && L[L.length - 6] === L[L.length - 2] && L[L.length - 5] === L[L.length - 1]) L.splice(L.length - 4, 4);
  }
  let andrat = true;
  while (andrat && L.length >= 6) {   // samma sak runt skarven (sista – första)
    andrat = false;
    const m = L.length;
    if (L[m - 2] === L[0] && L[m - 1] === L[1]) { L.splice(m - 2, 2); andrat = true; continue; }
    if (L[m - 2] === L[2] && L[m - 1] === L[3]) { L.splice(0, 2); L.splice(L.length - 2, 2); andrat = true; continue; }
    if (L[m - 4] === L[0] && L[m - 3] === L[1]) { L.splice(m - 2, 2); L.splice(m - 4, 2); andrat = true; continue; }
  }
  if (L.length < 6) return null;
  L.push(L[0], L[1]);
  const g = Float64Array.from(L);
  return kustKlippArea(g) === 0 ? null : g;
}
// NYTT i v147: bygger färdiga polygoner av en polygons klippta ringar. res: resultaten av kustKlippRing().slut(), ring 0 = yttre.
// Ringarnas riktning normaliseras först (yttre moturs, hål medurs), så att insidan alltid ligger till vänster.
// Ger [{ rings: [Float64Array, ...] }] (yttre ring först) och räknar avvikelser i stat (hål utan yttre ring).
function kustKlippBygg(res, R, inne, stat) {
  const W = R.x1 - R.x0, H = R.y1 - R.y0, P = 2 * (W + H);
  const hornS = [0, W, W + H, 2 * W + H], hornXY = [[R.x0, R.y0], [R.x1, R.y0], [R.x1, R.y1], [R.x0, R.y1]];
  const hela = [], kedjor = [];
  let paritet = false;
  res.forEach((r, i) => {
    const ska = i === 0 ? r.area > 0 : r.area < 0;   // önskad riktning: yttre moturs, hål medurs
    const vand = r.area !== 0 && !ska;
    if (r.paritet) paritet = !paritet;
    if (r.hel) hela.push(vand ? kustKlippVand(r.hel) : r.hel);
    for (const k of r.kedjor) kedjor.push(vand ? { p: kustKlippVand(k.p), sIn: k.sUt, sUt: k.sIn, anv: false } : { p: k.p, sIn: k.sIn, sUt: k.sUt, anv: false });
  });
  const ringar = [];
  for (const h of hela) { const g = kustKlippStada(h); if (g) ringar.push(g); }
  if (kedjor.length) {
    const mod = (v) => ((v % P) + P) % P;
    for (const k0 of kedjor) {
      if (k0.anv) continue;
      const L = kustKlippLista();
      let k = k0, varv = 0;
      k0.anv = true;
      for (;;) {
        for (let i = 0; i < k.p.length; i += 2) kustKlippLagg(L, k.p[i], k.p[i + 1]);
        // Nästa kedja längs rutans kant: moturs för insidan, medurs för utsidan
        let bast = null, bastD = Infinity;
        for (const d of kedjor) {
          if (d.anv && d !== k0) continue;
          const dd = inne ? mod(d.sIn - k.sUt) : mod(k.sUt - d.sIn);
          if (dd < bastD) { bastD = dd; bast = d; }
        }
        if (!bast) throw new Error('kustKlipp: ingen fortsättning längs rutans kant');
        // Hörnen som passeras på vägen
        const hornIOrdning = [];
        for (let h = 0; h < 4; h++) {
          const dh = inne ? mod(hornS[h] - k.sUt) : mod(k.sUt - hornS[h]);
          if (dh > 0 && dh < bastD) hornIOrdning.push([dh, h]);
        }
        hornIOrdning.sort((a, b) => a[0] - b[0]);
        for (const [, h] of hornIOrdning) kustKlippLagg(L, hornXY[h][0], hornXY[h][1]);
        if (bast === k0) break;
        bast.anv = true; k = bast;
        if (++varv > kedjor.length + 1) throw new Error('kustKlipp: kedjorna går inte att sluta');
      }
      const f = L.a.slice(0, L.n);
      // Sluten: lägg till första punkten sist (kustKlippLagg hoppar över dubbletter, så gör det direkt här)
      const g0 = new Float64Array(f.length + 2); g0.set(f); g0[f.length] = f[0]; g0[f.length + 1] = f[1];
      const g = kustKlippStada(g0);
      if (g) ringar.push(g);
    }
  } else {
    // Ingen ring korsar rutans kant: rutans kant ligger helt inne i polygonen eller helt utanför (testpunkten avgör)
    if (paritet) {
      const ruta = Float64Array.from(inne ? [R.x0, R.y0, R.x1, R.y0, R.x1, R.y1, R.x0, R.y1, R.x0, R.y0] : [R.x0, R.y0, R.x0, R.y1, R.x1, R.y1, R.x1, R.y0, R.x0, R.y0]);
      ringar.push(ruta);
    }
  }
  // Yttre ringar (moturs) och hål (medurs); varje hål läggs i den minsta yttre ring som innehåller det
  const yttre = [], hal = [];
  for (const g of ringar) (kustKlippArea(g) > 0 ? yttre : hal).push(g);
  const ut = yttre.map((g) => ({ rings: [g], a: kustKlippArea(g) }));
  for (const h of hal) {
    let tx = NaN, ty = NaN;
    for (let i = 0; i < h.length; i += 2) if (!kustKlippPaKant(R, h[i], h[i + 1])) { tx = h[i]; ty = h[i + 1]; break; }
    if (!(tx === tx)) { tx = (R.x0 + R.x1) / 2; ty = (R.y0 + R.y1) / 2; }
    let bast = null;
    for (const p of ut) if ((!bast || p.a < bast.a) && kustKlippIRing(p.rings[0], tx, ty)) bast = p;
    if (bast) bast.rings.push(h); else if (stat) stat.halUtanYttre = (stat.halUtanYttre || 0) + 1;
  }
  return ut.map((p) => ({ rings: p.rings }));
}
// NYTT i v147: hela klippningen för en polygon med ringar som listor [[x, y], ...] (appens form). Ger polygoner i samma form.
function kustKlippPolygon(rings, R, inne, stat) {
  const res = rings.map((ring) => { const k = kustKlippRing(R, inne); for (const q of ring) k.punkt(q[0], q[1]); return k.slut(); });
  return kustKlippBygg(res, R, inne, stat).map((p) => ({ rings: p.rings.map((f) => { const r = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); return r; }) }));
}
// KLIPP-SLUT
if (typeof module !== 'undefined') module.exports = { kustKlippRing, kustKlippBygg, kustKlippPolygon, kustKlippArea, kustKlippIRing, kustKlippStada, kustKlippPaKant };
