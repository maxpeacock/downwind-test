// Ein echter Ort im Spiel: Gelände aus Höhendaten, Strecke mit Start und Ziel, Übersichtskarte.
// Das Spiel rechnet in einem eigenen System, in dem der Wind immer nach -z weht. Der Ort wird so
// hineingedreht, dass die Windrichtung des Spots dazu passt. Ursprung ist der Startpunkt.

import * as THREE from 'three';
import { COMMON } from './ocean.js';

const EARTH = 6371000, RAD = Math.PI / 180;

const TERRAIN_VERT = /* glsl */ `
attribute vec4 aUv;   // Lage im Luftbild der Küste (xy) und der Insel (zw)
varying vec3 vRel;    // Lage relativ zur Kamera-Mitte (Fahrer)
varying vec3 vN;
varying vec3 vLocal;
varying vec4 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vRel = w.xyz;
  vLocal = position;
  vN = normal;
  vUv = aUv;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const TERRAIN_FRAG = /* glsl */ `
uniform sampler2D uCoastTex;
uniform sampler2D uIslandTex;
uniform vec2 uHasTex; // Luftbild der Küste / der Insel geladen
varying vec3 vRel;
varying vec3 vN;
varying vec3 vLocal;
varying vec4 vUv;
${COMMON}
float hash2(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float h = vLocal.y;
  if (h < 0.0) discard; // unter dem Meeresspiegel: das Wasser liegt darüber
  vec3 n = normalize(vN);
  float slope = 1.0 - n.y;
  float var = noise2(vLocal.xz / 260.0) * 0.6 + noise2(vLocal.xz / 55.0) * 0.4;

  // Farbe nach Höhe: Strand, Küstenebene, Wald an den Hängen, kahle Hochlagen
  vec3 sand = vec3(0.70, 0.64, 0.47);
  vec3 low = mix(vec3(0.30, 0.40, 0.17), vec3(0.42, 0.44, 0.22), var);
  vec3 forest = mix(vec3(0.10, 0.24, 0.10), vec3(0.16, 0.30, 0.13), var);
  vec3 high = mix(vec3(0.34, 0.27, 0.22), vec3(0.42, 0.36, 0.31), var);
  vec3 rock = vec3(0.26, 0.23, 0.20);
  vec3 col = mix(sand, low, smoothstep(0.6, 3.0, h));
  col = mix(col, forest, smoothstep(140.0, 520.0, h));
  col = mix(col, high, smoothstep(1500.0, 2300.0, h));
  col = mix(col, rock, smoothstep(0.35, 0.6, slope) * smoothstep(8.0, 30.0, h));

  float nl = max(dot(n, uSunDir), 0.0);
  float light = 0.42 + 0.85 * nl;
  float dist = length(vRel - cameraPosition);

  // Luftbild: grob über die ganze Insel, fein im Küstenstreifen. Das Foto bringt sein eigenes Licht mit,
  // deshalb wirkt die berechnete Beleuchtung darauf nur abgeschwächt.
  float photo = 0.0;
  vec3 pic = col;
  if (uHasTex.y > 0.5) { pic = texture2D(uIslandTex, vUv.zw).rgb; photo = 1.0; }
  if (uHasTex.x > 0.5) {
    vec2 e = min(vUv.xy, 1.0 - vUv.xy);
    float w = smoothstep(0.0, 0.03, min(e.x, e.y));
    pic = mix(pic, texture2D(uCoastTex, vUv.xy).rgb, w);
    photo = max(photo, w);
  }
  // Die Aufnahme ist recht dunkel: aufhellen und die Farben etwas kräftigen
  pic *= 1.9;
  float grey = dot(pic, vec3(0.3, 0.55, 0.15));
  pic = max(mix(vec3(grey), pic, 1.25), 0.0);
  // Über den Bergen liegen im Foto Wolken (hell und farblos): dort die berechnete Geländefarbe zeigen
  float cloud = smoothstep(0.42, 0.75, min(pic.r, min(pic.g, pic.b))) * smoothstep(60.0, 300.0, h);
  pic = mix(pic, col, cloud);
  // Am Ufer liegen im Foto oft schon Wasser oder Brandung auf dem Land: dort Sand und Fels
  float lowLand = 1.0 - smoothstep(2.0, 12.0, h);
  float seaPix = smoothstep(0.03, 0.14, pic.b - pic.r) + smoothstep(0.55, 0.9, min(pic.r, min(pic.g, pic.b)));
  vec3 shoreCol = mix(sand, rock * 1.5, smoothstep(0.12, 0.4, slope));
  pic = mix(pic, shoreCol, clamp(seaPix, 0.0, 1.0) * lowLand);
  // Feine Körnung, damit das Foto aus der Nähe nicht verwaschen wirkt
  float grain = 0.86 + 0.28 * noise2(vLocal.xz / 6.0);
  pic *= mix(1.0, grain, 1.0 - smoothstep(600.0, 2500.0, dist));
  col = mix(col * light, pic * (0.72 + 0.42 * nl), photo);

  // Fels: Steile Wände und die felsige Küste zeigen im Foto nur einen verzerrten, verwaschenen Streifen.
  // Dort wird Gestein berechnet: waagerechte Schichten, senkrechte Rinnen (in der Draufsicht ändern sich
  // Muster an einer Wand vor allem quer, deshalb laufen sie von selbst von oben nach unten), unten dunkler
  // Basalt und eine nasse Zone über der Wasserlinie, oben rötliche Erde. Dasselbe Muster dient als Relief
  // für das Licht, damit die Wand nicht glatt wirkt.
  // slope = 1 - cos(Neigung): 0,03 sind etwa 14 Grad, 0,09 etwa 25 Grad, 0,3 etwa 45 Grad. Das Gelände ist
  // mit rund 16 m Maschenweite geglättet, echte Wände erscheinen darin als Hänge von 20 bis 40 Grad.
  float rockMask = max(smoothstep(0.13, 0.28, slope), smoothstep(0.03, 0.085, slope) * (1.0 - smoothstep(30.0, 70.0, h)));
  // Felsige Ufer mit sanftem Gefälle: Das Foto zeigt dort graue, farblose Streifen (nasser Fels, Gischt).
  // Grün (Bewuchs) und gelblicher Sand bleiben Foto, ebenes Gelände auch (Hafen, Orte).
  float greenish = smoothstep(0.0, 0.05, pic.g - max(pic.r, pic.b));
  float sandy = smoothstep(0.06, 0.18, pic.r - pic.b) * smoothstep(0.3, 0.5, pic.g);
  float greyShore = (1.0 - greenish) * (1.0 - sandy) * smoothstep(0.006, 0.02, slope) * (1.0 - smoothstep(10.0, 28.0, h));
  rockMask = max(rockMask, 0.9 * greyShore * photo);
  if (rockMask > 0.003) {
    // feine Anteile nur so weit, wie ein Bildpunkt sie noch auflöst, sonst flimmert die Wand
    float nearK = 1.0 - smoothstep(400.0, 1800.0, dist);
    float fine1 = 1.0 - smoothstep(60.0, 260.0, dist), fine2 = 1.0 - smoothstep(250.0, 900.0, dist);
    vec2 rp = vLocal.xz;
    float warp = noise2(rp / 23.0);
    float strata = 0.5 + 0.5 * sin(h * 1.9 + warp * 7.0 + noise2(rp / 5.0) * 2.0);
    float streak = noise2(rp * 0.5) * 0.6 + mix(0.5, noise2(rp * 1.6 + h * 0.2), fine2) * 0.4;
    float fineR = mix(0.5, noise2(rp * 4.3 + h * 2.1), fine1);
    float crack = mix(1.0, smoothstep(0.42, 0.5, abs(noise2(rp * 0.9 + 17.0) - 0.5) * 2.0), fine2);   // dunkle Klüfte
    float relief = 0.45 * strata + 0.9 * streak + 0.3 * fineR + 0.35 * crack;
    vec3 basalt = mix(vec3(0.10, 0.092, 0.088), vec3(0.24, 0.21, 0.19), streak);
    vec3 earth = mix(vec3(0.34, 0.19, 0.11), vec3(0.50, 0.33, 0.20), strata);
    float top = smoothstep(5.0, 26.0, h + 8.0 * (warp - 0.5));
    vec3 rockCol = mix(basalt, earth, top * (0.3 + 0.7 * smoothstep(0.35, 0.7, streak)));
    rockCol *= (0.7 + 0.5 * strata * (0.5 + 0.5 * fineR)) * (0.55 + 0.45 * crack);
    float wet = 1.0 - smoothstep(0.6, 3.4, h + 1.4 * (streak - 0.5));
    rockCol = mix(rockCol, vec3(0.05, 0.052, 0.058), 0.7 * wet);
    // Relief aus dem Muster: Normale kippen (Ableitungen über den Bildpunkt)
    vec3 nb = n;
    if (nearK > 0.01) {
      vec3 dpx = dFdx(vRel), dpy = dFdy(vRel);
      float dhx = dFdx(relief), dhy = dFdy(relief);
      vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
      float det = dot(dpx, r1);
      vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
      nb = normalize(abs(det) * n - 0.6 * nearK * grad);
    }
    float nlb = max(dot(nb, uSunDir), 0.0);
    col = mix(col, rockCol * (0.36 + 0.98 * nlb), rockMask);
  }

  // Dunst: ferne Berge verblassen zur Farbe des Horizonts
  vec3 dir = (vRel - cameraPosition) / dist;
  vec3 haze = skyColor(normalize(vec3(dir.x, 0.03, dir.z)));
  col = mix(col, haze, 1.0 - exp(-dist / 26000.0));
  gl_FragColor = vec4(toScreen(col), 1.0);
}
`;

// Bäume: viele Kopien weniger Formen, beleuchtet und im Dunst wie das Gelände
const TREE_VERT = /* glsl */ `
varying vec3 vRel;
varying vec3 vN;
varying vec3 vCol;
void main() {
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vRel = w.xyz;
  vN = mat3(instanceMatrix) * normal;
  vCol = color;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
const TREE_FRAG = /* glsl */ `
varying vec3 vRel;
varying vec3 vN;
varying vec3 vCol;
${COMMON}
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  float nl = max(dot(n, uSunDir), 0.0);
  vec3 col = vCol * (0.4 + 0.85 * nl);
  float dist = length(vRel - cameraPosition);
  vec3 dir = (vRel - cameraPosition) / dist;
  vec3 haze = skyColor(normalize(vec3(dir.x, 0.03, dir.z)));
  col = mix(col, haze, 1.0 - exp(-dist / 26000.0));
  gl_FragColor = vec4(toScreen(col), 1.0);
}
`;
// Mehrere Formen zu einer zusammenfügen; jede bekommt eine Farbe je Punkt über colorOf(x, y, z)
function mergeShapes(parts) {
  const pos = [], nor = [], col = [];
  for (const { geo, colorOf, round } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]);
      // round: Normale vom Mittelpunkt aus, dann wirkt eine Form aus wenigen Flächen rund statt kantig
      if (round) { const l = Math.hypot(p[i], p[i + 1] - round, p[i + 2]) || 1; nor.push(p[i] / l, (p[i + 1] - round) / l, p[i + 2] / l); }
      else nor.push(n[i], n[i + 1], n[i + 2]);
      const c = colorOf(p[i], p[i + 1], p[i + 2]); col.push(c[0], c[1], c[2]);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}
