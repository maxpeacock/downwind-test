// Darstellung von Meer und Himmel.
// Das Meer ist ein rundes Netz um den Fahrer, innen fein und nach außen gröber.
// Die Form kommt aus denselben Wellen wie die Physik. Für die Beleuchtung braucht jeder Bildpunkt
// die Neigung der Fläche aus allen Wellen. Damit das auch auf dem Handy schnell geht, ist die
// Arbeit dreigeteilt:
//  - lange Wellen: je Netzpunkt berechnet und über das Dreieck interpoliert,
//  - mittlere Wellen, die das Netz an der Stelle nicht mehr auflöst: je Bildpunkt,
//  - feine Wellen: einmal je Bild in eine kachelbare Textur gerechnet und von dort gelesen.
// Was kleiner als ein Bildpunkt ist, geht in die Rauheit ein.

import * as THREE from 'three';
import { NS, NG, ND, TILE_A, TILE_B } from './waves.js';

const MESH_SEGMENTS = 512;
const MESH_A = 10;                       // Übergang von gleichmäßiger zu wachsender Maschenweite (m)
const MESH_RADIUS = 6500;
const NTRAIL = 20;                       // Stützpunkte des Kielwassers
const MESH_FAR_K = 6500;                 // weit draußen wächst der Ringabstand mit r^2; größer = feiner in der Ferne

export const COMMON = /* glsl */ `
uniform vec3 uSunDir;
uniform float uExposure;

vec3 skyColor(vec3 d) {
  float y = max(d.y, 0.0);
  vec3 zen = vec3(0.035, 0.15, 0.50);   // klarer Tag: tiefes Blau oben, wenig Dunst am Horizont
  vec3 hor = vec3(0.40, 0.60, 0.86);
  vec3 c = mix(hor, zen, 1.0 - pow(1.0 - y, 3.5));
  float sd = max(dot(normalize(vec3(d.x, y, d.z)), uSunDir), 0.0);
  c += vec3(1.0, 0.80, 0.58) * (0.16 * pow(sd, 6.0) + 0.45 * pow(sd, 48.0));
  return c;
}

vec3 toScreen(vec3 x) {
  x *= uExposure;
  x = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  return pow(x, vec3(1.0 / 2.2));
}
`;

