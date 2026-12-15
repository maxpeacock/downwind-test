// Fahrphysik: Massepunkt mit Tragflügel unter Wasser.
// Der Flügel bewegt sich relativ zum Wasser, das sich selbst bewegt (Orbitalbewegung der Wellen).
// Auftrieb steht senkrecht auf der Anströmung. Steigt das Wasser (Wellenvorderseite), kippt der
// Auftrieb nach vorn und schiebt. Daraus entsteht der Antrieb, ohne dass er eigens eingebaut ist.

import { G } from './waves.js';

// Widerstandswerte abgeglichen an Renndaten (race.downwind.app, Dez. 2026): Auf dem Maliko Run
// fahren die Schnellsten mit 565-890 cm² im Schnitt 36,5 km/h. Das verlangt bei 20 kn eine Gleitzahl
// von etwa 9 bis 13; die erste Fassung dieser Werte kam dort nur auf knapp 8.
// Drei Frontflügel zur Auswahl. Fläche und Streckung bestimmen, ab welchem Tempo das Foil trägt
// und wie viel Widerstand es bei hohem Tempo hat.
// bankMax / bankRate / bankGain: größte Schräglage, Rollgeschwindigkeit und Ansprechen. Kurze Spannweite
// rollt schneller und dreht enger, hat aber mehr Widerstand durch den Auftrieb (kleine Streckung).
export const FOILS = {
  gross: { name: 'Groß', size: '1400 cm²', hint: 'trägt früh, gutmütig, bei Tempo zäh', area: 0.14, AR: 9, wingCd: 0.0085, CLmax: 1.2, bankMax: 0.45, bankRate: 1.3, bankGain: 3.5 },
  mittel: { name: 'Mittel', size: '1050 cm²', hint: 'ausgewogen', area: 0.105, AR: 11, wingCd: 0.0075, CLmax: 1.15, bankMax: 0.52, bankRate: 1.7, bankGain: 4.5 },
  wendig: { name: 'Wendig', size: '950 cm²', hint: 'kurze Spannweite, dreht eng und schnell', area: 0.095, AR: 7.5, wingCd: 0.008, CLmax: 1.2, bankMax: 0.8, bankRate: 3.2, bankGain: 8 },
  klein: { name: 'Klein', size: '800 cm²', hint: 'schnell und leichtgängig, braucht Tempo', area: 0.08, AR: 13, wingCd: 0.0065, CLmax: 1.1, bankMax: 0.5, bankRate: 1.5, bankGain: 4 },
};