// Laubbaum: kurzer Stamm, unregelmäßige Krone. Höhe 1, Fuß bei y = 0.
function treeShape() {
  // wenige Flächen je Baum: es stehen Tausende davon
  const trunk = new THREE.CylinderGeometry(0.03, 0.045, 0.42, 3, 1, true); trunk.translate(0, 0.21, 0);
  const crown = new THREE.IcosahedronGeometry(0.36, 0);
  const p = crown.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    const k = 1 + 0.22 * Math.sin(p[i] * 19 + p[i + 2] * 13) * Math.cos(p[i + 1] * 17);
    p[i] *= 1.45 * k; p[i + 1] = p[i + 1] * 0.78 * k + 0.64; p[i + 2] *= 1.45 * k;
  }
  return mergeShapes([
    { geo: trunk, colorOf: () => [0.09, 0.07, 0.05] },
    { geo: crown, round: 0.6, colorOf: (x, y) => { const t = Math.min(Math.max((y - 0.35) / 0.6, 0), 1); return [0.022 + 0.03 * t, 0.058 + 0.062 * t, 0.018 + 0.016 * t]; } },
  ]);
}
// Palme: schlanker, leicht gebogener Stamm, oben ein Schopf hängender Wedel. Höhe 1, Fuß bei y = 0.
function palmShape() {
  const trunk = new THREE.CylinderGeometry(0.014, 0.022, 0.86, 3, 3, true); trunk.translate(0, 0.43, 0);
  const tp = trunk.attributes.position.array;
  for (let i = 0; i < tp.length; i += 3) tp[i] += 0.07 * (tp[i + 1] * tp[i + 1]);
  const parts = [{ geo: trunk, colorOf: () => [0.16, 0.13, 0.1] }];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.3 * (k % 2), up = 0.12 + 0.1 * (k % 3);
    const frond = new THREE.PlaneGeometry(0.34, 0.1, 2, 1);
    const fp = frond.attributes.position.array;
    for (let i = 0; i < fp.length; i += 3) {
      const d = fp[i] + 0.17;                       // Abstand vom Ansatz
      const y = up * (d / 0.34) - 1.5 * d * d;      // erst hinauf, dann hängt der Wedel
      const w = fp[i + 1] * (1 - 0.7 * (d / 0.34));
      fp[i] = 0.07 + Math.cos(a) * d - Math.sin(a) * w; fp[i + 1] = 0.86 + y; fp[i + 2] = Math.sin(a) * d + Math.cos(a) * w;
    }
    parts.push({ geo: frond, colorOf: (x, y) => [0.04, 0.1 + 0.05 * Math.max(0, y - 0.82), 0.03] });
  }
  return mergeShapes(parts);
}