const OCEAN_VERT = /* glsl */ `
#define NG ${NG}
#define NS ${NS}
uniform vec4 uWaveA[NG];
uniform vec4 uWaveB[NG];
uniform float uChop;
// Riff: Karte des Spots mit Wassertiefe (r) und Rückstand des Swells über flachem Grund (g).
// uDepthU/V rechnen die Lage relativ zum Fahrer in Kartenkoordinaten um,
// uShoal = (Wellenzahl des Swells, Höhe des Swells, Höhe der Windsee, 1 = Riff an)
uniform sampler2D uDepthMap;
uniform vec3 uDepthU;
uniform vec3 uDepthV;
uniform vec4 uShoal;
uniform float uSurfWind;
// uBreak = (Beiwert der Brechhöhe, Wellenzahl für den Swell, für die Windsee; 0 = einfache Regel mit der Tiefe),
// uRefr = (Tiefe, ab der die See eindreht, tanh(k * diese Tiefe) für Swell und Windsee, Wellenzahl der Windsee)
uniform vec3 uBreak;
uniform vec4 uRefr;
// Höhe, bei der eine Welle der Wellenzahl k in der Tiefe d bricht (wie breakHeight in waves.js)
float breakHeight(float k, float d) {
  d = max(d, 1e-3);
  return k > 1e-4 ? uBreak.x * tanh(k * d) / k : uBreak.x * d;
}
uniform float uSwellSum; // Summe der Swell-Amplituden
varying vec4 vReef;  // Dämpfung, Brandung, Wassertiefe, Faktor auf den Swell
varying float vKw;   // Faktor auf die Windsee (Höhenverlust beim Eindrehen)
varying vec3 vSwell; // Zeiger des Swells (Kamm bei Winkel null, Länge = Größe der Welle im Set), Rückstand je Wellenzahl
attribute vec2 aSpacing; // Maschenweite radial und quer (m)
varying vec2 vX0;
varying vec3 vPos;
varying vec2 vSlope; // Neigung aus den Wellen, die das Netz hier fein genug auflöst
varying vec3 vJac;   // deren Anteil an der Stauchung der Fläche
varying vec2 vAux;   // Maschenweite, vertikale Wassergeschwindigkeit

void main() {
  vec2 x0 = position.xz;
  vec2 rHat = x0 / max(length(x0), 1e-4);
  float sIso = max(aSpacing.x, aSpacing.y);
  vec3 d = vec3(0.0);
  vec2 slope = vec2(0.0);
  vec3 jac = vec3(0.0);
  float wv = 0.0;
  // Flachwasser, dieselben Formeln wie in waves.js (shoal, breaking, locate)
  float dep = 99.0, lim = 1.0, ks = 1.0, kw = 1.0, brk = 0.0, lagK = 0.0, kr = 1.0;
  if (uShoal.w > 0.0) {
    vec2 duv = vec2(uDepthU.x + dot(uDepthU.yz, x0), uDepthV.x + dot(uDepthV.yz, x0));
    float inside = min(min(duv.x, 1.0 - duv.x), min(duv.y, 1.0 - duv.y));
    if (inside > 0.0) {
      vec3 tx = texture2D(uDepthMap, duv).rgb;
      float fade = smoothstep(0.0, 0.02, inside);
      dep = mix(40.0, tx.r, fade);
      lagK = tx.g * fade / uShoal.x;
      ks = clamp(0.707 * pow(max(uShoal.x * dep, 1e-3), -0.25), 1.0, 2.0);
      // schräges Auflaufen: Höhenverlust beim Eindrehen (tx.b = Kosinus des Auflaufwinkels, 1 = senkrecht)
      float c0 = mix(1.0, tx.b, fade);
      if (c0 < 0.999) {
        float s2 = 1.0 - c0 * c0, dd = min(dep, uRefr.x);
        ks *= sqrt(c0 * inversesqrt(max(1.0 - s2 * tanh(uShoal.x * dd) / uRefr.y, 1e-3)));
        kw = sqrt(c0 * inversesqrt(max(1.0 - s2 * tanh(uRefr.w * dd) / uRefr.z, 1e-3)));
      }
      float sat = length(vec2(uShoal.y * ks, uShoal.z * kw)) / max(0.6 * dep, 1e-3);
      lim = min(1.0, 1.0 / sat);
      brk = smoothstep(0.9, 1.5, sat);
      // über flachem Grund sind die Wellen kürzer und damit steiler
      kr = inversesqrt(max(tanh(uShoal.x * max(dep, 0.4)), 0.02));
    }
  }
  // Zeiger des Swells: Summe seiner Anteile. Daraus folgt, ob die Welle hier gerade bricht.
  vec2 sw = vec2(0.0);
  for (int i = 0; i < NS; i++) {
    vec4 A = uWaveA[i];
    float th = A.z * (dot(A.xy, x0) + lagK) + uWaveB[i].y;
    sw += A.w * vec2(cos(th), sin(th));
  }
  float bw = uShoal.w > 0.0 ? smoothstep(0.7, 1.0, 2.0 * length(sw) * ks / breakHeight(uBreak.y, dep) + uSurfWind * uShoal.z * kw / breakHeight(uBreak.z, dep)) : 0.0;
  float chopS = uChop * (1.0 + 2.0 * bw); // brechende Wellen sind vorn steiler
  for (int i = 0; i < NG; i++) {
    vec4 A = uWaveA[i];
    bool swell = i < NS;
    A.w *= (swell ? ks : kw) * lim;
    // Wellen, die in ihrer Laufrichtung kürzer als einige Maschen sind, lässt die Geometrie weg
    float pr = abs(dot(A.xy, rHat));
    float spacing = max(aSpacing.x * pr, aSpacing.y * sqrt(max(1.0 - pr * pr, 0.0)));
    float w = clamp(3.1415927 / (A.z * max(spacing, 1e-3)) - 1.0, 0.0, 1.0);
    // Für die Neigung gilt eine strengere Grenze: voll ab zehn Maschen je Wellenlänge
    float wn = clamp(1.2566371 / (A.z * sIso) - 1.0, 0.0, 1.0);
    float th = A.z * (dot(A.xy, x0) + (swell ? lagK : 0.0)) + uWaveB[i].y;
    float sn = sin(th), cs = cos(th);
    float a = A.w * w;
    d.y += a * cs;
    d.xz -= A.xy * ((swell ? chopS : uChop) * a * sn);
    float W = A.z * A.w * wn * (swell ? kr : 1.0);
    slope -= A.xy * (W * sn);
    jac += vec3(A.x * A.x, A.y * A.y, A.x * A.y) * (W * cs);
    wv += A.w * uWaveB[i].x * sn * wn;
  }
  vec3 p = vec3(x0.x + d.x, d.y, x0.y + d.z);
  vX0 = x0;
  vPos = p;
  vSlope = slope;
  vJac = jac;
  vAux = vec2(sIso, wv);
  vReef = vec4(lim, brk, dep, ks);
  vKw = kw;
  vSwell = vec3(sw / max(uSwellSum, 1e-3), lagK);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

// Feine Wellen in zwei kachelbare Felder rechnen: rg = Neigung aus Kachel A, ba = aus Kachel B.
const BAKE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const BAKE_FRAG = /* glsl */ `
#define ND ${ND}
uniform vec4 uDetA[ND];
uniform vec4 uDetB[ND];
uniform vec2 uTile;
uniform vec2 uTexel;   // Größe eines Texturpunkts in Metern, je Kachel
uniform float uEncode; // 1 = in 8 Bit verpacken (Geräte ohne Gleitkomma-Texturen)
varying vec2 vUv;
void main() {
  vec2 pA = vUv * uTile.x, pB = vUv * uTile.y;
  vec2 sA = vec2(0.0), sB = vec2(0.0);
  for (int i = 0; i < ND; i += 2) {
    vec4 A = uDetA[i];
    // Wellen unter zwei Texturpunkten je Wellenlänge kann die Textur nicht tragen
    float wb = clamp(3.1415927 / (A.z * uTexel.x) - 1.0, 0.0, 1.0);
    sA -= A.xy * (A.z * A.w * wb * sin(A.z * dot(A.xy, pA) + uDetB[i].w));
  }
  for (int i = 1; i < ND; i += 2) {
    vec4 A = uDetA[i];
    float wb = clamp(3.1415927 / (A.z * uTexel.y) - 1.0, 0.0, 1.0);
    sB -= A.xy * (A.z * A.w * wb * sin(A.z * dot(A.xy, pB) + uDetB[i].w));
  }
  vec4 o = vec4(sA, sB);
  gl_FragColor = uEncode > 0.5 ? o * 0.4 + 0.5 : o;
}
`;

const OCEAN_FRAG = /* glsl */ `
#define NTRAIL ${NTRAIL}
#define NS ${NS}
#define NG ${NG}
uniform vec4 uWaveA[NG];
uniform vec4 uWaveB[NG];
uniform sampler2D uDetail;
uniform vec2 uTile;
uniform vec2 uOriginA;
uniform vec2 uOriginB;
uniform vec4 uDetailInfo; // Varianz der feinen Wellen, kürzeste und längste Wellenlänge, 8-Bit-Verpackung
uniform float uChop;
uniform float uBaseVar;
uniform float uHs;
uniform float uOverlay;
uniform float uFoam;
uniform vec2 uOriginMod;
uniform vec4 uShadow[4];
uniform vec4 uTrail[NTRAIL]; // x, z, Stärke, Breite
uniform vec3 uTrailBound;    // Mitte (x, z) und Radius zum Quadrat
varying vec2 vX0;
varying vec3 vPos;
varying vec2 vSlope;
varying vec3 vJac;
varying vec2 vAux;
varying vec4 vReef;
varying vec3 vSwell;
varying float vKw;
uniform vec4 uShoal;
uniform float uSurfWind;
uniform vec3 uBreak;
// Höhe, bei der eine Welle der Wellenzahl k in der Tiefe d bricht (wie breakHeight in waves.js)
float breakHeight(float k, float d) {
  d = max(d, 1e-3);
  return k > 1e-4 ? uBreak.x * tanh(k * d) / k : uBreak.x * d;
}
uniform float uSwellSum;
// Farbe des Wassers je Spot: Tiefe, Streulicht in den Kämmen, heller Grund (dunkel/hell) und bis in welche Tiefe er durchscheint
uniform vec3 uWaterDeep;
uniform vec3 uWaterScat;
uniform vec3 uReefA;
uniform vec3 uReefB;
uniform float uShallowScale;
${COMMON}

