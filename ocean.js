// Darstellung von Meer und Himmel.
// Das Meer ist ein rundes Netz um den Fahrer, innen fein und nach außen gröber.
// Die Form kommt aus denselben Wellen wie die Physik. Die Beleuchtung wird je Bildpunkt
// aus allen Wellen berechnet; was kleiner als ein Bildpunkt ist, geht in die Rauheit ein.

import * as THREE from 'three';
import { NS, NG, NT } from './waves.js';

const MESH_SEGMENTS = 512;
const MESH_A = 10;                       // Übergang von gleichmäßiger zu wachsender Maschenweite (m)
const MESH_RADIUS = 6500;
const NTRAIL = 24;                       // Stützpunkte des Kielwassers
const MESH_FAR_K = 6500;                 // weit draußen wächst der Ringabstand mit r^2 (etwa ein Bildpunkt je Ring)

const COMMON = /* glsl */ `
uniform vec3 uSunDir;
uniform float uExposure;

vec3 skyColor(vec3 d) {
  float y = max(d.y, 0.0);
  vec3 zen = vec3(0.085, 0.25, 0.60);
  vec3 hor = vec3(0.56, 0.70, 0.85);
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
#define NT ${NT}
uniform vec4 uWaveA[NT];
uniform vec4 uWaveB[NT];
uniform float uChop;
attribute vec2 aSpacing; // Maschenweite radial und quer (m)
varying vec2 vX0;
varying vec3 vPos;

void main() {
  vec2 x0 = position.xz;
  vec2 rHat = x0 / max(length(x0), 1e-4);
  vec3 d = vec3(0.0);
  for (int i = 0; i < NG; i++) {
    vec4 A = uWaveA[i];
    // Wellen, die in ihrer Laufrichtung kürzer als einige Maschen sind, lässt die Geometrie weg
    float pr = abs(dot(A.xy, rHat));
    float spacing = max(aSpacing.x * pr, aSpacing.y * sqrt(max(1.0 - pr * pr, 0.0)));
    float w = clamp(3.1415927 / (A.z * max(spacing, 1e-3)) - 1.0, 0.0, 1.0);
    float th = A.z * dot(A.xy, x0) + uWaveB[i].y;
    float a = A.w * w;
    d.y += a * cos(th);
    d.xz -= A.xy * (uChop * a * sin(th));
  }
  vec3 p = vec3(x0.x + d.x, d.y, x0.y + d.z);
  vX0 = x0;
  vPos = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const OCEAN_FRAG = /* glsl */ `
