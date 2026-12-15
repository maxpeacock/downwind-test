// Fahrer, Brett, Foil, Paddel und Parawing.
// Alle Formen sind berechnet (models.js). Der Fahrer besteht aus geformten Körperteilen, die über
// Gelenkpunkte gesetzt werden; Knie und Ellbogen ergeben sich aus den festen Gliedlängen.
// Lokales System: vorwärts = -z, rechts = +x, oben = +y. Ursprung = Brettunterseite am Mast.

import * as THREE from 'three';
import { FOIL } from './foiler.js';
import { buildWing, buildMast, buildFuselage, buildBoard, buildCanopy, buildSegment, buildTorso, buildPaddle } from './models.js';
import { createFigure } from './figur.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();
const PADDLE_LEN = 2.1;
const MAST_Z = 0.3; // Mast sitzt etwas hinter dem Ursprung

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

const BOARDS = {
  // Langes, schmales Downwind-Brett in der Größe um 116 Liter: 8'0" x 18,75" x 6,1"
  sup: { kind: 'downwind', length: 2.44, width: 0.476, thick: 0.155, tailZ: 0.85, rocker: 0.075, kick: 0.015, recess: 0.006, padFrom: 0.37, padTo: 0.86, padArrow: 0.05 },
  // Kurzes, dünnes Brett für den Parawing in der Größe um 78 Liter: 5'11" x 20,75" x 4,3"
  parawing: { kind: 'midlength', length: 1.803, width: 0.527, thick: 0.109, tailZ: 0.74, rocker: 0.05, kick: 0.03, recess: 0.014, padFrom: 0.3, padTo: 0.93, padArrow: 0.07 },
};

