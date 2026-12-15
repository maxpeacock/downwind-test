// Seegang als Summe gerichteter Einzelwellen (Tiefwasser, lineare Theorie).
// Dieselben Wellen werden von der Grafik (Shader) und von der Physik (hier) ausgewertet.
//
// Konvention: y zeigt nach oben. Der Wind weht in Richtung -z.
// Ein Richtungswinkel th ergibt den Vektor (sin th, -cos th) in (x, z).

export const G = 9.81;

export const NS = 6;   // Swell-Komponenten
export const NW = 58;  // Windsee, als Geometrie dargestellt
export const ND = 40;  // feine Windsee, nur in der Beleuchtung
export const NG = NS + NW;
export const NT = NG + ND;

const TWO_PI = Math.PI * 2;
const LAMBDA_GEO_MIN = 1.2;    // kürzeste Welle in der Geometrie (m)
const LAMBDA_DETAIL_MIN = 0.06; // kürzeste Welle in der Beleuchtung (m)
const LAMBDA_SMOOTH_MIN = 3.0; // kürzeste Welle, der der Fahrer in der Höhe folgt (m)

// Die feinen Wellen werden je Bild in eine kachelbare Textur gerechnet. Damit sie an den Kachelrändern
// nahtlos anschließen, passen ihre Wellenzahlen genau in die Kachel. Zwei Kachelgrößen im Wechsel,
// damit sich das Muster nicht schon nach wenigen Metern wiederholt.
export const TILE_A = 8.0;
export const TILE_B = 5.5;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Näherung der inversen Normalverteilung (Tukey-Lambda), genügt für die Richtungsstreuung.
function invNorm(u) {
  return 4.91 * (Math.pow(u, 0.14) - Math.pow(1 - u, 0.14));
}

function shuffledNormals(n, rnd) {
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) z[i] = invNorm((i + 0.5) / n);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = z[i]; z[i] = z[j]; z[j] = tmp;
  }
  return z;
}

// JONSWAP-Spektrum S(w) in m^2 s.
function jonswap(w, wp, alpha, gamma) {
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) * (w - wp)) / (2 * sigma * sigma * wp * wp));
  return (alpha * G * G) / Math.pow(w, 5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(gamma, r);
}

export const DEFAULT_CONDITIONS = {
  windKn: 22,       // Windgeschwindigkeit in Knoten
  fetchKm: 40,      // Windwirklänge in km
  swellH: 0.6,      // signifikante Höhe des Grundswells in m
  swellT: 9,        // Periode des Grundswells in s
  swellDirDeg: 15,  // Richtung des Swells relativ zum Wind in Grad
  steep: 1.0,       // Faktor auf die Höhe der Windsee: steilere See, etwa bei Strömung gegen den Wind
  chop: 0.8,        // Zuspitzung der Kämme (0 = Sinus, 1 = volle Trochoide)
  seed: 7,
};

const SH = { ks: 1, lim: 1, brk: 0, depth: 99 };

export class WaveField {
  constructor() {
    this.dx = new Float64Array(NT);
    this.dz = new Float64Array(NT);
    this.k = new Float64Array(NT);
    this.amp = new Float64Array(NT);
    this.omega = new Float64Array(NT);
    this.phi = new Float64Array(NT);
    // Für den Shader: A = (dx, dz, k, amp), B = (omega, Phase am Fahrer, Restvarianz, Phase am Weltursprung)
    this.A = new Float32Array(NT * 4);
    this.B = new Float32Array(NT * 4);
    this.chop = 0.8;
    this.nSmooth = NG;
    // Wassertiefe an einem Ort in Metern (setzt ein Spot mit Riff); null = überall tiefes Wasser
    this.depthAt = null;
    // Rückstand des Swells über flachem Grund als Phasenwinkel (siehe spot.js); null = keiner
    this.lagAt = null;
    this.kSwell = 0.04; this.hsSwell = 0.6; this.swellSum = 0.3;
    this.surfWind = 0.4;   // Anteil der Windsee an der Höhe, ab der eine Welle über flachem Grund bricht (je Spot)
    // Brechregel und schräges Auflaufen (je Spot, siehe shoal und breaking):
    this.kamphuis = false; // false: bricht bei Höhe = 0,78 * Tiefe; true: Brechhöhe nach Kamphuis (1991)
    this.incAt = null;     // Kosinus des Winkels, unter dem die See auf das Ufer zuläuft (1 = senkrecht), als Funktion des Orts
    // Ab dieser Tiefe zum Ufer hin dreht die See ein und verliert dabei Höhe (m). Mit 6 m behält sie auf der
    // Strecke (5 bis 10 m tief) ihre volle Höhe und wird erst zum Strand hin kleiner.
    this.refDepth = 6;
    this.kPeak = 0.17;     // Wellenzahl der Windsee an der Spitze des Spektrums
    this.stats = {};
    this.configure(DEFAULT_CONDITIONS);
  }

