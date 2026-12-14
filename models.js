// Formen für Foil, Board und Parawing, aus Maßen berechnet.
// Eigene Entwürfe in typischer Bauart; die Größenordnungen (Spannweite, Streckung) folgen
// veröffentlichten Maßtabellen von Herstellern, die Formen selbst sind nicht übernommen.
// Koordinaten wie beim Fahrer: vorwärts = -z, rechts = +x, oben = +y.

import * as THREE from 'three';

// Tragflächenprofil als geschlossene Linie: x von 0 (Nase) bis 1 (Endkante), y in Anteilen der Tiefe.
function airfoil(n, thickness, camber) {
  const pts = [];
  const yt = (x) => 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = (x) => 4 * camber * x * (1 - x);
  for (let i = 0; i <= n; i++) { const x = 0.5 * (1 + Math.cos((Math.PI * i) / n)); pts.push([x, yc(x) + yt(x)]); }  // Oberseite, Endkante -> Nase
  for (let i = 1; i < n; i++) { const x = 0.5 * (1 - Math.cos((Math.PI * i) / n)); pts.push([x, yc(x) - yt(x)]); }   // Unterseite, Nase -> Endkante
  return pts;
}

// Ringe zu einer Fläche verbinden. rings: Liste von Ringen mit gleich vielen Punkten [x, y, z].
export function loft(rings, { closeStart = true, closeEnd = true, colors = null } = {}) {
  const m = rings[0].length;
  const pos = [], col = [], idx = [];
  rings.forEach((ring, j) => ring.forEach((p, i) => {
    pos.push(p[0], p[1], p[2]);
    if (colors) { const c = colors(j, i); col.push(c[0], c[1], c[2]); }
  }));
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < m; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m), c = a + m, d = b + m;
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (j, flip) => {
    const ring = rings[j];
    const cx = ring.reduce((s, p) => s + p[0], 0) / m, cy = ring.reduce((s, p) => s + p[1], 0) / m, cz = ring.reduce((s, p) => s + p[2], 0) / m;
    const center = pos.length / 3;
    pos.push(cx, cy, cz);
    if (colors) { const c = colors(j, 0); col.push(c[0], c[1], c[2]); }
    for (let i = 0; i < m; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m);
      if (flip) idx.push(center, b, a); else idx.push(center, a, b);
    }
  };
  if (closeStart) cap(0, false);
  if (closeEnd) cap(rings.length - 1, true);
  // Außenseite bestimmen: Bei einem geschlossenen Körper ist das Volumen positiv, wenn alle Dreiecke
  // nach außen zeigen. Sonst die Umlaufrichtung umdrehen.
  let vol = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    vol += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1])
         - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c])
         + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  if (vol < 0) for (let t = 0; t < idx.length; t += 3) { const tmp = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = tmp; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Tragflügel: Spannweite entlang x, Nase nach -z. Umriss zur Spitze hin verjüngt, leicht gepfeilt,
// Enden nach unten gezogen (anhedral > 0) oder nach oben (anhedral < 0).
export function buildWing({ span, area, thickness = 0.11, camber = 0.03, sweep = 0.06, anhedral = 0.03, stations = 28, tip = 2.6 }) {
  const shape = (s) => Math.max(Math.pow(1 - Math.pow(Math.abs(s), tip), 0.62), 0.06);
  // Flügeltiefe so skalieren, dass die Fläche stimmt
  let sum = 0;
  for (let j = 0; j < 200; j++) sum += shape(-1 + (2 * (j + 0.5)) / 200);
  const c0 = area / (span * (sum / 200));
  const profile = airfoil(9, thickness, camber);
  const rings = [];
  for (let j = 0; j <= stations; j++) {
    const s = -1 + (2 * j) / stations;
    // zur Spitze hin dichter, damit die Rundung sauber wird
    const sw = Math.sign(s) * (1 - Math.pow(1 - Math.abs(s), 1.6));
    const c = c0 * shape(sw);
    const x = (sw * span) / 2;
    const zLE = -0.32 * c0 + sweep * span * Math.pow(Math.abs(sw), 1.7);
    const y = -anhedral * span * sw * sw;
    rings.push(profile.map(([px, py]) => [x, y + py * c, zLE + px * c]));
  }
  return loft(rings);
}

// Mast: symmetrisches Profil, von y = 0 nach unten.
export function buildMast(length, chord = 0.12, thickness = 0.125) {
  const profile = airfoil(8, thickness, 0);
  const rings = [];
  for (let j = 0; j <= 6; j++) {
    const t = j / 6, c = chord * (1 - 0.12 * t);
    rings.push(profile.map(([px, py]) => [py * c, -length * t, (px - 0.5) * c]));
  }
  return loft(rings);
}

// Rumpf: schlanker Rotationskörper entlang z, Nase vorn (-z).
export function buildFuselage(length = 0.72, radius = 0.015) {
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = radius * Math.pow(Math.sin(Math.PI * Math.min(t * 1.1 + 0.02, 1) * 0.92 + 0.04), 0.55) * (1 - 0.35 * t);
    pts.push(new THREE.Vector2(Math.max(r, 0.0005), (t - 0.5) * length));
  }
  const g = new THREE.LatheGeometry(pts, 10);
  g.rotateX(Math.PI / 2);
  return g;
}