export function createRider() {
  const group = new THREE.Group();

  const matBoard = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.0 });
  const matCarbon = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.26, metalness: 0.4 });
  // Leichtes Eigenleuchten ahmt nach, dass Licht durch das dünne Tuch scheint
  const matCanopy = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: 0x30302c });
  const matBlade = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.15 });

  // Brett
  const board = new THREE.Mesh(buildBoard(BOARDS.sup), matBoard);
  group.add(board);
  function setBoard(kind) {
    board.geometry.dispose();
    const def = BOARDS[kind] || BOARDS.sup;
    board.geometry = buildBoard(def);
    DECK = def.thick - def.recess;
  }

  // Foil: Mast, Rumpf, Frontflügel, Heckflügel
  const mast = new THREE.Mesh(buildMast(FOIL.mast), matCarbon);
  mast.position.set(0, 0, MAST_Z);
  const fuse = new THREE.Mesh(buildFuselage(0.72, 0.016), matCarbon);
  fuse.position.set(0, -FOIL.mast, MAST_Z - 0.06);
  const wingFront = new THREE.Mesh(new THREE.BufferGeometry(), matCarbon);
  wingFront.position.set(0, -FOIL.mast, MAST_Z - 0.36);
  const stab = new THREE.Mesh(buildWing({ span: 0.36, area: 0.0165, thickness: 0.09, camber: -0.01, sweep: 0.05, anhedral: -0.012, stations: 16 }), matCarbon);
  stab.position.set(0, -FOIL.mast + 0.006, MAST_Z + 0.27);
  group.add(mast, fuse, wingFront, stab);

  // Frontflügel in Spannweite und Fläche des gewählten Foils
  function showFoil() {
    wingFront.geometry.dispose();
    wingFront.geometry = buildWing({ span: Math.sqrt(FOIL.AR * FOIL.area), area: FOIL.area, anhedral: 0.028 });
  }
  showFoil();

  // Fahrer: langes Oberteil, kurze Hose, Kappe. Farben als Anteile von Rot, Grün, Blau.
  const SKIN = [0.80, 0.56, 0.41], TOP = [0.07, 0.43, 0.47], SHORTS = [0.09, 0.12, 0.19];
  const col = (c) => new THREE.Color(c[0], c[1], c[2]);
  const matBody = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  const matSkinPlain = new THREE.MeshStandardMaterial({ color: col(SKIN), roughness: 0.75 });
  const matTop = new THREE.MeshStandardMaterial({ color: col(TOP), roughness: 0.8 });
  const matCap = new THREE.MeshStandardMaterial({ color: 0x1c2430, roughness: 0.7 });
  const body = new THREE.Group();
  group.add(body);

  // Körperteil zwischen zwei Gelenkpunkten: sitzt am ersten Punkt und reicht bis zum zweiten
  function part(geometry) {
    const m = new THREE.Mesh(geometry, matBody);
    m.userData.setEnds = (a, b) => {
      tmpDir.subVectors(b, a);
      const len = tmpDir.length();
      m.position.copy(a);
      m.quaternion.setFromUnitVectors(UP, tmpDir.normalize());
      m.scale.set(1, len, 1);
    };
    return m;
  }
  const thigh = () => part(buildSegment({ r0: 0.088, r1: 0.058, bulge: 0.012, at: 0.3, split: 0.62, colA: SHORTS, colB: SKIN }));
  const shin = () => part(buildSegment({ r0: 0.056, r1: 0.037, bulge: 0.017, at: 0.28, colA: SKIN }));
  const upperArm = () => part(buildSegment({ r0: 0.052, r1: 0.04, bulge: 0.008, colA: TOP }));
  const foreArm = () => part(buildSegment({ r0: 0.042, r1: 0.03, bulge: 0.006, at: 0.25, colA: TOP }));
  const legF = [thigh(), shin()], legB = [thigh(), shin()];
  const armF = [upperArm(), foreArm()], armB = [upperArm(), foreArm()];
  const torso = new THREE.Mesh(buildTorso({ colTop: TOP, colShorts: SHORTS }), matBody);
  const neckPart = part(buildSegment({ r0: 0.05, r1: 0.045, colA: SKIN }));
  const kneeF = ball(matSkinPlain, 0.057), kneeB = ball(matSkinPlain, 0.057);
  const elbowF = ball(matTop, 0.04), elbowB = ball(matTop, 0.04);
  const shoulderF = ball(matTop, 0.056), shoulderB = ball(matTop, 0.056);
  const handF = ball(matSkinPlain, 1), handB = ball(matSkinPlain, 1);
  handF.scale.set(0.034, 0.048, 0.024); handB.scale.copy(handF.scale);
  const footF = ball(matSkinPlain, 1), footB = ball(matSkinPlain, 1);
  footF.scale.set(0.046, 0.034, 0.12); footB.scale.copy(footF.scale);
  // Kopf mit Kappe; vorn ist +z des Kopfes
  const head = new THREE.Group();
  const skull = ball(matSkinPlain, 0.098);
  skull.scale.set(0.93, 1.13, 1.0);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.104, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), matCap);
  cap.position.y = 0.012;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.012, 0.1), matCap);
  visor.position.set(0, 0.022, 0.125);
  visor.rotation.x = 0.12;
  head.add(skull, cap, visor);
  body.add(...legF, ...legB, ...armF, ...armB, torso, neckPart, kneeF, kneeB, elbowF, elbowB, shoulderF, shoulderB, handF, handB, footF, footB, head);

  // Paddel: Schaft und Blatt
  const paddle = new THREE.Mesh(buildPaddle({ length: PADDLE_LEN }), matBlade);
  paddle.frustumCulled = false;
  body.add(paddle);

  // Parawing: steht frei in der Szene und wird je Bild ausgerichtet (siehe updateWing).
  const wing = new THREE.Group();
  const canopy = new THREE.Mesh(new THREE.BufferGeometry(), matCanopy);
  canopy.frustumCulled = false;
  wing.add(canopy);
  const lineGeo = new THREE.BufferGeometry();
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x2a2d33, transparent: true, opacity: 0.85 }));
  lines.frustumCulled = false;
  wing.add(lines);
  const bar = limb(matCarbon, 0.014, 1);
  bar.frustumCulled = false;
  wing.add(bar);
  wing.visible = false;
  let anchors = [], linePos = new Float32Array(0);
  function setWingSize(area) {
    const c = buildCanopy({ area });
    canopy.geometry.dispose();
    canopy.geometry = c.geometry;
    anchors = c.anchors;
    linePos = new Float32Array((anchors.length + 4) * 6);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  }
  setWingSize(FOIL.wingArea);

  const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  // Körpermaße: zuerst die der einfachen Figur; sobald das Modell geladen ist, dessen Maße
  const D = { thigh: 0.45, shin: 0.45, upper: 0.29, fore: 0.27, torso: 0.5, hipHalf: 0.1, shoulderHalf: 0.19, ankle: 0.08 };
  let DECK = BOARDS.sup.thick - BOARDS.sup.recess; // Höhe der Standfläche über der Brettunterseite, je nach Brett
  const simpleParts = [...legF, ...legB, ...armF, ...armB, torso, neckPart, kneeF, kneeB, elbowF, elbowB, shoulderF, shoulderB, handF, handB, footF, footB, skull];
  const figure = createFigure(new URL('./fahrer.glb', import.meta.url).href, body, (f) => {
    Object.assign(D, f.dim);
    for (const m of simpleParts) m.visible = false;
  });
  const gripAxisF = v(), gripAxisB = v(); let gripAmount = 0;
  const poleKF = v(), poleKB = v(), poleEF = v(), poleEB = v(), dirFootF = v(), dirFootB = v(), look = v(), palmF = v(), palmB = v();
  const J = {
    ankF: v(-0.07, 0.21, -0.2), ankB: v(0.07, 0.21, 0.26),
    kneeF: v(), kneeB: v(), hipF: v(), hipB: v(), hip: v(), neck: v(), shF: v(), shB: v(),
    elF: v(), elB: v(), haF: v(), haB: v(), head: v(),
  };
  const grip = v(), tip = v(), gripI = v(), tipI = v(), gripS = v(), tipS = v(), pd = v(), a1 = v(), a2 = v();
  const fH = v(), lH = v(), fS = v(), lS = v(), pole = v(), tgt = v(), reach = v(), q1 = v(), q2 = v();
  const bX = v(), bY = v(), bZ = v(), frame = new THREE.Matrix4();

  // Zwei Glieder fester Länge von root zum Ziel; das Gelenk dazwischen knickt in Richtung pole.
  // end erhält den tatsächlich erreichten Punkt (falls das Ziel zu weit weg ist).
  function ik2(root, target, l1, l2, poleDir, joint, end) {
    q1.subVectors(target, root);
    const dist = Math.max(q1.length(), 1e-4);
    q1.multiplyScalar(1 / dist);
    const r = Math.min(Math.max(dist, Math.abs(l1 - l2) + 0.002), (l1 + l2) * 0.998);
    end.copy(root).addScaledVector(q1, r);
    const cosA = (l1 * l1 + r * r - l2 * l2) / (2 * l1 * r);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    q2.copy(poleDir).addScaledVector(q1, -poleDir.dot(q1));
    if (q2.lengthSq() < 1e-6) q2.set(1, 0, 0);
    q2.normalize();
    joint.copy(root).addScaledVector(q1, l1 * cosA).addScaledVector(q2, l1 * sinA);
  }

  let crouchS = 0.25, wingS = 0, strokeS = 0, pumpS = 0, leanS = 0, tAnim = 0, twoS = 0, selS = 1, handPick = 1, carveK = 0;
  const a0 = v(), barMid = v();
  // Der Körper folgt dem Brett nicht starr: Federn lassen ihn bei Stößen, Beschleunigung und
  // Kurvenwechseln nachgeben und zurückschwingen.
  const sp = { y: 0, yv: 0, z: 0, zv: 0, x: 0, xv: 0 };
  let vyPrev = 0, speedPrev = 0, leanPrev = 0, accV = 0, accF = 0, leanRate = 0, primed = false;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  function springs(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    for (let i = 0; i < n; i++) {
      sp.yv += (-81 * sp.y - 9 * sp.yv - 0.8 * accV) * h; sp.y += sp.yv * h;      // Beine federn Stöße ab
      sp.zv += (-49 * sp.z - 8.5 * sp.zv + 0.55 * accF) * h; sp.z += sp.zv * h;    // Oberkörper bleibt beim Antritt zurück
      sp.xv += (-49 * sp.x - 8.5 * sp.xv - 0.9 * leanRate) * h; sp.x += sp.xv * h; // und hängt Kurvenwechseln nach
    }
    sp.y = clamp(sp.y, -0.16, 0.07); sp.z = clamp(sp.z, -0.09, 0.09); sp.x = clamp(sp.x, -0.06, 0.06);
  }
  // Ruhige, nie gleiche Bewegung aus drei Schwingungen, etwa zwischen -1 und 1
  const drift = (t, f1, f2, f3, ph) => (Math.sin(t * f1 + ph) + 0.6 * Math.sin(t * f2 + 1.7 * ph + 1.1) + 0.4 * Math.sin(t * f3 + 0.6 * ph + 2.3)) / 2;
  const pdI = v(), bladeW = v(), bladeN = v(), handleAxis = v(), nrm = v(), bladeBasis = new THREE.Matrix4();

  // o: { dt, crouch, lean, tool: 'paddle' | 'wing' | 'none', paddlePhase (-1 = ruht), waterY (lokal),
  //      wingOn, wingDir (lokal, zum Flügel), wingChord (lokal, Richtung der Stange),
  //      wingLoad (0..1, Zug am Flügel), pumping, pumpPhase, vy (Steigen des Bretts), speed, afloat (liegt im Wasser) }
  function pose(o) {
    const dt = o.dt;
    tAnim += dt;
    crouchS += (o.crouch - crouchS) * Math.min(1, dt * (o.pumping || o.paddlePhase >= 0 ? 22 : 10));
    wingS += ((o.tool === 'wing' && o.wingOn ? 1 : 0) - wingS) * Math.min(1, dt * 4);
    const stroking = o.tool === 'paddle' && o.paddlePhase >= 0;
    strokeS += ((stroking ? 1 : 0) - strokeS) * Math.min(1, dt * 9);
    pumpS += ((o.pumping ? 1 : 0) - pumpS) * Math.min(1, dt * 7);
    leanS += (clamp(o.lean, -1.2, 1.2) - leanS) * Math.min(1, dt * 8);

    // Beschleunigungen des Bretts aus den Änderungen von Bild zu Bild
    const vy = o.vy || 0, speed = o.speed || 0;
    if (primed && dt > 1e-4 && dt < 0.2) {
      const k = Math.min(1, dt * 14);
      accV += (clamp((vy - vyPrev) / dt, -14, 14) - accV) * k;
      accF += (clamp((speed - speedPrev) / dt, -6, 6) - accF) * k;
      leanRate += (clamp((leanS - leanPrev) / dt, -4, 4) - leanRate) * k;
      springs(dt);
    }
    vyPrev = vy; speedPrev = speed; leanPrev = leanS; primed = true;

    const c0 = clamp(crouchS - sp.y * 1.6, 0.05, 1);
    const ph = o.pumpPhase || 0;
    // Wie unruhig die Figur ausgleicht: im Wasser stehend am meisten, im Flug mit dem Tempo
    const act = o.afloat ? 1.5 : 0.7 + 0.5 * Math.min(speed / 7, 1);
    const t = tAnim;
    // Kurve zur Brustseite (Zehen) und zur Fersenseite sehen verschieden aus: zur Brustseite legt sich der
    // Körper gestreckt hinein, zur Fersenseite setzt er sich mit dem Gesäß nach außen und beugt sich vor.
    const carveIn = Math.max(leanS, 0), carveOut = Math.max(-leanS, 0);
    const c = clamp(c0 + 0.12 * carveIn + 0.3 * carveOut, 0.05, 1);

    // Becken und Schultern sind zur Brettspitze hin eingedreht (Surfstand, Blick nach vorn).
    // f = wohin die Brust zeigt, l = von der hinteren zur vorderen Körperseite.
    // In Kurven dreht der Oberkörper mit, beim Paddelschlag geht die untere Schulter erst vor, dann zurück.
    const pull = stroking ? (o.paddlePhase < 0.55 ? Math.cos(Math.PI * o.paddlePhase / 0.55) : -Math.cos(Math.PI * (o.paddlePhase - 0.55) / 0.45)) : 0;
    // Die Hüfte schiebt erst vor, wenn das Blatt aus dem Wasser ist (Vorholen), nicht schon im Zug;
    // bis zum nächsten Eintauchen ist sie wieder zurück.
    let hipOut = 0;
    if (stroking && o.paddlePhase >= 0.55) {
      const u = (o.paddlePhase - 0.55) / 0.45, up = Math.min(u / 0.3, 1), down = Math.min(Math.max((u - 0.55) / 0.45, 0), 1);
      hipOut = up * up * (3 - 2 * up) * (1 - down * down * (3 - 2 * down));
    }
    const thH = 0.78 + 0.2 * strokeS - 0.08 * leanS + 0.03 * act * drift(t, 0.7, 1.3, 2.1, 0.3) + 0.15 * strokeS * pull;
    const thS = 1.02 + 0.32 * strokeS - 0.36 * leanS + 0.07 * act * drift(t, 0.6, 1.1, 1.9, 2.0) + 0.58 * strokeS * pull + 0.06 * pumpS * Math.sin(ph + 0.5);
    fH.set(Math.cos(thH), 0, -Math.sin(thH)); lH.set(-Math.sin(thH), 0, -Math.cos(thH));
    fS.set(Math.cos(thS), 0, -Math.sin(thS)); lS.set(-Math.sin(thS), 0, -Math.cos(thS));

    J.ankF.y = DECK + D.ankle; J.ankB.y = DECK + D.ankle;
    const legLen = D.thigh + D.shin;
    J.hip.set(
      0.015 + 0.05 * carveIn - 0.13 * carveOut + 0.012 * act * drift(t, 1.1, 1.9, 3.1, 0.0) + 0.4 * sp.x,
      0,
      0.02 + 0.016 * act * drift(t, 0.9, 1.7, 2.9, 4.0) + 0.07 * pumpS * Math.cos(ph) + 0.35 * sp.z - 0.02 * strokeS * Math.max(pull, 0) - 0.1 * strokeS * hipOut);
    // Hüfthöhe aus der Kniebeugung: im Gleiten stehen Fahrer fast aufrecht (Knie um 25°), in Kurven,
    // beim Pumpen und beim Paddelschlag gehen sie tief. Das gestrecktere Bein gibt die Höhe vor.
    const flex = (16 + 78 * c) * Math.PI / 180;
    const ratio = Math.sin((Math.PI - flex) / 2);
    const hF2 = (J.hip.x - lH.x * -D.hipHalf - J.ankF.x) ** 2 + (J.hip.z - lH.z * -D.hipHalf - J.ankF.z) ** 2;
    const hB2 = (J.hip.x - lH.x * D.hipHalf - J.ankB.x) ** 2 + (J.hip.z - lH.z * D.hipHalf - J.ankB.z) ** 2;
    const reachLeg = (r, h2) => Math.sqrt(Math.max(0.04, (r * legLen) ** 2 - h2));
    const hipY = DECK + D.ankle + Math.min(reachLeg(ratio, (hF2 + hB2) / 2), reachLeg(0.985, Math.max(hF2, hB2)));
    J.hip.y = hipY;
    J.hipF.copy(J.hip).addScaledVector(lH, D.hipHalf);
    J.hipB.copy(J.hip).addScaledVector(lH, -D.hipHalf);
    // Paddelschlag, wie man ihn fährt: Das Blatt taucht weit vorn an der Brettspitze dicht neben der Kante
    // ein und zieht bis hinter die Füße. Die vordere Hand hält den Griff vor der Stirn, der hintere Arm
    // ist am Schaft weit nach vorn gestreckt, der Rumpf dreht mit. Die Höhe der oberen Hand folgt aus der
    // festen Paddellänge; der Oberkörper beugt sich so weit vor, dass die Stirn hinter den Griff kommt.
    // Im Flug sieht der Schlag aus wie mit dem Brett im Wasser. Die Hände gehen dem Wasser höchstens ein
    // Stück entgegen; fliegt das Brett hoch, streift das Blatt das Wasser nur in der Mitte des Zugs.
    const wy = Math.max(o.waterY, -0.28), pp = Math.max(o.paddlePhase, 0);
    if (o.tool === 'paddle') {
      // Vorgegeben sind der Weg der oberen Hand (vor der Stirn, beim Eintauchen tief und weit vorn, im Zug
      // höher) und der Weg des Blatts über Grund; wie tief das Blatt taucht, folgt aus der Paddellänge.
      const ease = (x) => x * x * (3 - 2 * x);
      let tx, tz;
      if (pp < 0.55) {
        const e = ease(pp / 0.55);
        gripS.set(0.1 + 0.07 * e, wy + 1.5 + 0.28 * e, -0.6 + 0.18 * e);
        tx = 0.24 + 0.12 * e; tz = -1.9 + 2.35 * e;          // vom Bug an der Kante entlang bis hinter die Füße
      } else {
        // Vorholen: Das Blatt schwenkt flach über dem Wasser in weitem Bogen nach außen und vorn.
        const u = (pp - 0.55) / 0.45, e = ease(u), arc = Math.sin(Math.PI * u);
        gripS.set(0.17 - 0.07 * e, wy + 1.78 - 0.28 * e + 0.2 * arc, -0.42 - 0.18 * e);
        tx = 0.36 + 1.15 * arc - 0.12 * e; tz = 0.45 - 2.35 * e;
      }
      // tiefer als kurz über der Hüfte kommt die Hand nicht: im Flug streift das Blatt dann nur das Wasser
      gripS.y = Math.max(gripS.y, hipY + 0.28);
      const hd = Math.hypot(tx - gripS.x, tz - gripS.z);
      tipS.set(tx, gripS.y - Math.sqrt(Math.max(PADDLE_LEN * PADDLE_LEN - hd * hd, 0.2)), tz);
    }
    // Oberkörper: in der Hocke nach vorn gebeugt, in Kurven zur Innenseite, beim Paddeln zum Griff hin
    J.neck.copy(J.hip).addScaledVector(fS, 0.04 + 0.24 * c * (1 - 0.7 * Math.min(carveOut, 1)) * (1 - 0.5 * Math.min(carveIn, 1)) + 0.02 * carveOut + 0.02 * carveIn + 0.09 * pumpS * Math.sin(ph + 0.9));
    J.neck.y += D.torso * (1 - 0.16 * c * (1 - 0.7 * Math.min(carveOut, 1))) + 0.005 * Math.sin(t * 1.7);
    J.neck.x += 0.04 * carveIn + sp.x + 0.016 * act * drift(t, 0.8, 1.5, 2.6, 5.0);
    J.neck.z += sp.z + 0.02 * act * drift(t, 0.7, 1.6, 2.4, 1.3);
    if (o.tool === 'paddle' && strokeS > 0.01) {
      // Stirn hinter den Griff: Hals ein Stück unter und hinter der oberen Hand, am Ende des Rumpfs.
      // Beim Eintauchen legt sich der Oberkörper weit nach vorn über das Paddel, im Zug richtet er sich auf.
      a1.set(gripS.x - 0.12, gripS.y - 0.2, gripS.z + 0.3 - 0.06 * hipOut).sub(J.hip);
      const len = a1.length() || 1;
      a1.y = Math.max(a1.y, 0.16 * len);
      a1.setLength(D.torso * 0.97).add(J.hip);
      J.neck.lerp(a1, strokeS);
    }
    J.shF.copy(J.neck).addScaledVector(lS, D.shoulderHalf); J.shF.y -= 0.035 - 0.02 * leanS;
    J.shB.copy(J.neck).addScaledVector(lS, -D.shoulderHalf); J.shB.y -= 0.035 + 0.02 * leanS;

    // Beine: Knie zeigen in Richtung der Füße
    dirFootF.set(Math.cos(1.0), 0, -Math.sin(1.0));
    dirFootB.set(Math.cos(0.45), 0, -Math.sin(0.45));
    poleKF.copy(dirFootF).addScaledVector(fH, 0.4); poleKF.y = 0.15;
    ik2(J.hipF, J.ankF, D.thigh, D.shin, poleKF, J.kneeF, reach);
    poleKB.copy(dirFootB).addScaledVector(fH, 0.4); poleKB.y = 0.15;
    ik2(J.hipB, J.ankB, D.thigh, D.shin, poleKB, J.kneeB, reach);

    // Hände in Grundhaltung (ohne Paddel oder Stange): Die Arme hängen gestreckt herab, nicht angewinkelt
    // (Vorgabe des Nutzers), und spreizen sich in Kurven etwas ab. Beim Pumpen arbeiten die Beine; die
    // Arme schwingen kaum mit und gehen nur ein wenig weiter nach außen.
    const swing = 0.04 * pumpS * Math.sin(ph + 1.3);
    const calm = 1 - 0.7 * pumpS;                       // wie stark die Hände dem Auf und Ab nachfedern
    // Ziel ist die Handfläche; das Handgelenk sitzt 7 cm davor, erst damit ist der Arm wirklich gestreckt
    const armLen = (D.upper + D.fore) * 0.985 + 0.07;
    const open = 0.12 + 0.07 * pumpS + 0.05 * (o.afloat ? 1 : 0) + 0.45 * Math.min(Math.abs(leanS), 1);
    a1.set(0, -1, 0).addScaledVector(lS, open + 0.04 * act * drift(t, 0.9, 1.6, 2.5, 3.1))
      .addScaledVector(fS, 0.1 + 1.2 * swing + 0.05 * act * drift(t, 1.0, 1.8, 2.7, 0.9)).normalize();
    J.haF.copy(J.shF).addScaledVector(a1, armLen);
    a1.set(0, -1, 0).addScaledVector(lS, -open - 0.04 * act * drift(t, 0.8, 1.5, 2.3, 4.4))
      .addScaledVector(fS, 0.08 - 1.2 * swing + 0.05 * act * drift(t, 1.1, 1.7, 2.8, 2.2)).normalize();
    J.haB.copy(J.shB).addScaledVector(a1, armLen);

    const GRIP_WIDE = 0.66;   // Abstand der Hände am Paddel in Ruhe (m)
    paddle.visible = o.tool === 'paddle';
    if (paddle.visible) {
      // Ruhehaltung wie auf echten Aufnahmen: Arme hängen locker, das Paddel liegt fast waagerecht auf
      // Hüfthöhe. Vordere Hand am Griff, hintere am Schaft, das Blatt zeigt nach hinten zur Brustseite.
      // In der Kurve zur Brustseite senkt sich das Blatt als Stütze zum Wasser, zur Fersenseite hebt es sich.
      gripI.copy(J.shF).addScaledVector(fS, 0.27 + 0.1 * pumpS);     // beim Pumpen weiter vom Körper weg
      gripI.y += -0.39 + 0.03 * pumpS + 0.6 * swing + 0.025 * act * drift(t, 0.9, 1.6, 2.5, 3.1) - 0.4 * calm * sp.y;
      gripI.z += 0.02 * act * drift(t, 0.8, 1.4, 2.2, 0.5);
      pdI.set(0.62 + 0.04 * act * drift(t, 0.5, 1.2, 2.0, 1.9), -0.04 + 0.5 * swing + 0.05 * act * drift(t, 0.6, 1.3, 2.1, 5.2), 0.86).normalize();
      // In der Kurve wird das Paddel zur Stütze: Das Blatt geht auf der Innenseite zum Wasser, der Arm am
      // Schaft streckt sich, die Griffhand kommt vor die Brust; das Blatt liegt hinten außen.
      // Zur Fersenseite bleibt das Paddel waagerecht über dem Wasser, auch in der harten Kurve (Vorgabe des
      // Nutzers: nicht aufstellen); das Brett kippt darunter weg.
      // Weil das Brett schräg liegt, ist das Wasser auf der Innenseite näher: yw(x) ist seine Höhe am Brett.
      const bankA = clamp(leanS * 0.6, -0.75, 0.75), sb = Math.sin(bankA), cb = Math.cos(bankA);
      // Richtung vom Griff aus, in der die Blattspitze bei fester Paddellänge gerade die Wasserlinie trifft
      // (dip = wie tief sie eintaucht); hx, hz ist die Richtung in der Brettebene.
      const aim = (g, hx, hz, dip, out) => {
        const hl = Math.hypot(hx, hz); hx /= hl; hz /= hl;
        const B = -sb * PADDLE_LEN * hx / cb, R = Math.hypot(PADDLE_LEN, B);
        const C = (Math.max(o.waterY, -0.95) + sb * g.x) / cb - dip - g.y;
        const el = clamp(Math.asin(clamp(C / R, -1, 1)) - Math.atan2(B, PADDLE_LEN), -1.25, -0.12);
        return out.set(Math.cos(el) * hx, Math.sin(el), Math.cos(el) * hz);
      };
      const kIn = clamp((carveIn - 0.15) / 0.6, 0, 1);
      const kLift = clamp(carveOut / 0.4, 0, 1);
      carveK = kIn * (1 - strokeS);
      gripI.addScaledVector(fS, 0.05 * kLift); gripI.y += 0.05 * kLift;
      pdI.y += Math.min(sb, 0) * pdI.x / cb; pdI.normalize();
      if (kIn > 0) {
        a1.copy(J.shF).addScaledVector(fS, 0.3); a1.y -= 0.14;                       // Griff vor der Brust
        aim(a1, 0.75, 0.66, 0.05, a2);                                               // Blatt hinten außen am Wasser
        gripI.lerp(a1, kIn); pdI.lerp(a2, kIn).normalize();
      }
      tipI.copy(gripI).addScaledVector(pdI, PADDLE_LEN);
      grip.lerpVectors(gripI, gripS, strokeS);
      tip.lerpVectors(tipI, tipS, strokeS);
      // Das Paddel bleibt in der Hand: Was der obere Arm nicht erreicht, holt den Griff heran
      a1.subVectors(grip, J.shF);
      const armMax = (D.upper + D.fore) * 0.98 + 0.06;
      if (a1.length() > armMax) grip.copy(J.shF).addScaledVector(a1.normalize(), armMax);
      pd.subVectors(tip, grip).normalize();
      tip.copy(grip).addScaledVector(pd, PADDLE_LEN);
      // Blatt: in Ruhe flach, im Schlag quer zur Zugrichtung. Der Quergriff oben steht wie das Blatt.
      nrm.set(0, 1 - strokeS, strokeS);
      bladeW.crossVectors(pd, nrm);
      if (bladeW.lengthSq() < 1e-4) bladeW.set(1, 0, 0);
      bladeW.normalize();
      bladeN.crossVectors(bladeW, pd);
      bladeBasis.makeBasis(bladeW, pd, bladeN);
      paddle.quaternion.setFromRotationMatrix(bladeBasis);
      paddle.position.copy(grip);
      handleAxis.copy(bladeW);
      J.haF.copy(grip).addScaledVector(pd, 0.02);                // vordere Hand oben am Griff
      // hintere Hand tiefer am Schaft; im Schlag gleitet sie dorthin, wo der gestreckte Arm hinreicht
      const along = Math.min(Math.max(a1.subVectors(J.shB, grip).dot(pd), 0.58), 0.9);
      J.haB.copy(grip).addScaledVector(pd, GRIP_WIDE + (along - GRIP_WIDE) * Math.max(strokeS, carveK));
    }
    let holdF = 0, holdB = 0;
    if (wingS > 0.02 && o.wingDir) {
      // Die Stange liegt vor Brust und Bauch, die Arme sind fast gestreckt und zeigen kaum nach oben
      // (so auf Aufnahmen von Parawingern). Bei wenig Zug hält nur die dem Flügel nähere Hand, die
      // andere gleicht frei aus; bei viel Zug greifen beide.
      const ch = o.wingChord, sgn = ch && ch.z < 0 ? -1 : 1;
      twoS += ((o.wingLoad > 0.55 ? 1 : o.wingLoad < 0.4 ? 0 : twoS > 0.5 ? 1 : 0) - twoS) * Math.min(1, dt * 3);
      const side = o.wingDir.dot(lS);
      if (side > 0.2) handPick = 1; else if (side < -0.2) handPick = 0;
      selS += (handPick - selS) * Math.min(1, dt * 3);
      const hl = Math.hypot(o.wingDir.x, o.wingDir.z) || 1;
      a0.set(J.neck.x + (o.wingDir.x / hl) * 0.43, J.neck.y - 0.33 + 0.12 * o.wingDir.y - 0.05 * c, J.neck.z + (o.wingDir.z / hl) * 0.43);
      a1.copy(a0); a2.copy(a0);
      const spread = 0.15 * twoS;
      if (ch) { a1.addScaledVector(ch, -spread * sgn); a2.addScaledVector(ch, spread * sgn); } else { a1.z -= spread; a2.z += spread; }
      holdF = wingS * (twoS + (1 - twoS) * selS);
      holdB = wingS * (twoS + (1 - twoS) * (1 - selS));
      J.haF.lerp(a1, holdF); J.haB.lerp(a2, holdB);
    }
    // Arme: Ellbogen knicken nach unten außen. Was die Hand nicht erreicht, bleibt knapp davor.
    palmF.copy(J.haF); palmB.copy(J.haB); // gewünschte Handpunkte, bevor die Armlänge sie begrenzt
    // Was die Hände halten: Paddel (vorn den Quergriff, hinten den Schaft) oder Stange des Parawings
    gripAmount = 0;
    if (paddle.visible) { gripAxisF.copy(handleAxis); gripAxisB.copy(pd); gripAmount = 1; }
    let gripF = gripAmount, gripB = gripAmount;
    if (wingS > 0.02 && o.wingDir) {
      if (o.wingChord) gripAxisF.copy(o.wingChord); else gripAxisF.set(0, 0, 1);
      gripAxisB.copy(gripAxisF);
      gripF = Math.max(gripF * (1 - wingS), holdF); gripB = Math.max(gripB * (1 - wingS), holdB);
      gripAmount = Math.max(gripF, gripB);
    }
    // Freie, hängende Arme knicken, wenn überhaupt, nach hinten ein, nicht seitlich nach außen
    const freeF = paddle.visible ? 0 : 1 - holdF, freeB = paddle.visible ? 0 : 1 - holdB;
    poleEF.set(0, -1, 0).addScaledVector(lS, 0.5).addScaledVector(fS, -0.3);
    poleEF.lerp(a2.copy(fS).multiplyScalar(-1).addScaledVector(lS, 0.2).setY(-0.2), freeF);
    if (paddle.visible) {
      poleEF.lerp(a2.copy(lS).multiplyScalar(0.9).addScaledVector(fS, 0.1).setY(0.15), carveK);
      poleEF.lerp(a2.set(-0.85, 0.35, -0.1), strokeS);
    }
    tgt.copy(J.haF); ik2(J.shF, tgt, D.upper, D.fore, poleEF, J.elF, J.haF);
    poleEB.set(0, -1, 0).addScaledVector(lS, -0.5).addScaledVector(fS, -0.3);
    poleEB.lerp(a2.copy(fS).multiplyScalar(-1).addScaledVector(lS, -0.2).setY(-0.2), freeB);
    if (paddle.visible) poleEB.lerp(a2.set(0.55, -0.8, 0.15), strokeS);
    tgt.copy(J.haB); ik2(J.shB, tgt, D.upper, D.fore, poleEB, J.elB, J.haB);
    // Wo die Stange des Parawings sitzt: bei den Händen, die sie halten
    const hw = Math.max(holdF + holdB, 1e-3);
    barMid.copy(J.haF).multiplyScalar(holdF / hw).addScaledVector(J.haB, holdB / hw);
    if (holdF + holdB < 0.02) barMid.addVectors(J.haF, J.haB).multiplyScalar(0.5);

    legF[0].userData.setEnds(J.hipF, J.kneeF); legF[1].userData.setEnds(J.kneeF, J.ankF);
    legB[0].userData.setEnds(J.hipB, J.kneeB); legB[1].userData.setEnds(J.kneeB, J.ankB);
    armF[0].userData.setEnds(J.shF, J.elF); armF[1].userData.setEnds(J.elF, J.haF);
    armB[0].userData.setEnds(J.shB, J.elB); armB[1].userData.setEnds(J.elB, J.haB);
    kneeF.position.copy(J.kneeF); kneeB.position.copy(J.kneeB);
    elbowF.position.copy(J.elF); elbowB.position.copy(J.elB);
    shoulderF.position.copy(J.shF); shoulderB.position.copy(J.shB);
    handF.position.copy(J.haF); handB.position.copy(J.haB);
    footF.position.set(J.ankF.x + 0.03, 0.165, J.ankF.z - 0.035); footF.rotation.y = -0.45;
    footB.position.set(J.ankB.x + 0.05, 0.165, J.ankB.z); footB.rotation.y = -1.25;

    // Rumpf: von der Hüfte zum Hals, Schulterlinie als Querachse
    bY.subVectors(J.neck, J.hip);
    const tl = bY.length();
    bY.multiplyScalar(1 / tl);
    bX.copy(lS).addScaledVector(lH, 0.4).addScaledVector(bY, -(lS.dot(bY) + 0.4 * lH.dot(bY))).normalize();
    bZ.crossVectors(bX, bY);
    frame.makeBasis(bX, bY, bZ);
    torso.quaternion.setFromRotationMatrix(frame);
    torso.position.copy(J.hip);
    torso.scale.set(1, tl, 1);

    // Hals und Kopf: Blick nach vorn in Fahrtrichtung, leicht zur Brustseite
    J.head.copy(J.neck).addScaledVector(bY, 0.17).addScaledVector(fS, 0.015);
    a1.copy(J.neck).addScaledVector(bY, -0.03);
    neckPart.userData.setEnds(a1, J.head);
    head.position.copy(J.head);
    head.rotation.set(0.08 * crouchS, Math.atan2(0.45, -1), 0); // vorn (+z des Kopfes) zeigt nach -z, etwas nach +x

    // Modell mit Skelett: dieselben Gelenkpunkte auf seine Knochen übertragen
    if (figure.ready) {
      look.set(0.4 + 0.5 * leanS + 0.22 * drift(tAnim, 0.35, 0.8, 1.4, 2.7), 0, -1).normalize();
      figure.apply({
        dt, air: o.air, hip: J.hip, neck: J.neck, fH, fS,
        ankL: J.ankF, ankR: J.ankB, footL: dirFootF, footR: dirFootB,
        handL: palmF, handR: palmB,
        gripL: gripF > 0.01 ? gripAxisF : null, gripR: gripB > 0.01 ? gripAxisB : null, gripAmountL: gripF, gripAmountR: gripB,
        kneePoleL: poleKF, kneePoleR: poleKB, elbowPoleL: poleEF, elbowPoleR: poleEB, look,
      });
      figure.headCenter(head.position, 0.105);
    }
  }

  // Parawing ausrichten. dir: von den Händen zum Flügel, wind: Richtung, in die der scheinbare Wind weht
  // (beide in Szenenkoordinaten). Die Flügeltiefe liegt im Wind, die Anströmkante zeigt ihm entgegen.
  // Vorher muss group.updateMatrixWorld() gelaufen sein.
  const bx = v(), by = v(), bz = v(), bzS = v(0, 0, -1), basis = new THREE.Matrix4();
  const hF = v(), hB = v(), mid = v(), bf = v(), bb = v(), node = v();
  const chordWorld = v(0, 0, -1);
  function updateWing(dir, wind, dt) {
    wing.visible = wingS > 0.03;
    if (!wing.visible) return;
    mid.copy(barMid).applyMatrix4(group.matrixWorld);
    by.copy(dir).normalize();
    bz.copy(wind).addScaledVector(by, -wind.dot(by));
    if (bz.lengthSq() > 0.04) {
      bz.normalize();
      bzS.lerp(bz, Math.min(1, dt * 5));
    }
    bz.copy(bzS).addScaledVector(by, -bzS.dot(by)).normalize();
    bx.crossVectors(by, bz);
    chordWorld.copy(bz);
    basis.makeBasis(bx, by, bz);
    wing.quaternion.setFromRotationMatrix(basis);
    wing.position.copy(mid).addScaledVector(by, 1.75 * wingS);
    wing.scale.setScalar(Math.max(wingS, 0.05));
    wing.updateMatrixWorld(true);

    // Stange: vorderes Ende zur Anströmkante. Vordere und mittlere Leinen laufen dorthin,
    // die hinteren zum anderen Ende, jeweils über einen Sammelpunkt je Seite.
    bf.copy(mid).addScaledVector(bz, -0.24); wing.worldToLocal(bf);
    bb.copy(mid).addScaledVector(bz, 0.24); wing.worldToLocal(bb);
    bar.userData.setEnds(bf, bb);
    const nodes = [v(), v(), v(), v()], counts = [0, 0, 0, 0];
    const which = (a) => (a.row === 2 ? 2 : 0) + (a.side > 0 ? 1 : 0);
    for (const a of anchors) { nodes[which(a)].add(a.p); counts[which(a)]++; }
    for (let k = 0; k < 4; k++) {
      const end = k >= 2 ? bb : bf;
      nodes[k].multiplyScalar(1 / Math.max(counts[k], 1)).lerp(end, 0.55);
    }
    let o = 0;
    const seg = (p, q) => { linePos[o++] = p.x; linePos[o++] = p.y; linePos[o++] = p.z; linePos[o++] = q.x; linePos[o++] = q.y; linePos[o++] = q.z; };
    for (const a of anchors) seg(a.p, nodes[which(a)]);
    for (let k = 0; k < 4; k++) { node.copy(k >= 2 ? bb : bf); seg(nodes[k], node); }
    lineGeo.attributes.position.needsUpdate = true;
  }

  pose({ dt: 1, crouch: 0.25, lean: 0, tool: 'none', paddlePhase: -1, waterY: -0.5 });

  // Punkte für den Schatten auf dem Wasser (lokal), mit Radius
  const shadowPoints = [
    { p: v(0, 0.05, -0.65), r: 0.38 }, { p: v(0, 0.05, 0.35), r: 0.38 },
    { p: v(0.05, 0.75, 0.07), r: 0.36 }, { p: v(0.08, 1.4, 0.02), r: 0.34 },
  ];

  return { group, wing, pose, updateWing, showFoil, setBoard, setWingSize, shadowPoints, chordWorld };
}