#define NTRAIL ${NTRAIL}
#define NS ${NS}
#define NG ${NG}
#define NT ${NT}
uniform vec4 uWaveA[NT];
uniform vec4 uWaveB[NT];
uniform float uChop;
uniform float uBaseVar;
uniform float uHs;
uniform float uOverlay;
uniform float uFoam;
uniform vec2 uOriginMod;
uniform vec4 uShadow[4];
uniform vec4 uTrail[NTRAIL]; // x, z, Stärke, Breite
varying vec2 vX0;
varying vec3 vPos;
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
  float yx = 0.0, yz = 0.0, jxx = 0.0, jzz = 0.0, jxz = 0.0, var = 0.0, wv = 0.0, jGeo = -1e9;
  // Kleinste Ausdehnung des Bildpunkts auf dem Wasser: Wellen, die selbst dafür zu kurz sind,
  // sind in jeder Richtung unsichtbar. Da die Windsee nach Wellenzahl sortiert ist, kann die
  // Schleife dort enden; ihr Anteil geht über B.z in die Rauheit ein.
  float sMin = abs(gx.x * gy.y - gx.y * gy.x) / max(sqrt(dot(gx, gx) + dot(gy, gy)), 1e-6);
  for (int i = 0; i < NT; i++) {
    vec4 A = uWaveA[i];
    vec4 B = uWaveB[i];
    if (i >= NS && A.z * sMin > 2.43) { var += B.z; break; }
    if (i == NG) jGeo = jxx + jzz; // Stauchung nur aus den größeren Wellen, für die Schaumkronen
    // Phasenänderung über einen Bildpunkt, in Laufrichtung dieser Welle
    float dth = A.z * (abs(dot(gx, A.xy)) + abs(dot(gy, A.xy)));
    float w = clamp(1.0 - dth * dth * 0.17, 0.0, 1.0);
    float th = A.z * dot(A.xy, vX0) + B.y;
    float s = sin(th), c = cos(th);
    float W = A.z * A.w;
    float Ws = W * w * s, Wc = W * w * c;
    yx -= A.x * Ws; yz -= A.y * Ws;
    jxx += A.x * A.x * Wc; jzz += A.y * A.y * Wc; jxz += A.x * A.y * Wc;
    var += (1.0 - w * w) * W * W * 0.5;
    wv += A.w * B.x * s * w;
  }
  if (jGeo < -1e8) jGeo = jxx + jzz;
  float Jfoam = 1.0 - uChop * jGeo;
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
  vec3 deep = vec3(0.006, 0.05, 0.095);
  vec3 scat = vec3(0.015, 0.20, 0.19);
  vec3 body = deep * (0.5 + 0.85 * nl) * (0.8 + 0.4 * h01) + scat * (0.06 + 0.34 * h01 * h01) * (0.35 + 0.5 * nl + 1.6 * back * thin);

  vec3 col = mix(body, refl, fres) + glint;

  // Schaumkronen, wo sich die Fläche zusammenschiebt
  vec2 wp = vX0 + uOriginMod;
  float nz = 0.6 * vnoise(wp * 2.0) + 0.4 * vnoise(wp * 8.0);
  float nzL = vnoise(wp * 0.5);
  float foam = clamp((uFoam - Jfoam) / 0.12 + (nz - 0.5) * 0.9 + (nzL - 0.5) * 0.4, 0.0, 1.0);
  foam *= smoothstep(2500.0, 600.0, dist);
  // Kielwasser: schmale Schaumspur hinter dem Mast, breiter wenn das Brett aufsetzt
  vec2 pw = vPos.xz;
  if (dot(pw, pw) < 4900.0) {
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
  float fog = 1.0 - exp(-pow(dist / 3200.0, 2.0));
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

function buildOceanGeometry(M = MESH_SEGMENTS) {
  const B = (Math.PI * 2) / M;
  // Ringradien: innen gleichmäßig fein, dann proportional zu r, weit draußen proportional zu r^2
  const radii = [], steps = [];
  let r = MESH_A * (Math.exp(B) - 1);
  while (r < MESH_RADIUS) {
    const d = Math.max(B * (r + MESH_A), (r * r) / MESH_FAR_K);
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

export function createOcean(waves) {
  const sunDir = new THREE.Vector3(0, 1, 0);
  const shared = {
    uSunDir: { value: sunDir },
    uExposure: { value: 1.0 },
  };
  const uniforms = {
    ...shared,
    uWaveA: { value: waves.A },
    uWaveB: { value: waves.B },
    uChop: { value: waves.chop },
    uBaseVar: { value: 0.015 },
    uHs: { value: 1 },
    uOverlay: { value: 0 },
    uFoam: { value: 0.3 },
    uOriginMod: { value: new THREE.Vector2() },
    uShadow: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uTrail: { value: Array.from({ length: NTRAIL }, () => new THREE.Vector4()) },
  };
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

  let segments = MESH_SEGMENTS;
  return {
    mesh, sky, uniforms, sunDir, trailLength: NTRAIL,
    // Feinheit des Netzes ändern (Anzahl der Segmente im Kreis)
    setDetail(m) {
      if (m === segments) return;
      segments = m;
      mesh.geometry.dispose();
      mesh.geometry = buildOceanGeometry(m);
    },
    setSun(azimuthDeg, elevationDeg) {
      const az = (azimuthDeg * Math.PI) / 180, el = (elevationDeg * Math.PI) / 180;
      sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    },
    // Je Bild: Phasen auf den Fahrer beziehen, damit der Shader mit kleinen Zahlen rechnet
    update(ox, oz, t) {
      waves.updatePhases(ox, oz, t);
      uniforms.uChop.value = waves.chop;
      uniforms.uOriginMod.value.set(((ox % 512) + 512) % 512, ((oz % 512) + 512) % 512);
      material.uniformsNeedUpdate = true;
    },
    applyConditions() {
      const st = waves.stats;
      uniforms.uHs.value = st.hs;
      // Rauheit durch Wellen unterhalb der Auflösung, wächst mit dem Wind (grob nach Cox und Munk)
      uniforms.uBaseVar.value = 0.002 + 0.0006 * st.windMs;
      // Schaumkronen: Bedeckung nach Monahan (1980), umgerechnet in eine Schwelle für die
      // Stauchung J der Fläche. J schwankt etwa normalverteilt um 1 mit chop * Steilheit.
      const cover = Math.min(3.84e-6 * Math.pow(st.windMs, 3.41), 0.2);
      const z = 4.91 * (Math.pow(1 - cover, 0.14) - Math.pow(cover, 0.14));
      uniforms.uFoam.value = 1 - z * waves.chop * st.slopeRmsGeo;
    },
  };
}
