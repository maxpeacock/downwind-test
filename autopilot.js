// Einfacher Autopilot: probiert einige Lenkbefehle in einer Vorausrechnung aus und nimmt den besten.
// Dient zum Abstimmen der Physik und als Vorführmodus.

import { G } from './waves.js';
import { step, cloneState } from './foiler.js';

const CANDIDATES = [-1, -0.5, 0, 0.5, 1];
const HORIZON = 3.0;   // s Vorausschau
const HOLD = 1.1;      // s, so lange wird der Lenkbefehl gehalten
const DT = 1 / 30;

export function createAutopilot() {
  return { steer: 0, pump: false, nextDecision: 0 };
}

export function autopilotInput(ap, s, waves, env) {
  if (s.mode === 'water') {
    // Nach Lee drehen; je nach Disziplin anpaddeln oder den Parawing ziehen lassen, zuletzt pumpen
    const dh = Math.atan2(Math.sin((env.aim || 0) - s.heading), Math.cos((env.aim || 0) - s.heading));
    const steer = Math.max(-1, Math.min(1, dh * 1.5));
    const sup = env.discipline !== 'parawing';
    return { steer, pump: s.stamina > 0.25 && s.speedW > 2.5, wing: !sup, paddle: sup && s.stamina > 0.1 };
  }
  if (s.t >= ap.nextDecision) {
    ap.nextDecision = s.t + 0.2;
    let best = -Infinity, bestC = 0;
    for (const c of CANDIDATES) {
      const sim = cloneState(s);
      const inp = { steer: c, pump: false, wing: false };
      let minV = Infinity, vsum = 0, n = 0;
      for (let tt = 0; tt < HORIZON; tt += DT) {
        inp.steer = tt < HOLD ? c : 0;
        step(sim, inp, DT, waves, env);
        if (sim.mode === 'water') break;
        if (sim.speed < minV) minV = sim.speed;
        vsum += sim.speed; n++;
      }
      let score;
      // Flaches Riff und Brandung meiden: dort endet die Fahrt
      const shallow = env.depthAt ? env.depthAt(sim.x, sim.z) < 4.5 : false;
      if (sim.mode === 'water') score = -100 + n * DT;
      else {
        const aim = env.aim || 0;                     // Wunschkurs: nach Lee oder zum Ziel des Spots
        const progress = (sim.x - s.x) * Math.sin(aim) - (sim.z - s.z) * Math.cos(aim);
        const ekin = (sim.speed * sim.speed) / (2 * G); // Geschwindigkeit als Höhe
        const off = Math.abs(Math.atan2(Math.sin(sim.heading - aim), Math.cos(sim.heading - aim)));
        score = ekin + 0.08 * progress + 0.3 * minV - (off > 1.1 ? (off - 1.1) * 4 : 0)
          - 0.05 * Math.abs(c - ap.steer) - (shallow ? 40 : 0);
      }
      if (score > best) { best = score; bestC = c; }
    }
    ap.steer = bestC;
    // Pumpen mit Hysterese
    if (ap.pump) { if (s.speed > 5.6 || s.stamina < 0.05) ap.pump = false; }
    else if (s.speed < 4.8 && s.stamina > 0.2) ap.pump = true;
  }
  return { steer: ap.steer, pump: ap.pump, wing: false };
}