export const FOIL = {
  mass: 85,          // Fahrer + Material (kg)
  area: 0.105,       // Fläche des Frontflügels (m^2)
  AR: 11,            // Streckung
  e: 0.8,            // Oswald-Faktor
  wingCd: 0.0075,    // Profilwiderstand des Flügels, bezogen auf area
  fixedDragArea: 0.00045, // Rumpf und Heckflügel als Widerstandsfläche (m^2)
  mastChord: 0.12,   // Masttiefe (m)
  mastCd: 0.010,     // Widerstandsbeiwert des eingetauchten Mastes
  CLmax: 1.15,       // Auftriebsbeiwert am Strömungsabriss
  mast: 0.85,        // Mastlänge (m)
  rideHeight: 0.55,  // Abstand Brett zu Wasser ohne Eingabe (m)
  rideLow: 0.14,     // tiefste Fahrt (Taste vor)
  tipCover: 0.16,    // so viel Wasser hält der Fahrer in der Kurve über der oberen Flügelspitze (m)
  turnLow: 0.1,      // tiefer als so nimmt der Fahrer das Brett in der Kurve nicht (m über dem Wasser)
  tipCoverMin: 0.02, // mit weniger Wasser über der Spitze kippt er nicht weiter in die Kurve (m)
  turnDive: 3.2,     // so viel schneller sinkt das Brett beim Einlenken (m/s zusätzlich)
  turnLead: 0,       // wie weit das Absenken der angesteuerten Schräglage vorauseilt (0 = gar nicht, 1 = ganz). Vorauseilen ließ das Brett bei schnellen Lenkwechseln tief pendeln: der Fahrer wurde langsam und fiel öfter vom Foil.
  rideHigh: 0.72,    // höchste Fahrt (Taste zurück), der Flügel ist dann knapp unter der Oberfläche
  rhoW: 1025,
  rhoA: 1.2,
  airCdA: 0.5,       // Luftwiderstandsfläche des Fahrers (m^2)
  wingArea: 3.5,     // Parawing (m^2)
  pumpPower: 320,    // Dauerleistung beim Pumpen (W)
  pumpBurst: 400,    // zusätzliche Leistung im Antritt (W), nach Gefühl gewählt
  pumpThrustMax: 115, // größter Schub aus dem Pumpen (N), begrenzt die Wirkung bei wenig Fahrt
  pumpWater: 0.3,     // Anteil davon, der mit dem Brett im Wasser ankommt (beim Anpaddeln)
  burstSeconds: 4,   // so lange reicht der Antritt
  burstRecover: 10,  // Erholung des Antritts (s)
  // Ausdauer nach dem Modell aus der Sportwissenschaft: Eine Dauerleistung lässt sich beliebig lange
  // halten. Alles darüber zehrt an einer Reserve, die sich unterhalb der Dauerleistung wieder füllt.
  // Ist die Reserve leer, bleibt nur noch die Dauerleistung.
  criticalPower: 160, // Dauerleistung (W)
  reserveMax: 11000,  // Reserve oberhalb der Dauerleistung (J)
  cruisePower: 70,    // Grundaufwand, um auf dem Foil das Gleichgewicht zu halten (W)
  restPower: 30,      // Grundaufwand im Wasser (W)
  bankMax: 0.52,     // größte Schräglage (rad), je Foil
  bankRate: 1.7,     // Rollgeschwindigkeit (rad/s), je Foil
  bankGain: 4.5,     // Ansprechen auf die Lenkung (1/s), je Foil
  // Paddel (SUP)
  paddlePower: 380,  // Leistung beim Paddeln (W)
  paddleForceMax: 95,  // mittlerer Schub bei wenig Fahrt (N)
  paddleBladeSpeed: 9.5, // bei diesem Tempo greift das Blatt nicht mehr (m/s)
  paddleCadence: 1.5,  // Schläge je Sekunde
  paddleDuty: 0.55,    // Anteil des Schlags, in dem das Blatt zieht
  // Parawing
  wingCL: 0.8, wingCDfly: 0.36, wingCDchute: 1.0, // fliegend (Auftrieb quer zum Wind) und als Bremsschirm vor dem Wind
  wingHold: 250,     // mehr Zug hält der Fahrer nicht, darüber wird der Flügel geöffnet (N)
  wingLift: 0.3,     // Anteil des Zugs, der nach oben wirkt
  stallSpeed: 3.7,   // wird in setFoil berechnet
  takeoffSpeed: 4.4, // m/s relativ zum Wasser
  dropSpeed: 3.5,    // darunter bleibt das Brett nach dem Aufsetzen liegen
  waterDrag: 13,     // N je (m/s)^2 im Verdrängermodus
  key: 'mittel',
};

// Größen des Parawings (m^2). Größere Flügel für wenig Wind, kleinere für viel.
export const WING_SIZES = [2.8, 3.5, 4.2, 5.0];
export function setWingSize(area) { FOIL.wingArea = area; }

export function setFoil(key) {
  const f = FOILS[key];
  if (!f) return;
  FOIL.key = key;
  FOIL.area = f.area; FOIL.AR = f.AR; FOIL.wingCd = f.wingCd; FOIL.CLmax = f.CLmax;
  FOIL.bankMax = f.bankMax; FOIL.bankRate = f.bankRate; FOIL.bankGain = f.bankGain;
  FOIL.stallSpeed = Math.sqrt((FOIL.mass * G) / (0.5 * FOIL.rhoW * FOIL.area * FOIL.CLmax));
  FOIL.takeoffSpeed = 1.2 * FOIL.stallSpeed;
  FOIL.dropSpeed = 0.95 * FOIL.stallSpeed;
}
setFoil('mittel');

// Widerstand ohne Auftrieb als Fläche (m^2): Flügelprofil, Rumpf, eingetauchter Mast
function parasiteArea(depth) {
  return FOIL.wingCd * FOIL.area + FOIL.fixedDragArea + FOIL.mastChord * FOIL.mastCd * Math.max(depth, 0);
}