  configure(c) {
    this.conditions = { ...c };
    const rnd = mulberry32(c.seed | 0);
    this.chop = c.chop;

    // Feste Zufallswerte je Index, damit sich das Bild beim Verstellen nur stetig ändert.
    const zWind = shuffledNormals(NW, rnd);
    const zDetail = shuffledNormals(ND, rnd);
    const zSwell = shuffledNormals(NS, rnd);
    const jitter = new Float64Array(NT);
    for (let i = 0; i < NT; i++) { jitter[i] = rnd(); this.phi[i] = rnd() * TWO_PI; }

    // --- Windsee -----------------------------------------------------------
    const U = Math.max(c.windKn * 0.5144, 1.5);
    const F = Math.max(c.fetchKm, 1) * 1000;
    const wpPM = (0.855 * G) / U;                 // voll entwickelte See
    const wpFetch = 22 * Math.cbrt((G * G) / (U * F));
    const wp = Math.max(wpFetch, wpPM);
    const alpha = Math.max(0.076 * Math.pow((U * U) / (F * G), 0.22), 0.0081);
    const dev = Math.min(Math.max((wp / wpPM - 1) / 0.3, 0), 1);
    const gamma = 1 + 2.3 * dev;

    const wGeoMax = Math.sqrt((G * TWO_PI) / LAMBDA_GEO_MIN);
    const wDetMax = Math.sqrt((G * TWO_PI) / LAMBDA_DETAIL_MIN);
    const wLo = Math.min(0.72 * wp, wGeoMax * 0.5);

    const spreadPeak = 11; // Exponent der cos^2s-Verteilung an der Spitze
    const setWind = (idx, w, dw, z) => {
      const S = jonswap(w, wp, alpha, gamma);
      const a = Math.sqrt(2 * S * dw) * (c.steep ?? 1);
      const rel = w / wp;
      const s = spreadPeak * (rel < 1 ? Math.pow(rel, 5) : Math.pow(rel, -2.5));
      const sig = Math.min(Math.sqrt(2 / (s + 1)), 0.85);
      const th = Math.max(-1.45, Math.min(1.45, sig * z));
      this._set(idx, th, w, a);
    };

    // Geometrie-Wellen: dichter um die Spitze des Spektrums
    const edge = (u) => wLo * Math.pow(wGeoMax / wLo, Math.pow(u, 1.3));
    for (let j = 0; j < NW; j++) {
      const w0 = edge(j / NW), w1 = edge((j + 1) / NW);
      const w = w0 + (w1 - w0) * (0.25 + 0.5 * jitter[NS + j]);
      setWind(NS + j, w, w1 - w0, zWind[j]);
    }
    // Detail-Wellen, auf die Kachel gerundet (gerade Nummern Kachel A, ungerade Kachel B)
    const edgeD = (u) => wGeoMax * Math.pow(wDetMax / wGeoMax, u);
    for (let j = 0; j < ND; j++) {
      const w0 = edgeD(j / ND), w1 = edgeD((j + 1) / ND);
      const w = w0 + (w1 - w0) * (0.25 + 0.5 * jitter[NG + j]);
      const i = NG + j;
      setWind(i, w, w1 - w0, zDetail[j]);
      const unit = TWO_PI / (j % 2 === 0 ? TILE_A : TILE_B);
      let nx = Math.round((this.k[i] * this.dx[i]) / unit), nz = Math.round((this.k[i] * this.dz[i]) / unit);
      if (nx === 0 && nz === 0) nz = -1;
      const kx = nx * unit, kz = nz * unit, k = Math.hypot(kx, kz);
      this._setVector(i, kx / k, kz / k, k, Math.sqrt(G * k), this.amp[i]);
    }

    // --- Grundswell: schmalbandig in Frequenz und Richtung -----------------
    const wS = TWO_PI / Math.max(c.swellT, 3);
    const thS = (c.swellDirDeg * Math.PI) / 180;
    let sumW = 0;
    const wgt = new Float64Array(NS);
    for (let j = 0; j < NS; j++) {
      const off = ((j + 0.5) / NS - 0.5) * 2; // -1..1
      wgt[j] = Math.exp(-2 * off * off);
      sumW += wgt[j];
    }
    const m0S = Math.pow(c.swellH / 4, 2);
    for (let j = 0; j < NS; j++) {
      const off = ((j + 0.5) / NS - 0.5) * 2;
      const w = wS * (1 + 0.07 * off);
      const a = Math.sqrt((2 * m0S * wgt[j]) / sumW);
      this._set(j, thS + 0.09 * zSwell[j], w, a);
    }

    // Wellen, denen der Fahrer in der Höhe folgt: Swell + Windsee bis zur Grenzwellenlänge
    this.nSmooth = NG;
    for (let i = NS; i < NG; i++) {
      if (TWO_PI / this.k[i] < LAMBDA_SMOOTH_MIN) { this.nSmooth = i; break; }
    }

    // Steilheitsvarianz der Geometrie-Wellen ab Index i (für den Shader: was er weglässt, wird Rauheit)
    let tail = 0;
    for (let i = NG - 1; i >= 0; i--) {
      const W = this.k[i] * this.amp[i];
      tail += 0.5 * W * W;
      this.B[i * 4 + 2] = tail;
    }

    // Kennwerte
    let m0 = 0, m0Wind = 0, mss = 0, mssGeo = 0, wVar = 0;
    for (let i = 0; i < NT; i++) {
      const e = 0.5 * this.amp[i] * this.amp[i];
      m0 += e;
      if (i >= NS) m0Wind += e;
      mss += e * this.k[i] * this.k[i];
      if (i < NG) { wVar += e * this.omega[i] * this.omega[i]; mssGeo += e * this.k[i] * this.k[i]; }
    }
    const kp = (wp * wp) / G;
    this.kSwell = (wS * wS) / G; this.hsSwell = c.swellH; this.kPeak = kp;
    this.swellSum = 0; for (let j = 0; j < NS; j++) this.swellSum += this.amp[j];
    this.stats = {
      windMs: U,
      hs: 4 * Math.sqrt(m0),
      hsWind: 4 * Math.sqrt(m0Wind),
      tp: TWO_PI / wp,
      lambdaP: TWO_PI / kp,
      cp: G / wp,
      swellC: G / wS,
      swellLambda: (TWO_PI * G) / (wS * wS),
      slopeRms: Math.sqrt(mss),
      slopeRmsGeo: Math.sqrt(mssGeo),
      wRms: Math.sqrt(wVar), // Effektivwert der vertikalen Wassergeschwindigkeit
    };
    return this.stats;
  }

