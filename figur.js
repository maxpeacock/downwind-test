// Fahrerfigur als fertiges Modell mit Skelett (fahrer.glb, erzeugt mit tools/figur.py).
// Das Modell bringt keine Bewegungen mit. Die Haltung kommt aus denselben Gelenkpunkten, die auch die
// einfache Figur benutzt: Becken setzen, Wirbelsäule zum Hals neigen, Arme und Beine mit festen
// Gliedlängen zu Händen und Füßen führen.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const Y = new THREE.Vector3(0, 1, 0);
const v = () => new THREE.Vector3();
const q = () => new THREE.Quaternion();
const _p = v(), _s = v(), _a = v(), _b = v(), _c = v(), _d = v(), _e = v();
const _q1 = q(), _q2 = q(), _q3 = q(), _ident = q();
const invRoot = new THREE.Matrix4(), invRootQ = q();
const TWIST_SHARE = [0.18, 0.32, 0.5];

// Stoff: Die Kleidung hängt wie der Körper an den Knochen. Damit sie nicht wie eine zweite Haut wirkt,
// bewegt der Shader ihre freien Teile (Säume, Ärmel) nachträglich: Sie wehen mit dem Fahrtwind aus,
// flattern und schwingen Bewegungen des Körpers nach. aFree sagt je Punkt, wie frei er ist (0 = sitzt fest).
const CLOTH_VERT = `
  {
    float sp = length(uAir);
    vec3 dir = sp > 0.01 ? uAir / sp : vec3(0.0, 0.0, -1.0);
    float gust = clamp(sp / 9.0, 0.1, 1.0);
    vec3 side = normalize(cross(dir, vec3(0.0, 1.0, 0.0)) + vec3(0.0, 0.25, 0.0));
    float ph = dot(transformed, dir) * 13.0 + transformed.y * 8.0 + dot(transformed, side) * 5.0 - uTime * (6.0 + 6.0 * gust);
    float f = aFree, f2 = aFree * aFree;
    vec3 nrm = normalize(objectNormal);
    // Auf der windabgewandten Seite bläht der Wind den Stoff auf; auf der Windseite liegt er an
    vec3 d = f * uSway * mix(0.6, 1.0, uSoft) + f * dir * (0.03 * gust * uSoft * max(dot(nrm, dir), 0.0));
    d += f2 * gust * uSoft * (side * (sin(ph) * 0.013 + sin(ph * 2.3 + 0.7) * 0.005) + dir * sin(ph * 1.6 + 1.3) * 0.007 + vec3(0.0, 1.0, 0.0) * cos(ph * 1.2) * 0.006);
    // Nicht in den Körper hinein: was nach innen ginge, weitgehend streichen
    d -= nrm * min(dot(d, nrm), 0.0) * 0.85;
    transformed += d;
  }`;
// soft: 1 = leichter Stoff, der stark flattert; kleiner = dicker, schwerer Stoff
function makeCloth(mesh, free, shared, soft) {
  const uniforms = { ...shared, uSoft: { value: soft } };
  const pos = mesh.geometry.attributes.position, a = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) a[i] = free(pos.getX(i), pos.getY(i), pos.getZ(i));
  mesh.geometry.setAttribute('aFree', new THREE.BufferAttribute(a, 1));
  const m = mesh.material;
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFree;\nuniform vec3 uAir;\nuniform vec3 uSway;\nuniform float uTime;\nuniform float uSoft;')
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\n' + CLOTH_VERT);
  };
  m.needsUpdate = true;
}
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// Zwei Glieder fester Länge von root zum Ziel, das Gelenk knickt in Richtung pole.
function ik2(root, target, l1, l2, pole, joint, end) {
  _a.subVectors(target, root);
  const dist = Math.max(_a.length(), 1e-4);
  _a.multiplyScalar(1 / dist);
  const r = Math.min(Math.max(dist, Math.abs(l1 - l2) + 0.002), (l1 + l2) * 0.998);
  end.copy(root).addScaledVector(_a, r);
  const cosA = (l1 * l1 + r * r - l2 * l2) / (2 * l1 * r);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _b.copy(pole).addScaledVector(_a, -pole.dot(_a));
  if (_b.lengthSq() < 1e-6) _b.set(1, 0, 0);
  _b.normalize();
  joint.copy(root).addScaledVector(_a, l1 * cosA).addScaledVector(_b, l1 * sinA);
}

