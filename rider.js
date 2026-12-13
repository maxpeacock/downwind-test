// Fahrer, Brett, Foil, Paddel und Parawing aus einfachen Grundkörpern.
// Lokales System: vorwärts = -z, rechts = +x, oben = +y. Ursprung = Brettunterseite am Mast.

import * as THREE from 'three';
import { FOIL } from './foiler.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();
const PADDLE_LEN = 2.1;

function limb(material, radius, taper = 0.85) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * taper, 1, 10), material);
  m.userData.setEnds = (a, b) => {
    tmpDir.subVectors(b, a);
    const len = tmpDir.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, tmpDir.normalize());
    m.scale.set(1, len, 1);
  };
  return m;
}

function ball(material, radius) {
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 10), material);
}

export function createRider() {
  const group = new THREE.Group();

  const matBoard = new THREE.MeshStandardMaterial({ color: 0xf3f1ea, roughness: 0.45 });
  const matDeck = new THREE.MeshStandardMaterial({ color: 0x1d6f78, roughness: 0.9 });
  const matCarbon = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.35, metalness: 0.3 });
  const matSuit = new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.8 });
  const matVest = new THREE.MeshStandardMaterial({ color: 0xe8632a, roughness: 0.7 });
  const matSkin = new THREE.MeshStandardMaterial({ color: 0xd9a682, roughness: 0.7 });
  const matHelmet = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.4 });
  const matWing = new THREE.MeshStandardMaterial({ color: 0xe8442e, roughness: 0.7, side: THREE.DoubleSide });
  const matBlade = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5 });

  // Brett: flachgedrückte Kapsel, 2,1 m lang
  const board = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.62, 6, 16), matBoard);
  board.rotation.x = Math.PI / 2;
  board.scale.set(1, 1, 0.19);
  board.position.set(0, 0.046, -0.15);
  group.add(board);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.012, 1.0), matDeck);
  deck.position.set(0, 0.093, 0.1);
  group.add(deck);

  // Foil
  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.016, FOIL.mast, 0.12), matCarbon);
  mast.position.set(0, -FOIL.mast / 2, 0.3);
  const fuse = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.74), matCarbon);
  fuse.position.set(0, -FOIL.mast, 0.2);
  const wingFront = new THREE.Mesh(new THREE.BoxGeometry(1, 0.014, 1), matCarbon);
  wingFront.position.set(0, -FOIL.mast, -0.14);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.01, 0.07), matCarbon);
  stab.position.set(0, -FOIL.mast + 0.01, 0.55);
  group.add(mast, fuse, wingFront, stab);

  // Fahrer (Stand quer zur Fahrtrichtung, Brust nach +x)
  const body = new THREE.Group();
  group.add(body);
  const legF = [limb(matSuit, 0.07), limb(matSuit, 0.06)];
  const legB = [limb(matSuit, 0.07), limb(matSuit, 0.06)];
  const torso = limb(matVest, 0.15);
  const armF = [limb(matSuit, 0.045), limb(matSuit, 0.04)];
  const armB = [limb(matSuit, 0.045), limb(matSuit, 0.04)];
  const head = ball(matHelmet, 0.115);
  const face = ball(matSkin, 0.085);
  const hips = ball(matSuit, 0.15);
  const handF = ball(matSkin, 0.045), handB = ball(matSkin, 0.045);
  body.add(...legF, ...legB, torso, ...armF, ...armB, head, face, hips, handF, handB);

  // Paddel: Schaft und Blatt
  const shaft = limb(matCarbon, 0.016, 1);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.44, 0.012), matBlade);
  const paddle = new THREE.Group();
  paddle.add(shaft, blade);
  body.add(paddle);

  // Parawing: steht frei in der Szene und wird je Bild zum Zug hin ausgerichtet.
  // Bogen in der lokalen x-y-Ebene, Scheitel bei +y (vom Fahrer weg), Tiefe entlang z.
  const wing = new THREE.Group();
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 1.1, 24, 1, true, Math.PI - 1.2, 2.4), matWing);
  canopy.rotation.x = Math.PI / 2;
  canopy.scale.set(1, 1, 0.6);
  wing.add(canopy);
  const lineGeo = new THREE.BufferGeometry();
  const linePos = new Float32Array(4 * 2 * 3);
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x222222 }));
  lines.frustumCulled = false;
  wing.add(lines);
  wing.visible = false;
  const canopyAnchors = [new THREE.Vector3(-1.38, 0.33, 0), new THREE.Vector3(-0.6, 0.8, 0), new THREE.Vector3(0.6, 0.8, 0), new THREE.Vector3(1.38, 0.33, 0)];

  const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const J = {
    footF: v(0, 0.1, -0.28), footB: v(0, 0.1, 0.42),
    kneeF: v(), kneeB: v(), hipF: v(), hipB: v(), hip: v(), neck: v(), shF: v(), shB: v(),
    elF: v(), elB: v(), haF: v(), haB: v(), head: v(),
  };
  const grip = v(), tip = v(), gripI = v(), tipI = v(), pd = v(), a1 = v(), a2 = v();

  let crouchS = 0.25, wingS = 0, strokeS = 0;

  // o: { dt, crouch, lean, tool: 'paddle' | 'wing' | 'none', paddlePhase (-1 = ruht), waterY (lokal),
  //      wingOn, wingDir (lokaler Einheitsvektor zum Flügel) }
  function pose(o) {
    const dt = o.dt;
    crouchS += (o.crouch - crouchS) * Math.min(1, dt * 10);
    wingS += ((o.tool === 'wing' && o.wingOn ? 1 : 0) - wingS) * Math.min(1, dt * 4);
    const stroking = o.tool === 'paddle' && o.paddlePhase >= 0;
    strokeS += ((stroking ? 1 : 0) - strokeS) * Math.min(1, dt * 9);
    const c = crouchS;
    const hipY = 0.93 - 0.26 * c;
    const fwd = 0.06 + 0.12 * c; // Oberkörper beugt sich nach vorn (zur Brustseite +x)
    J.hip.set(0.02 - 0.05 * c, hipY, 0.07);
    J.hipF.set(J.hip.x, hipY, -0.05); J.hipB.set(J.hip.x, hipY, 0.19);
    J.kneeF.set(0.13 + 0.12 * c, 0.1 + (hipY - 0.1) * 0.52, -0.22);
    J.kneeB.set(0.13 + 0.12 * c, 0.1 + (hipY - 0.1) * 0.5, 0.36);
    J.neck.set(fwd + o.lean * 0.14, hipY + 0.52, 0.03);
    J.shF.set(J.neck.x, J.neck.y - 0.03, -0.17); J.shB.set(J.neck.x, J.neck.y - 0.03, 0.23);
    J.head.set(J.neck.x + 0.03, J.neck.y + 0.14, -0.02);

    // Hände in Grundhaltung: Arme zum Ausbalancieren
    J.haF.set(J.shF.x + 0.16, J.shF.y - 0.30, J.shF.z - 0.42);
    J.haB.set(J.shB.x + 0.16, J.shB.y - 0.30, J.shB.z + 0.42);

    paddle.visible = o.tool === 'paddle';
    if (paddle.visible) {
      // Ruhehaltung: Paddel flach vor dem Körper, Blatt nach vorn
      gripI.set(0.24, hipY + 0.36, 0.34);
      tipI.set(0.5, hipY - 0.1, -1.55);
      // Schlag auf der Brustseite: Blatt taucht vorn ein und zieht nach hinten, dann hebt es aus
      const p = Math.max(o.paddlePhase, 0);
      const wy = o.waterY;
      if (p < 0.55) {
        const u = p / 0.55;
        tip.set(0.62, wy - 0.2, -1.05 + 1.5 * u);
        grip.set(0.32, hipY + 0.62, -0.38 + 0.42 * u);
      } else {
        const u = (p - 0.55) / 0.45;
        tip.set(0.72, wy + 0.05 + 0.5 * Math.sin(Math.PI * u), 0.45 - 1.5 * u);
        grip.set(0.32, hipY + 0.62 - 0.1 * Math.sin(Math.PI * u), 0.04 - 0.42 * u);
      }
      grip.lerpVectors(gripI, grip, strokeS);
      tip.lerpVectors(tipI, tip, strokeS);
      pd.subVectors(tip, grip).normalize();
      tip.copy(grip).addScaledVector(pd, PADDLE_LEN);
      shaft.userData.setEnds(grip, tip);
      blade.position.copy(grip).addScaledVector(pd, PADDLE_LEN - 0.22);
      blade.quaternion.setFromUnitVectors(UP, pd);
      J.haF.copy(grip);                           // obere Hand am Knauf
      J.haB.copy(grip).addScaledVector(pd, 0.72); // untere Hand am Schaft
    }
    if (wingS > 0.02 && o.wingDir) {
      // Beide Hände zum Flügel hin
      a1.copy(J.neck).addScaledVector(o.wingDir, 0.55); a1.z -= 0.13; a1.y -= 0.05;
      a2.copy(J.neck).addScaledVector(o.wingDir, 0.55); a2.z += 0.13; a2.y -= 0.05;
      J.haF.lerp(a1, wingS); J.haB.lerp(a2, wingS);
    }
    // Ellbogen: Mitte zwischen Schulter und Hand, etwas nach unten außen
    J.elF.addVectors(J.shF, J.haF).multiplyScalar(0.5); J.elF.y -= 0.07; J.elF.x += 0.04;
    J.elB.addVectors(J.shB, J.haB).multiplyScalar(0.5); J.elB.y -= 0.07; J.elB.x += 0.04;

    legF[0].userData.setEnds(J.hipF, J.kneeF); legF[1].userData.setEnds(J.kneeF, J.footF);
    legB[0].userData.setEnds(J.hipB, J.kneeB); legB[1].userData.setEnds(J.kneeB, J.footB);
    torso.userData.setEnds(J.hip, J.neck);
    armF[0].userData.setEnds(J.shF, J.elF); armF[1].userData.setEnds(J.elF, J.haF);
    armB[0].userData.setEnds(J.shB, J.elB); armB[1].userData.setEnds(J.elB, J.haB);
    hips.position.copy(J.hip);
    head.position.copy(J.head);
    face.position.set(J.head.x + 0.02, J.head.y - 0.03, J.head.z - 0.06);
    handF.position.copy(J.haF); handB.position.copy(J.haB);
  }

  // Frontflügel in der Größe des gewählten Foils zeigen
  function showFoil() {
    const span = Math.sqrt(FOIL.AR * FOIL.area);
    wingFront.scale.set(span, 1, FOIL.area / span);
  }
  showFoil();

  // Parawing ausrichten. dir: Einheitsvektor von den Händen zum Flügel, span: Richtung der Spannweite
  // (beide in Szenenkoordinaten). Vorher muss group.updateMatrixWorld() gelaufen sein.
  const bx = v(), by = v(), bz = v(), basis = new THREE.Matrix4(), hF = v(), hB = v(), mid = v();
  function updateWing(dir, span) {
    wing.visible = wingS > 0.03;
    if (!wing.visible) return;
    hF.copy(J.haF).applyMatrix4(group.matrixWorld);
    hB.copy(J.haB).applyMatrix4(group.matrixWorld);
    mid.addVectors(hF, hB).multiplyScalar(0.5);
    by.copy(dir).normalize();
    bx.copy(span).addScaledVector(by, -span.dot(by)).normalize();
    bz.crossVectors(bx, by);
    basis.makeBasis(bx, by, bz);
    wing.quaternion.setFromRotationMatrix(basis);
    wing.position.copy(mid).addScaledVector(by, 1.7 * wingS);
    wing.scale.setScalar(Math.max(wingS, 0.05));
    wing.updateMatrixWorld(true);
    const hands = [hF, hF, hB, hB];
    for (let i = 0; i < 4; i++) {
      a1.copy(hands[i]); wing.worldToLocal(a1);
      linePos.set([a1.x, a1.y, a1.z], i * 6);
      linePos.set([canopyAnchors[i].x, canopyAnchors[i].y, canopyAnchors[i].z], i * 6 + 3);
    }
    lineGeo.attributes.position.needsUpdate = true;
  }

  pose({ dt: 1, crouch: 0.25, lean: 0, tool: 'none', paddlePhase: -1, waterY: -0.5 });

  // Punkte für den Schatten auf dem Wasser (lokal), mit Radius
  const shadowPoints = [
    { p: v(0, 0.05, -0.65), r: 0.38 }, { p: v(0, 0.05, 0.35), r: 0.38 },
    { p: v(0.05, 0.75, 0.07), r: 0.36 }, { p: v(0.08, 1.4, 0.02), r: 0.34 },
  ];

  return { group, wing, pose, updateWing, showFoil, shadowPoints };
}