  _set(i, th, w, a) {
    this._setVector(i, Math.sin(th), -Math.cos(th), (w * w) / G, w, a);
  }

  _setVector(i, dx, dz, k, w, a) {
    this.dx[i] = dx;
    this.dz[i] = dz;
    this.k[i] = k;
    this.omega[i] = w;
    this.amp[i] = a;
    this.A[i * 4] = dx;
    this.A[i * 4 + 1] = dz;
    this.A[i * 4 + 2] = k;
    this.A[i * 4 + 3] = a;
    this.B[i * 4] = w;
  }

  // Phasen für den Shader, bezogen auf den Ursprung (ox, oz). Hier in doppelter Genauigkeit,
  // damit der Shader nur mit kleinen lokalen Koordinaten rechnen muss.
  updatePhases(ox, oz, t) {
    for (let i = 0; i < NT; i++) {
      let p = this.k[i] * (this.dx[i] * ox + this.dz[i] * oz) - this.omega[i] * t + this.phi[i];
      p -= Math.floor(p / TWO_PI) * TWO_PI;
      this.B[i * 4 + 1] = p;
      if (i >= NG) {
        // Für die Kachel-Textur: Phase am Weltursprung
        let pw = this.phi[i] - this.omega[i] * t;
        pw -= Math.floor(pw / TWO_PI) * TWO_PI;
        this.B[i * 4 + 3] = pw;
      }
    }
  }