export function createSpot(def, shared, opts = {}) {
  let landLayer = null; // gezeichnete Übersichtskarte, wird bei Bedarf neu aufgebaut
  const shoreFine = { h: null, w: 0, rows: 0, box: null }; // feines Küstenrelief, lädt nach
  const lat0 = def.start.lat, lon0 = def.start.lon, cosLat = Math.cos(lat0 * RAD);
  // Wind weht in Richtung b; im Spiel ist das -z, rechts davon +x
  const b = (def.windFromDeg + 180) * RAD;
  const dE = Math.sin(b), dN = Math.cos(b);
  const rE = Math.sin(b + Math.PI / 2), rN = Math.cos(b + Math.PI / 2);

  const toGame = (lat, lon) => {
    const E = (lon - lon0) * RAD * EARTH * cosLat, N = (lat - lat0) * RAD * EARTH;
    return { x: E * rE + N * rN, z: -(E * dE + N * dN) };
  };
  const toGeo = (x, z) => {
    const E = x * rE - z * dE, N = x * rN - z * dN;
    return { lat: lat0 + N / (RAD * EARTH), lon: lon0 + E / (RAD * EARTH * cosLat), E, N };
  };

  // --- Wassertiefe: Karte des Riffs (tools/riff.py), als Zahlenfeld für die Physik und als Textur ----
  // Kartenkoordinaten (0..1) sind linear in der Lage im Spiel: u = u0 + ux*x + uz*z, ebenso v.
  // Die Textur hat zwei Lagen: Tiefe in Metern und den Rückstand des Swells. Über flachem Grund laufen
  // Wellen langsamer; wie weit ihre Kämme dort zurückbleiben (als Phasenwinkel), steht in der zweiten Lage.
  // Weil der Rückstand von Ort zu Ort verschieden ist, drehen die Kämme zum Riff hin ein.
  const depth = { tex: null, data: null, lag: null, half: null, w: 0, h: 0, cellE: 1, cellN: 1, u: [0, 0, 0], v: [0, 0, 0], swell: null };
  if (def.depth) {
    const m = def.depth, dLon = m.lon1 - m.lon0, dLat = m.lat1 - m.lat0, kE = RAD * EARTH * cosLat * dLon, kN = RAD * EARTH * dLat;
    depth.u = [(lon0 - m.lon0) / dLon, rE / kE, -dE / kE];
    depth.v = [(lat0 - m.lat0) / dLat, rN / kN, -dN / kN];
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      const px = cx.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
      const data = new Float32Array(w * h), half = new Uint16Array(w * h * 2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = px[(y * w + x) * 4], i = (h - 1 - y) * w + x; // Zeile 0 = Süden
        // durch die halbe Genauigkeit der Textur schicken, damit Physik und Bild dieselben Zahlen lesen
        half[i * 2] = THREE.DataUtils.toHalfFloat(v >= 255 ? 40 : v / m.scale);
        data[i] = THREE.DataUtils.fromHalfFloat(half[i * 2]);
      }
      const tex = new THREE.DataTexture(half, w, h, THREE.RGFormat, THREE.HalfFloatType);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      Object.assign(depth, { data, half, lag: new Float32Array(w * h), w, h, cellE: kE / w, cellN: kN / h, tex });
      if (depth.swell) setSwell(depth.swell.th, depth.swell.k);
      landLayer = null; // Übersichtskarte mit Riff neu zeichnen
    };
    img.src = m.url;
  }
  // Rückstand des Swells neu rechnen: th = Laufrichtung im Spiel (wie in waves.js), k = Wellenzahl im Tiefen.
  // Jede Zelle übernimmt den Rückstand der Zelle, aus der die Welle kommt, und legt den eigenen dazu.
  function setSwell(th, k) {
    depth.swell = { th, k };
    if (!depth.data) return;
    const { w, h, data, lag, half } = depth;
    const gx = Math.sin(th), gz = -Math.cos(th);                 // Laufrichtung im Spiel
    const cE = (gx * rE - gz * dE) / depth.cellE, cN = (gx * rN - gz * dN) / depth.cellN; // Zellen je Meter nach Ost und Nord
    // zusätzliche Wellenzahl gegenüber tiefem Wasser; an Land und jenseits der Kartentiefe (um 32 m) keine
    const more = (d) => (d > 0.05 && d < 31 ? k * (1 / Math.sqrt(Math.tanh(k * Math.max(d, 0.4))) - 1) : 0);
    const alongCols = Math.abs(cE) >= Math.abs(cN);
    const n1 = alongCols ? w : h, n2 = alongCols ? h : w, c1 = alongCols ? cE : cN, c2 = alongCols ? cN : cE;
    const step = 1 / Math.abs(c1), dir = Math.sign(c1), shift = c2 * step;   // Meter je Schritt, Versatz quer dazu
    const at = (i1, i2) => (alongCols ? i2 * w + i1 : i1 * w + i2);
    for (let a = 0; a < n1; a++) {
      const i1 = dir > 0 ? a : n1 - 1 - a, up = i1 - dir;
      for (let i2 = 0; i2 < n2; i2++) {
        let from = 0;
        if (a > 0) {
          const f = i2 - shift;
          if (f >= 0 && f <= n2 - 1) { const j = Math.min(Math.floor(f), n2 - 2), t = f - j; from = lag[at(up, j)] * (1 - t) + lag[at(up, j + 1)] * t; }
        }
        lag[at(i1, i2)] = from + more(data[at(i1, i2)]) * step;
      }
    }
    for (let i = 0; i < w * h; i++) { half[i * 2 + 1] = THREE.DataUtils.toHalfFloat(lag[i]); lag[i] = THREE.DataUtils.fromHalfFloat(half[i * 2 + 1]); }
    depth.tex.needsUpdate = true;
  }
  // Wert aus einem der Felder am Ort (x, z) im Spiel; zum Kartenrand hin weich auf den Außenwert, wie im Shader
  const fieldAt = (arr, x, z, outside) => {
    if (!arr) return outside;
    const u = depth.u[0] + depth.u[1] * x + depth.u[2] * z, v = depth.v[0] + depth.v[1] * x + depth.v[2] * z;
    const inside = Math.min(u, 1 - u, v, 1 - v);
    if (inside <= 0) return outside;
    const fu = Math.min(Math.max(u * depth.w - 0.5, 0), depth.w - 1.001), fv = Math.min(Math.max(v * depth.h - 0.5, 0), depth.h - 1.001);
    const c = Math.floor(fu), r = Math.floor(fv), tc = fu - c, tr = fv - r, i = r * depth.w + c;
    const val = arr[i] * (1 - tr) * (1 - tc) + arr[i + 1] * (1 - tr) * tc + arr[i + depth.w] * tr * (1 - tc) + arr[i + depth.w + 1] * tr * tc;
    const e = Math.min(inside / 0.02, 1), fade = e * e * (3 - 2 * e);
    return outside + (val - outside) * fade;
  };
  // Tiefe in Metern und Rückstand des Swells; außerhalb der Karte und solange sie lädt: tiefes Wasser
  const depthAt = (x, z) => fieldAt(depth.data, x, z, 40);
  const lagAt = (x, z) => fieldAt(depth.lag, x, z, 0);

  // --- Höhe aus den Rastern ---------------------------------------------------
  function sample(g, lat, lon) {
    const fr = (lat - g.lat0) / g.dlat, fc = (lon - g.lon0) / g.dlon;
    if (fr < 0 || fc < 0 || fr > g.rows - 1 || fc > g.cols - 1) return null;
    const r = Math.min(Math.floor(fr), g.rows - 2), c = Math.min(Math.floor(fc), g.cols - 2);
    const tr = fr - r, tc = fc - c, i = r * g.cols + c;
    const v = g.h[i] * (1 - tr) * (1 - tc) + g.h[i + 1] * (1 - tr) * tc + g.h[i + g.cols] * tr * (1 - tc) + g.h[i + g.cols + 1] * tr * tc;
    // Abstand zum Rand in Zellen, zum weichen Übergang zwischen den Rastern
    const edge = Math.min(fr, fc, g.rows - 1 - fr, g.cols - 1 - fc);
    return { v, edge };
  }
  const { coast, island } = def.data;
  // Feines Küstenraster auspacken (Dezimeter als 16-Bit-Zahlen)
  let fine = null;
  if (def.fine) {
    const bin = atob(def.fine.b64), raw = new Int16Array(bin.length / 2), bytes = new Uint8Array(raw.buffer);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const h = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) h[i] = raw[i] / 10;
    fine = { ...def.fine, h };
  }
  // Küstenlinie: Land/Meer als Bitmaske. Die feinen Höhen laufen an steilen Ufern fließend in die
  // Meerestiefe über und taugen dort nicht, um das Ufer zu bestimmen.
  let shore = null;
  if (def.coastline) {
    const bin = atob(def.coastline.b64), bits = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bits[i] = bin.charCodeAt(i);
    const m = def.coastline;
    const bit = (r, c) => { const i = r * m.cols + c; return (bits[i >> 3] >> (i & 7)) & 1; };
    // Anteil Land an der Stelle (0..1), null außerhalb der Maske
    shore = (lat, lon) => {
      const fr = (lat - m.lat0) / m.dlat, fc = (lon - m.lon0) / m.dlon;
      if (fr < 0 || fc < 0 || fr > m.rows - 1 || fc > m.cols - 1) return null;
      const r = Math.min(Math.floor(fr), m.rows - 2), c = Math.min(Math.floor(fc), m.cols - 2), tr = fr - r, tc = fc - c;
      return bit(r, c) * (1 - tr) * (1 - tc) + bit(r, c + 1) * (1 - tr) * tc + bit(r + 1, c) * tr * (1 - tc) + bit(r + 1, c + 1) * tr * tc;
    };
  }
  // Von grob nach fein, an den Rändern weich ineinander übergehend
  const levels = [island, coast, fine].filter(Boolean);
  function heightGeo(lat, lon) {
    // Im Küstenstreifen gelten die vermessenen Höhen, sobald sie geladen sind
    if (shoreFine.h) {
      const fr = Math.round((lat - shoreFine.box.lat0) / shoreFine.dLat - 0.5), fc = Math.round((lon - shoreFine.box.lon0) / shoreFine.dLon - 0.5);
      if (fr >= 0 && fc >= 0 && fr < shoreFine.rows && fc < shoreFine.w) {
        const v = shoreFine.h[fr * shoreFine.w + fc];
        if (!Number.isNaN(v)) return v > 0.3 ? Math.max(v, 1.2) : 0;
      }
    }
    let h = 0;
    for (const g of levels) {
      const a = sample(g, lat, lon);
      if (a) h += (a.v - h) * Math.min(a.edge / 4, 1);
    }
    const land = shore ? shore(lat, lon) : null;
    if (land === null) return h;
    return land > 0.5 ? Math.max(h, 1.2) : 0; // an Land mindestens gut ein Meter, im Meer null
  }
  const heightAt = (x, z) => { const g = toGeo(x, z); return heightGeo(g.lat, g.lon); };

  // --- Gelände als Netz: grobes Raster der Insel, verfeinert im Küstenstreifen -----------
  function axis(lo, hi, step, fineLo, fineHi, fineStep) {
    const out = new Set();
    for (let v = lo; v <= hi + 1e-9; v += step) out.add(+v.toFixed(6));
    for (let v = fineLo; v <= fineHi + 1e-9; v += fineStep) out.add(+v.toFixed(6));
    return [...out].sort((p, q) => p - q);
  }
  // Im Küstenstreifen folgt das Netz dem feinen Raster (auf dem Handy jeder zweiten Linie)
  const near = fine || coast, stride = fine ? (opts.low ? 2 : 1) : 2;
  const lats = axis(island.lat0, island.lat0 + (island.rows - 1) * island.dlat, island.dlat, near.lat0, near.lat0 + (near.rows - 1) * near.dlat, near.dlat * stride);
  const lons = axis(island.lon0, island.lon0 + (island.cols - 1) * island.dlon, island.dlon, near.lon0, near.lon0 + (near.cols - 1) * near.dlon, near.dlon * stride);
  const nr = lats.length, nc = lons.length;
  const pos = new Float32Array(nr * nc * 3), land = new Uint8Array(nr * nc), uvs = new Float32Array(nr * nc * 4);
  const im = def.images || {};
  const uvOf = (b, lat, lon) => (b ? [(lon - b.lon0) / (b.lon1 - b.lon0), (lat - b.lat0) / (b.lat1 - b.lat0)] : [-1, -1]);
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const h = heightGeo(lats[r], lons[c]);
    const p = toGame(lats[r], lons[c]);
    const i = r * nc + c;
    land[i] = h > 0.5 ? 1 : 0;
    pos[i * 3] = p.x; pos[i * 3 + 1] = h > 0.5 ? h + 0.3 : -2.5; pos[i * 3 + 2] = p.z;
    const ua = uvOf(im.coast, lats[r], lons[c]), ub = uvOf(im.island, lats[r], lons[c]);
    uvs[i * 4] = ua[0]; uvs[i * 4 + 1] = ua[1]; uvs[i * 4 + 2] = ub[0]; uvs[i * 4 + 3] = ub[1];
  }
  const idx = [];
  for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++) {
    const a = r * nc + c, b2 = a + 1, c2 = a + nc, d = c2 + 1;
    if (land[a] + land[b2] + land[c2] + land[d] === 0) continue; // reines Meer
    idx.push(a, b2, c2, b2, d, c2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aUv', new THREE.BufferAttribute(uvs, 4));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Normalen müssen nach oben zeigen, unabhängig von der Drehung des Spots
  const nrm = geo.attributes.normal.array;
  let up = 0;
  for (let i = 1; i < nrm.length; i += 3) up += nrm[i];
  if (up < 0) { geo.index.array.reverse(); geo.computeVertexNormals(); }
  const uniforms = { ...shared, uCoastTex: { value: null }, uIslandTex: { value: null }, uHasTex: { value: new THREE.Vector2(0, 0) } };
  const terrain = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, side: THREE.DoubleSide }));

  // Luftbilder nachladen; bis sie da sind, ist das Land nach Höhe eingefärbt.
  // Auf dem Handy wird das große Küstenbild auf die halbe Breite verkleinert, um Speicher zu sparen.
  function loadImage(info, maxWidth, apply) {
    if (!info) return;
    const img = new Image();
    img.onload = () => {
      let source = img;
      if (img.width > maxWidth) {
        const cv = document.createElement('canvas');
        cv.width = maxWidth; cv.height = Math.round((img.height * maxWidth) / img.width);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        source = cv;
      }
      const tex = new THREE.Texture(source);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = opts.anisotropy || 4;
      tex.needsUpdate = true;
      apply(tex);
    };
    img.src = info.url;
  }
  loadImage(im.coast, opts.low ? 2048 : 4096, (t) => { uniforms.uCoastTex.value = t; uniforms.uHasTex.value.x = 1; });
  loadImage(im.island, 2048, (t) => { uniforms.uIslandTex.value = t; uniforms.uHasTex.value.y = 1; });
  terrain.frustumCulled = false;
  const landGroup = new THREE.Group();
  landGroup.add(terrain);

  // --- Küstenstreifen: feines Relief aus vermessenen Höhen und Bäume, wo das Luftbild Bewuchs zeigt ----
  // (tools/relief.py). Lädt nach; bis dahin gilt das gröbere Gelände.
  if (def.shore) {
    const m = def.shore, img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      const px = cx.getImageData(0, 0, cv.width, cv.height).data, w = cv.width, rows = cv.height;
      const H = new Float32Array(w * rows), V = new Uint8Array(w * rows);
      for (let y = 0; y < rows; y++) for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4, i = (rows - 1 - y) * w + x; // Zeile 0 = Süden
        if (px[o + 2] === 255) { H[i] = NaN; continue; }        // Land ohne Höhenangabe
        H[i] = (px[o] * 256 + px[o + 1]) / m.scale; V[i] = px[o + 2];
      }
      buildShore(H, V, w, rows, m);
    };
    img.src = m.url;
  }
  function buildShore(H, V, w, rows, m) {
    const dLat = (m.lat1 - m.lat0) / rows, dLon = (m.lon1 - m.lon0) / w;
    const cellN = dLat * RAD * EARTH, cellE = dLon * RAD * EARTH * cosLat, cellD = Math.hypot(cellN, cellE);
    const isLand = (i) => !(H[i] <= 0.3);                      // auch Land ohne Höhenangabe
    // Abstand zum Wasser in Metern
    const dist = new Float32Array(w * rows);
    for (let i = 0; i < w * rows; i++) dist[i] = isLand(i) ? 1e9 : 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
        const i = r * w + c; let d = dist[i];
        if (c > 0) d = Math.min(d, dist[i - 1] + cellE);
        if (r > 0) { d = Math.min(d, dist[i - w] + cellN); if (c > 0) d = Math.min(d, dist[i - w - 1] + cellD); if (c < w - 1) d = Math.min(d, dist[i - w + 1] + cellD); }
        dist[i] = d;
      }
      for (let r = rows - 1; r >= 0; r--) for (let c = w - 1; c >= 0; c--) {
        const i = r * w + c; let d = dist[i];
        if (c < w - 1) d = Math.min(d, dist[i + 1] + cellE);
        if (r < rows - 1) { d = Math.min(d, dist[i + w] + cellN); if (c < w - 1) d = Math.min(d, dist[i + w + 1] + cellD); if (c > 0) d = Math.min(d, dist[i + w - 1] + cellD); }
        dist[i] = d;
      }
    }
    const band = opts.low ? 550 : 850, st = opts.low ? 2 : 1;
    const latOf = (r) => m.lat0 + (r + 0.5) * dLat, lonOf = (c) => m.lon0 + (c + 0.5) * dLon;

    // Feines Netz im Streifen: Punkte im Wasser tauchen ab, so entsteht die Uferlinie wie beim groben Gelände
    const nr2 = Math.floor((rows - 1) / st) + 1, nc2 = Math.floor((w - 1) / st) + 1;
    const vid = new Int32Array(nr2 * nc2).fill(-1), vp = [], vu = [], vi = [];
    const inBand = (r, c) => { const i = r * w + c; return H[i] > 0.3 && dist[i] < band; };
    const vert = (a, b2) => {
      const k = a * nc2 + b2;
      if (vid[k] >= 0) return vid[k];
      const r = a * st, c = b2 * st, i = r * w + c, lat = latOf(r), lon = lonOf(c), g = toGame(lat, lon);
      vp.push(g.x, H[i] > 0.3 ? H[i] + 0.55 : -2.5, g.z);
      const ua = uvOf(im.coast, lat, lon), ub = uvOf(im.island, lat, lon);
      vu.push(ua[0], ua[1], ub[0], ub[1]);
      return (vid[k] = vp.length / 3 - 1);
    };
    for (let a = 0; a < nr2 - 1; a++) for (let b2 = 0; b2 < nc2 - 1; b2++) {
      const r = a * st, c = b2 * st;
      if (!(inBand(r, c) || inBand(r, c + st) || inBand(r + st, c) || inBand(r + st, c + st))) continue;
      const p0 = vert(a, b2), p1 = vert(a, b2 + 1), p2 = vert(a + 1, b2), p3 = vert(a + 1, b2 + 1);
      vi.push(p0, p1, p2, p1, p3, p2);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
    fg.setAttribute('aUv', new THREE.Float32BufferAttribute(vu, 4));
    fg.setIndex(vi);
    fg.computeVertexNormals();
    let upSum = 0; const fn = fg.attributes.normal.array;
    for (let i = 1; i < fn.length; i += 3) upSum += fn[i];
    if (upSum < 0) { fg.index.array.reverse(); fg.computeVertexNormals(); }
    const strip = new THREE.Mesh(fg, terrain.material);
    strip.frustumCulled = false;
    landGroup.add(strip);

    // Grobes Gelände an die vermessenen Höhen angleichen und unter dem feinen Streifen absenken,
    // damit es dort nirgends durchsticht
    const cp = geo.attributes.position;
    for (let k = 0; k < cp.count; k++) {
      const gg = toGeo(cp.getX(k), cp.getZ(k));
      const fr = (gg.lat - m.lat0) / dLat - 0.5, fc = (gg.lon - m.lon0) / dLon - 0.5;
      if (fr < 2 || fc < 2 || fr > rows - 3 || fc > w - 3) continue;
      const r = Math.round(fr), c = Math.round(fc), i = r * w + c;
      if (Number.isNaN(H[i])) continue;
      let lo = Infinity;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { const v = H[i + dr * w + dc]; if (!Number.isNaN(v)) lo = Math.min(lo, v); }
      cp.setY(k, H[i] > 0.3 ? (dist[i] < band + 3 * cellD ? (lo > 0.3 ? lo - 1.0 : -2.5) : H[i] + 0.3) : -2.5);
    }
    cp.needsUpdate = true;
    geo.computeVertexNormals();

    // Bäume: je Zelle bis zu zwei, mit der Wahrscheinlichkeit des Bewuchses; am Strand eher Palmen
    const rnd = (a, b2, k) => { const x = Math.sin(a * 127.1 + b2 * 311.7 + k * 74.7) * 43758.5453; return x - Math.floor(x); };
    const treeBand = band + 150, want = opts.low ? 4500 : 13000;
    let expect = 0;
    for (let i = 0; i < w * rows; i++) if (V[i] > 30 && H[i] > 0.6 && dist[i] < treeBand) expect += (V[i] / 200) * 2;
    const keep = Math.min(1, want / Math.max(expect, 1));
    const trees = [], palms = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
      const i = r * w + c;
      if (!(V[i] > 30 && H[i] > 0.6 && dist[i] < treeBand)) continue;
      for (let k = 0; k < 2; k++) {
        if (rnd(r, c, k) > (V[i] / 200) * keep) continue;
        const g = toGame(latOf(r) + (rnd(r, c, k + 5) - 0.5) * dLat, lonOf(c) + (rnd(r, c, k + 9) - 0.5) * dLon);
        const palm = dist[i] < 160 && H[i] < 9 && rnd(r, c, k + 13) < 0.55;
        (palm ? palms : trees).push([g.x, H[i] + 0.3, g.z, rnd(r, c, k + 17) * 6.283, palm ? 9 + 5 * rnd(r, c, k + 21) : 5.5 + 6 * rnd(r, c, k + 21), 0.8 + 0.5 * rnd(r, c, k + 25)]);
      }
    }
    const treeMat = new THREE.ShaderMaterial({ uniforms: shared, vertexShader: TREE_VERT, fragmentShader: TREE_FRAG, vertexColors: true, side: THREE.DoubleSide });
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    for (const [list, shape] of [[trees, treeShape()], [palms, palmShape()]]) {
      if (!list.length) continue;
      const inst = new THREE.InstancedMesh(shape, treeMat, list.length);
      list.forEach((t, k) => {
        q.setFromAxisAngle(yAxis, t[3]);
        inst.setMatrixAt(k, mtx.compose(pv.set(t[0], t[1], t[2]), q, sv.set(t[4] * t[5], t[4], t[4] * t[5])));
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      landGroup.add(inst);
    }
    Object.assign(shoreFine, { h: H, w, rows, box: m, dLat, dLon, trees: trees.length, palms: palms.length, triangles: vi.length / 3 });
    landLayer = null;
  }

  // --- Strecke -------------------------------------------------------------------
  const finish = toGame(def.finish.lat, def.finish.lon);
  const courseLength = Math.hypot(finish.x, finish.z);

  // Zielmarke: bleibt auf dem Bildschirm gleich groß, damit man sie auch aus 14 km sieht
  const mc = document.createElement('canvas');
  mc.width = 128; mc.height = 128;
  const g2 = mc.getContext('2d');
  g2.fillStyle = '#f2c230'; g2.strokeStyle = 'rgba(0,0,0,0.55)'; g2.lineWidth = 6;
  g2.beginPath(); g2.moveTo(64, 120); g2.lineTo(30, 62); g2.lineTo(98, 62); g2.closePath(); g2.stroke(); g2.fill();
  g2.font = 'bold 34px -apple-system, sans-serif'; g2.textAlign = 'center';
  g2.strokeText('ZIEL', 64, 46); g2.fillText('ZIEL', 64, 46);
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), sizeAttenuation: false, depthTest: false, transparent: true }));
  marker.scale.set(0.07, 0.07, 1);
  marker.center.set(0.5, 0.0);
  marker.renderOrder = 20;

  // --- Übersichtskarte ---------------------------------------------------------------
  // Ausschnitt in Ost/Nord um die Strecke, Norden oben
  const fin = toGeo(finish.x, finish.z);
  const box = { e0: Math.min(0, fin.E) - 2200, e1: Math.max(0, fin.E) + 2200, n0: Math.min(0, fin.N) - 3200, n1: Math.max(0, fin.N) + 2600 };
  const mapAspect = (box.e1 - box.e0) / (box.n1 - box.n0);
  function drawMap(canvas, state, trailPts) {
    const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
    const px = (E) => ((E - box.e0) / (box.e1 - box.e0)) * W, py = (N) => H - ((N - box.n0) / (box.n1 - box.n0)) * H;
    if (!landLayer || landLayer.width !== W) {
      landLayer = document.createElement('canvas');
      landLayer.width = W; landLayer.height = H;
      const lc = landLayer.getContext('2d'), img = lc.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const E = box.e0 + ((x + 0.5) / W) * (box.e1 - box.e0), N = box.n0 + (1 - (y + 0.5) / H) * (box.n1 - box.n0);
        const h = heightGeo(lat0 + N / (RAD * EARTH), lon0 + E / (RAD * EARTH * cosLat));
        const o = (y * W + x) * 4;
        if (h > 0.5) { const k = Math.min(h / 600, 1); img.data[o] = 96 - 40 * k; img.data[o + 1] = 122 - 40 * k; img.data[o + 2] = 84 - 36 * k; img.data[o + 3] = 255; }
        else {
          // Wasser: über dem flachen Riff heller und türkis
          const g2 = toGame(lat0 + N / (RAD * EARTH), lon0 + E / (RAD * EARTH * cosLat));
          const sh = Math.exp(-depthAt(g2.x, g2.z) / 3.2);
          img.data[o] = 16 + 40 * sh; img.data[o + 1] = 52 + 110 * sh; img.data[o + 2] = 78 + 80 * sh; img.data[o + 3] = 200 + 40 * sh;
        }
      }
      lc.putImageData(img, 0, 0);
    }
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(landLayer, 0, 0);
    const k = W / 230;
    // Ideallinie
    ctx.setLineDash([5 * k, 4 * k]); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2 * k;
    ctx.beginPath(); ctx.moveTo(px(0), py(0)); ctx.lineTo(px(fin.E), py(fin.N)); ctx.stroke(); ctx.setLineDash([]);
    // gefahrene Spur
    if (trailPts && trailPts.length > 1) {
      ctx.strokeStyle = 'rgba(242,194,48,0.9)'; ctx.lineWidth = 1.4 * k; ctx.beginPath();
      trailPts.forEach((p, i) => { const g = toGeo(p[0], p[1]); if (i) ctx.lineTo(px(g.E), py(g.N)); else ctx.moveTo(px(g.E), py(g.N)); });
      ctx.stroke();
    }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px(0), py(0), 2.6 * k, 0, 7); ctx.fill();
    ctx.fillStyle = '#f2c230'; ctx.beginPath(); ctx.arc(px(fin.E), py(fin.N), 3.4 * k, 0, 7); ctx.fill();
    // Fahrer: Pfeil in Fahrtrichtung
    const g = toGeo(state.x, state.z);
    const hx = Math.sin(state.heading), hz = -Math.cos(state.heading);
    const hE = hx * rE - hz * dE, hN = hx * rN - hz * dN;
    ctx.save(); ctx.translate(px(g.E), py(g.N)); ctx.rotate(Math.atan2(hE, hN));
    ctx.fillStyle = '#ff6a3a'; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1 * k;
    ctx.beginPath(); ctx.moveTo(0, -6 * k); ctx.lineTo(4 * k, 5 * k); ctx.lineTo(0, 2.5 * k); ctx.lineTo(-4 * k, 5 * k); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  return {
    def, terrain: landGroup, shoreFine, marker, toGame, toGeo, heightAt, depthAt, lagAt, setSwell, depth, finish, courseLength, mapAspect, drawMap,
    // Richtung zum Ziel relativ zur Fahrtrichtung in Grad (positiv = rechts)
    bearingToFinish(state) {
      const a = Math.atan2(finish.x - state.x, -(finish.z - state.z)) - state.heading;
      return Math.atan2(Math.sin(a), Math.cos(a)) / RAD;
    },
    distanceToFinish: (state) => Math.hypot(finish.x - state.x, finish.z - state.z),
    // je Bild: Gelände und Zielmarke relativ zum Fahrer setzen
    update(state) {
      landGroup.position.set(-state.x, 0, -state.z);
      marker.position.set(finish.x - state.x, 6, finish.z - state.z);
    },
  };
}