float hash(vec2 p) {
  p = mod(p, 256.0);
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 gx = dFdx(vX0), gy = dFdy(vX0);
  float yx = vSlope.x, yz = vSlope.y, jxx = vJac.x, jzz = vJac.y, jxz = vJac.z, var = 0.0, wv = vAux.y;
  float sIso = vAux.x;
  // Größte und kleinste Ausdehnung des Bildpunkts auf dem Wasser. Wellen, die selbst für die kleinste
  // zu kurz sind, sind in jeder Richtung unsichtbar. Da die Windsee nach Wellenzahl sortiert ist, kann
  // die Schleife dort enden; ihr Anteil geht über B.z in die Rauheit ein.
  float sMax = max(sqrt(dot(gx, gx) + dot(gy, gy)), 1e-6);
  float sMin = abs(gx.x * gy.y - gx.y * gy.x) / sMax;
  float lim = vReef.x, brk = vReef.y, dep = vReef.z;
  for (int i = 0; i < NG; i++) {
    vec4 A = uWaveA[i];
    if (i >= NS && A.z * sMin > 2.43) { var += uWaveB[i].z * lim * lim; break; }
    A.w *= (i < NS ? vReef.w : vKw) * lim;
    // Was das Netz hier schon fein genug auflöst, kommt interpoliert aus den Netzpunkten
    float wn = clamp(1.2566371 / (A.z * sIso) - 1.0, 0.0, 1.0);
    if (wn >= 1.0) continue;
    vec4 B = uWaveB[i];
    // Phasenänderung über einen Bildpunkt, in Laufrichtung dieser Welle
    float dth = A.z * (abs(dot(gx, A.xy)) + abs(dot(gy, A.xy)));
    float w = clamp(1.0 - dth * dth * 0.17, 0.0, 1.0);
    float W = A.z * A.w;
    float part = 1.0 - wn;
    // In ihrer Laufrichtung kleiner als ein Bildpunkt: nur Rauheit, keine Winkelfunktionen nötig
    if (w <= 0.0) { var += W * W * 0.5 * part; continue; }
    float th = A.z * (dot(A.xy, vX0) + (i < NS ? vSwell.z : 0.0)) + B.y;
    float s = sin(th), c = cos(th);
    float Ws = W * w * part * s, Wc = W * w * part * c;
    yx -= A.x * Ws; yz -= A.y * Ws;
    jxx += A.x * A.x * Wc; jzz += A.y * A.y * Wc; jxz += A.x * A.y * Wc;
    var += (1.0 - w * w) * W * W * 0.5 * part;
    wv += A.w * B.x * s * w * part;
  }
  float Jfoam = 1.0 - uChop * (jxx + jzz); // Stauchung aus den größeren Wellen, für die Schaumkronen

  // Feine Wellen aus der Textur. Die Verkleinerungsstufen der Textur glätten von selbst, was in der
  // Ferne kleiner als ein Bildpunkt wird; dieser Anteil wird hier als Rauheit geschätzt.
  vec4 dA = texture2D(uDetail, (vX0 + uOriginA) / uTile.x);
  vec4 dB = texture2D(uDetail, (vX0 + uOriginB) / uTile.y);
  vec2 fine = dA.rg + dB.ba;
  if (uDetailInfo.w > 0.5) fine = (fine - 1.0) * 2.5;
  fine *= lim;
  yx += fine.x; yz += fine.y;
  float foot = sqrt(sMin * sMax);
  var += uDetailInfo.x * clamp(log2(2.0 * foot / uDetailInfo.y) / log2(uDetailInfo.z / uDetailInfo.y), 0.0, 1.0);

  float Jxx = 1.0 - uChop * jxx, Jzz = 1.0 - uChop * jzz, Jxz = -uChop * jxz;
  float J = Jxx * Jzz - Jxz * Jxz;
  vec3 n = normalize(vec3(yz * Jxz - Jzz * yx, max(J, 0.05), Jxz * yx - yz * Jxx));

  vec3 toCam = cameraPosition - vPos;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float cosV = max(dot(n, V), 0.0);

  float sigma2 = uBaseVar + var;
  float sigma = sqrt(sigma2);

  // Mittlere Fresnel-Reflexion einer rauen Wasserfläche (nach Bruneton u. a. 2010)
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));

  vec3 R = reflect(-V, n);
  R.y = abs(R.y) + 0.02;
  vec3 refl = skyColor(normalize(R));

  // Sonnenglitzern
  vec3 H = normalize(V + uSunDir);
  float nh = max(dot(n, H), 1e-3);
  float tan2 = (1.0 - nh * nh) / (nh * nh);
  float a2 = 2.0 * sigma2;
  float D = exp(-tan2 / a2) / (3.14159 * a2 * nh * nh * nh * nh);
  float fresSun = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  vec3 glint = vec3(1.0, 0.93, 0.80) * (3.0 * fresSun * D / (4.0 * max(cosV, 0.12)));
  glint = min(glint, vec3(24.0));

  // Wasserkörper: dunkel in der Tiefe, heller und grüner, wo Licht durch die Kämme scheint
  float nl = max(dot(n, uSunDir), 0.0);
  float h01 = clamp(vPos.y / max(uHs, 0.2) + 0.5, 0.0, 1.0);
  float back = pow(clamp(dot(V, -uSunDir) * 0.5 + 0.5, 0.0, 1.0), 2.0);
  float thin = pow(1.0 - cosV, 2.0);
  vec3 deep = uWaterDeep;
  vec3 scat = uWaterScat;
  vec3 body = deep * (0.5 + 0.85 * nl) * (0.8 + 0.4 * h01) + scat * (0.06 + 0.34 * h01 * h01) * (0.35 + 0.5 * nl + 1.6 * back * thin);

  // Über flachem Riff und Sand scheint der helle Grund durch: türkis statt dunkelblau
  vec2 wq = vX0 + uOriginMod;
  float patchy = vnoise(wq * 0.5);
  float shallow = exp(-dep / uShallowScale);
  vec3 reefCol = mix(uReefA, uReefB, patchy) * (0.5 + 0.7 * nl);
  body = mix(body, reefCol, shallow * 0.92);

  vec3 col = mix(body, refl, fres) + glint;

  // Schaumkronen, wo sich die Fläche zusammenschiebt
  vec2 wp = vX0 + uOriginMod;
  float nz = 0.6 * vnoise(wp * 2.0) + 0.4 * vnoise(wp * 8.0);
  float nzL = vnoise(wp * 0.5);
  float foam = clamp((uFoam - Jfoam) / 0.12 + (nz - 0.5) * 0.9 + (nzL - 0.5) * 0.4, 0.0, 1.0);
  foam *= smoothstep(2500.0, 600.0, dist);
  // Brandung. Jede Welle bricht für sich: Der Zeiger des Swells sagt, wie groß die Welle im Set gerade
  // ist und wo ihr Kamm liegt. Große Wellen brechen weiter draußen. Der Schaum sitzt vorn am Kamm am
  // dichtesten und läuft dahinter aus; über dem flachen Riff bleiben Streifen, am Ufer ein Saum.
  if (dep < 30.0 && uShoal.w > 0.0) {
    float set = length(vSwell.xy);
    float bw = smoothstep(0.7, 1.0, 2.0 * set * uSwellSum * vReef.w / breakHeight(uBreak.y, dep) + uSurfWind * uShoal.z * vKw / breakHeight(uBreak.z, dep));
    float ph = atan(vSwell.y, vSwell.x);                      // 0 = Kamm, positiv = vor dem Kamm
    float front = ph > 0.0 ? smoothstep(0.9, 0.2, ph) : exp(0.55 * ph);
    float lip = ph > -0.15 ? smoothstep(0.75, 0.25, ph) : 0.0; // geschlossene weiße Front
    // hinter der Front reißt der Schaum auf: feine Flecken statt gleichmäßigem Schleier
    float fleck = 0.55 * vnoise(wp * 3.0) + 0.45 * vnoise(wp * 11.0);
    float torn = smoothstep(0.42, 0.62, front * 1.15 - 0.12 + (fleck - 0.5) * 0.85 + (nzL - 0.5) * 0.3);
    float surf = bw * max(lip, torn);
    // aufgelöster Schaum, der zwischen den Wellen liegen bleibt
    surf = max(surf, brk * 0.3 * smoothstep(0.12, 0.6, lim) * smoothstep(0.62, 0.9, nz * 0.55 + nzL * 0.45));
    surf = max(surf, smoothstep(0.9, 0.25, dep) * (0.35 + 0.65 * nz));
    foam = max(foam, surf * smoothstep(9000.0, 2500.0, dist));
  }
  // Kielwasser: schmale Schaumspur hinter dem Mast, breiter wenn das Brett aufsetzt
  vec2 pw = vPos.xz;
  vec2 toTrail = pw - uTrailBound.xy;
  if (dot(toTrail, toTrail) < uTrailBound.z) {
    float wake = 0.0;
    for (int i = 0; i < NTRAIL - 1; i++) {
      vec4 ta = uTrail[i], tb = uTrail[i + 1];
      vec2 ab = tb.xy - ta.xy;
      float tt = clamp(dot(pw - ta.xy, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
      float dd = length(pw - ta.xy - ab * tt);
      float wd = mix(ta.w, tb.w, tt);
      wake = max(wake, mix(ta.z, tb.z, tt) * (1.0 - smoothstep(wd * 0.35, wd, dd)));
    }
    foam = max(foam, wake * smoothstep(0.2, 0.75, nz));
  }
  vec3 foamCol = vec3(0.92, 0.95, 0.97) * (0.45 + 0.75 * nl);
  col = mix(col, foamCol, foam * 0.9);

  // Schatten von Fahrer und Brett
  float sh = 1.0;
  for (int i = 0; i < 4; i++) {
    vec3 dC = uShadow[i].xyz - vPos;
    float tp = dot(dC, uSunDir);
    float dd = length(dC - tp * uSunDir);
    float r = uShadow[i].w;
    sh *= 1.0 - 0.45 * step(0.0, tp) * (1.0 - smoothstep(r * 0.6, r * 1.25, dd));
  }
  col *= sh;

  // Hilfsansicht: wo steigt das Wasser (grün, schiebt) und wo sinkt es (rot, bremst)
  if (uOverlay > 0.5) {
    float e = clamp(wv / 1.2, -1.0, 1.0);
    vec3 tint = e > 0.0 ? vec3(0.1, 1.0, 0.25) : vec3(1.0, 0.15, 0.1);
    float fade = smoothstep(900.0, 150.0, dist);
    col = mix(col, tint * (0.25 + 0.35 * nl), 0.6 * abs(e) * fade);
  }

  // Dunst zum Horizont
  vec3 fogCol = skyColor(normalize(vec3(-V.x, 0.0, -V.z)));
  float fog = 1.0 - exp(-pow(dist / 5500.0, 2.0));
  col = mix(col, fogCol, fog);

  gl_FragColor = vec4(toScreen(col), 1.0);
}
`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
${COMMON}
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyColor(d);
  float sd = dot(d, uSunDir);
  c += vec3(1.0, 0.95, 0.85) * 30.0 * smoothstep(0.99990, 0.99996, sd) * step(0.0, d.y);
  gl_FragColor = vec4(toScreen(c), 1.0);
}
`;

// Himmel ohne Bildschirm-Aufbereitung, unten in die Wasserfarbe übergehend: Vorlage für Spiegelungen
// auf Brett, Foil und Fahrer.
const ENV_FRAG = /* glsl */ `
varying vec3 vDir;
${COMMON}
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyColor(d);
  vec3 water = vec3(0.02, 0.10, 0.16);
  c = mix(c, water, smoothstep(0.0, -0.25, d.y));
  gl_FragColor = vec4(c, 1.0);
}
`;

function buildOceanGeometry(M = MESH_SEGMENTS, farK = MESH_FAR_K) {
  const B = (Math.PI * 2) / M;
  // Ringradien: innen gleichmäßig fein, dann proportional zu r, weit draußen proportional zu r^2
  const radii = [], steps = [];
  let r = MESH_A * (Math.exp(B) - 1);
  while (r < MESH_RADIUS) {
    const d = Math.max(B * (r + MESH_A), (r * r) / farK);
    radii.push(r); steps.push(d);
    r += d;
  }
  const rings = radii.length;
  const pos = new Float32Array((rings * M + 1) * 3);
  const spc = new Float32Array((rings * M + 1) * 2);
  spc[0] = steps[0]; spc[1] = steps[0];
  for (let i = 0; i < rings; i++) {
    const rr = radii[i];
    const twist = (i % 2) * 0.5; // versetzte Ringe ergeben gleichmäßigere Dreiecke
    for (let j = 0; j < M; j++) {
      const a = ((j + twist) / M) * Math.PI * 2;
      const v = 1 + i * M + j;
      pos[v * 3] = Math.cos(a) * rr; pos[v * 3 + 1] = 0; pos[v * 3 + 2] = Math.sin(a) * rr;
      spc[v * 2] = steps[i]; spc[v * 2 + 1] = B * rr;
    }
  }
  const idx = new Uint32Array(M * 3 + (rings - 1) * M * 6);
  let p = 0;
  for (let j = 0; j < M; j++) {
    idx[p++] = 0; idx[p++] = 1 + ((j + 1) % M); idx[p++] = 1 + j;
  }
  for (let i = 0; i < rings - 1; i++) {
    const a0 = 1 + i * M, b0 = 1 + (i + 1) * M;
    for (let j = 0; j < M; j++) {
      const j1 = (j + 1) % M;
      if (i % 2 === 0) {
        idx[p++] = a0 + j; idx[p++] = a0 + j1; idx[p++] = b0 + j;
        idx[p++] = a0 + j; idx[p++] = b0 + j; idx[p++] = b0 + ((j + M - 1) % M);
      } else {
        idx[p++] = a0 + j; idx[p++] = a0 + j1; idx[p++] = b0 + j1;
        idx[p++] = a0 + j; idx[p++] = b0 + j1; idx[p++] = b0 + j;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSpacing', new THREE.BufferAttribute(spc, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// Farbe des Wassers ohne Vorgabe eines Spots: tiefblauer Pazifik, türkis über hellem Grund
const WATER = { deep: [0.006, 0.05, 0.095], scat: [0.015, 0.20, 0.19], reefA: [0.02, 0.24, 0.25], reefB: [0.09, 0.46, 0.40], shallow: 3.2 };

export function createOcean(waves) {
  const sunDir = new THREE.Vector3(0, 1, 0);
  const shared = {
    uSunDir: { value: sunDir },
    uExposure: { value: 1.0 },
  };
  const deepTex = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(40), 0, THREE.DataUtils.toHalfFloat(1), 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  deepTex.needsUpdate = true;
  const uniforms = {
    ...shared,
    uWaveA: { value: waves.A.subarray(0, NG * 4) },
    uWaveB: { value: waves.B.subarray(0, NG * 4) },
    uDetail: { value: null },
    uTile: { value: new THREE.Vector2(TILE_A, TILE_B) },
    uOriginA: { value: new THREE.Vector2() },
    uOriginB: { value: new THREE.Vector2() },
    uDetailInfo: { value: new THREE.Vector4(0, 0.1, 1.2, 0) },
    uChop: { value: waves.chop },
    uBaseVar: { value: 0.015 },
    uHs: { value: 1 },
    uOverlay: { value: 0 },
    uFoam: { value: 0.3 },
    uOriginMod: { value: new THREE.Vector2() },
    uShadow: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uTrail: { value: Array.from({ length: NTRAIL }, () => new THREE.Vector4()) },
    uTrailBound: { value: new THREE.Vector3(0, 0, 0) },
    uDepthMap: { value: deepTex },
    uDepthU: { value: new THREE.Vector3() },
    uDepthV: { value: new THREE.Vector3() },
    uShoal: { value: new THREE.Vector4(0.04, 0.6, 1, 0) },
    uSurfWind: { value: 0.4 },
    uBreak: { value: new THREE.Vector3(0.78, 0, 0) }, uRefr: { value: new THREE.Vector4(6, 1, 1, 0.17) },
    uWaterDeep: { value: new THREE.Vector3(...WATER.deep) }, uWaterScat: { value: new THREE.Vector3(...WATER.scat) },
    uReefA: { value: new THREE.Vector3(...WATER.reefA) }, uReefB: { value: new THREE.Vector3(...WATER.reefB) }, uShallowScale: { value: WATER.shallow },
    uSwellSum: { value: 0.3 },
  };
  let reef = null; // Tiefenkarte des Spots: { tex, u: [u0, ux, uz], v: [v0, vx, vz] }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: OCEAN_VERT, fragmentShader: OCEAN_FRAG, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(buildOceanGeometry(), material);
  mesh.frustumCulled = false;

  const skyMat = new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    side: THREE.BackSide, depthWrite: false, depthTest: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;

  // Textur der feinen Wellen
  const bakeUniforms = {
    uDetA: { value: waves.A.subarray(NG * 4) },
    uDetB: { value: waves.B.subarray(NG * 4) },
    uTile: uniforms.uTile,
    uTexel: { value: new THREE.Vector2(1, 1) },
    uEncode: { value: 0 },
  };
  let windVar = 0.01, lostVar = 0;
  const refreshBaseVar = () => { uniforms.uBaseVar.value = windVar + lostVar; };
  const bakeMat = new THREE.ShaderMaterial({ uniforms: bakeUniforms, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false });
  const bakeScene = new THREE.Scene();
  const bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
  bakeQuad.frustumCulled = false;
  bakeScene.add(bakeQuad);
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let target = null, detailRes = 0, floatTarget = true;

  function setDetailRes(renderer, res) {
    if (res === detailRes && target) return;
    detailRes = res;
    if (target) target.dispose();
    const gl = renderer.getContext();
    floatTarget = !!(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'));
    target = new THREE.WebGLRenderTarget(res, res, {
      type: floatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      generateMipmaps: true, depthBuffer: false,
    });
    target.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    uniforms.uDetail.value = target.texture;
    bakeUniforms.uEncode.value = floatTarget ? 0 : 1;
    bakeUniforms.uTexel.value.set(TILE_A / res, TILE_B / res);
    updateDetailInfo();
  }

  // Kennwerte der feinen Wellen für die Rauheit: was die Textur trägt und was darunter liegt
  function updateDetailInfo() {
    if (!detailRes) return;
    let kept = 0, lost = 0, lamMin = 10, lamMax = 0;
    for (let j = 0; j < ND; j++) {
      const i = NG + j, k = waves.k[i], lam = (Math.PI * 2) / k;
      const texel = (j % 2 === 0 ? TILE_A : TILE_B) / detailRes;
      const wb = Math.min(Math.max(Math.PI / (k * texel) - 1, 0), 1);
      const v = 0.5 * (k * waves.amp[i]) ** 2;
      kept += v * wb * wb; lost += v * (1 - wb * wb);
      if (wb > 0.5) { lamMin = Math.min(lamMin, lam); lamMax = Math.max(lamMax, lam); }
    }
    lostVar = lost;
    uniforms.uDetailInfo.value.set(kept, lamMin, Math.max(lamMax, lamMin * 2), floatTarget ? 0 : 1);
    refreshBaseVar();
  }

  let segments = MESH_SEGMENTS, far = MESH_FAR_K;
  return {
    mesh, sky, uniforms, shared, sunDir, trailLength: NTRAIL,
    setDetailRes,
    // Je Bild vor dem Zeichnen: feine Wellen in die Textur rechnen
    bake(renderer) {
      if (!target) setDetailRes(renderer, 512);
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(bakeScene, bakeCam);
      renderer.setRenderTarget(prev);
    },
    // Feinheit des Netzes ändern (Anzahl der Segmente im Kreis)
    get segments() { return segments; },
    // Umgebungstextur aus dem Himmel erzeugen (nach jeder Änderung des Sonnenstands neu)
    makeEnvironment(renderer) {
      const envScene = new THREE.Scene();
      const envMat = new THREE.ShaderMaterial({
        uniforms: shared, vertexShader: SKY_VERT, fragmentShader: ENV_FRAG,
        side: THREE.BackSide, depthWrite: false, depthTest: false,
      });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), envMat);
      dome.frustumCulled = false;
      envScene.add(dome);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(envScene, 0, 0.1, 10);
      pmrem.dispose(); envMat.dispose(); dome.geometry.dispose();
      return rt;
    },
    // farK: Feinheit in der Ferne. Bei kleinen Werten verschwinden ferne Wellen aus der Form des Meeres,
    // der Horizont wird flach und große See wirkt klein.
    setDetail(m, farK = MESH_FAR_K) {
      if (m === segments && farK === far) return;
      segments = m; far = farK;
      mesh.geometry.dispose();
      mesh.geometry = buildOceanGeometry(m, farK);
    },
    setSun(azimuthDeg, elevationDeg) {
      const az = (azimuthDeg * Math.PI) / 180, el = (elevationDeg * Math.PI) / 180;
      sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    },
    // Je Bild: Phasen auf den Fahrer beziehen, damit der Shader mit kleinen Zahlen rechnet
    // Riff eines Spots ein- oder ausschalten (null = überall tiefes Wasser)
    setReef(r) { reef = r; },
    // Farbe des Wassers eines Spots (null = Vorgabe)
    setWater(w) {
      const c = { ...WATER, ...(w || {}) };
      uniforms.uWaterDeep.value.set(...c.deep); uniforms.uWaterScat.value.set(...c.scat);
      uniforms.uReefA.value.set(...c.reefA); uniforms.uReefB.value.set(...c.reefB); uniforms.uShallowScale.value = c.shallow;
    },
    update(ox, oz, t) {
      waves.updatePhases(ox, oz, t);
      if (reef && reef.tex) {
        uniforms.uDepthMap.value = reef.tex;
        uniforms.uDepthU.value.set(reef.u[0] + reef.u[1] * ox + reef.u[2] * oz, reef.u[1], reef.u[2]);
        uniforms.uDepthV.value.set(reef.v[0] + reef.v[1] * ox + reef.v[2] * oz, reef.v[1], reef.v[2]);
        uniforms.uShoal.value.set(waves.kSwell, waves.hsSwell, waves.stats.hsWind, 1);
        uniforms.uSurfWind.value = waves.surfWind;
        if (waves.kamphuis) uniforms.uBreak.value.set(0.645, waves.kSwell, waves.kPeak); else uniforms.uBreak.value.set(0.78, 0, 0);
        uniforms.uRefr.value.set(waves.refDepth, Math.tanh(waves.kSwell * waves.refDepth), Math.tanh(waves.kPeak * waves.refDepth), waves.kPeak);
        uniforms.uSwellSum.value = waves.swellSum;
      } else uniforms.uShoal.value.w = 0;
      uniforms.uChop.value = waves.chop;
      uniforms.uOriginMod.value.set(((ox % 512) + 512) % 512, ((oz % 512) + 512) % 512);
      uniforms.uOriginA.value.set(((ox % TILE_A) + TILE_A) % TILE_A, ((oz % TILE_A) + TILE_A) % TILE_A);
      uniforms.uOriginB.value.set(((ox % TILE_B) + TILE_B) % TILE_B, ((oz % TILE_B) + TILE_B) % TILE_B);
      material.uniformsNeedUpdate = true;
      bakeMat.uniformsNeedUpdate = true;
    },
    applyConditions() {
      const st = waves.stats;
      uniforms.uHs.value = st.hs;
      // Rauheit durch Wellen unterhalb der Auflösung, wächst mit dem Wind (grob nach Cox und Munk)
      windVar = 0.002 + 0.0006 * st.windMs;
      updateDetailInfo();
      refreshBaseVar();
      // Schaumkronen: Bedeckung nach Monahan (1980), umgerechnet in eine Schwelle für die
      // Stauchung J der Fläche. J schwankt etwa normalverteilt um 1 mit chop * Steilheit.
      const cover = Math.min(3.84e-6 * Math.pow(st.windMs, 3.41), 0.2);
      const z = 4.91 * (Math.pow(1 - cover, 0.14) - Math.pow(cover, 0.14));
      uniforms.uFoam.value = 1 - z * waves.chop * st.slopeRmsGeo;
    },
  };
}