export function createState(heading = 0, speed = 7) {
  return {
    t: 0,
    x: 0, y: FOIL.rideHeight, z: 0,
    vx: Math.sin(heading) * speed, vy: 0, vz: -Math.cos(heading) * speed,
    heading, bank: 0,
    mode: 'foil',     // 'foil' = fliegt, 'water' = Brett liegt im Wasser
    speedW: 0,        // Geschwindigkeit im Wassermodus
    stamina: 1, reserve: FOIL.reserveMax, powerNow: 0, exhausted: false,
    burst: 1, pumpPhase: 0, pumping: false, pumpPowerNow: 0, wing: false,
    rideTarget: FOIL.rideHeight,
    trim: 0,          // Schräglage, mit der das Foil den Seitenzug des Parawings hält
    paddleT: -1, paddlePhase: -1, strokes: 0, starts: 0,
    wingFx: 0, wingFz: 0, wingFly: 0, wingLoad: 0,
    // Messwerte für Anzeige und Auswertung
    speed: speed, vario: 0, clear: FOIL.rideHeight, depth: FOIL.mast - FOIL.rideHeight,
    cl: 0, pitch: 0, touching: false, breached: false,
    touchdowns: 0, drops: 0, path: 0,
  };
}

export function cloneState(s) { return Object.assign({}, s); }

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const qa = {}, qb = {}, uw = {};

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wf = { x: 0, z: 0, up: 0, fly: 0, load: 0 };

// Kraft des Parawings. (wax, waz): scheinbarer Wind, (hx, hz): Fahrtrichtung.
// Vor dem Wind wirkt er als Bremsschirm. Kommt der scheinbare Wind seitlich oder von vorn, fliegt er:
// Auftrieb quer zum Wind, zur Seite der Fahrtrichtung, dazu Widerstand in Windrichtung.
// Näher als etwa 40 Grad am scheinbaren Wind killt er.
function wingForce(wax, waz, hx, hz, out) {
  const P = FOIL;
  const wa = Math.hypot(wax, waz);
  if (wa < 0.5) { out.x = out.z = out.up = out.fly = out.load = 0; return out; }
  const wx = wax / wa, wz = waz / wa;
  const alpha = Math.acos(clamp(wx * hx + wz * hz, -1, 1)); // 0 = Wind genau von hinten
  let px = -wz, pz = wx;
  if (px * hx + pz * hz < 0) { px = -px; pz = -pz; }
  const fly = smooth(0.17, 0.87, alpha);
  const luff = smooth(2.3, 2.65, alpha);
  const CL = P.wingCL * fly * (1 - luff);
  const CD = (P.wingCDchute + (P.wingCDfly - P.wingCDchute) * fly) * (1 - luff) + 0.15 * luff;
  const q = 0.5 * P.rhoA * P.wingArea * wa * wa;
  let Fx = q * (CD * wx + CL * px), Fz = q * (CD * wz + CL * pz);
  let F = Math.hypot(Fx, Fz);
  if (F > P.wingHold) { Fx *= P.wingHold / F; Fz *= P.wingHold / F; F = P.wingHold; }
  out.x = Fx; out.z = Fz; out.up = P.wingLift * F; out.fly = fly * (1 - luff); out.load = F;
  return out;
}

const PUMP_CATCH = 0.04, PUMP_PUSH = 0.52; // Schlagphase, in der die Beine tief sind, und Dauer des Streckens