export function createFigure(url, parent, onReady) {
  const fig = {
    ready: false, root: null,
    // Maße des Modells; bis es geladen ist, gelten die der einfachen Figur
    dim: null,
    apply: () => {}, headCenter: () => {},
  };

  new GLTFLoader().load(url, (gltf) => {
    const root = gltf.scene;
    root.updateMatrixWorld(true); // noch ohne Eltern: Weltlage = Lage im Modell
    const B = {};
    for (const n of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
      'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r',
      'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']) {
      B[n] = root.getObjectByName(n);
      if (!B[n]) { console.error('Figur: Knochen fehlt: ' + n); return; }
    }
    root.traverse((o) => {
      if (o.isMesh) { o.frustumCulled = false; if (o.material) { o.material.metalness = 0; o.material.roughness = /Shorts/.test(o.material.name) ? 0.92 : /Shirt/.test(o.material.name) ? 0.7 : 0.62; } }
    });

    // Ruhelage (A-Haltung) im Modellsystem merken
    const rest = {};
    for (const n in B) {
      rest[n] = { pos: v().setFromMatrixPosition(B[n].matrixWorld), quat: q(), local: B[n].quaternion.clone() };
      B[n].matrixWorld.decompose(_p, rest[n].quat, _s);
    }
    const dist = (a, b) => rest[a].pos.distanceTo(rest[b].pos);
    // Ausdehnung der Figur aus den verformten Netzen. Die rohen Netzdaten liegen in einem anderen
    // System als die Knochen (Füße bei null, Knochen um die Beckenhöhe verschoben) und taugen dafür nicht.
    const box = new THREE.Box3();
    root.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      o.skeleton.update();
      o.computeBoundingBox();
      box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));
    });
    // Sohle zur Sicherheit auch aus dem Zehengelenk schätzen; nimm den plausibleren Wert
    const soleFromToe = rest.ball_l.pos.y - 0.025;
    if (!(box.min.y < rest.foot_l.pos.y && box.min.y > rest.foot_l.pos.y - 0.2)) box.min.y = soleFromToe;
    if (!(box.max.y > rest.head.pos.y + 0.1 && box.max.y < rest.head.pos.y + 0.4)) box.max.y = rest.head.pos.y + 0.24;
    const hipMid = v().addVectors(rest.thigh_l.pos, rest.thigh_r.pos).multiplyScalar(0.5);
    // Wohin die Figur im Modell schaut (Richtung der Zehen) und ihr Drehwinkel um die Hochachse
    const fwd = v().subVectors(rest.ball_l.pos, rest.foot_l.pos); fwd.y = 0; fwd.normalize();
    const yaw0 = Math.atan2(fwd.x, fwd.z);
    fig.dim = {
      thigh: dist('thigh_l', 'calf_l'), shin: dist('calf_l', 'foot_l'),
      upper: dist('upperarm_l', 'lowerarm_l'), fore: dist('lowerarm_l', 'hand_l'),
      torso: rest.neck_01.pos.y - hipMid.y,
      hipHalf: rest.thigh_l.pos.distanceTo(rest.thigh_r.pos) / 2,
      shoulderHalf: rest.upperarm_l.pos.distanceTo(rest.upperarm_r.pos) / 2,
      ankle: rest.foot_l.pos.y - box.min.y,
      height: box.max.y - box.min.y,
    };
    const pelvisOffset = v().subVectors(rest.pelvis.pos, hipMid);

    // Kleidung beweglich machen. Frei sind beim Shirt der untere Teil und die Ärmel, bei den Shorts
    // alles unterhalb des Bunds.
    const cloth = { uAir: { value: v() }, uSway: { value: v() }, uTime: { value: 0 } };
    const shoulderX = Math.abs(rest.upperarm_l.pos.x) + 0.02;
    root.traverse((o) => {
      if (!o.isSkinnedMesh || !o.material) return;
      const kind = /Shirt/.test(o.material.name) ? 'shirt' : /Shorts/.test(o.material.name) ? 'shorts' : null;
      if (!kind) return;
      o.geometry.computeBoundingBox();
      const y0 = o.geometry.boundingBox.min.y, y1 = o.geometry.boundingBox.max.y;
      if (kind === 'shorts') makeCloth(o, (x, y) => smooth(0.15, 1, (y1 - y) / (y1 - y0)), cloth, 1);
      else makeCloth(o, (x, y) => Math.max(smooth(0.3, 1, (y1 - y) / (y1 - y0)), 0.8 * smooth(0, 0.16, Math.abs(x) - shoulderX)), cloth, 0.3);
    });
    const follow = v(), followV = v(), hipW = v(), sway = v();
    let followReady = false;

    // Hände: Finger lassen sich krümmen, die Hand lässt sich um den Unterarm an eine Stange drehen.
    // Je Finger die Krümmungsachse im eigenen System des Knochens, aus der Ruhelage bestimmt.
    const hands = {};
    for (const side of ['l', 'r']) {
      const g = (n) => root.getObjectByName(n + '_' + side);
      const wp = (o) => v().setFromMatrixPosition(o.matrixWorld);
      const wq = (o) => { const out = q(); o.matrixWorld.decompose(_p, out, _s); return out; };
      const hand = B['hand_' + side];
      const along = wp(g('middle_01')).sub(wp(hand)).normalize();
      const across = wp(g('index_01')).sub(wp(g('pinky_01'))).normalize();
      const palm = v().crossVectors(along, across).normalize();
      // In der A-Haltung zeigt die Handfläche nach unten innen
      if (palm.dot(_a.set(-Math.sign(wp(hand).x), -1, 0)) < 0) palm.negate();
      const fingers = [];
      for (const f of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
        const chain = [g(f + '_01'), g(f + '_02'), g(f + '_03')];
        if (chain.some((b) => !b)) continue;
        // Der Daumen krümmt sich quer über die Handfläche statt zu ihr hin
        const toward = f === 'thumb' ? v().copy(palm).addScaledVector(across, -1.2).normalize() : palm;
        chain.forEach((b, i) => {
          const d = i < 2 ? wp(chain[i + 1]).sub(wp(b)) : wp(b).sub(wp(chain[i - 1]));
          const axis = v().crossVectors(d.normalize(), toward).normalize().applyQuaternion(wq(b).invert());
          fingers.push({ bone: b, rest: b.quaternion.clone(), axis, gain: (f === 'thumb' ? 0.45 : 1) * (i === 2 ? 0.75 : 1) });
        });
      }
      hands[side] = { fingers, across: across.clone().applyQuaternion(wq(hand).invert()) };
    }
    const curl = (side, angle) => {
      for (const f of hands[side].fingers) f.bone.quaternion.copy(f.rest).multiply(_q1.setFromAxisAngle(f.axis, angle * f.gain));
    };
    const headUp = v().set(0, box.max.y - rest.head.pos.y, 0); // vom Kopfgelenk zum Scheitel

    parent.add(root);
    fig.root = root;

    // Lage und Drehung eines Knochens im System der Figur (also relativ zum Brett)
    const posOf = (bone, out) => out.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(invRoot);
    const quatOf = (bone, out) => { bone.matrixWorld.decompose(_p, out, _s); return out.premultiply(invRootQ); };
    const setQuat = (bone, quat) => {
      quatOf(bone.parent, _q3).invert();
      bone.quaternion.copy(_q3.multiply(quat));
      bone.updateWorldMatrix(false, true);
    };
    // Knochen so schwenken, dass er vom eigenen Gelenk in Richtung dir zeigt (child = nächstes Gelenk)
    const aim = (bone, child, dir, amount = 1) => {
      posOf(bone, _c); posOf(child, _d);
      _d.sub(_c).normalize();
      _e.copy(dir).normalize();
      _q1.setFromUnitVectors(_d, _e);
      if (amount < 1) _q1.slerp(_ident, 1 - amount);
      quatOf(bone, _q2);
      setQuat(bone, _q1.multiply(_q2));
    };
    const yawQ = (dir, out) => out.setFromAxisAngle(Y, Math.atan2(dir.x, dir.z) - yaw0);

    const S = v(), E = v(), W = v(), K = v(), A = v(), pole = v(), tmpQ = q(), qy = q(), neckPos = v();

    // p: { hip, neck, fH, fS, ankL, ankR, footL, footR, handL, handR, kneePoleL, kneePoleR, elbowPoleL, elbowPoleR, look }
    // Alle Punkte und Richtungen im System des Bretts; "L" ist die zur Brettspitze gewandte Körperseite.
    fig.apply = (p) => {
      root.matrixWorld.decompose(_p, invRootQ, _s);
      invRootQ.invert();
      invRoot.copy(root.matrixWorld).invert();
      // Jedes Bild von der Ruhelage aus aufbauen. Sonst addieren sich Drehungen von Bild zu Bild auf.
      for (const n in B) B[n].quaternion.copy(rest[n].local);

      // Stoff: Wind im System der Figur, und ein Punkt, der der Hüfte gefedert nachläuft. Sein Rückstand
      // ist das, was die Säume nachschwingen.
      const dt = Math.min(p.dt || 0, 0.1);
      cloth.uTime.value += dt;
      if (p.air) cloth.uAir.value.copy(p.air);
      hipW.copy(p.hip); root.localToWorld(hipW);
      if (!followReady || dt <= 0) { follow.copy(hipW); followV.set(0, 0, 0); followReady = true; }
      for (let n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n, i = 0; i < n; i++) {
        followV.x += ((hipW.x - follow.x) * 90 - followV.x * 7) * h;
        followV.y += ((hipW.y - follow.y) * 90 - followV.y * 7) * h;
        followV.z += ((hipW.z - follow.z) * 90 - followV.z * 7) * h;
        follow.addScaledVector(followV, h);
      }
      sway.subVectors(follow, hipW);
      if (sway.length() > 0.07) { sway.setLength(0.07); follow.addVectors(hipW, sway); }
      cloth.uSway.value.copy(sway).applyQuaternion(invRootQ);

      // Becken: Drehung zur Blickrichtung der Hüfte, Lage so, dass die Hüftgelenke um p.hip liegen
      yawQ(p.fH, qy);
      tmpQ.copy(qy).multiply(rest.pelvis.quat);
      setQuat(B.pelvis, tmpQ);
      _a.copy(pelvisOffset).applyQuaternion(qy).add(p.hip);
      root.localToWorld(_a);
      B.pelvis.parent.worldToLocal(_a);
      B.pelvis.position.copy(_a);
      B.pelvis.updateWorldMatrix(false, true);

      // Wirbelsäule: in drei Schritten zum Hals neigen und zur Schulterrichtung verdrehen.
      // Die Drehung liegt vor allem im Brustkorb; gleichmäßig verteilt schnürt sie die Taille ein.
      const twistRaw = Math.atan2(p.fS.x, p.fS.z) - Math.atan2(p.fH.x, p.fH.z);
      const twist = Math.atan2(Math.sin(twistRaw), Math.cos(twistRaw));
      const spine = [B.spine_01, B.spine_02, B.spine_03];
      for (let i = 0; i < 3; i++) {
        tmpQ.setFromAxisAngle(Y, twist * TWIST_SHARE[i]);
        quatOf(spine[i], _q2);
        setQuat(spine[i], tmpQ.multiply(_q2));
        posOf(spine[i], _c);
        _a.subVectors(p.neck, _c);
        aim(spine[i], B.neck_01, _a, 1 / (3 - i));
      }

      // Arme
      for (const [up, low, hand, target, pl, side, grip] of [[B.upperarm_l, B.lowerarm_l, B.hand_l, p.handL, p.elbowPoleL, 'l', p.gripL], [B.upperarm_r, B.lowerarm_r, B.hand_r, p.handR, p.elbowPoleR, 'r', p.gripR]]) {
        posOf(up, S);
        // Ziel ist das Handgelenk, ein Stück vor der Handfläche
        W.subVectors(target, S).normalize().multiplyScalar(-0.07).add(target);
        pole.copy(pl);
        ik2(S, W, fig.dim.upper, fig.dim.fore, pole, E, A);
        aim(up, low, _a.subVectors(E, S));
        posOf(low, E);
        aim(low, hand, _a.subVectors(A, E));

        // Griff: Hand um den Unterarm rollen, bis die Knöchellinie an der Stange liegt, und Finger schließen
        const hold = grip ? Math.min(Math.max((side === 'l' ? p.gripAmountL : p.gripAmountR) ?? p.gripAmount ?? 1, 0), 1) : 0;
        curl(side, 0.32 + 0.85 * hold);
        if (hold > 0.01) {
          posOf(low, E); posOf(hand, W);
          _b.subVectors(W, E).normalize();                       // Unterarmachse
          quatOf(hand, _q2);
          _c.copy(hands[side].across).applyQuaternion(_q2);     // Knöchellinie jetzt
          _c.addScaledVector(_b, -_c.dot(_b));
          _d.copy(grip).addScaledVector(_b, -grip.dot(_b));      // Stange, quer zum Unterarm gesehen
          if (_c.lengthSq() > 1e-4 && _d.lengthSq() > 0.04) {
            _c.normalize(); _d.normalize();
            if (_c.dot(_d) < 0) _d.negate();                     // eine Stange hat keine Richtung
            let roll = Math.atan2(_e.crossVectors(_c, _d).dot(_b), _c.dot(_d));
            roll = Math.max(-1.2, Math.min(1.2, roll)) * hold;
            setQuat(hand, _q1.setFromAxisAngle(_b, roll).multiply(_q2));
          }
        }
      }

      // Beine: Füße bleiben flach auf dem Brett
      for (const [th, ca, fo, target, pl, footDir, restFoot] of [[B.thigh_l, B.calf_l, B.foot_l, p.ankL, p.kneePoleL, p.footL, rest.foot_l], [B.thigh_r, B.calf_r, B.foot_r, p.ankR, p.kneePoleR, p.footR, rest.foot_r]]) {
        posOf(th, S);
        pole.copy(pl);
        ik2(S, target, fig.dim.thigh, fig.dim.shin, pole, K, A);
        aim(th, ca, _a.subVectors(K, S));
        posOf(ca, K);
        aim(ca, fo, _a.subVectors(A, K));
        yawQ(footDir, qy);
        setQuat(fo, tmpQ.copy(qy).multiply(restFoot.quat));
      }

      // Hals und Kopf: Blick in die gewünschte Richtung, der Hals vermittelt
      yawQ(p.look, qy);
      quatOf(B.neck_01, _q2);
      tmpQ.copy(qy).multiply(rest.neck_01.quat);
      setQuat(B.neck_01, _q2.slerp(tmpQ, 0.5));
      setQuat(B.head, tmpQ.copy(qy).multiply(rest.head.quat));
    };

    // Mitte des Schädels im System des Bretts (für die Kappe)
    fig.headCenter = (out, drop = 0.1) => {
      posOf(B.head, out);
      quatOf(B.head, _q2).multiply(_q1.copy(rest.head.quat).invert());
      _a.copy(headUp).multiplyScalar(1 - drop / headUp.y).applyQuaternion(_q2);
      return out.add(_a);
    };

    fig.ready = true;
    if (onReady) onReady(fig);
  }, undefined, (err) => console.error('Figur konnte nicht geladen werden: ' + (err && err.message || err)));

  return fig;
}
