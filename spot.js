// Ein echter Ort im Spiel: Gelände aus Höhendaten, Strecke mit Start und Ziel, Übersichtskarte.
// Das Spiel rechnet in einem eigenen System, in dem der Wind immer nach -z weht. Der Ort wird so
// hineingedreht, dass die Windrichtung des Spots dazu passt. Ursprung ist der Startpunkt.

import * as THREE from 'three';
import { COMMON } from './ocean.js';

const EARTH = 6371000, RAD = Math.PI / 180;
const REFRACT_LEN = 180;   // über diese Laufstrecke (m) klingt der Rückstand des Swells über flachem Grund ab

const TERRAIN_VERT = /* glsl */ `
attribute vec4 aUv;   // Lage im Luftbild der Küste (xy) und der Insel (zw)
attribute float aDune; // Anteil Düne (nur im feinen Küstenstreifen gesetzt); negativ = kahle Sanddüne ohne Gras
varying float vDune;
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
  vDune = aDune;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const TERRAIN_FRAG = /* glsl */ `
uniform sampler2D uCoastTex;
uniform sampler2D uIslandTex;
uniform vec2 uHasTex; // Luftbild der Küste / der Insel geladen
// Aussehen je Spot: Foto (Aufhellung, Farbkraft, Anteil grauer Felsufer), ab welcher Neigung Fels gilt
// (allgemein von/bis, in tiefer Lage von/bis) und die Farben von Gestein und Erde
uniform vec4 uLook;
uniform vec4 uRockSlope;
uniform vec3 uRockA;
uniform vec3 uRockB;
uniform vec3 uEarthA;
uniform vec3 uEarthB;
uniform vec4 uWet;
uniform vec4 uCliff;   // x = Anteil der Steilküste, der mit Gebüsch bewachsen ist (0 = kahler Fels), y und z = Höhe, zwischen der der Bewuchs am Fuß einsetzt, w = Helligkeit des Bewuchses
varying vec3 vRel;
varying vec3 vN;
varying vec3 vLocal;
varying vec4 vUv;
varying float vDune;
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
  pic *= uLook.x;
  float grey = dot(pic, vec3(0.3, 0.55, 0.15));
  pic = max(mix(vec3(grey), pic, uLook.y), 0.0);
  // Über den Bergen liegen im Foto Wolken (hell und farblos): dort die berechnete Geländefarbe zeigen
  float cloud = smoothstep(mix(0.42, 0.27, uLook.w), mix(0.75, 0.52, uLook.w), min(pic.r, min(pic.g, pic.b))) * smoothstep(60.0, 300.0, h);
  pic = mix(pic, col, cloud);
  // Berge im Hintergrund (uLook.w): bewaldete Hänge wirken aus der Ferne dunkel und satt, nicht hellgrün
  pic *= mix(vec3(1.0), vec3(0.25, 0.35, 0.31), uLook.w * smoothstep(120.0, 650.0, h));
  // Am Ufer liegen im Foto oft schon Wasser oder Brandung auf dem Land: dort Sand und Fels
  float lowLand = 1.0 - smoothstep(2.0, 12.0, h);
  float seaPix = smoothstep(0.03, 0.14, pic.b - pic.r) + smoothstep(0.55, 0.9, min(pic.r, min(pic.g, pic.b)));
  vec3 shoreCol = mix(sand, rock * 1.5, smoothstep(0.12, 0.4, slope));
  pic = mix(pic, shoreCol, clamp(seaPix, 0.0, 1.0) * lowLand);
  // Feine Körnung, damit das Foto aus der Nähe nicht verwaschen wirkt
  float grain = 0.86 + 0.28 * noise2(vLocal.xz / 6.0);
  pic *= mix(1.0, grain, 1.0 - smoothstep(600.0, 2500.0, dist));
  // Düne: Strandhafer auf hellem Sand, nach oben hin dichter
  float duneK = abs(vDune);
  if (duneK > 0.01) {
    float fineD = 1.0 - smoothstep(150.0, 600.0, dist);
    float tuft = 0.55 * noise2(vLocal.xz / 2.3) + 0.45 * mix(0.5, noise2(vLocal.xz / 0.7), fineD);
    float grassK = smoothstep(0.2, 0.48, tuft + 0.55 * smoothstep(1.8, 5.5, h) - 0.05) * step(0.0, vDune);
    vec3 marram = mix(vec3(0.30, 0.35, 0.15), vec3(0.52, 0.50, 0.26), noise2(vLocal.xz / 9.0)) * (0.82 + 0.36 * tuft);
    vec3 duneCol = mix(vec3(0.76, 0.70, 0.54), marram, grassK);
    pic = mix(pic, duneCol, duneK);
    col = mix(col, duneCol, duneK);
  }
  col = mix(col * light, pic * (0.72 + 0.42 * nl), photo);

  // Fels: Steile Wände und die felsige Küste zeigen im Foto nur einen verzerrten, verwaschenen Streifen.
  // Dort wird Gestein berechnet: waagerechte Schichten, senkrechte Rinnen (in der Draufsicht ändern sich
  // Muster an einer Wand vor allem quer, deshalb laufen sie von selbst von oben nach unten), unten dunkler
  // Basalt und eine nasse Zone über der Wasserlinie, oben rötliche Erde. Dasselbe Muster dient als Relief
  // für das Licht, damit die Wand nicht glatt wirkt.
  // slope = 1 - cos(Neigung): 0,03 sind etwa 14 Grad, 0,09 etwa 25 Grad, 0,3 etwa 45 Grad. Das Gelände ist
  // mit rund 16 m Maschenweite geglättet, echte Wände erscheinen darin als Hänge von 20 bis 40 Grad.
  float rockMask = max(smoothstep(uRockSlope.x, uRockSlope.y, slope), smoothstep(uRockSlope.z, uRockSlope.w, slope) * (1.0 - smoothstep(30.0, 70.0, h)));
  // Felsige Ufer mit sanftem Gefälle: Das Foto zeigt dort graue, farblose Streifen (nasser Fels, Gischt).
  // Grün (Bewuchs) und gelblicher Sand bleiben Foto, ebenes Gelände auch (Hafen, Orte).
  float greenish = smoothstep(0.0, 0.05, pic.g - max(pic.r, pic.b));
  float sandy = smoothstep(0.06, 0.18, pic.r - pic.b) * smoothstep(0.3, 0.5, pic.g);
  float greyShore = (1.0 - greenish) * (1.0 - sandy) * smoothstep(0.006, 0.02, slope) * (1.0 - smoothstep(10.0, 28.0, h));
  rockMask = max(rockMask, uLook.z * greyShore * photo) * (1.0 - duneK);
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
    vec3 basalt = mix(uRockA, uRockB, streak);
    vec3 earth = mix(uEarthA, uEarthB, strata);
    float top = smoothstep(5.0, 26.0, h + 8.0 * (warp - 0.5));
    vec3 rockCol = mix(basalt, earth, top * (0.3 + 0.7 * smoothstep(0.35, 0.7, streak)));
    rockCol *= (0.7 + 0.5 * strata * (0.5 + 0.5 * fineR)) * (0.55 + 0.45 * crack);
    float wet = 1.0 - smoothstep(0.6, 3.4, h + 1.4 * (streak - 0.5));
    rockCol = mix(rockCol, uWet.rgb, uWet.a * wet);
    // Bewachsene Steilküste: dichtes Gebüsch und Bäume vom Kliffrand bis zum Strand, dazwischen einzelne
    // kahle Abbrüche (dort bleibt der helle Boden sichtbar), am Fuß ein Saum aus Geröll und Sand
    if (uCliff.x > 0.0) {
      float patchN = 0.6 * noise2(rp / 13.0) + 0.4 * noise2(rp / 3.7);
      float cover = smoothstep(0.0, 0.14, patchN - (1.0 - uCliff.x)) * smoothstep(uCliff.y, uCliff.z, h + (0.6 + 0.25 * uCliff.z) * (warp - 0.5));
      float leafBig = noise2(rp / 4.2), leafFine = mix(0.5, noise2(rp * 1.7), fine2);
      vec3 bush = mix(vec3(0.028, 0.068, 0.022), vec3(0.095, 0.185, 0.058), 0.65 * leafBig + 0.35 * leafFine);
      bush *= (0.75 + 0.5 * leafFine) * uCliff.w;
      relief = mix(relief, 1.3 * leafBig + 0.9 * leafFine, cover);
      rockCol = mix(rockCol, bush, cover);
    }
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
  col = mix(col, haze, 1.0 - exp(-dist / 60000.0));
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
  col = mix(col, haze, 1.0 - exp(-dist / 60000.0));
  gl_FragColor = vec4(toScreen(col), 1.0);
}
`;
// Bäume als Bildtafeln: Jeder Baum ist ein Viereck mit einem gerenderten Baumbild (tools/baeume.py), das
// sich um die Hochachse zur Kamera dreht. Aus der Entfernung, aus der man die Küste vom Wasser sieht, wirkt
// das weit echter als Körper aus wenigen Flächen und kostet nur zwei Dreiecke je Baum.
const SPRITE_VERT = /* glsl */ `
attribute vec3 aPos;     // Fuß des Baums
attribute vec4 aCell;    // Ausschnitt im Baumbild (u0, v0, du, dv)
attribute vec3 aLook;    // Kantenlänge der Tafel in Metern, Helligkeit, Spiegelung (+1 oder -1)
varying vec2 vUv;
varying vec3 vRel;
varying float vTint;
void main() {
  vec3 base = (modelMatrix * vec4(aPos, 1.0)).xyz;
  vec2 toCam = cameraPosition.xz - base.xz;
  vec2 r = normalize(vec2(toCam.y, -toCam.x) + 1e-5);
  vec3 w = base + vec3(r.x, 0.0, r.y) * (position.x * aLook.x) + vec3(0.0, position.y * aLook.x, 0.0);
  vUv = aCell.xy + vec2(aLook.z > 0.0 ? uv.x : 1.0 - uv.x, uv.y) * aCell.zw;
  vRel = w;
  vTint = aLook.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const SPRITE_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uGain;
varying vec2 vUv;
varying vec3 vRel;
varying float vTint;
${COMMON}
void main() {
  vec4 t = texture2D(uAtlas, vUv);
  float dist = length(vRel - cameraPosition);
  // weit weg wird das verkleinerte Bild durchsichtiger: dort großzügiger ausschneiden, sonst lichtet sich der Wald
  if (t.a < mix(0.5, 0.25, smoothstep(150.0, 1200.0, dist))) discard;
  // Das Bild bringt Licht und Schatten der Krone schon mit; die Sonnenhöhe regelt nur die Helligkeit
  vec3 col = t.rgb * uGain * vTint * (0.5 + 0.7 * max(uSunDir.y, 0.0));
  vec3 dir = (vRel - cameraPosition) / dist;
  vec3 haze = skyColor(normalize(vec3(dir.x, 0.03, dir.z)));
  col = mix(col, haze, 1.0 - exp(-dist / 60000.0));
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
function treeShape(tall = 1) {   // tall: Krone in der Höhe gestreckt (Buchen und Kiefern statt Schirmkronen)
  // wenige Flächen je Baum: es stehen Tausende davon
  const trunk = new THREE.CylinderGeometry(0.03, 0.045, 0.42, 3, 1, true); trunk.translate(0, 0.21, 0);
  const crown = new THREE.IcosahedronGeometry(0.36, 0);
  const p = crown.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    const k = 1 + 0.22 * Math.sin(p[i] * 19 + p[i + 2] * 13) * Math.cos(p[i + 1] * 17);
    p[i] *= 1.45 * k; p[i + 1] = p[i + 1] * 0.78 * tall * k + 0.64; p[i + 2] *= 1.45 * k;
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
// Busch: breite, niedrige Krone ohne sichtbaren Stamm. Höhe 1, Fuß bei y = 0.
function bushShape() {
  const crown = new THREE.IcosahedronGeometry(0.5, 0);
  const p = crown.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    const k = 1 + 0.25 * Math.sin(p[i] * 23 + p[i + 2] * 11) * Math.cos(p[i + 1] * 19);
    p[i] *= 1.25 * k; p[i + 1] = p[i + 1] * k + 0.45; p[i + 2] *= 1.25 * k;
  }
  return mergeShapes([{ geo: crown, round: 0.3, colorOf: (x, y) => { const t = Math.min(Math.max(y / 0.9, 0), 1); return [0.03 + 0.05 * t, 0.07 + 0.1 * t, 0.022 + 0.03 * t]; } }]);
}
// Findling: rundgeschliffener Granitblock, unten dunkel und nass. Halbmesser 1, Mitte im Ursprung.
function boulderShape(tone = 1) {
  const rock = new THREE.IcosahedronGeometry(1, 1);
  const p = rock.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    const k = 1 + 0.16 * Math.sin(p[i] * 3.1 + p[i + 1] * 1.7) + 0.1 * Math.cos(p[i + 2] * 4.3 - p[i] * 2.2);
    p[i] *= k; p[i + 1] *= 0.72 * k; p[i + 2] *= 0.86 * k;
  }
  return mergeShapes([{ geo: rock, round: 1e-6, colorOf: (x, y, z) => {
    const t = Math.min(Math.max((y + 0.25) / 0.7, 0), 1), v = 0.85 + 0.3 * Math.sin(x * 7 + z * 5) * Math.cos(y * 9);
    return [(0.045 + 0.15 * t) * v * tone, (0.042 + 0.135 * t) * v * tone, (0.043 + 0.12 * t) * v * tone];
  } }]);
}
// Rettungsturm, wie er an Ostseestränden steht: weiße Kabine mit Fensterband auf vier Stelzen, umlaufender
// Steg mit Geländer, rotes Dach, Treppe nach hinten, Mast mit rot-gelber Flagge. Maße in Metern, Fuß bei
// y = 0, die Vorderseite (zum Wasser) zeigt nach -z.
function towerShape() {
  const parts = [];
  const box = (w, h, d, x, y, z, col, ry = 0, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    parts.push({ geo: g, colorOf: () => col });
  };
  const steel = [0.62, 0.64, 0.66], white = [0.86, 0.86, 0.83], glass = [0.06, 0.1, 0.14], red = [0.62, 0.07, 0.05];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.2, 4.6, 0.2, sx * 1.15, 2.3, sz * 1.15, steel);
  for (const sx of [-1, 1]) box(0.08, 0.08, 3.9, sx * 1.15, 2.3, 0, steel, 0, sx * 0.86);   // Kreuzstreben
  box(3.6, 0.16, 3.6, 0, 4.6, 0, steel);                                                // Steg
  box(2.5, 2.3, 2.5, 0, 5.83, 0, white);                                                // Kabine
  box(2.0, 0.75, 0.06, 0, 6.15, -1.27, glass);                                          // Fenster vorn
  for (const sx of [-1, 1]) box(0.06, 0.75, 1.8, sx * 1.27, 6.15, -0.2, glass);         // Fenster seitlich
  for (const sz of [-1, 1]) box(3.6, 0.07, 0.07, 0, 5.6, sz * 1.77, white);             // Geländer
  for (const sx of [-1, 1]) box(0.07, 0.07, 3.6, sx * 1.77, 5.6, 0, white);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.07, 1.0, 0.07, sx * 1.77, 5.15, sz * 1.77, white);
  box(0.9, 0.12, 6.6, 0, 2.3, 4.25, steel, 0, 0.77);                                    // Treppe nach hinten
  const roof = new THREE.ConeGeometry(2.25, 0.9, 4); roof.rotateY(Math.PI / 4); roof.translate(0, 7.43, 0);
  parts.push({ geo: roof, colorOf: () => red });
  box(0.07, 3.4, 0.07, 1.2, 8.6, -1.2, steel);                                          // Flaggenmast
  box(1.3, 0.4, 0.03, 1.87, 10.05, -1.2, red);                                          // Flagge: rot über gelb
  box(1.3, 0.4, 0.03, 1.87, 9.65, -1.2, [0.85, 0.66, 0.06]);
  return mergeShapes(parts);
}
// Wachstation, wie sie ebenerdig auf der Düne steht: weißer Container mit Flachdach, Fensterband zum Meer,
// Antennenmast, davor ein Mast mit rot-gelber Flagge. Fuß bei y = 0, Vorderseite nach -z.
function duneTowerShape() {
  const parts = [];
  const box = (w, h, d, x, y, z, col) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); parts.push({ geo: g, colorOf: () => col }); };
  const white = [0.9, 0.9, 0.88], grey = [0.7, 0.71, 0.72], glass = [0.07, 0.11, 0.15], red = [0.62, 0.07, 0.05], steel = [0.6, 0.62, 0.64];
  box(3.2, 0.35, 3.2, 0, 0.1, 0, grey);                                                 // Sockel
  box(3.0, 2.6, 3.0, 0, 1.55, 0, white);                                                // Container
  box(3.25, 0.12, 3.25, 0, 2.91, 0, grey);                                              // Flachdach
  box(0.05, 0.7, 1.4, -1.52, 1.75, -0.4, glass);                                        // Fenster an der Seite
  box(0.05, 0.7, 1.4, 1.52, 1.75, -0.4, glass);
  // Schriftzug zum Meer hin, aus kleinen Quadern (5 x 7 Punkte je Buchstabe). Wer vom Wasser schaut, hat +x links.
  const letters = { D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'], L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'], G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'] };
  const dot = 0.115, ink = [0.04, 0.07, 0.2], text = 'DLRG', wide = (text.length * 6 - 1) * dot;
  [...text].forEach((ch, n) => letters[ch].forEach((row, r) => {
    for (let c = 0; c < 5; c++) {
      if (row[c] !== '1') continue;
      let e = c; while (e + 1 < 5 && row[e + 1] === '1') e++;                            // waagerechte Stücke am Stück
      box((e - c + 1) * dot, dot, 0.04, wide / 2 - (n * 6 + (c + e + 1) / 2) * dot, 2.55 - r * dot, -1.52, ink);
      c = e;
    }
  }));
  box(0.06, 2.6, 0.06, 1.2, 4.25, 1.2, steel);                                          // Antennenmast
  box(0.5, 0.5, 0.06, 1.2, 3.4, 1.0, grey);                                             // Schüssel
  box(0.07, 4.4, 0.07, -1.9, 2.2, -2.6, steel);                                         // Flaggenmast vor der Station
  box(1.2, 0.38, 0.03, -1.27, 4.2, -2.6, red);                                          // Flagge: rot über gelb
  box(1.2, 0.38, 0.03, -1.27, 3.82, -2.6, [0.85, 0.66, 0.06]);
  return mergeShapes(parts);
}
// Windschutz, wie er an Ostseestränden steht: eine Stoffbahn an Holzstäben, im Bogen aufgestellt, meist weiß
// mit blauem Rand, manche gestreift oder bunt. Die geschlossene Seite liegt bei +z. Fuß bei y = 0.
function windbreakShape(variant = 0) {
  const parts = [], white = [0.9, 0.9, 0.87], wood = [0.5, 0.4, 0.28];
  const sets = [[white, white, [0.1, 0.3, 0.62]], [[0.07, 0.16, 0.42], white, null], [[0.85, 0.62, 0.55], white, null], [[0.12, 0.5, 0.62], [0.92, 0.6, 0.15], null]];
  const [colA, colB, rim] = sets[variant % sets.length];
  const n = 12, rad = 2.6, arc = Math.PI * 1.05;
  for (let k = 0; k <= n; k++) {
    const a = -arc / 2 + (arc * k) / n, x = rad * Math.sin(a), z = rad * Math.cos(a) - rad * 0.35;
    if (k < n) {
      const a2 = a + arc / n / 2, len = 2 * rad * Math.sin(arc / n / 2) + 0.03;
      const cloth = new THREE.BoxGeometry(len, rim ? 0.95 : 1.15, 0.03); cloth.rotateY(-a2); cloth.translate(rad * Math.sin(a2), rim ? 0.52 : 0.62, rad * Math.cos(a2) - rad * 0.35);
      const col = k % 2 ? colA : colB; parts.push({ geo: cloth, colorOf: () => col });
      if (rim) { const band = new THREE.BoxGeometry(len, 0.2, 0.035); band.rotateY(-a2); band.translate(rad * Math.sin(a2), 1.1, rad * Math.cos(a2) - rad * 0.35); parts.push({ geo: band, colorOf: () => rim }); }
    }
    if (k % 2 === 0) { const pole = new THREE.BoxGeometry(0.05, 1.45, 0.05); pole.translate(x, 0.72, z); parts.push({ geo: pole, colorOf: () => wood }); }
  }
  return mergeShapes(parts);
}
// Beachvolleyballfeld: zwei Pfosten, Netz, blaue Feldlinien. Gespielt wird entlang x, das Netz steht quer (entlang z).
function volleyballShape() {
  const parts = [];
  const box = (w, h, d, x, y, z, col) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); parts.push({ geo: g, colorOf: () => col }); };
  const red = [0.72, 0.07, 0.05], net = [0.2, 0.22, 0.24], white = [0.88, 0.88, 0.85], line = [0.06, 0.1, 0.22];
  for (const sz of [-1, 1]) for (let k = 0; k < 8; k++) box(0.11, 0.33, 0.11, 0, 0.165 + k * 0.33, sz * 4.8, k % 2 ? white : red);   // Pfosten rot-weiß geringelt
  // Netz als Gitter aus dünnen Fäden, damit man hindurchsieht
  for (let k = 1; k < 6; k++) box(0.02, 0.025, 9.5, 0, 1.45 + k * 0.163, 0, net);
  for (let k = 0; k <= 38; k++) box(0.02, 0.98, 0.025, 0, 1.94, -4.75 + k * 0.25, net);
  box(0.05, 0.08, 9.5, 0, 2.43, 0, white); box(0.05, 0.05, 9.5, 0, 1.45, 0, white);
  for (const sz of [-1, 1]) box(16, 0.05, 0.05, 0, 0.05, sz * 4, line);                 // Feldlinien: dünnes dunkles Band im Sand
  for (const sx of [-1, 1]) box(0.05, 0.05, 8, sx * 8, 0.05, 0, line);
  return mergeShapes(parts);
}
// Offener Pavillon, wie er in Strandparks steht: Bodenplatte, vier Pfosten, flaches braunes Zeltdach.
// Maße in Metern, Fuß bei y = 0.
function pavilionShape() {
  const parts = [];
  const box = (w, h, d, x, y, z, col) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); parts.push({ geo: g, colorOf: () => col }); };
  const wood = [0.2, 0.13, 0.08], roofCol = [0.3, 0.17, 0.1], stone = [0.36, 0.34, 0.31];
  box(6.4, 0.25, 6.4, 0, 0.12, 0, stone);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.28, 2.6, 0.28, sx * 2.7, 1.55, sz * 2.7, wood);
  box(2.2, 0.75, 0.9, 0, 0.62, 0, wood);                                                // Tisch mit Bänken
  const roof = new THREE.ConeGeometry(4.9, 1.7, 4); roof.rotateY(Math.PI / 4); roof.translate(0, 3.7, 0);
  parts.push({ geo: roof, colorOf: () => roofCol });
  return mergeShapes(parts);
}
const LANDMARK_SHAPES = { rettungsturm: towerShape, duenenturm: duneTowerShape, pavillon: pavilionShape };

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
  const depth = { tex: null, data: null, lag: null, inc: null, half: null, w: 0, h: 0, cellE: 1, cellN: 1, u: [0, 0, 0], v: [0, 0, 0], swell: null };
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
      // Textur mit vier Lagen: Tiefe, Rückstand des Swells, Kosinus des Auflaufwinkels, frei
      const data = new Float32Array(w * h), half = new Uint16Array(w * h * 4), one = THREE.DataUtils.toHalfFloat(1);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = px[(y * w + x) * 4], i = (h - 1 - y) * w + x; // Zeile 0 = Süden
        // durch die halbe Genauigkeit der Textur schicken, damit Physik und Bild dieselben Zahlen lesen
        half[i * 4] = THREE.DataUtils.toHalfFloat(v >= 255 ? 40 : v / m.scale);
        half[i * 4 + 2] = one;
        data[i] = THREE.DataUtils.fromHalfFloat(half[i * 4]);
      }
      const tex = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      Object.assign(depth, { data, half, lag: new Float32Array(w * h), w, h, cellE: kE / w, cellN: kN / h, tex });
      if (def.incidence) setIncidence();
      if (depth.swell) setSwell(depth.swell.th, depth.swell.k);
      landLayer = null; // Übersichtskarte mit Riff neu zeichnen
    };
    img.src = m.url;
  }
  // Rückstand des Swells neu rechnen: th = Laufrichtung im Spiel (wie in waves.js), k = Wellenzahl im Tiefen.
  // Jede Zelle übernimmt den Rückstand der Zelle, aus der die Welle kommt, und legt den eigenen dazu.
  // Der übernommene Rückstand klingt dabei mit der Laufstrecke ab (REFRACT_LEN). Ohne das wächst er über
  // einem langen flachen Küstenstreifen immer weiter: Die Kämme drehten sich dann um 60 bis 80 Grad aus
  // der Windrichtung und wurden auf einen Bruchteil ihrer Länge gestaucht. Mit dem Abklingen bleibt, was
  // echte Wellen tun: Sie drehen in Ufernähe und an Riffkanten ein Stück zum flachen Wasser hin ein.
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
    const keepLag = Math.exp(-step / REFRACT_LEN);
    const at = (i1, i2) => (alongCols ? i2 * w + i1 : i1 * w + i2);
    for (let a = 0; a < n1; a++) {
      const i1 = dir > 0 ? a : n1 - 1 - a, up = i1 - dir;
      for (let i2 = 0; i2 < n2; i2++) {
        let from = 0;
        if (a > 0) {
          const f = i2 - shift;
          if (f >= 0 && f <= n2 - 1) { const j = Math.min(Math.floor(f), n2 - 2), t = f - j; from = lag[at(up, j)] * (1 - t) + lag[at(up, j + 1)] * t; }
        }
        lag[at(i1, i2)] = from * keepLag + more(data[at(i1, i2)]) * step;
      }
    }
    for (let i = 0; i < w * h; i++) { half[i * 4 + 1] = THREE.DataUtils.toHalfFloat(lag[i]); lag[i] = THREE.DataUtils.fromHalfFloat(half[i * 4 + 1]); }
    depth.tex.needsUpdate = true;
  }
  // Auflaufwinkel der See: Kosinus des Winkels zwischen der Windrichtung und der Richtung zum Ufer.
  // 1 = die Wellen laufen senkrecht auf den Strand, nahe 0 = sie laufen am Ufer entlang. Die Richtung zum
  // Ufer ist das Gefälle der weichgezeichneten Landfläche: Über rund 300 m gemittelt zählt der Verlauf der
  // Küste im Großen, nicht jede kleine Bucht. (Das Gefälle eines Abstandsfelds taugt dafür nicht, es kennt
  // nur acht Richtungen.) Liegt das Ufer im Windschatten (Winkel über 80 Grad), bleibt ein kleiner Rest:
  // Wellen laufen dort nur noch durch das Eindrehen an den Strand.
  function setIncidence() {
    const { w, h, data, half } = depth, cE = depth.cellE, cN = depth.cellN;
    let land = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) land[i] = data[i] > 0.05 ? 0 : 1;
    // zweimal über ein Fenster von 2R+1 Zellen mitteln, erst entlang der Zeilen, dann der Spalten
    const R = Math.max(2, Math.round(300 / Math.max(cE, cN)));
    const box = (src, n, stride, count) => {
      const out = new Float32Array(src.length);
      for (let line = 0; line < count; line++) {
        const o = stride === 1 ? line * w : line;
        let sum = 0;
        for (let k = -R; k <= R; k++) sum += src[o + Math.min(Math.max(k, 0), n - 1) * stride];
        for (let k = 0; k < n; k++) {
          out[o + k * stride] = sum / (2 * R + 1);
          sum += src[o + Math.min(k + R + 1, n - 1) * stride] - src[o + Math.max(k - R, 0) * stride];
        }
      }
      return out;
    };
    for (let pass = 0; pass < 2; pass++) land = box(box(land, w, 1, h), h, w, w);
    const inc = new Float32Array(w * h).fill(1), low = Math.cos(80 * RAD);
    for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      const gE = (land[i + 1] - land[i - 1]) / (2 * cE), gN = (land[i + w] - land[i - w]) / (2 * cN), gl = Math.hypot(gE, gN);
      if (gl < 1e-6) continue;                                // weit draußen: kein Ufer in der Nähe
      inc[i] = Math.min(Math.max((gE * dE + gN * dN) / gl, low), 1);   // zum Ufer = dorthin, wo mehr Land ist
    }
    for (let i = 0; i < w * h; i++) { half[i * 4 + 2] = THREE.DataUtils.toHalfFloat(inc[i]); inc[i] = THREE.DataUtils.fromHalfFloat(half[i * 4 + 2]); }
    depth.inc = inc;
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
  const incAt = def.incidence ? (x, z) => fieldAt(depth.inc, x, z, 1) : null;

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
  // Aussehen: Vorgabe ist Maui (dunkles Foto, Lavagestein, rote Erde); ein Spot kann es in def.look ändern
  const look = { photoGain: 1.9, photoSat: 1.25, greyShore: 0.9, rockSlope: [0.13, 0.28, 0.03, 0.085],
    rockA: [0.10, 0.092, 0.088], rockB: [0.24, 0.21, 0.19], earthA: [0.34, 0.19, 0.11], earthB: [0.50, 0.33, 0.20], wet: [0.05, 0.052, 0.058, 0.7], palms: true, cliffGreen: 0, cliffFoot: [1.2, 3.6], cliffTint: 1, bushes: 0, boulders: 0, boulderTone: 1, treeHeight: [5.5, 11.5], treeWidth: 0.8, treeCrown: 1, treeNear: 0, ...(def.look || {}) };
  const uniforms = { ...shared, uCoastTex: { value: null }, uIslandTex: { value: null }, uHasTex: { value: new THREE.Vector2(0, 0) },
    uLook: { value: new THREE.Vector4(look.photoGain, look.photoSat, look.greyShore, look.highDark || 0) }, uRockSlope: { value: new THREE.Vector4(...look.rockSlope) },
    uRockA: { value: new THREE.Vector3(...look.rockA) }, uRockB: { value: new THREE.Vector3(...look.rockB) },
    uEarthA: { value: new THREE.Vector3(...look.earthA) }, uEarthB: { value: new THREE.Vector3(...look.earthB) }, uWet: { value: new THREE.Vector4(...look.wet) }, uCliff: { value: new THREE.Vector4(look.cliffGreen, look.cliffFoot[0], look.cliffFoot[1], look.cliffTint) } };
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
    // Dünen (def.dunes: Abschnitt der Küste zwischen zwei Längen, nördlich einer Breite). Mit "beach" (Breite
    // des Strands in Metern) wird das Profil nach Fotos geformt: flacher Sandstrand, dann steigt der Dünenfuß
    // auf wenigen Metern steil an; darauf ein schmaler Streifen Strandhafer, dahinter gleich ein Saum aus
    // Büschen und jungen Bäumen und der Wald. Das 10-m-Raster allein zeigt statt dessen einen langen Hang.
    // D = Anteil Düne je Zelle (negativ: kahler Sand), belt = Gehölzsaum hinter dem Gras.
    const D = new Float32Array(w * rows), belt = new Float32Array(w * rows), ss = (a, b2, x) => { const t = Math.min(Math.max((x - a) / (b2 - a), 0), 1); return t * t * (3 - 2 * t); };
    for (const dn of def.dunes || []) {
      const fade = dn.fade || 0.0015, B = dn.beach || 0, scarp = dn.scarp || 9;
      for (let r = 0; r < rows; r++) {
        if (latOf(r) < dn.south) continue;
        for (let c = 0; c < w; c++) {
          const i = r * w + c, d = dist[i];
          if (!(H[i] > 0.3) || d > 110) continue;
          const e = ss(dn.west, dn.west + fade, lonOf(c)) * (1 - ss(dn.east - fade, dn.east, lonOf(c)));
          if (e <= 0) continue;
          if (B) {
            const flat = 0.45 + 1.0 * Math.pow(Math.min(d / B, 1), 0.8);
            const high = Math.max(H[i], flat) + (dn.raise || 0) * ss(B, B + scarp, d) * (1 - ss(B + 18, B + 50, d));
            H[i] += (flat + (high - flat) * ss(B, B + scarp, d) - H[i]) * e;
            const v = e * ss(B - 4, B + 2, d) * (1 - ss(B + 9, B + 16, d));
            if (v > Math.abs(D[i])) D[i] = v;
            belt[i] = Math.max(belt[i], e * ss(B + 5, B + 10, d) * (1 - ss(B + 24, B + 36, d)));
          } else {
            const v = e * ss(14, 28, d) * (1 - ss(62, 82, d));
            if (v > Math.abs(D[i])) D[i] = dn.bare ? -v : v;   // bare: kahle Sanddüne, im Feld mit negativem Vorzeichen
            H[i] += (dn.raise || 0) * e * ss(22, 48, d) * (1 - ss(58, 92, d)) * ss(1.5, 4, H[i]);
          }
        }
      }
    }
    // --- Strandaufgänge: sandige Pfade durch die Düne, an steilen Stellen Holztreppen -----------------
    // Ein Aufgang beginnt an der Uferzelle, die dem angegebenen Punkt am nächsten liegt, und läuft gerade
    // landeinwärts. Der Weg steigt gemächlich an, die Düne daneben steil: So entsteht ein Graben. Weil das
    // Raster 10 m Maschenweite hat, rücken die Netzpunkte beiderseits des Wegs an ihn heran (moved): die
    // nächsten bilden die 3 m breite Sohle aus blankem Sand, die übernächsten die Böschungskante.
    const mLat = 1 / (RAD * EARTH), mLon = 1 / (RAD * EARTH * cosLat);
    const hBil = (fr, fc) => {
      const r = Math.min(Math.max(Math.floor(fr), 0), rows - 2), c = Math.min(Math.max(Math.floor(fc), 0), w - 2), tr = fr - r, tc = fc - c, i = r * w + c;
      const v = H[i] * (1 - tr) * (1 - tc) + H[i + 1] * (1 - tr) * tc + H[i + w] * tr * (1 - tc) + H[i + w + 1] * tr * tc;
      return v > 0 ? v : 0;
    };
    const shoreNear = (lat, lon, reach = 260) => {
      const fr = (lat - m.lat0) / dLat - 0.5, fc = (lon - m.lon0) / dLon - 0.5, nr = Math.ceil(reach / cellN), nc = Math.ceil(reach / cellE);
      let best = null, bd = 1e9;
      for (let r = Math.max(Math.round(fr) - nr, 1); r <= Math.min(Math.round(fr) + nr, rows - 2); r++) for (let c = Math.max(Math.round(fc) - nc, 1); c <= Math.min(Math.round(fc) + nc, w - 2); c++) {
        const i = r * w + c;
        if (!(H[i] > 0.3) || dist[i] > cellD * 1.2) continue;
        const d = Math.hypot((r - fr) * cellN, (c - fc) * cellE);
        if (d < bd) { bd = d; best = { r, c }; }
      }
      return best;
    };
    // Richtung landeinwärts (Ost, Nord): dorthin, wo der Abstand zum Wasser wächst
    const inlandAt = (r0, c0) => {
      let e = 0, n = 0;
      for (let r = Math.max(r0 - 6, 1); r <= Math.min(r0 + 6, rows - 2); r++) for (let c = Math.max(c0 - 6, 1); c <= Math.min(c0 + 6, w - 2); c++) {
        const i = r * w + c;
        if (!(H[i] > 0.3) || dist[i] > 80) continue;
        e += (Math.min(dist[i + 1], 150) - Math.min(dist[i - 1], 150)) / cellE; n += (Math.min(dist[i + w], 150) - Math.min(dist[i - w], 150)) / cellN;
      }
      const l = Math.hypot(e, n) || 1;
      return [e / l, n / l];
    };
    // Linie vom Ufer landeinwärts: at(t) gibt die Stelle t Meter hinter der Uferzelle
    const lineFrom = (lat, lon) => {
      const sc = shoreNear(lat, lon);
      if (!sc) return null;
      const [dE, dN] = inlandAt(sc.r, sc.c), la0 = latOf(sc.r), lo0 = lonOf(sc.c);
      const at = (t) => { const la = la0 + dN * t * mLat, lo = lo0 + dE * t * mLon; return { lat: la, lon: lo, fr: (la - m.lat0) / dLat - 0.5, fc: (lo - m.lon0) / dLon - 0.5 }; };
      const g0 = toGame(la0, lo0), g1 = toGame(at(50).lat, at(50).lon);
      return { at, dir: [dE, dN], yaw: Math.atan2(g1.x - g0.x, g1.z - g0.z) };
    };
    // nördlichste Landzelle einer Länge (für Küsten, die nach Norden schauen)
    const northShore = (lon, south) => {
      const c = Math.round((lon - m.lon0) / dLon - 0.5);
      for (let r = rows - 2; r > 0 && latOf(r) > south; r--) if (H[r * w + c] > 0.3) return latOf(r);
      return null;
    };
    const accesses = [], moved = new Map();
    const addAccess = (lat, lon, o = {}) => {
      const ln = lineFrom(lat, lon);
      if (!ln) return;
      const hs = [];
      for (let t = 0; t <= 126; t++) { const q = ln.at(t); hs.push(hBil(q.fr, q.fc)); }
      const gameAt = (t) => { const q = ln.at(t); return toGame(q.lat, q.lon); };
      if (o.stairs) {
        const top = Math.max(...hs), end = Math.min(hs.findIndex((v) => v >= top - 0.5) + 10, 118);
        if (end > 8) accesses.push({ at: ln.at, end, yaw: ln.yaw, stairs: true, a: gameAt(-2), b: gameAt(end) });
        return;
      }
      // Dünenfuß (dort wird es steil), Kamm, Ende des Grabens, Ende der Schneise im Wald
      let t0 = hs.findIndex((v, t) => t > 2 && t < 100 && hs[t + 3] - v > 0.75);
      if (t0 < 0) return;
      t0 = Math.max(t0 - 1, 1);
      let tc = t0;
      for (let t = t0; t <= Math.min(t0 + 45, 120); t++) if (hs[t] > hs[tc]) tc = t;
      const te = Math.min(tc + 26, 104), tEnd = Math.min(te + 38, 124);
      const path = hs.map((v, t) => (t <= t0 || t >= te ? v : Math.min(v, hs[t0] + ((hs[te] - hs[t0]) * (t - t0)) / (te - t0))));
      const [dE, dN] = ln.dir, q0 = ln.at(0), sp = Math.max(cellE, cellN) * st;
      const qa = ln.at(t0 - 8), qb = ln.at(tEnd + 6), pad = Math.ceil((2 * sp) / Math.min(cellE, cellN)) + 1;
      for (let r = Math.max(Math.floor(Math.min(qa.fr, qb.fr)) - pad, 1); r <= Math.min(Math.ceil(Math.max(qa.fr, qb.fr)) + pad, rows - 2); r++) {
        for (let c = Math.max(Math.floor(Math.min(qa.fc, qb.fc)) - pad, 1); c <= Math.min(Math.ceil(Math.max(qa.fc, qb.fc)) + pad, w - 2); c++) {
          const i = r * w + c;
          if (!(H[i] > 0.3)) continue;
          const de = (c - q0.fc) * cellE, dn = (r - q0.fr) * cellN, t = de * dE + dn * dN, off = de * dN - dn * dE;   // längs und quer zum Weg
          if (t < t0 - 8 || t > tEnd + 6 || Math.abs(off) >= 2 * sp) continue;
          const k = ss(t0 - 8, t0 + 1, t) * (1 - ss(tEnd - 2, tEnd + 6, t)), sg = off >= 0 ? 1 : -1, sole = Math.abs(off) < sp;
          const to = sole ? sg * 1.5 : sg * (4.0 + (Math.abs(off) - sp) * (3.5 / sp)), sh = (to - off) * k;
          // Höhe und Sandanteil gelten nur für den verschobenen Netzpunkt. Das Höhenfeld selbst bleibt, wie es
          // ist: Bäume, Büsche und Bauten neben dem Weg stehen auf der Düne, nicht in der Sohle.
          let hNew = H[i], dNew = D[i];
          if (sole) {
            const tt = Math.min(Math.max(t, 0), 125.99), t1 = Math.floor(tt), ph = path[t1] + (path[t1 + 1] - path[t1]) * (tt - t1);
            hNew += (ph - H[i]) * k; dNew += (-1 - D[i]) * k;
          }
          moved.set(i, [latOf(r) - dE * sh * mLat, lonOf(c) + dN * sh * mLon, hNew, dNew]);
        }
      }
      accesses.push({ at: ln.at, end: tEnd, yaw: ln.yaw, stairs: false, a: gameAt(t0 - 6), b: gameAt(tEnd) });
    };
    for (const dn of def.dunes || []) {
      if (!dn.pathEvery) continue;
      const stepLon = dn.pathEvery * mLon, anchor = dn.pathAnchor ?? dn.west + 0.5 * stepLon;
      for (let lon = anchor - Math.floor((anchor - dn.west) / stepLon) * stepLon; lon < dn.east - 0.2 * stepLon; lon += stepLon) {
        if (lon < dn.west + 0.2 * stepLon) continue;
        const lat = northShore(lon, dn.south);
        if (lat !== null) addAccess(lat, lon);
      }
    }
    for (const ac of def.accesses || []) addAccess(ac.lat, ac.lon, ac);
    // Volleyballfelder liegen eben im Strandsand: Boden unter dem Feld auf eine Höhe bringen, kein Dünengras
    const courts = [];
    for (const it of def.beach || []) {
      if (it.type !== 'volleyball') continue;
      const lat = it.lat ?? northShore(it.lon, it.south ?? -90), ln = lat === null ? null : lineFrom(lat, it.lon);
      if (!ln) continue;
      const q = ln.at(it.inland || 9), level = Math.max(hBil(q.fr, q.fc), 0.9), r0 = Math.round(q.fr), c0 = Math.round(q.fc);
      for (let r = r0 - 3; r <= r0 + 3; r++) for (let c = c0 - 3; c <= c0 + 3; c++) {
        if (r < 1 || c < 1 || r > rows - 2 || c > w - 2) continue;
        const i = r * w + c, k = 1 - ss(9, 19, Math.hypot((r - q.fr) * cellN, (c - q.fc) * cellE));
        if (!(H[i] > 0.3) || k <= 0) continue;
        H[i] += (level - H[i]) * k; D[i] *= 1 - k;
      }
      courts.push({ q, yaw: ln.yaw });
    }
    // Abstand eines Punkts (Lage im Spiel) zum nächsten Aufgang
    const accessDist = (x, z) => {
      let best = 1e9;
      for (const ac of accesses) {
        const vx = ac.b.x - ac.a.x, vz = ac.b.z - ac.a.z, t = Math.min(Math.max(((x - ac.a.x) * vx + (z - ac.a.z) * vz) / (vx * vx + vz * vz), 0), 1);
        best = Math.min(best, Math.hypot(x - ac.a.x - vx * t, z - ac.a.z - vz * t));
      }
      return best;
    };

    // Feines Netz im Streifen: Punkte im Wasser tauchen ab, so entsteht die Uferlinie wie beim groben Gelände
    const nr2 = Math.floor((rows - 1) / st) + 1, nc2 = Math.floor((w - 1) / st) + 1;
    const vid = new Int32Array(nr2 * nc2).fill(-1), vp = [], vu = [], vi = [], vd = [];
    const inBand = (r, c) => { const i = r * w + c; return H[i] > 0.3 && dist[i] < band; };
    const vert = (a, b2) => {
      const k = a * nc2 + b2;
      if (vid[k] >= 0) return vid[k];
      const r = a * st, c = b2 * st, i = r * w + c, mv = moved.get(i), lat = mv ? mv[0] : latOf(r), lon = mv ? mv[1] : lonOf(c), g = toGame(lat, lon);
      vp.push(g.x, H[i] > 0.3 ? (mv ? mv[2] : H[i]) + 0.55 : -2.5, g.z);
      const ua = uvOf(im.coast, lat, lon), ub = uvOf(im.island, lat, lon);
      vu.push(ua[0], ua[1], ub[0], ub[1]);
      vd.push(mv ? mv[3] : D[i]);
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
    fg.setAttribute('aDune', new THREE.Float32BufferAttribute(vd, 1));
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

    // Landmarken (def.landmarks): rundherum bleibt der Bewuchs frei, damit man sie vom Wasser aus sieht
    const marks = (def.landmarks || []).map((mk) => {
      const g = toGame(mk.lat, mk.lon), fb = (mk.faceDeg ?? 0) * RAD, f = toGame(mk.lat + (30 * Math.cos(fb)) / (RAD * EARTH), mk.lon + (30 * Math.sin(fb)) / (RAD * EARTH * cosLat));
      const l = Math.hypot(f.x - g.x, f.z - g.z) || 1;
      return { ...mk, g, fx: (f.x - g.x) / l, fz: (f.z - g.z) / l };
    });
    // open: Sichtschneise in Blickrichtung der Landmarke (Meter), damit kein Baum oder Busch davor steht
    const inView = (mk, x, z) => { const ax = x - mk.g.x, az = z - mk.g.z, along = ax * mk.fx + az * mk.fz; return along > 0 && along < mk.open && Math.abs(ax * mk.fz - az * mk.fx) < 6 + 0.2 * along; };
    const clearOf = (x, z, low = false) => marks.every((mk) => Math.hypot(x - mk.g.x, z - mk.g.z) > (mk.clear || 14) && !(mk.open && !low && inView(mk, x, z))) && accessDist(x, z) > 4.5;   // low: Niedriges wie Windschutze darf in der Sichtschneise stehen
    // Bäume: je Zelle bis zu zwei, mit der Wahrscheinlichkeit des Bewuchses; am Strand eher Palmen
    const rnd = (a, b2, k) => { const x = Math.sin(a * 127.1 + b2 * 311.7 + k * 74.7) * 43758.5453; return x - Math.floor(x); };
    const sprites = look.sprites || null;
    const treeBand = band + 150, want = sprites ? (opts.low ? 9000 : 28000) : (opts.low ? 4500 : 13000);
    let expect = 0;
    // nearK: Bäume dicht am Wasser zählen voll, weiter hinten nur zum Teil (look.treeNear in Metern, 0 = überall gleich)
    const nearK = (i) => (look.treeNear > 0 && dist[i] > look.treeNear ? 0.22 : 1);
    for (let i = 0; i < w * rows; i++) if (V[i] > 30 && H[i] > 0.6 && dist[i] < treeBand) expect += (V[i] / 200) * 2 * nearK(i);
    const keep = Math.min(1, want / Math.max(expect, 1));
    const trees = [], palms = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
      const i = r * w + c;
      if (!(V[i] > 30 && H[i] > 0.6 && dist[i] < treeBand) || Math.abs(D[i]) > 0.5) continue;   // auf der Düne steht kein Wald
      for (let k = 0; k < 2; k++) {
        if (rnd(r, c, k) > (V[i] / 200) * keep * nearK(i)) continue;
        const g = toGame(latOf(r) + (rnd(r, c, k + 5) - 0.5) * dLat, lonOf(c) + (rnd(r, c, k + 9) - 0.5) * dLon);
        if (!clearOf(g.x, g.z)) continue;
        const palm = look.palms && dist[i] < 160 && H[i] < 9 && rnd(r, c, k + 13) < 0.55;
        (palm ? palms : trees).push([g.x, H[i] + 0.3, g.z, rnd(r, c, k + 17) * 6.283, palm ? 9 + 5 * rnd(r, c, k + 21) : look.treeHeight[0] + (look.treeHeight[1] - look.treeHeight[0]) * rnd(r, c, k + 21), (palm ? 0.8 : look.treeWidth) + 0.5 * rnd(r, c, k + 25)]);
      }
    }
    // Höhe an einer Stelle zwischen den Rasterpunkten (r, c dürfen gebrochen sein)
    const hAt = (fr, fc) => {
      const r = Math.min(Math.max(Math.floor(fr), 0), rows - 2), c = Math.min(Math.max(Math.floor(fc), 0), w - 2), tr = fr - r, tc = fc - c, i = r * w + c;
      const v = H[i] * (1 - tr) * (1 - tc) + H[i + 1] * (1 - tr) * tc + H[i + w] * tr * (1 - tc) + H[i + w + 1] * tr * tc;
      return Number.isNaN(v) ? H[Math.round(fr) * w + Math.round(fc)] : v;
    };
    // Gebüsch an der Steilküste: überall, wo das Gelände im Küstenstreifen steil abfällt
    const bushes = [];
    if (look.bushes > 0) {
      const steepAt = (r, c) => {
        if (r < 1 || c < 1 || r > rows - 2 || c > w - 2) return 0;
        const i = r * w + c, gx = (H[i + 1] - H[i - 1]) / (2 * cellE), gy = (H[i + w] - H[i - w]) / (2 * cellN);
        return Math.hypot(gx, gy) || 0;
      };
      const spots = [], bushFloor = Math.max(1.5, look.cliffFoot[0]);   // am kahlen Fuß der Wand wächst nichts
      for (let r = 1; r < rows - 1; r++) for (let c = 1; c < w - 1; c++) {
        const i = r * w + c;
        if (H[i] > bushFloor && dist[i] < 260 && steepAt(r, c) > 0.3 && !(Math.abs(D[i]) > 0.3)) spots.push(i);
      }
      const keepB = Math.min(1, (sprites ? (opts.low ? 6000 : 16000) : (opts.low ? 3500 : 11000)) / Math.max(spots.length * 2 * look.bushes, 1));
      for (const i of spots) {
        const r = Math.floor(i / w), c = i % w;
        for (let k = 0; k < 2; k++) {
          if (rnd(r, c, k + 31) > look.bushes * keepB) continue;
          const jr = rnd(r, c, k + 35) - 0.5, jc = rnd(r, c, k + 39) - 0.5, hh = hAt(r + jr, c + jc);
          if (!(hh > bushFloor - 0.3)) continue;
          const g = toGame(latOf(r) + jr * dLat, lonOf(c) + jc * dLon), big = rnd(r, c, k + 43);
          if (!clearOf(g.x, g.z)) continue;
          // die meisten niedrig und breit, einige als kleine Bäume
          bushes.push([g.x, hh + 0.2, g.z, rnd(r, c, k + 47) * 6.283, big > 0.8 ? 5 + 4 * rnd(r, c, k + 51) : 2.4 + 2.4 * rnd(r, c, k + 51), big > 0.8 ? 1.0 : 1.5 + 0.6 * rnd(r, c, k + 55)]);
        }
      }
    }
    // Düne: unten nur Gras, zum Kamm hin niedrige Büsche
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (!(D[i] > 0.3)) continue;
      for (let k = 0; k < 2; k++) {
        if (rnd(r, c, k + 101) > 0.5 * D[i] * ss(2.5, 5.0, H[i])) continue;
        const jr = rnd(r, c, k + 103) - 0.5, jc = rnd(r, c, k + 105) - 0.5, hh = hAt(r + jr, c + jc);
        if (!(hh > 3)) continue;
        const g = toGame(latOf(r) + jr * dLat, lonOf(c) + jc * dLon);
        if (!clearOf(g.x, g.z)) continue;
        bushes.push([g.x, hh + 0.2, g.z, rnd(r, c, k + 107) * 6.283, 1.4 + 2.2 * rnd(r, c, k + 109), 1.5 + 0.6 * rnd(r, c, k + 111)]);
      }
    }
    // Gehölzsaum hinter dem Grasstreifen: Büsche und junge Bäume dicht an dicht bis an den Wald
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (!(belt[i] > 0.25)) continue;
      for (let k = 0; k < 2; k++) {
        if (rnd(r, c, k + 131) > 0.62 * belt[i]) continue;
        const jr = rnd(r, c, k + 133) - 0.5, jc = rnd(r, c, k + 135) - 0.5, hh = hAt(r + jr, c + jc);
        if (!(hh > 1.5)) continue;
        const g = toGame(latOf(r) + jr * dLat, lonOf(c) + jc * dLon);
        if (!clearOf(g.x, g.z)) continue;
        const tree = rnd(r, c, k + 137) < 0.55;
        bushes.push([g.x, hh + 0.2, g.z, rnd(r, c, k + 139) * 6.283, tree ? 3.4 + 3.2 * rnd(r, c, k + 141) : 1.8 + 2.0 * rnd(r, c, k + 141), tree ? 1.0 : 1.6]);
      }
    }
    // Findlinge: einzelne Blöcke und kleine Gruppen im flachen Wasser dicht am Ufer, die aus dem Wasser ragen
    const boulders = [];
    if (look.boulders > 0) {
      const vn = (a, b2) => {   // weiches Rauschen für die Gruppen
        const a0 = Math.floor(a), b0 = Math.floor(b2), ta = a - a0, tb = b2 - b0, sa = ta * ta * (3 - 2 * ta), sb2 = tb * tb * (3 - 2 * tb);
        return (rnd(a0, b0, 61) * (1 - sa) + rnd(a0 + 1, b0, 61) * sa) * (1 - sb2) + (rnd(a0, b0 + 1, 61) * (1 - sa) + rnd(a0 + 1, b0 + 1, 61) * sa) * sb2;
      };
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (let r = 6; r < rows - 6 && boulders.length < 1400; r++) for (let c = 6; c < w - 6; c++) {
        const i = r * w + c;
        if (isLand(i)) continue;
        let near = 9;
        for (let d = 1; d <= 5 && near === 9; d++) for (const [dr, dc] of dirs) if (isLand(i + dr * d * w + dc * d)) { near = d; break; }
        if (near === 9) continue;
        const group = Math.min(Math.max((vn(r / 16, c / 16) - 0.5) / 0.25, 0), 1);
        if (rnd(r, c, 65) > look.boulders * (0.12 + 0.88 * group) * (near <= 3 ? 1 : 0.45)) continue;
        const g = toGame(latOf(r) + (rnd(r, c, 67) - 0.5) * dLat, lonOf(c) + (rnd(r, c, 69) - 0.5) * dLon);
        const q0 = rnd(r, c, 71), size = 0.4 + 1.0 * q0 * q0;
        boulders.push([g.x, size * (-0.5 + 0.55 * rnd(r, c, 73)), g.z, rnd(r, c, 75) * 6.283, size, 0.85 + 0.5 * rnd(r, c, 77)]);
      }
    }
    // Von Hand gesetzte Stellen des Spots: Haine (def.groves) und Felsplatten am Ufer (def.rocks), jeweils
    // entlang einer Linie aus Punkten [Breite, Länge], gestreut über die angegebene Breite in Metern
    const scatter = (item, gi, k) => {
      const path = item.path, segs = path.length - 1, f = rnd(gi * 7 + 1, k, 81) * Math.max(segs, 1) * 0.9999;
      const a = path[Math.min(Math.floor(f), Math.max(segs - 1, 0))], b2 = path[Math.min(Math.floor(f) + 1, segs)], t = f - Math.floor(f);
      const ang = rnd(gi * 7 + 2, k, 83) * 6.283, rad = 0.5 * (item.width || 20) * Math.sqrt(rnd(gi * 7 + 3, k, 85));
      const lat = a[0] + (b2[0] - a[0]) * t + (rad * Math.cos(ang)) / (RAD * EARTH), lon = a[1] + (b2[1] - a[1]) * t + (rad * Math.sin(ang)) / (RAD * EARTH * cosLat);
      const fr = (lat - m.lat0) / dLat - 0.5, fc = (lon - m.lon0) / dLon - 0.5;
      if (!(fr > 0 && fc > 0 && fr < rows - 1 && fc < w - 1)) return null;
      const g = toGame(lat, lon);
      return { x: g.x, z: g.z, h: hAt(fr, fc) };
    };
    (def.groves || []).forEach((gv, gi) => {
      const hr = gv.height || [1.5, 12];
      for (let k = 0; k < (opts.low ? 0.6 : 1) * gv.count; k++) {
        const s0 = scatter(gv, gi, k);
        if (!s0 || !(s0.h >= hr[0] && s0.h <= hr[1]) || !clearOf(s0.x, s0.z)) continue;
        const palm = gv.kind === 'palm', q0 = rnd(gi * 7 + 4, k, 87);
        (palm ? palms : trees).push([s0.x, s0.h + 0.3, s0.z, q0 * 6.283, palm ? 9 + 5 * q0 : look.treeHeight[0] + (look.treeHeight[1] - look.treeHeight[0]) * q0, (palm ? 0.8 : look.treeWidth) + 0.5 * rnd(gi * 7 + 5, k, 89)]);
      }
    });
    // Felsplatten: flache, breite Blöcke im flachen Wasser und auf dem nassen Saum, die Oberkante knapp über Wasser
    (def.rocks || []).forEach((rk, gi) => {
      for (let k = 0; k < rk.count; k++) {
        const s0 = scatter(rk, gi + 40, k);
        if (!s0 || s0.h > 1.1) continue;
        const q0 = rnd(gi * 7 + 6, k, 91), high = 0.3 + 0.45 * q0;
        boulders.push([s0.x, 0.02 + 0.2 * rnd(gi * 7 + 7, k, 93), s0.z, rnd(gi * 7 + 8, k, 95) * 6.283, high, 4 + 7 * rnd(gi * 7 + 9, k, 97)]);
      }
    });
    const treeMat = new THREE.ShaderMaterial({ uniforms: shared, vertexShader: TREE_VERT, fragmentShader: TREE_FRAG, vertexColors: true, side: THREE.DoubleSide });
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    if (sprites) {
      // Bildtafeln: Welche Baumart wo steht, sagt der Spot (sprites.main für die meisten Bäume, sprites.low
      // für tiefe Lagen wie Dünenwälder, sprites.palm für die Palmen am Strand, sprites.bush fürs Gebüsch).
      // Am Hang steht Gebüsch, vereinzelt ein junger Baum.
      const kinds = {};
      sprites.cells.forEach((c) => (kinds[c.kind] || (kinds[c.kind] = [])).push(c));
      const mainList = kinds[sprites.main] || sprites.cells, lowList = kinds[sprites.low] || null;
      const bushList = kinds[sprites.bush] || mainList, palmList = kinds[sprites.palm] || null;
      const pos = [], cell = [], lk = [];
      const add = (t, c, hgt, k) => {
        pos.push(t[0], t[1] - 0.25, t[2]);
        cell.push(c.u0, c.v0, c.du, c.dv);
        const r1 = rnd(t[0] * 0.37, t[2] * 0.41, k), r2 = rnd(t[0] * 0.53, t[2] * 0.29, k + 3);
        lk.push((c.span * hgt) / c.height, 0.82 + 0.36 * r1, r2 > 0.5 ? 1 : -1);
      };
      const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];
      trees.forEach((t, k) => {
        const r = rnd(t[0] * 0.11, t[2] * 0.13, 5), r2 = rnd(t[0] * 0.17, t[2] * 0.07, 9);
        const conifer = lowList && r < (t[1] < 14 ? 0.6 : 0.18);
        const c = pick(conifer ? lowList : mainList, r2);
        add(t, c, look.treeHeight[0] + (look.treeHeight[1] - look.treeHeight[0]) * rnd(t[0] * 0.23, t[2] * 0.19, 7) * (conifer ? 1.1 : 1), k);
      });
      bushes.forEach((t, k) => {
        const young = t[5] < 1.2;                                // die höheren Stücke am Hang: junge Bäume
        const c = pick(young ? mainList : bushList, rnd(t[0] * 0.31, t[2] * 0.27, 11));
        add(t, c, young ? t[4] * 1.5 : t[4] * 1.55, k);
      });
      if (palmList) palms.forEach((t, k) => add(t, pick(palmList, rnd(t[0] * 0.41, t[2] * 0.37, 13)), t[4] * 1.05, k));
      const n = pos.length / 3;
      if (n) {
        const sg = new THREE.InstancedBufferGeometry();
        sg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
        sg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        sg.setIndex([0, 1, 2, 0, 2, 3]);
        sg.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pos), 3));
        sg.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(cell), 4));
        sg.setAttribute('aLook', new THREE.InstancedBufferAttribute(new Float32Array(lk), 3));
        sg.instanceCount = n;
        const su = { ...shared, uAtlas: { value: null }, uGain: { value: look.spriteGain ?? 1 } };
        const sm = new THREE.Mesh(sg, new THREE.ShaderMaterial({ uniforms: su, vertexShader: SPRITE_VERT, fragmentShader: SPRITE_FRAG, side: THREE.DoubleSide }));
        sm.frustumCulled = false;
        sm.visible = false;                                      // erst zeigen, wenn das Baumbild geladen ist
        const img = new Image();
        img.onload = () => {
          const tex = new THREE.Texture(img);
          tex.colorSpace = THREE.SRGBColorSpace; tex.premultiplyAlpha = false; tex.anisotropy = opts.anisotropy || 4;
          tex.needsUpdate = true;
          su.uAtlas.value = tex; sm.visible = true;
        };
        img.src = sprites.url;
        landGroup.add(sm);
      }
    }
    for (const [list, shape] of sprites ? [[boulders, boulderShape(look.boulderTone)]] : [[trees, treeShape(look.treeCrown)], [palms, palmShape()], [bushes, bushShape()], [boulders, boulderShape(look.boulderTone)]]) {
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
    // Höhe des gezeichneten Geländes an einer Stelle: dieselben Dreiecke wie das feine Netz
    const vy = (r, c) => { const v = H[r * w + c]; return v > 0.3 ? v + 0.55 : -2.5; };
    const meshH = (fr, fc) => {
      const a = Math.min(Math.max(fr / st, 0), nr2 - 1.001), b2 = Math.min(Math.max(fc / st, 0), nc2 - 1.001), a0 = Math.floor(a), b0 = Math.floor(b2), ta = a - a0, tb = b2 - b0;
      const h0 = vy(a0 * st, b0 * st), h1 = vy(a0 * st, (b0 + 1) * st), h2 = vy((a0 + 1) * st, b0 * st), h3 = vy((a0 + 1) * st, (b0 + 1) * st);
      return ta + tb <= 1 ? h0 + (h1 - h0) * tb + (h2 - h0) * ta : h3 + (h2 - h3) * (1 - tb) + (h1 - h3) * (1 - ta);
    };
    const single = (geoOne) => {
      const inst = new THREE.InstancedMesh(geoOne, treeMat, 1);
      inst.setMatrixAt(0, mtx.identity()); inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false;
      landGroup.add(inst);
    };
    // Holztreppen mit Wangen und Handlauf (die sandigen Aufgänge sind Teil des Geländes)
    if (accesses.some((ac) => ac.stairs)) {
      const parts = [], wood = [0.46, 0.37, 0.27], woodD = [0.32, 0.25, 0.18];
      const piece = (wd, hg, len, x, y, z, yaw, pitch, col) => {
        const g = new THREE.BoxGeometry(wd, hg, len);
        if (pitch) g.rotateX(pitch);
        g.rotateY(yaw); g.translate(x, y, z);
        parts.push({ geo: g, colorOf: () => col });
      };
      let nStairs = 0;
      for (const ac of accesses) {
        if (!ac.stairs) continue;
        const step = 0.8, yaw = ac.yaw, sx = Math.cos(yaw), sz = -Math.sin(yaw);   // sx, sz: quer zum Weg
        let prev = null, n = 0;
        for (let t = -2; t <= ac.end; t += step, n++) {
          const q = ac.at(t), g = toGame(q.lat, q.lon), cur = { x: g.x, y: meshH(q.fr, q.fc), z: g.z };
          if (prev && cur.y > 0 && prev.y > 0) {
            const dy = cur.y - prev.y, run = Math.hypot(cur.x - prev.x, cur.z - prev.z), len = Math.hypot(run, dy), pitch = -Math.atan2(dy, run);
            const mx = (cur.x + prev.x) / 2, my = (cur.y + prev.y) / 2, mz = (cur.z + prev.z) / 2, steep = Math.abs(dy) / run;
            if (steep > 0.1) {
              const k = Math.max(1, Math.round(Math.abs(dy) / 0.19));
              for (let j = 0; j < k; j++) { const f = (j + 0.5) / k; piece(1.5, 0.07, run / k + 0.04, prev.x + (cur.x - prev.x) * f, prev.y + dy * f + 0.3, prev.z + (cur.z - prev.z) * f, yaw, 0, wood); }
              for (const sd of [-1, 1]) {
                piece(0.09, 0.34, len + 0.06, mx + sx * sd * 0.8, my + 0.16, mz + sz * sd * 0.8, yaw, pitch, woodD);    // Wange
                piece(0.07, 0.07, len + 0.06, mx + sx * sd * 0.8, my + 1.3, mz + sz * sd * 0.8, yaw, pitch, woodD);     // Handlauf
                if (n % 3 === 0) piece(0.08, 1.25, 0.08, cur.x + sx * sd * 0.8, cur.y + 0.72, cur.z + sz * sd * 0.8, yaw, 0, woodD);
              }
              nStairs++;
            } else piece(1.5, 0.07, len * 1.06, mx, my + 0.12, mz, yaw, pitch, wood);   // Podest
          }
          prev = cur;
        }
      }
      single(mergeShapes(parts));
      shoreFine.accesses = accesses.length; shoreFine.stairPieces = nStairs;
    }
    // Strandleben (def.beach): Windschutze und Volleyballnetz, ausgerichtet an der Uferlinie
    const breaks = [[], [], [], []];
    for (const ct of courts) {
      const g = toGame(ct.q.lat, ct.q.lon), geoV = volleyballShape();
      geoV.rotateY(ct.yaw); geoV.translate(g.x, meshH(ct.q.fr, ct.q.fc), g.z);
      single(geoV);
      marks.push({ g, clear: 13 });
    }
    for (const [bi, it] of (def.beach || []).entries()) {
      if (it.type === 'windschutz') {
        for (let k = 0; k < it.count; k++) {
          const lon = it.west + (it.east - it.west) * rnd(bi * 5 + 1, k, 121), lat = northShore(lon, it.south ?? -90), ln = lat === null ? null : lineFrom(lat, lon);
          if (!ln) continue;
          const span = it.inland || [7, 16], q = ln.at(span[0] + (span[1] - span[0]) * rnd(bi * 5 + 2, k, 123)), g = toGame(q.lat, q.lon), y = meshH(q.fr, q.fc);
          if (!(y > 0.8 && y < 3.6) || !clearOf(g.x, g.z, true) || accessDist(g.x, g.z) < 7) continue;
          // geschlossene Seite zum Meer (die Form hat sie bei +z, ln.yaw zeigt landeinwärts), etwas verdreht
          const pick = rnd(bi * 5 + 3, k, 125);
          breaks[pick < 0.55 ? 0 : pick < 0.75 ? 1 : pick < 0.9 ? 2 : 3].push([g.x, y - 0.05, g.z, ln.yaw + Math.PI + (rnd(bi * 5 + 4, k, 127) - 0.5) * 1.0, 0.8 + 0.55 * rnd(bi * 5 + 5, k, 129)]);
        }
      }
    }
    breaks.forEach((list, v) => {
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(windbreakShape(v), treeMat, list.length);
      list.forEach((t, k) => { q.setFromAxisAngle(yAxis, t[3]); inst.setMatrixAt(k, mtx.compose(pv.set(t[0], t[1], t[2]), q, sv.set(t[4], 1, t[4]))); });
      inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false;
      landGroup.add(inst);
    });
    shoreFine.windbreaks = breaks.reduce((a, l) => a + l.length, 0);
    // Landmarken aufstellen: auf der vermessenen Höhe, Vorderseite in die angegebene Himmelsrichtung
    for (const mk of marks) {
      const make = LANDMARK_SHAPES[mk.type];
      if (!make) continue;
      const fr = (mk.lat - m.lat0) / dLat - 0.5, fc = (mk.lon - m.lon0) / dLon - 0.5;
      const ground = fr > 0 && fc > 0 && fr < rows - 1 && fc < w - 1 ? hAt(fr, fc) : 1.5;
      const fb = (mk.faceDeg ?? 0) * RAD, fwd = toGame(mk.lat + (30 * Math.cos(fb)) / (RAD * EARTH), mk.lon + (30 * Math.sin(fb)) / (RAD * EARTH * cosLat));
      const inst = new THREE.InstancedMesh(make(), treeMat, 1);
      // die Form schaut nach -z; um die Hochachse so drehen, dass -z zum Zielpunkt zeigt
      q.setFromAxisAngle(yAxis, Math.atan2(-(fwd.x - mk.g.x), -(fwd.z - mk.g.z)));
      const k = mk.scale || 1;
      inst.setMatrixAt(0, mtx.compose(pv.set(mk.g.x, (ground > 0 ? ground : 1.5) + 0.3, mk.g.z), q, sv.set(k, k, k)));
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      landGroup.add(inst);
    }
    Object.assign(shoreFine, { h: H, w, rows, box: m, dLat, dLon, trees: trees.length, palms: palms.length, bushes: bushes.length, boulders: boulders.length, triangles: vi.length / 3 });
    landLayer = null;
  }

  // --- Strecke -------------------------------------------------------------------
  // Vom Start (Ursprung) über Wegpunkte zum Ziel. Wegpunkte führen um Land herum, das auf der geraden
  // Linie läge; angesteuert wird immer der nächste, den man noch nicht hinter sich hat.
  const finish = toGame(def.finish.lat, def.finish.lon);
  const route = [{ x: 0, z: 0 }, ...(def.via || []).map((p) => toGame(p.lat, p.lon)), finish];
  const legLen = route.slice(1).map((p, i) => Math.hypot(p.x - route[i].x, p.z - route[i].z));
  const courseLength = legLen.reduce((a, b2) => a + b2, 0);
  // Nummer des Punkts, der gerade Ziel ist: ein Wegpunkt gilt als passiert, wenn man auf seiner Höhe ist
  // (quer zur Richtung des folgenden Abschnitts) oder näher als 250 m
  const targetIndex = (state) => {
    for (let i = route.length - 2; i >= 1; i--) {
      const w = route[i], n = route[i + 1];
      if ((state.x - w.x) * (n.x - w.x) + (state.z - w.z) * (n.z - w.z) > 0 || Math.hypot(state.x - w.x, state.z - w.z) < 250) return i + 1;
    }
    return 1;
  };
  const target = (state) => route[targetIndex(state)];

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
  // Wegpunkt: kleinere weiße Marke, sichtbar solange er das nächste Ziel ist
  const vc = document.createElement('canvas');
  vc.width = 96; vc.height = 96;
  const g3 = vc.getContext('2d');
  g3.fillStyle = '#ffffff'; g3.strokeStyle = 'rgba(0,0,0,0.55)'; g3.lineWidth = 6;
  g3.beginPath(); g3.moveTo(48, 90); g3.lineTo(20, 40); g3.lineTo(76, 40); g3.closePath(); g3.stroke(); g3.fill();
  const viaMarker = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(vc), sizeAttenuation: false, depthTest: false, transparent: true }));
  viaMarker.scale.set(0.045, 0.045, 1);
  viaMarker.center.set(0.5, 0.0);
  viaMarker.renderOrder = 19;
  viaMarker.visible = false;
  const markers = new THREE.Group();
  markers.add(marker, viaMarker);

  // --- Übersichtskarte ---------------------------------------------------------------
  // Ausschnitt in Ost/Nord um die Strecke, Norden oben
  const fin = toGeo(finish.x, finish.z);
  const routeGeo = route.map((p) => toGeo(p.x, p.z));
  const allE = routeGeo.map((p) => p.E), allN = routeGeo.map((p) => p.N), mm = def.mapMargin || { e: 2200, s: 3200, n: 2600 };
  const box = { e0: Math.min(...allE) - mm.e, e1: Math.max(...allE) + mm.e, n0: Math.min(...allN) - mm.s, n1: Math.max(...allN) + mm.n };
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
    ctx.beginPath(); routeGeo.forEach((p, i) => (i ? ctx.lineTo(px(p.E), py(p.N)) : ctx.moveTo(px(p.E), py(p.N)))); ctx.stroke(); ctx.setLineDash([]);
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
    def, terrain: landGroup, shoreFine, marker: markers, toGame, toGeo, heightAt, depthAt, lagAt, incAt, setSwell, depth, finish, route, target, courseLength, mapAspect, drawMap,
    // Stelle auf der Übersichtskarte (u von links, v von oben, je 0..1) als Lage im Spiel
    mapToGame(u, v) {
      const E = box.e0 + u * (box.e1 - box.e0), N = box.n0 + (1 - v) * (box.n1 - box.n0);
      return toGame(lat0 + N / (RAD * EARTH), lon0 + E / (RAD * EARTH * cosLat));
    },
    // Richtung zum nächsten Punkt der Strecke relativ zur Fahrtrichtung in Grad (positiv = rechts)
    bearingToFinish(state) {
      const t = target(state), a = Math.atan2(t.x - state.x, -(t.z - state.z)) - state.heading;
      return Math.atan2(Math.sin(a), Math.cos(a)) / RAD;
    },
    // Luftlinie zum Ziel (für die Zielankunft) und Reststrecke über die Wegpunkte (für die Anzeige)
    distanceToFinish: (state) => Math.hypot(finish.x - state.x, finish.z - state.z),
    distanceLeft(state) {
      const i = targetIndex(state);
      let d = Math.hypot(route[i].x - state.x, route[i].z - state.z);
      for (let k = i; k < legLen.length; k++) d += legLen[k];
      return d;
    },
    // je Bild: Gelände und Marken relativ zum Fahrer setzen
    update(state) {
      landGroup.position.set(-state.x, 0, -state.z);
      marker.position.set(finish.x - state.x, 6, finish.z - state.z);
      const i = targetIndex(state);
      viaMarker.visible = i < route.length - 1;
      if (viaMarker.visible) viaMarker.position.set(route[i].x - state.x, 6, route[i].z - state.z);
    },
  };
}