export function step(s, inp, dt, waves, env) {
  const P = FOIL, m = P.mass, t = s.t;

  // Paddeln: einzelne Schläge; ein begonnener Schlag wird zu Ende geführt.
  const cycle = 1 / P.paddleCadence;
  const wantPaddle = !!inp.paddle;
  if (s.paddleT < 0 && wantPaddle) { s.paddleT = 0; s.strokes++; }
  let paddleThrust = 0;
  const paddling = s.paddleT >= 0;

  // Pumpen: die ersten Sekunden sind kräftig (Antritt), danach bleibt die normale Pumpleistung.
  // Beim Anpaddeln aus dem Wasser gehören die Beine zum Schlag: Wer paddelt, pumpt im selben Takt mit.
  const legs = paddling && s.mode === 'water';
  const pumping = !!inp.pump || legs;
  let pumpPower = 0, pumpPulse = 1;
  if (pumping) {
    pumpPower = P.pumpPower + P.pumpBurst * s.burst;
    s.burst = Math.max(0, s.burst - dt / P.burstSeconds);
    if (paddling) {
      // Takt vom Schlag: beim Eintauchen tief in den Knien, bis zum Herausziehen gestreckt.
      // Der Schub der Beine kommt als Stoß in dieser Streckphase, im Mittel so viel wie beim gleichmäßigen Pumpen.
      const ph = s.paddleT / cycle;
      s.pumpPhase = Math.PI / 2 + 2 * Math.PI * (ph - PUMP_CATCH);
      const w = (ph - PUMP_CATCH) / PUMP_PUSH;
      pumpPulse = w > 0 && w < 1 ? (2 * Math.sin(Math.PI * w) ** 2) / PUMP_PUSH : 0;
    } else s.pumpPhase += dt * Math.PI * 2 * (1.4 + 0.5 * s.burst);
  } else {
    s.burst = Math.min(1, s.burst + dt / P.burstRecover);
  }

  // Ausdauer: gewünschte Leistung gegen Dauerleistung und Reserve abgleichen
  const basePower = s.mode === 'foil' ? P.cruisePower : P.restPower;
  const wanted = pumpPower + (paddling ? P.paddlePower : 0);
  let share = 1; // Anteil der gewünschten Leistung, den der Fahrer noch aufbringt
  if (s.reserve <= 0 && basePower + wanted > P.criticalPower) share = Math.max(0, P.criticalPower - basePower) / wanted;
  const powerNow = basePower + wanted * share;
  if (powerNow > P.criticalPower) s.reserve = Math.max(0, s.reserve - (powerNow - P.criticalPower) * dt);
  else s.reserve = Math.min(P.reserveMax, s.reserve + ((P.criticalPower - powerNow) * (P.reserveMax - s.reserve) / P.reserveMax) * dt);
  s.stamina = s.reserve / P.reserveMax;
  s.powerNow = powerNow;
  s.exhausted = share < 1;
  pumpPower *= share;

  if (paddling) {
    const ph = s.paddleT / cycle;
    if (ph < P.paddleDuty) {
      const mean = Math.min(P.paddlePower / Math.max(s.speed, 1.5), P.paddleForceMax)
        * Math.max(0, 1 - (s.speed / P.paddleBladeSpeed) ** 2);
      const sn = Math.sin((Math.PI * ph) / P.paddleDuty);
      paddleThrust = (share * mean * sn * sn * 2) / P.paddleDuty; // Mittel über den ganzen Schlag = mean
    }
    s.paddleT += dt;
    if (s.paddleT >= cycle) { if (wantPaddle) { s.paddleT = 0; s.strokes++; } else s.paddleT = -1; }
  }
  s.paddlePhase = s.paddleT < 0 ? -1 : s.paddleT / cycle;

  s.pumping = pumping;
  s.pumpPowerNow = pumpPower;
  s.wing = !!inp.wing;

  // Fahrtrichtung
  const vh = Math.hypot(s.vx, s.vz);
  const moving = s.mode === 'foil' && vh > 0.2;
  const hx = moving ? s.vx / vh : Math.sin(s.heading);
  const hz = moving ? s.vz / vh : -Math.cos(s.heading);

  // Luftkräfte: Fahrtwind am Fahrer, dazu der Parawing
  const wax = env.windX - s.vx, waz = env.windZ - s.vz;
  const wa = Math.hypot(wax, waz);
  const airK = 0.5 * P.rhoA * P.airCdA * wa;
  let airX = airK * wax, airZ = airK * waz, airUp = 0, wingLat = 0;
  if (s.wing) {
    wingForce(wax, waz, hx, hz, wf);
    airX += wf.x; airZ += wf.z; airUp = wf.up;
    wingLat = wf.x * -hz + wf.z * hx; // Anteil nach rechts
    s.wingFx = wf.x; s.wingFz = wf.z; s.wingFly = wf.fly; s.wingLoad = wf.load;
  } else { s.wingFx = s.wingFz = s.wingFly = s.wingLoad = 0; }

  waves.locate(s.x, s.z, t, qa);

  if (s.mode === 'water') {
    stepWater(s, inp, dt, waves, airX, airZ, pumpPower, paddleThrust, pumpPulse);
    s.t += dt;
    return s;
  }

  // --- Flug auf dem Foil ---------------------------------------------------
  const clear = s.y - qa.h;            // Brettunterseite über Wasser
  // Flügel unter Wasser. Der Mast steht fest auf dem Brett und kippt in der Kurve mit: Der Flügel hängt dann
  // nur noch um Mastlänge mal Kosinus der Schräglage unter dem Brett (bei 46 Grad sind das 26 cm weniger).
  const depth = P.mast * Math.cos(s.bank + s.trim) - clear;
  waves.velocity(qa.x0, qa.z0, t, Math.max(depth, 0), uw);

  const rx = s.vx - uw.x, ry = s.vy - uw.y, rz = s.vz - uw.z;
  const V = Math.max(Math.hypot(rx, ry, rz), 0.3);
  const tx = rx / V, ty = ry / V, tz = rz / V;

  // n0: senkrecht zur Anströmung, möglichst nach oben. b: zur rechten Seite.
  let nx = -tx * ty, ny = 1 - ty * ty, nz = -tz * ty;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;

  // Schräglage folgt der Steuerung. Dazu kommt die Lage, mit der das Foil den Seitenzug des
  // Parawings hält: der Fahrer lehnt sich gegen den Flügel, das Foil liefert die Gegenkraft.
  const bankCmd = clamp(inp.steer, -1, 1) * P.bankMax;
  // Der Fahrer legt sich nur so weit in die Kurve, wie die obere Flügelspitze bei der jetzigen Höhe des Bretts
  // noch unter Wasser bleibt (tipCoverMin). Er geht also erst in die Knie und kippt dann: Das Brett sinkt,
  // und mit ihm wächst die mögliche Schräglage. Spitze unter Wasser heißt
  //   Mast * cos(Lage) - halbe Spannweite * sin(Lage) >= Höhe des Bretts + Überdeckung.
  const halfSpan = 0.5 * Math.sqrt(P.AR * P.area), reach = Math.hypot(P.mast, halfSpan);
  const leanMax = Math.acos(clamp((s.y - qa.hs + P.tipCoverMin) / reach, -1, 1)) - Math.atan2(halfSpan, P.mast);
  // Begrenzt ist die ganze Schräglage, also Lenkanteil plus Trimm gegen den Zug des Parawings. Zieht der
  // Flügel den Fahrer nach links, bleibt nach rechts entsprechend mehr Spielraum und nach links weniger.
  // (Vorher wurde der Trimm auf beiden Seiten abgezogen: Mit offenem Parawing kam die Kurve vom Flügel weg
  // nicht über rund 10 Grad hinaus.) Ein kleiner Rest an Lenkung bleibt in jede Richtung immer.
  const bankHi = Math.max(leanMax - s.trim, 0.12), bankLo = Math.min(-leanMax - s.trim, -0.12);
  s.bank += clamp((clamp(bankCmd, bankLo, bankHi) - s.bank) * P.bankGain * dt, -P.bankRate * dt, P.bankRate * dt);
  const trimT = Math.atan2(-wingLat, Math.max(m * G - airUp, 0.3 * m * G));
  s.trim += (trimT - s.trim) * Math.min(1, dt * 5);
  const lean = s.bank + s.trim;
  const cb = Math.cos(lean), sb = Math.sin(lean);
  const lx = cb * nx + sb * bx, ly = cb * ny + sb * by, lz = cb * nz + sb * bz;

  // Höhenregelung: der Fahrer hält den Abstand zur (geglätteten) Wasseroberfläche
  const tau = 0.12;
  waves.locate(s.x + s.vx * tau, s.z + s.vz * tau, t + tau, qb, 2);
  const dhs = (qb.hs - qa.hs) / tau;
  const pumpOff = pumping ? 0.07 * Math.sin(s.pumpPhase) : 0;
  // Eingabe vor = tiefer fliegen (Höhe wird zu Tempo), zurück = höher (Tempo wird zu Höhe).
  // Ohne Eingabe kehrt der Fahrer zur mittleren Höhe zurück.
  const pin = clamp(inp.pitch || 0, -1, 1);
  let hCmd = P.rideHeight + (pin >= 0 ? (P.rideLow - P.rideHeight) * pin : (P.rideHeight - P.rideHigh) * pin);
  // In der Kurve kommt die obere Flügelspitze der Oberfläche von zwei Seiten näher: Der gekippte Mast hebt den
  // ganzen Flügel (Mastlänge mal Kosinus der Schräglage statt Mastlänge), und die Spitze steigt um die halbe
  // Spannweite mal Sinus. Der Fahrer nimmt das Brett deshalb so tief, dass über der Spitze noch Wasser
  // steht (tipCover); mit dem wendigen Foil bei voller Schräglage ist das kurz vor dem Aufsetzen. Nur wenn
  // eine Welle darunter wegläuft, schaut die Spitze kurz heraus.
  // Maßgeblich ist die jetzige Schräglage plus ein Stück der angesteuerten (turnLead): Der Fahrer geht etwas
  // voraus in die Knie, senkt das Brett aber nicht schon beim ersten Lenkimpuls ganz ab.
  const leanH = lean + P.turnLead * (bankCmd + s.trim - lean);
  hCmd = Math.max(Math.min(hCmd, P.mast * Math.cos(leanH) - halfSpan * Math.abs(Math.sin(leanH)) - P.tipCover), P.turnLow);
  // Lenkt der Fahrer stärker ein, als er gerade liegt, geht er zügig in die Knie: Das Brett sinkt schneller
  // und folgt der Vorgabe straffer, damit das Einlenken nicht auf das Absenken warten muss.
  const dive = clamp((Math.abs(bankCmd) - Math.abs(s.bank)) / 0.2, 0, 1) * clamp((s.rideTarget - hCmd) / 0.05, 0, 1);
  s.rideTarget += clamp(hCmd - s.rideTarget, -(1.4 + P.turnDive * dive) * dt, 1.1 * dt);
  const yT = qa.hs + s.rideTarget + pumpOff;
  const stiff = 1 + 1.6 * dive * clamp((s.y - yT) / 0.1, 0, 1);
  const aCmd = clamp(36 * stiff * (yT - s.y) + 10.8 * Math.sqrt(stiff) * (dhs - s.vy), -1.2 * G, 2.5 * G);

  const qS = 0.5 * P.rhoW * V * V * P.area;
  const sub = clamp(depth / 0.08, 0, 1);
  const vent = sub * sub * (3 - 2 * sub); // Flügel nahe der Oberfläche verliert Auftrieb
  const Lmax = qS * P.CLmax * vent;
  const L = clamp((m * (G + aCmd) - airUp) / Math.max(ly, 0.35), 0, Lmax);
  const CL = L / qS;
  const D = 0.5 * P.rhoW * V * V * parasiteArea(depth) + (qS * CL * CL) / (Math.PI * P.AR * P.e);

  let Fx = L * lx - D * tx + airX;
  let Fy = L * ly - D * ty - m * G + airUp;
  let Fz = L * lz - D * tz + airZ;

  const T = paddleThrust + (pumping ? Math.min(pumpPower / Math.max(vh, 3), P.pumpThrustMax) : 0);
  Fx += T * hx; Fz += T * hz;

  // Brett berührt das Wasser: es trägt und bremst
  const wasTouching = s.touching;
  s.touching = clear < 0;
  if (s.touching) {
    const pen = -clear;
    // Das gleitende Brett trägt einen Teil des Gewichts; sein Widerstand hängt an dieser Last.
    const Fn = Math.max(m * (600 * pen - 34 * (s.vy - dhs)), 0);
    Fy += Fn;
    const k = 0.2 * Fn + Math.min(pen / 0.02, 1) * 2.5 * vh * vh;
    Fx -= k * hx; Fz -= k * hz;
    if (!wasTouching) s.touchdowns++;
  }
  s.breached = depth < -0.02;

  // Leistung der Wasserkräfte, als Steig-/Sinkrate ausgedrückt (wie ein Variometer)
  s.vario = (L * (lx * s.vx + ly * s.vy + lz * s.vz) - D * (tx * s.vx + ty * s.vy + tz * s.vz)) / (m * G);

  s.vx += (Fx / m) * dt; s.vy += (Fy / m) * dt; s.vz += (Fz / m) * dt;
  s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
  s.path += vh * dt;

  const vh2 = Math.hypot(s.vx, s.vz);
  if (vh2 > 0.5) s.heading = Math.atan2(s.vx, -s.vz);
  s.speed = vh2;
  s.clear = clear; s.depth = depth; s.cl = CL;
  s.pitch = Math.atan2(s.vy, Math.max(vh2, 1));

  if (s.touching && vh2 < P.dropSpeed) {
    s.mode = 'water';
    s.speedW = vh2;
    s.drops++;
    s.touching = false;
  }
  s.t += dt;
  return s;
}