  // Flachwasser: wie der Grund die Wellen in der Wassertiefe d verändert.
  //  ks  = Faktor auf den Swell: Aufsteilen (lange Wellen werden über flachem Grund höher) mal Höhenverlust
  //        beim Eindrehen,
  //  kw  = Faktor auf die Windsee: Höhenverlust beim Eindrehen,
  //  lim = Dämpfung aller Wellen, sobald sie höher wären, als das Wasser tragen kann (sie brechen),
  //  brk = wie nah die See dort an dieser Grenze ist (0 = frei, 1 = Brandung).
  // cos0 ist der Kosinus des Winkels zwischen Laufrichtung und der Senkrechten aufs Ufer. Läuft die See
  // schräg auf, dreht sie zum Ufer ein (Snellius) und ihre Kämme ziehen sich in die Länge: Die Höhe sinkt
  // um sqrt(cos0 / cos(Winkel in der Tiefe d)). Gerechnet wird ab der Tiefe refDepth zum Ufer hin.
  // Der Shader rechnet dieselben Formeln (ocean.js), damit Bild und Physik übereinstimmen.
  shoal(d, o, cos0 = 1) {
    let ks = Math.min(Math.max(0.707 * Math.pow(Math.max(this.kSwell * d, 1e-3), -0.25), 1), 2), kw = 1;
    if (cos0 < 0.999) {
      const s2 = 1 - cos0 * cos0, dd = Math.min(d, this.refDepth);
      const turn = (k) => Math.sqrt(cos0 / Math.sqrt(Math.max(1 - s2 * Math.tanh(k * dd) / Math.tanh(k * this.refDepth), 1e-3)));
      ks *= turn(this.kSwell); kw = turn(this.kPeak);
    }
    const hsLoc = Math.hypot(this.hsSwell * ks, this.stats.hsWind * kw);
    const sat = hsLoc / Math.max(0.6 * d, 1e-3);
    const u = Math.min(Math.max((sat - 0.9) / 0.6, 0), 1);
    o.ks = ks; o.kw = kw; o.lim = Math.min(1, 1 / sat); o.brk = u * u * (3 - 2 * u); o.depth = d;
    return o;
  }

  // Höhe, bei der eine Welle mit Wellenzahl k (im Tiefen) in der Wassertiefe d bricht.
  // Einfache Regel: 0,78 * Tiefe. Nach Kamphuis (1991, für Seegang): 0,095 * e^(4 * Strandneigung) *
  // Wellenlänge * tanh(k d); mit flachem Strand (Neigung um 0,02) und der Wellenlänge aus der Periode
  // wird daraus 0,645 * tanh(k d) / k. Für sehr flaches Wasser sind das 0,645 * Tiefe.
  breakHeight(k, d) {
    return this.kamphuis ? 0.645 * Math.tanh(k * d) / k : 0.78 * d;
  }

  // Bricht die Welle, die gerade über diesen Ort läuft? re/im: Summe der Swell-Anteile als Zeiger (ohne
  // Flachwasser-Faktoren). Ihre Länge sagt, wie groß die Welle im Set gerade ist; große Wellen brechen
  // weiter draußen als kleine. Swell und Windsee werden je an ihrer eigenen Brechhöhe gemessen.
  // Der Shader rechnet dasselbe.
  breaking(re, im, sh) {
    const d = Math.max(sh.depth, 1e-3);
    const r = (2 * Math.hypot(re, im) * sh.ks) / this.breakHeight(this.kSwell, d) + (this.surfWind * this.stats.hsWind * sh.kw) / this.breakHeight(this.kPeak, d);
    const u = Math.min(Math.max((r - 0.7) / 0.3, 0), 1);
    return u * u * (3 - 2 * u);
  }