// Brett: lang und schmal mit spitzem Bug, aufgebogener Nase und flachem Deck.
// Ursprung: Unterseite an der Maststelle; das Heck liegt bei z = tailZ.
// Foilbretter. Der Umriss ist an den Draufsichten zweier heutiger Bretter ausgemessen (Breite alle 2,5 %
// der Länge vom Bug zum Heck, als Anteil der größten Breite): ein langes Downwind-SUP und ein kurzes
// Brett für den Parawing. Der Bug ist bei beiden voll und rund, nicht spitz. Dicke, Aufbiegung und
// Querschnitt sind nach Fotos geschätzt; Farben und Aufteilung sind ein eigener Entwurf.
const OUTLINES = {
  downwind: [0.019, 0.25, 0.39, 0.503, 0.587, 0.659, 0.719, 0.769, 0.814, 0.852, 0.882, 0.909, 0.932, 0.95, 0.966, 0.98, 0.989, 0.996, 0.998, 1.0, 1.0,
    0.998, 0.996, 0.989, 0.977, 0.966, 0.95, 0.927, 0.909, 0.882, 0.852, 0.822, 0.787, 0.746, 0.707, 0.659, 0.606, 0.549, 0.481, 0.413, 0.36],
  midlength: [0.019, 0.23, 0.374, 0.486, 0.576, 0.65, 0.712, 0.765, 0.809, 0.848, 0.879, 0.909, 0.932, 0.949, 0.965, 0.977, 0.986, 0.992, 0.996, 1.0, 0.998,
    0.996, 0.99, 0.984, 0.975, 0.963, 0.949, 0.934, 0.918, 0.899, 0.875, 0.852, 0.827, 0.798, 0.767, 0.732, 0.696, 0.658, 0.617, 0.57, 0.53],
};
// Dicke entlang des Bretts als Anteil der größten Dicke: [Stelle, Anteil]
const THICKNESS = {
  downwind: [[0, 0.1], [0.02, 0.4], [0.05, 0.57], [0.1, 0.74], [0.2, 0.92], [0.32, 1], [0.6, 1], [0.75, 0.88], [0.9, 0.62], [1, 0.42]],
  midlength: [[0, 0.12], [0.02, 0.42], [0.05, 0.6], [0.1, 0.78], [0.2, 0.94], [0.3, 1], [0.66, 1], [0.8, 0.9], [0.92, 0.72], [1, 0.52]],
};
// Wert aus einer gleichmäßig gestuften Tabelle, glatt interpoliert; ganz vorn wie eine Parabel (runder Bug)
function outlineAt(tab, u) {
  const n = tab.length - 1, x = Math.min(Math.max(u, 0), 1) * n;
  if (x < 1) return tab[1] * Math.sqrt(Math.max(x, 0.0008));
  const i = Math.min(Math.floor(x), n - 1), t = x - i;
  const p0 = tab[Math.max(i - 1, 1)], p1 = tab[i], p2 = tab[i + 1], p3 = tab[Math.min(i + 2, n)];
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
function profileAt(pts, u) {
  for (let i = 0; i < pts.length - 1; i++) {
    if (u <= pts[i + 1][0]) {
      const t = (u - pts[i][0]) / (pts[i + 1][0] - pts[i][0]), e = t * t * (3 - 2 * t);
      return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (0.5 * t + 0.5 * e);
    }
  }
  return pts[pts.length - 1][1];
}

// kind: 'downwind' oder 'midlength'. recess: Mulde im Deck; rocker: Aufbiegung am Bug; kick: im Heck;
// padFrom/padTo/padArrow: Lage der Standfläche und wie weit ihre Spitze nach vorn reicht.
export function buildBoard({ kind = 'downwind', length = 2.44, width = 0.476, thick = 0.155, tailZ = 0.85, rocker = 0.075, kick = 0.015,
  recess = 0.006, padFrom = 0.37, padTo = 0.86, padArrow = 0.05,
  pad = [0.09, 0.1, 0.11], deck = [0.8, 0.81, 0.8], hull = [0.055, 0.06, 0.07], rail = [0.95, 0.72, 0.14] }) {
  const NU = 84, NK = 36;
  const outline = OUTLINES[kind], prof = THICKNESS[kind];
  const rings = [];
  const info = [];
  const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  for (let j = 0; j <= NU; j++) {
    const u = 0.5 - 0.5 * Math.cos((Math.PI * j) / NU); // 0 = Bug, 1 = Heck; an beiden Enden dichter
    const w = Math.max((width / 2) * outlineAt(outline, u), 0.004);
    const t = thick * profileAt(prof, u);
    // Bodenlinie: vorn aufgebogen, in der Mitte gerade, im Heck leicht angehoben
    const yb = rocker * Math.pow(Math.max(0, 1 - u / 0.36), 2.4) + kick * Math.pow(Math.max(0, (u - 0.78) / 0.22), 2);
    const z = tailZ - length * (1 - u);
    const nose = 1 - sm(0.03, 0.24, u);            // 1 = Bug: rund wie eine Mandel, 0 = Standbereich: kantig
    const dip = recess * sm(padFrom - 0.08, padFrom + 0.04, u) * (1 - sm(padTo, padTo + 0.08, u));
    // Querschnitt: Deck flach mit weichen Kanten, Boden mit ebenem Mittelteil und schrägen Flanken
    const ex = 0.42 + 0.22 * nose, eyDeck = 0.3 + 0.32 * nose, eyBot = 1.15 - 0.15 * nose, flat = 0.84 + 0.16 * nose;
    const ring = [];
    for (let k = 0; k < NK; k++) {
      const a = (k / NK) * Math.PI * 2;
      const cs = Math.cos(a), sn = Math.sin(a);
      const x = w * Math.sign(cs) * Math.pow(Math.abs(cs), ex);
      let y;
      if (sn >= 0) y = (t / 2) * Math.pow(sn, eyDeck) - dip * (1 - Math.pow(Math.abs(cs), 2.4)) * Math.min(1, sn / 0.5);
      else y = -(t / 2) * Math.min(Math.pow(-sn, eyBot) / flat, 1);
      ring.push([x, yb + t / 2 + y, z]);
    }
    rings.push(ring);
    info.push({ u, w });
  }
  // Farbgrenzen laufen entlang der Netzlinien (feste Stelle im Querschnitt, fester Ring): so bleiben sie glatt
  const colors = (j, k) => {
    const { u } = info[j];
    const a = (k / NK) * Math.PI * 2, sn = Math.sin(a), cs = Math.abs(Math.cos(a));
    if (sn < -0.05) return hull;                                  // Boden und untere Kante
    if (sn < 0.45) return rail;                                   // farbige Kante rund ums Brett
    if (cs < 0.6 && u > padFrom && u < padTo) return pad;         // Standfläche
    return deck;
  };
  return loft(rings, { colors });
}

// Parawing: einlagige Kappe mit Rippen. Bogen in der x-y-Ebene, Scheitel bei +y (vom Fahrer weg),
// Anströmkante bei -z. Liefert die Fläche und die Aufhängepunkte der Leinen.
export function buildCanopy({ area = 3.5, aspect = 2.8, cells = 15, colorsBy = null }) {
  const span = Math.sqrt(aspect * area);
  const half = 0.9;                       // halber Öffnungswinkel des Bogens (rad)
  const R = span / (2 * half);
  const shape = (s) => 1 - 0.55 * Math.pow(Math.abs(s), 2.3);
  let sum = 0;
  for (let j = 0; j < 200; j++) sum += shape(-1 + (2 * (j + 0.5)) / 200);
  const c0 = area / (span * (sum / 200));
  const NC = 10, PER = 4, NSPAN = cells * PER;
  const pos = [], col = [], idx = [];
  const point = (s, v, billow) => {
    const th = s * half, c = c0 * shape(s);
    // Wölbung des Tuchs über die Tiefe und Ausbauchen zwischen den Rippen, beides nach außen
    const out = c * 0.11 * Math.sin(Math.PI * Math.pow(v, 0.75)) + billow * c * 0.035 * Math.sin(Math.PI * v);
    const r = R + out;
    const zLE = -0.36 * c0 + 0.1 * c0 * s * s;
    return [r * Math.sin(th), r * Math.cos(th) - R, zLE + v * c];
  };
  const palette = colorsBy || ((cell) => {
    const m = Math.abs(cell - (cells - 1) / 2);
    if (m < 1.6) return [0.95, 0.76, 0.19];             // Mitte
    if (m > (cells - 1) / 2 - 2.1) return [0.11, 0.44, 0.47]; // Außenzellen
    return [0.94, 0.95, 0.96];
  });
  for (let j = 0; j <= NSPAN; j++) {
    const s = -1 + (2 * j) / NSPAN;
    const frac = (j % PER) / PER;
    const billow = Math.sin(Math.PI * frac);
    const cell = Math.min(Math.floor(j / PER), cells - 1);
    const base = palette(cell);
    const seam = j % PER === 0 ? 0.72 : 1; // Rippen etwas dunkler
    for (let i = 0; i <= NC; i++) {
      const p = point(s, i / NC, billow);
      pos.push(p[0], p[1], p[2]);
      const edge = i === 0 ? 0.6 : 1;      // Anströmkante abgesetzt
      col.push(base[0] * seam * edge, base[1] * seam * edge, base[2] * seam * edge);
    }
  }
  for (let j = 0; j < NSPAN; j++) {
    for (let i = 0; i < NC; i++) {
      const a = j * (NC + 1) + i, b = a + 1, c = a + NC + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();

  // Leinen: drei Reihen (vorn, Mitte, hinten) an jeder zweiten Rippe
  const anchors = [];
  for (let cIdx = 0; cIdx <= cells; cIdx += 2) {
    const s = -1 + (2 * cIdx) / cells;
    for (const [row, v] of [[0, 0.06], [1, 0.42], [2, 0.82]]) {
      const p = point(s, v, 0);
      anchors.push({ p: new THREE.Vector3(p[0], p[1], p[2]), row, side: Math.sign(s) || 1, s });
    }
  }
  return { geometry: g, anchors, span, chord: c0 };
}

// --- Körperteile der Fahrerfigur ------------------------------------------------------------
// Gliedmaße: von y = 0 bis y = 1 (wird beim Setzen auf die Länge gestreckt), Radius r0 -> r1 mit einer
// Verdickung (Muskel) an der Stelle "at". Bis zum Anteil "split" in Farbe colA, danach colB.
export function buildSegment({ r0, r1, bulge = 0, at = 0.35, flat = 1, split = 2, colA = [1, 1, 1], colB = [1, 1, 1] }) {
  const N = 9, K = 10, rings = [];
  for (let j = 0; j <= N; j++) {
    const t = j / N;
    const r = r0 + (r1 - r0) * t + bulge * Math.exp(-(((t - at) / 0.24) ** 2));
    const ring = [];
    for (let k = 0; k < K; k++) { const a = (k / K) * Math.PI * 2; ring.push([Math.cos(a) * r, t, Math.sin(a) * r * flat]); }
    rings.push(ring);
  }
  return loft(rings, { colors: (j) => (j / N < split ? colA : colB) });
}

// Rumpf: von der Hüfte (y = 0) bis zum Halsansatz (y = 1). x = Schulterlinie, z = Brust (vorn).
// Querschnitte von Becken über Taille und Brust zu den Schultern. Unten Hose, darüber Oberteil.
export function buildTorso({ colTop, colShorts }) {
  const sections = [ // Höhe, halbe Breite, halbe Tiefe
    [-0.10, 0.125, 0.085], [0.0, 0.158, 0.105], [0.14, 0.160, 0.108], [0.34, 0.138, 0.094],
    [0.58, 0.165, 0.112], [0.80, 0.188, 0.108], [0.93, 0.150, 0.090], [1.0, 0.070, 0.060],
  ];
  const K = 14, rings = [];
  for (const [y, w, d] of sections) {
    const ring = [];
    for (let k = 0; k < K; k++) {
      const a = (k / K) * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
      // etwas kantiger als eine Ellipse, Rücken flacher als die Brust
      const x = w * Math.sign(cs) * Math.pow(Math.abs(cs), 0.8);
      const z = d * Math.sign(sn) * Math.pow(Math.abs(sn), 0.8) * (sn < 0 ? 0.85 : 1);
      ring.push([x, y, z]);
    }
    rings.push(ring);
  }
  return loft(rings, { colors: (j) => (sections[j][0] < 0.2 ? colShorts : colTop) });
}

// Paddel aus einem Stück: Quergriff, runder Schaft, schlanker Hals, tropfenförmiges Blatt.
// Eigene Koordinaten: y vom Griff (0) zur Blattspitze (length), x = Breite von Griff und Blatt,
// z = Blattnormale. Das Blatt ist wie bei echten Paddeln gegen den Schaft leicht nach vorn geknickt.
export function buildPaddle({ length = 2.1, blade = 0.44, width = 0.172, carbon = [0.05, 0.052, 0.06], face = [0.9, 0.9, 0.86], accent = [0.95, 0.76, 0.19] }) {
  const M = 18, rings = [], shade = [];
  const neck = length - blade - 0.1;          // hier beginnt der Übergang zum Blatt
  const ring = (y, w, t, z, col, lens = 0) => {
    const r = [];
    for (let i = 0; i < M; i++) {
      const a = (i / M) * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
      // lens > 0 spitzt den Querschnitt zu den Kanten hin zu (Blatt), 0 = Ellipse (Schaft)
      const tt = t * (lens ? Math.pow(Math.abs(sn), 0.75) * Math.sign(sn) * (1 - 0.25 * lens * cs * cs) : sn);
      r.push([w * cs, y, z + tt]);
    }
    rings.push(r); shade.push(col);
  };
  // Quergriff: flache, breite Kappe, die in den Schaft übergeht
  ring(0.0, 0.03, 0.009, 0, carbon);
  ring(0.006, 0.058, 0.015, 0, carbon);
  ring(0.02, 0.06, 0.0165, 0, carbon);
  ring(0.034, 0.04, 0.0155, 0, carbon);
  ring(0.05, 0.0165, 0.0155, 0, carbon);
  ring(0.07, 0.0148, 0.0148, 0, carbon);
  // Schaft, zum Blatt hin etwas dünner und oval
  ring(neck * 0.5, 0.0145, 0.0145, 0, carbon);
  ring(neck, 0.0135, 0.0128, 0, carbon);
  // Hals und Blatt
  const tilt = Math.tan(9 * Math.PI / 180), NB = 16;
  for (let j = 1; j <= NB; j++) {
    const u = j / NB;                          // 0 = Halsbeginn, 1 = Blattspitze
    const y = neck + (length - neck) * u;
    // Umriss: schmal am Hals, breiteste Stelle bei zwei Dritteln, runde Spitze
    const grow = Math.pow(Math.sin(Math.min(u / 0.68, 1) * Math.PI / 2), 1.5);
    const tip = u > 0.68 ? Math.sqrt(Math.max(0, 1 - Math.pow((u - 0.68) / 0.32, 2.6))) : 1;
    const w = Math.max(0.0135 + (width / 2 - 0.0135) * grow * tip, 0.012);
    const t = 0.0128 + (0.0032 - 0.0128) * Math.min(u / 0.3, 1);
    const mix = Math.min(Math.max((u - 0.12) / 0.16, 0), 1);
    const edge = u > 0.9 ? accent : face;
    ring(y, w, t * (u > 0.97 ? 0.7 : 1), -tilt * (y - neck), [0, 1, 2].map((k) => carbon[k] + (edge[k] - carbon[k]) * mix), Math.min(u / 0.25, 1));
  }
  return loft(rings, { colors: (j) => shade[j] });
}