// Brett liegt im Wasser: es treibt mit der Oberfläche. Paddel, Parawing, Pumpen und die Wellenneigung
// können es wieder auf Abhebegeschwindigkeit bringen.
function stepWater(s, inp, dt, waves, airX, airZ, pumpPower, paddleThrust, pumpPulse = 1) {
  const P = FOIL, m = P.mass, t = s.t;
  s.heading += clamp(inp.steer, -1, 1) * 0.9 * dt;
  const hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
  waves.locate(s.x + hx, s.z + hz, t, qb, 2);
  const slope = qb.hs - qa.hs; // über 1 m
  waves.velocity(qa.x0, qa.z0, t, 0.1, uw);
  const u = s.speedW;
  const urel = u - (uw.x * hx + uw.z * hz);

  let F = (-m * G * slope) / Math.sqrt(1 + slope * slope);
  // Mit zunehmender Fahrt hebt das Foil das Brett an, es taucht weniger ein.
  const lifted = Math.min(1, (urel / P.takeoffSpeed) ** 2);
  F -= P.waterDrag * (1 - 0.5 * lifted) * urel * Math.abs(urel);
  F += airX * hx + airZ * hz;
  F += paddleThrust;
  if (pumpPower > 0) F += P.pumpWater * pumpPulse * Math.min(pumpPower / Math.max(u, 2), P.pumpThrustMax);

  s.speedW = u + (F / m) * dt;
  s.x += hx * s.speedW * dt; s.z += hz * s.speedW * dt;
  s.vx = hx * s.speedW; s.vz = hz * s.speedW;
  s.vy = (qa.h - s.y) / Math.max(dt, 1e-4) * 0.2;
  s.y += (qa.h - s.y) * Math.min(1, dt * 12);
  s.bank *= Math.max(0, 1 - dt * 5);
  s.trim *= Math.max(0, 1 - dt * 5);
  s.pitch *= Math.max(0, 1 - dt * 5);
  s.path += Math.abs(s.speedW) * dt;
  s.speed = Math.abs(s.speedW);
  s.clear = s.y - qa.h; s.depth = P.mast * Math.cos(s.bank + s.trim) - s.clear;
  s.vario = 0; s.cl = 0; s.touching = true; s.breached = false;

  // Abheben: Wenn der Fahrer sich im Schlag streckt und leicht macht, kommt die Nase hoch und das Foil
  // löst sich etwas früher vom Wasser.
  const light = Math.min((pumpPower > 0 ? pumpPulse : 0) * PUMP_PUSH / 2, 1);
  if (urel > P.takeoffSpeed * (1 - 0.06 * light)) {
    s.mode = 'foil';
    s.y = qa.h + 0.06;
    s.vy = 0.9;
    s.rideTarget = P.rideHeight;
    s.touching = false;
    s.starts++;
  }
}

// Sinkrate in ruhigem Wasser bei gegebener Geschwindigkeit (für Anzeige und Tests).
export function sinkRate(v, depth = FOIL.mast - FOIL.rideHeight) {
  const P = FOIL;
  const qS = 0.5 * P.rhoW * v * v * P.area;
  const CL = (P.mass * G) / qS;
  if (CL > P.CLmax) return Infinity;
  const D = 0.5 * P.rhoW * v * v * parasiteArea(depth) + (qS * CL * CL) / (Math.PI * P.AR * P.e);
  return (D * v) / (P.mass * G);
}
