// Gischt: einfache Teilchen, die am Mast und beim Aufsetzen aufspritzen.
// Die Teilchen leben in Weltkoordinaten und werden je Bild auf den Fahrer bezogen gezeichnet.

import * as THREE from 'three';

const VERT = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
uniform float uScale;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
}
`;
const FRAG = /* glsl */ `
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(0.93, 0.96, 0.98, vAlpha * (1.0 - d));
}
`;

export function createSpray(max = 320) {
  const wx = new Float64Array(max), wy = new Float64Array(max), wz = new Float64Array(max);
  const vx = new Float32Array(max), vy = new Float32Array(max), vz = new Float32Array(max);
  const age = new Float32Array(max), ttl = new Float32Array(max);
  const pos = new Float32Array(max * 3), alpha = new Float32Array(max), size = new Float32Array(max);
  let next = 0;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const uniforms = { uScale: { value: 800 } };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
  }));
  points.frustumCulled = false;
  points.renderOrder = 5;

  return {
    points, uniforms,
    emit(x, y, z, ux, uy, uz, life, sz) {
      const i = next; next = (next + 1) % max;
      wx[i] = x; wy[i] = y; wz[i] = z; vx[i] = ux; vy[i] = uy; vz[i] = uz;
      age[i] = 0; ttl[i] = life; size[i] = sz;
    },
    clear() { ttl.fill(0); },
    // ox, oz: Position des Fahrers (Ursprung der Darstellung)
    update(dt, ox, oz) {
      for (let i = 0; i < max; i++) {
        if (ttl[i] <= 0) { alpha[i] = 0; continue; }
        age[i] += dt;
        if (age[i] >= ttl[i]) { ttl[i] = 0; alpha[i] = 0; continue; }
        vy[i] -= 9.81 * dt;
        const drag = Math.max(0, 1 - 1.5 * dt);
        vx[i] *= drag; vz[i] *= drag;
        wx[i] += vx[i] * dt; wy[i] += vy[i] * dt; wz[i] += vz[i] * dt;
        pos[i * 3] = wx[i] - ox; pos[i * 3 + 1] = wy[i]; pos[i * 3 + 2] = wz[i] - oz;
        const k = age[i] / ttl[i];
        alpha[i] = 0.75 * (1 - k * k);
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
    },
  };
}