  // Findet zum Weltpunkt (x, z) den unverschobenen Punkt (x0, z0) der Trochoidenfläche
  // und liefert die Wasserhöhe h sowie die geglättete Höhe hs (nur längere Wellen).
  // Mit Riff zusätzlich: lim, brk, depth (siehe shoal) und surf (0..1): wie stark hier gerade Weißwasser läuft.
  locate(x, z, t, out, iterations = 4) {
    const { dx, dz, k, amp, omega, phi } = this;
    const Q = this.chop;
    const reef = this.depthAt, lagAt = this.lagAt, incAt = this.incAt;
    let fS = 1, fW = 1, lagK = 0, qS = Q; // Faktoren auf Swell und Windsee, Rückstand je Wellenzahl, Zuspitzung des Swells
    let x0 = x, z0 = z, re = 0, im = 0;
    const flat = () => {
      this.shoal(reef(x0, z0), SH, incAt ? incAt(x0, z0) : 1); fS = SH.ks * SH.lim; fW = SH.kw * SH.lim;
      lagK = lagAt ? lagAt(x0, z0) / this.kSwell : 0;
    };
    for (let it = 0; it < iterations; it++) {
      if (reef) flat();
      let ox = 0, oz = 0;
      re = 0; im = 0;
      for (let i = 0; i < NG; i++) {
        let d;
        if (i < NS) {
          const th = k[i] * (dx[i] * x0 + dz[i] * z0 + lagK) - omega[i] * t + phi[i], s = Math.sin(th);
          re += amp[i] * Math.cos(th); im += amp[i] * s;
          d = qS * amp[i] * fS * s;
        } else d = Q * amp[i] * fW * Math.sin(k[i] * (dx[i] * x0 + dz[i] * z0) - omega[i] * t + phi[i]);
        ox -= dx[i] * d; oz -= dz[i] * d;
      }
      x0 = x - ox; z0 = z - oz;
      // Brechende Wellen sind vorn steiler: der Swell wird dort stärker zugespitzt
      if (reef) qS = Q * (1 + 2 * this.breaking(re, im, SH));
    }
    // Der Shader liest Tiefe und Rückstand am unverschobenen Punkt; hier genauso
    if (reef) flat();
    let h = 0, hs = 0;
    re = 0; im = 0;
    const ns = this.nSmooth;
    for (let i = 0; i < NG; i++) {
      let v;
      if (i < NS) {
        const th = k[i] * (dx[i] * x0 + dz[i] * z0 + lagK) - omega[i] * t + phi[i], c = Math.cos(th);
        re += amp[i] * c; im += amp[i] * Math.sin(th);
        v = amp[i] * fS * c;
      } else v = amp[i] * fW * Math.cos(k[i] * (dx[i] * x0 + dz[i] * z0) - omega[i] * t + phi[i]);
      h += v;
      if (i < ns) hs += v;
    }
    out.x0 = x0; out.z0 = z0; out.h = h; out.hs = hs;
    out.lim = reef ? SH.lim : 1; out.brk = reef ? SH.brk : 0; out.depth = reef ? SH.depth : 99;
    out.surf = 0;
    if (reef) {
      // Weißwasser: vorn am Kamm am dichtesten, dahinter läuft es aus (wie im Shader)
      const ph = Math.atan2(im, re);
      const front = ph > 0 ? Math.min(Math.max((0.9 - ph) / 0.7, 0), 1) : Math.exp(0.55 * ph);
      out.surf = this.breaking(re, im, SH) * front;
    }
    return out;
  }

  // Geschwindigkeit des Wassers (Orbitalbewegung) in der Tiefe depth unter der Oberfläche.
  velocity(x0, z0, t, depth, out) {
    const { dx, dz, k, amp, omega, phi } = this;
    let ux = 0, uy = 0, uz = 0;
    let fS = 1, fW = 1;
    let lagK = 0;
    if (this.depthAt) {
      this.shoal(this.depthAt(x0, z0), SH, this.incAt ? this.incAt(x0, z0) : 1); fS = SH.ks * SH.lim; fW = SH.kw * SH.lim;
      if (this.lagAt) lagK = this.lagAt(x0, z0) / this.kSwell;
    }
    for (let i = 0; i < NG; i++) {
      const th = k[i] * (dx[i] * x0 + dz[i] * z0 + (i < NS ? lagK : 0)) - omega[i] * t + phi[i];
      const aw = amp[i] * (i < NS ? fS : fW) * omega[i] * Math.exp(-k[i] * depth);
      const c = aw * Math.cos(th);
      ux += dx[i] * c; uz += dz[i] * c;
      uy += aw * Math.sin(th);
    }
    out.x = ux; out.y = uy; out.z = uz;
    return out;
  }
}
