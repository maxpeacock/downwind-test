import * as THREE from 'three';
import { WaveField, DEFAULT_CONDITIONS } from './waves.js';
import { FOIL, FOILS, setFoil, createState, step } from './foiler.js';
import { createAutopilot, autopilotInput } from './autopilot.js';
import { createOcean } from './ocean.js';
import { createRider } from './rider.js';
import { createSpray } from './spray.js';
import { createTouchControls } from './touch.js';

const KN = 0.5144;
const DT = 1 / 120;
const $ = (id) => document.getElementById(id);
const de = (v, digits = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// --- Szene -----------------------------------------------------------------
const canvas = $('view');
// Berührung: per Abfrage oder Zusatz ?touch=1 in der Adresse (zum Ausprobieren am Rechner)
const isTouch = window.matchMedia('(pointer: coarse)').matches || /[?&]touch=1/.test(location.search);
document.body.classList.toggle('touch', isTouch);
// Kantenglättung nur am Rechner: Handys haben dichte Bildschirme und brauchen die Rechenzeit anderswo
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
// Qualitätsstufen: Auflösung (Faktor auf die Bildschirmpunkte), Feinheit des Netzes, Textur der feinen Wellen.
// "Auto" passt die Auflösung laufend an, sodass die Bildrate hoch bleibt.
const QUALITY = {
  auto: { name: 'Auto', ratio: isTouch ? 1.25 : 1.5, segments: isTouch ? 320 : 512, detail: isTouch ? 256 : 512 },
  hoch: { name: 'Hoch', ratio: 1.5, segments: 512, detail: 512 },
  mittel: { name: 'Mittel', ratio: 1.1, segments: 384, detail: 256 },
  niedrig: { name: 'Niedrig', ratio: 0.8, segments: 256, detail: 256 },
};
let quality = 'auto';
const auto = { ratio: QUALITY.auto.ratio, max: QUALITY.auto.ratio, low: 0, high: 0, check: 0, fpsBefore: 0, prevRatio: 0, noGain: 0, capped: false, lastRaise: -99 };
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.5, 30000);

const waves = new WaveField();
const cond = { ...DEFAULT_CONDITIONS };
const view = { sunAz: 105, sunEl: 25 };
const env = { windX: 0, windZ: -waves.stats.windMs, discipline: 'sup' };

const ocean = createOcean(waves);
scene.add(ocean.sky, ocean.mesh);
const rider = createRider();
scene.add(rider.group, rider.wing);
const spray = createSpray();
scene.add(spray.points);
const sunLight = new THREE.DirectionalLight(0xfff0d8, 2.8);
const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x0b3a4a, 1.3);
scene.add(sunLight, hemi);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// --- Spielzustand ------------------------------------------------------------
let s = createState(0, 7);
const ap = createAutopilot();
const run = { startZ: 0, foilTime: 0, time: 0 };
const ui = { overlay: false, auto: false, cam: 0, wing: false };
const q = {};
const trail = []; // Kielwasser: letzte Positionen mit Zeit, Stärke und Breite
let trailTimer = 0;

const uq = {};
function restart() {
  const t = s.t, x = s.x;
  let z = s.z;
  // Startplatz: in den nächsten 80 m nach Lee die Stelle, an der das Wasser am stärksten steigt
  let best = -Infinity;
  for (let d = 0; d <= 80; d += 1) {
    waves.locate(x, s.z - d, t, q, 2);
    waves.velocity(q.x0, q.z0, t, 0.3, uq);
    if (uq.y > best) { best = uq.y; z = s.z - d; }
  }
  s = createState(0, 7.5);
  s.t = t; s.x = x; s.z = z;
  waves.locate(x, z, t, q);
  s.y = q.h + FOIL.rideHeight;
  run.startZ = z; run.foilTime = 0; run.time = 0;
  ui.wing = false;
  trail.length = 0; trailTimer = 0;
  spray.clear();
  ap.nextDecision = 0;
}

function applyConditions() {
  waves.configure(cond);
  env.windZ = -waves.stats.windMs;
  ocean.applyConditions();
  ocean.setSun(view.sunAz, view.sunEl);
  const st = waves.stats;
  $('seaStats').innerHTML =
    `Wellenhöhe <b>${de(st.hs)} m</b> · Periode <b>${de(st.tp)} s</b><br>` +
    `Wellenlänge <b>${de(st.lambdaP, 0)} m</b> · Wellentempo <b>${de(st.cp / KN, 0)} kn</b>`;
}

// --- Eingabe ----------------------------------------------------------------
const keys = new Set();
let steer = 0;

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if ((e.code === 'KeyP' || e.code === 'KeyE') && env.discipline === 'parawing') ui.wing = !ui.wing;
  if (e.code === 'KeyR') restart();
  if (e.code === 'KeyH') setToggle('overlay', !ui.overlay);
  if (e.code === 'KeyK') setToggle('auto', !ui.auto);
  if (e.code === 'KeyC') ui.cam = (ui.cam + 1) % CAMS.length;
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const touch = createTouchControls({
  canvas,
  onRestart: () => restart(),
  onToolTap: () => { if (env.discipline === 'parawing') ui.wing = !ui.wing; },
});

function readInput(dt) {
  let raw = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) raw -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) raw += 1;
  const ts = touch.state;
  if (raw === 0 && ts.steer !== null) raw = ts.steer;
  else if (raw === 0 && ts.tilt !== null) raw = ts.tilt;
  steer += (raw - steer) * Math.min(1, dt * 7);
  let pitch = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) pitch += 1;   // vor: tiefer, schneller
  if (keys.has('KeyS') || keys.has('ArrowDown')) pitch -= 1; // zurück: höher
  if (pitch === 0) pitch = ts.pitch;
  const tool = keys.has('KeyE') || keys.has('ShiftLeft') || keys.has('ShiftRight') || ts.tool;
  return {
    steer, pitch, pump: keys.has('Space') || ts.pump,
    wing: env.discipline === 'parawing' && ui.wing,
    paddle: env.discipline === 'sup' && tool,
  };
}

// --- Bedienfeld -------------------------------------------------------------
const SLIDERS = [
  { obj: cond, key: 'windKn', label: 'Wind', unit: ' kn', min: 8, max: 40, step: 1, digits: 0 },
  { obj: cond, key: 'fetchKm', label: 'Windstrecke (Fetch)', unit: ' km', min: 5, max: 300, step: 5, digits: 0 },
  { obj: cond, key: 'swellH', label: 'Grundswell Höhe', unit: ' m', min: 0, max: 3, step: 0.1, digits: 1 },
  { obj: cond, key: 'swellT', label: 'Grundswell Periode', unit: ' s', min: 6, max: 16, step: 0.5, digits: 1 },
  { obj: cond, key: 'swellDirDeg', label: 'Swell-Richtung zum Wind', unit: '°', min: -60, max: 60, step: 5, digits: 0 },
  { obj: cond, key: 'steep', label: 'Wellensteilheit', unit: ' ×', min: 0.7, max: 1.4, step: 0.05, digits: 2 },
  { obj: cond, key: 'chop', label: 'Kammschärfe', unit: '', min: 0, max: 1, step: 0.05, digits: 2 },
  { obj: view, key: 'sunEl', label: 'Sonnenhöhe', unit: '°', min: 4, max: 70, step: 1, digits: 0 },
  { obj: view, key: 'sunAz', label: 'Sonnenrichtung', unit: '°', min: -180, max: 180, step: 5, digits: 0 },
];
const PRESETS = [
  { name: 'Leicht · 15 kn', c: { windKn: 15, fetchKm: 30, swellH: 0.4, swellT: 9, swellDirDeg: 15 } },
  { name: 'Klassisch · 22 kn', c: { windKn: 22, fetchKm: 40, swellH: 0.6, swellT: 9, swellDirDeg: 15 } },
  { name: 'Stark · 30 kn', c: { windKn: 30, fetchKm: 80, swellH: 1.0, swellT: 10, swellDirDeg: 10 } },
  { name: 'Swell + Wind', c: { windKn: 18, fetchKm: 25, swellH: 2.0, swellT: 12, swellDirDeg: -20 } },
];

const sliderEls = [];
function buildPanel() {
  const box = $('sliders');
  for (const d of SLIDERS) {
    const wrap = document.createElement('div');
    wrap.className = 'slider';
    wrap.innerHTML = `<label><span>${d.label}</span><b></b></label><input type="range" min="${d.min}" max="${d.max}" step="${d.step}">`;
    const input = wrap.querySelector('input'), out = wrap.querySelector('b');
    const show = () => { input.value = d.obj[d.key]; out.textContent = de(d.obj[d.key], d.digits) + d.unit; };
    input.addEventListener('input', () => { d.obj[d.key] = parseFloat(input.value); show(); applyConditions(); });
    input.addEventListener('change', () => input.blur());
    sliderEls.push(show);
    show();
    box.appendChild(wrap);
  }
  const pre = $('presets');
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.addEventListener('click', () => { Object.assign(cond, p.c); sliderEls.forEach((f) => f()); applyConditions(); b.blur(); });
    pre.appendChild(b);
  }
  const discBox = $('disciplines'), discButtons = {};
  for (const [key, name, sub] of [['sup', 'SUP', 'Paddel'], ['parawing', 'Parawing', '3,5 m²']]) {
    const b = document.createElement('button');
    b.innerHTML = `${name}<small>${sub}</small>`;
    b.addEventListener('click', () => { setDiscipline(key); b.blur(); });
    discButtons[key] = b;
    discBox.appendChild(b);
  }
  showDiscipline = () => {
    for (const k in discButtons) discButtons[k].classList.toggle('on', k === env.discipline);
    const sup = env.discipline === 'sup';
    $('toolHelp').textContent = sup ? 'paddeln' : 'Parawing';
    $('tTool').textContent = sup ? 'Paddel' : 'Parawing';
    $('startsLabel').textContent = sup ? 'Paddle-ups' : 'Wasserstarts';
    $('courseRow').style.display = sup ? 'none' : '';
  };
  showDiscipline();
  const foilBox = $('foils'), foilButtons = {};
  const showFoil = () => {
    for (const k in foilButtons) foilButtons[k].classList.toggle('on', k === FOIL.key);
    $('foilHint').textContent = `${FOILS[FOIL.key].hint} · trägt ab ${de(FOIL.stallSpeed / KN)} kn`;
  };
  for (const key of Object.keys(FOILS)) {
    const b = document.createElement('button');
    b.innerHTML = `${FOILS[key].name}<small>${FOILS[key].size}</small>`;
    b.addEventListener('click', () => { setFoil(key); rider.showFoil(); showFoil(); b.blur(); });
    foilButtons[key] = b;
    foilBox.appendChild(b);
  }
  showFoil();
  $('btnOverlay').addEventListener('click', (e) => { setToggle('overlay', !ui.overlay); e.target.blur(); });
  $('btnAuto').addEventListener('click', (e) => { setToggle('auto', !ui.auto); e.target.blur(); });
  $('btnCam').addEventListener('click', (e) => { ui.cam = (ui.cam + 1) % CAMS.length; e.target.blur(); });
  $('btnRestart').addEventListener('click', (e) => { restart(); e.target.blur(); });
  if (window.innerWidth < 820 || isTouch) $('settings').open = false;

  const qBox = $('quality'), qButtons = {};
  for (const key of Object.keys(QUALITY)) {
    const b = document.createElement('button');
    b.textContent = QUALITY[key].name;
    b.addEventListener('click', () => { setQuality(key); b.blur(); });
    qButtons[key] = b;
    qBox.appendChild(b);
  }
  showQuality = () => { for (const k in qButtons) qButtons[k].classList.toggle('on', k === quality); };
  $('fps').addEventListener('click', () => {
    const keys = Object.keys(QUALITY);
    setQuality(keys[(keys.indexOf(quality) + 1) % keys.length]);
  });
  showQuality();

  // Neigungssteuerung
  const showTilt = () => {
    $('btnTilt').textContent = touch.state.tiltOn ? 'Neigen: an' : 'Neigen: aus';
    $('btnTilt').classList.toggle('on', touch.state.tiltOn);
    $('btnInvert').classList.toggle('on', touch.state.invert);
  };
  $('btnTilt').addEventListener('click', async () => {
    if (touch.state.tiltOn) touch.disableTilt();
    else { const err = await touch.enableTilt(); if (err) $('qualityHint').textContent = err; }
    showTilt();
  });
  $('btnInvert').addEventListener('click', () => { touch.state.invert = !touch.state.invert; showTilt(); });
  if (isTouch) {
    const start = $('start');
    start.classList.add('show');
    $('startTilt').addEventListener('click', async () => {
      const err = await touch.enableTilt();
      if (err) { $('startNote').textContent = err + ' Lenken geht durch Wischen.'; setTimeout(() => { start.classList.remove('show'); restart(); }, 2200); }
      else { start.classList.remove('show'); restart(); }
      showTilt();
    });
    $('startTouch').addEventListener('click', () => { start.classList.remove('show'); restart(); });
  }
}
let showQuality = () => {};
function applyRatio(ratio) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
  resize();
}
function setQuality(key) {
  quality = key;
  if (key === 'auto') Object.assign(auto, { ratio: QUALITY.auto.ratio, low: 0, high: 0, check: 0, noGain: 0, capped: false });
  applyRatio(QUALITY[key].ratio);
  ocean.setDetail(QUALITY[key].segments);
  ocean.setDetailRes(renderer, QUALITY[key].detail);
  showQuality();
}
// Einmal je Sekunde: Auflösung senken, wenn die Bildrate zu niedrig ist, und vorsichtig wieder anheben.
// Bringt das Senken nichts (Bildrate vom Gerät gedeckelt, etwa im Stromsparmodus), bleibt die Auflösung.
function adaptQuality(fps, now) {
  if (quality !== 'auto' || auto.capped || document.hidden) return;
  if (auto.check > 0 && --auto.check === 0) {
    if (fps < auto.fpsBefore * 1.08) {
      if (++auto.noGain >= 2) { auto.capped = true; auto.ratio = QUALITY.auto.ratio; applyRatio(auto.ratio); return; }
    } else auto.noGain = 0;
  }
  if (fps < 48) {
    auto.high = 0;
    if (++auto.low >= 2 && auto.ratio > 0.65) {
      if (now - auto.lastRaise < 8) auto.max = auto.ratio * 0.9; // das letzte Anheben war zu viel
      auto.fpsBefore = fps; auto.ratio = Math.max(0.65, auto.ratio * 0.85);
      applyRatio(auto.ratio); auto.low = 0; auto.check = 2;
    }
  } else if (fps > 57) {
    auto.low = 0;
    if (++auto.high >= 6 && auto.ratio < auto.max) {
      auto.ratio = Math.min(auto.max, auto.ratio * 1.1);
      applyRatio(auto.ratio); auto.high = 0; auto.lastRaise = now;
    }
  } else { auto.low = 0; auto.high = 0; }
}
let showDiscipline = () => {};
function setDiscipline(key) {
  env.discipline = key;
  ui.wing = false;
  showDiscipline();
}
function setToggle(name, on) {
  ui[name] = on;
  $('btnOverlay').classList.toggle('on', ui.overlay);
  $('btnAuto').classList.toggle('on', ui.auto);
  ocean.uniforms.uOverlay.value = ui.overlay ? 1 : 0;
  if (name === 'auto') ap.nextDecision = 0;
}

// --- Kamera -----------------------------------------------------------------
const CAMS = [
  { dist: 9.5, height: 4.4, look: 9, lookY: 0.4 },
  { dist: 16, height: 9, look: 12, lookY: 0 },
  { dist: 5.5, height: 2.3, look: 10, lookY: 0.8 },
];
const cam = { fov: 58, heading: 0, y: 0, dist: CAMS[0].dist, height: CAMS[0].height, look: CAMS[0].look, lookY: CAMS[0].lookY };

function updateCamera(dt) {
  const p = CAMS[ui.cam];
  const k = Math.min(1, dt * 3);
  cam.dist += (p.dist - cam.dist) * k; cam.height += (p.height - cam.height) * k;
  cam.look += (p.look - cam.look) * k; cam.lookY += (p.lookY - cam.lookY) * k;
  let dh = s.heading - cam.heading;
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  cam.heading += dh * Math.min(1, dt * 2.4);
  cam.y += (s.y - cam.y) * Math.min(1, dt * 2.5);
  const fx = Math.sin(cam.heading), fz = -Math.cos(cam.heading);
  const cx = -fx * cam.dist, cz = -fz * cam.dist;
  let cy = cam.y + cam.height;
  waves.locate(s.x + cx, s.z + cz, s.t, q, 2);
  cy = Math.max(cy, q.h + 1.2);
  const fovT = 56 + 11 * clamp((s.speed - 5) / 6, 0, 1);
  cam.fov += (fovT - cam.fov) * Math.min(1, dt * 2);
  if (Math.abs(camera.fov - cam.fov) > 0.02) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
  camera.position.set(cx, cy, cz);
  camera.lookAt(fx * cam.look, cam.y + cam.lookY, fz * cam.look);
}

// --- Anzeigen ---------------------------------------------------------------
let varioSmooth = 0, hudTimer = 0, fpsFrames = 0, fpsTime = 0, fpsWorst = 0, statusText = '';
function setStatus(html) {
  if (html === statusText) return;
  statusText = html;
  const el = $('status');
  if (html) el.innerHTML = html;
  el.classList.toggle('show', !!html);
}

function updateHud(dt) {
  varioSmooth += (s.vario - varioSmooth) * Math.min(1, dt * 5);
  hudTimer -= dt;
  if (hudTimer > 0) return;
  hudTimer = 0.08;
  $('speed').firstChild.nodeValue = de(s.speed / KN);
  $('dist').textContent = de(Math.max(run.startZ - s.z, 0), 0) + ' m';
  const ft = Math.floor(run.foilTime);
  const share = run.time > 1 ? Math.round((100 * run.foilTime) / run.time) + ' % · ' : '';
  $('foilTime').textContent = share + Math.floor(ft / 60) + ':' + String(ft % 60).padStart(2, '0');
  $('starts').textContent = String(s.starts);
  if (env.discipline === 'parawing') {
    // Winkel zum Wind wie beim Segeln: 180° = genau vor dem Wind, 90° = Halbwind
    const twa = 180 - Math.abs(Math.atan2(Math.sin(s.heading), Math.cos(s.heading))) * 57.2958;
    const name = twa > 160 ? 'vor dem Wind' : twa > 110 ? 'Raumwind' : twa > 75 ? 'Halbwind' : 'am Wind';
    $('course').textContent = `${name} ${de(twa, 0)}°`;
  }
  $('touches').textContent = String(s.touchdowns);
  $('staminaFill').style.width = (s.stamina * 100).toFixed(0) + '%';
  $('staminaFill').style.background = s.stamina < 0.2 ? 'var(--bad)' : 'var(--accent)';
  $('burstFill').style.width = (s.burst * 100).toFixed(0) + '%';
  $('pumpState').textContent = s.pumping ? 'pumpt' : s.paddlePhase >= 0 ? 'paddelt' : s.wing ? `Parawing ${de(s.wingLoad, 0)} N` : '';

  const v = clamp(varioSmooth / 1.5, -1, 1);
  const fill = $('varioFill');
  fill.style.background = v >= 0 ? 'var(--good)' : 'var(--bad)';
  fill.style.top = (v >= 0 ? 50 - v * 50 : 50) + '%';
  fill.style.height = Math.abs(v) * 50 + '%';
  $('varioVal').textContent = (varioSmooth >= 0 ? '+' : '−') + de(Math.abs(varioSmooth));

  const hRel = clamp(s.clear / FOIL.mast, 0, 1);
  $('heightMark').style.top = (100 - hRel * 100) + '%';
  $('heightVal').textContent = de(Math.max(s.clear, 0) * 100, 0) + ' cm';

  if (s.mode === 'water') {
    const sup = env.discipline === 'sup';
    if (isTouch) setStatus(sup
      ? 'Brett liegt im Wasser<small>Paddel halten, mit einer Welle anfahren, dann pumpen · Neu: Neustart im Flug</small>'
      : 'Brett liegt im Wasser<small>Parawing antippen, quer zum Wind anfahren, dann pumpen · Neu: Neustart im Flug</small>');
    else setStatus(sup
      ? 'Brett liegt im Wasser<small>E halten: anpaddeln, mit einer Welle anfahren, dann Leertaste: pumpen · R: Neustart im Flug</small>'
      : 'Brett liegt im Wasser<small>E: Parawing setzen, quer zum Wind anfahren (A / D), Leertaste: pumpen · R: Neustart im Flug</small>');
  } else if (s.breached) setStatus('Flügel aus dem Wasser!');
  else if (s.touching) setStatus('Aufgesetzt!');
  else if (s.speed < FOIL.stallSpeed * 1.15) setStatus(`Zu langsam<small>${isTouch ? 'Pumpen' : 'Leertaste: pumpen'}, oder in eine Wellenvorderseite steuern</small>`);
  else setStatus('');
}

// --- Parawing: wohin er zieht und wie er steht -----------------------------
const wingDir = new THREE.Vector3(0, 0.5, -1).normalize(), wingSpan = new THREE.Vector3(1, 0, 0);
const wingLocal = new THREE.Vector3(), invMat = new THREE.Matrix4();
const wT = new THREE.Vector3(), wS = new THREE.Vector3(), wW = new THREE.Vector3(), wF = new THREE.Vector3();
function updateWingAim(dt) {
  // scheinbarer Wind (Richtung, in die er weht)
  wW.set(env.windX - s.vx, 0, env.windZ - s.vz);
  if (wW.lengthSq() < 0.01) wW.set(0, 0, -1);
  wW.normalize();
  // Zugrichtung: waagerechter Anteil der Flügelkraft, etwas nach oben
  wT.set(s.wingFx, 0, s.wingFz);
  if (wT.lengthSq() < 1) wT.copy(wW); else wT.normalize();
  wT.y = 0.55; wT.normalize();
  // Spannweite: vor dem Wind quer (Bogen), im Flug hochkant (quer zu Zug und Wind)
  wS.set(-wT.z, 0, wT.x).normalize();
  wF.crossVectors(wT, wW);
  if (wF.lengthSq() > 1e-4) { wF.normalize(); if (wF.y < 0) wF.negate(); wS.lerp(wF, s.wingFly).normalize(); }
  const k = Math.min(1, dt * 4);
  wingDir.lerp(wT, k).normalize();
  if (wingSpan.dot(wS) < 0) wS.negate();
  wingSpan.lerp(wS, k).normalize();
}

// --- Gischt und Kielwasser ---------------------------------------------------
const TRAIL_STEP = 0.12;
function updateEffects(dt) {
  const hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
  const onWater = s.mode === 'water' || s.touching;
  const waterY = s.y - s.clear;
  const mx = s.x - hx * 0.3, mz = s.z - hz * 0.3; // Stelle, an der der Mast durchs Wasser schneidet

  if (dt > 0) {
    // Gischt: am Mast fein, beim Aufsetzen kräftig
    const sp = clamp((s.speed - 2.5) / 5, 0, 1.6);
    let count = (onWater ? 320 : 170) * sp * dt + Math.random();
    for (; count >= 1; count--) {
      const side = (Math.random() - 0.5) * 2;
      const lat = side * (onWater ? 2.4 : 1.3), up = (onWater ? 1.2 : 0.7) + Math.random() * (onWater ? 2.2 : 1.3);
      const carry = 0.35 + Math.random() * 0.35; // Anteil der Fahrt, den der Tropfen mitnimmt
      const back = onWater ? (Math.random() - 0.3) * 1.2 : 0;
      spray.emit(mx + hx * back + hz * side * 0.1, waterY + 0.03, mz + hz * back - hx * side * 0.1,
        s.vx * carry - hz * lat, up, s.vz * carry + hx * lat,
        0.3 + Math.random() * 0.4, (onWater ? 0.17 : 0.11) * (0.6 + Math.random() * 0.8));
    }
    trailTimer -= dt;
    if (trailTimer <= 0) {
      trailTimer = TRAIL_STEP;
      trail.unshift({ x: mx, z: mz, t: s.t, k: onWater ? 1.0 : 0.75 * clamp(s.speed / 6, 0.3, 1), w: onWater ? 0.5 : 0.1 });
      if (trail.length > ocean.trailLength - 1) trail.length = ocean.trailLength - 1;
    }
    spray.update(dt, s.x, s.z);
  }
  spray.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));

  const life = TRAIL_STEP * (ocean.trailLength - 1);
  const u = ocean.uniforms.uTrail.value;
  // Kreis, der die ganze Spur umschließt: außerhalb überspringt der Shader die Spur
  const lastP = trail.length ? trail[trail.length - 1] : null;
  const ex = lastP ? lastP.x - s.x : 0, ez = lastP ? lastP.z - s.z : 0;
  const rad = Math.hypot(ex, ez) / 2 + 2.5;
  ocean.uniforms.uTrailBound.value.set(ex / 2, ez / 2, rad * rad);
  u[0].set(mx - s.x, mz - s.z, trail.length ? trail[0].k : 0, trail.length ? trail[0].w : 0.1);
  for (let i = 1; i < ocean.trailLength; i++) {
    const p = trail[i - 1];
    if (!p) { u[i].copy(u[i - 1]); u[i].z = 0; continue; }
    const a = clamp((s.t - p.t) / life, 0, 1);
    u[i].set(p.x - s.x, p.z - s.z, p.k * Math.pow(1 - a, 2), p.w + a * 0.45);
  }
}

// --- Hauptschleife ----------------------------------------------------------
const tmp = new THREE.Vector3();
let last = performance.now(), acc = 0;

function frame(now) {
  const dtReal = Math.min((now - last) / 1000, 0.1);
  last = now;
  acc += dtReal;
  let inp = null, simDt = 0;
  while (acc >= DT) {
    simDt += DT;
    inp = ui.auto ? autopilotInput(ap, s, waves, env) : readInput(DT);
    if (ui.auto) ui.wing = !!inp.wing;
    run.time += DT;
    step(s, inp, DT, waves, env);
    if (s.mode === 'foil') run.foilTime += DT;
    acc -= DT;
  }

  // Fahrer
  const g = rider.group;
  g.position.set(0, s.y - (s.mode === 'water' ? 0.04 : 0), 0);
  g.rotation.set(s.pitch, -s.heading, -(s.bank + s.trim), 'YXZ');
  let crouch = 0.22 + Math.abs(s.bank) * 0.45 + Math.max(0, FOIL.rideHeight - s.rideTarget) * 0.9;
  if (s.pumping) crouch = 0.35 + 0.3 * Math.sin(s.pumpPhase);
  if (s.paddlePhase >= 0) crouch = Math.max(crouch, s.mode === 'water' ? 0.5 : 0.9); // zum Wasser hinunterbeugen
  else if (s.mode === 'water') crouch = env.discipline === 'sup' ? 0.35 : 0.85;
  updateWingAim(dtReal);
  g.updateMatrixWorld(true);
  wingLocal.copy(wingDir).transformDirection(invMat.copy(g.matrixWorld).invert());
  rider.pose({
    dt: dtReal, crouch, lean: (s.bank + s.trim) / 0.6,
    tool: env.discipline === 'sup' ? 'paddle' : 'wing',
    paddlePhase: s.paddlePhase, waterY: -s.clear, wingOn: s.wing, wingDir: wingLocal,
  });
  rider.updateWing(wingDir, wingSpan);
  for (let i = 0; i < 4; i++) {
    const sp = rider.shadowPoints[i];
    tmp.copy(sp.p).applyMatrix4(g.matrixWorld);
    ocean.uniforms.uShadow.value[i].set(tmp.x, tmp.y, tmp.z, sp.r);
  }

  updateEffects(simDt);
  updateCamera(dtReal);
  ocean.update(s.x, s.z, s.t);
  ocean.bake(renderer);
  sunLight.position.copy(ocean.sunDir).multiplyScalar(30);
  renderer.render(scene, camera);
  updateHud(dtReal);

  fpsFrames++; fpsTime += dtReal; fpsWorst = Math.max(fpsWorst, dtReal);
  if (fpsTime >= 1) {
    debug.fps = fpsFrames / fpsTime;
    debug.fpsMin = 1 / fpsWorst; fpsWorst = 0;
    adaptQuality(debug.fps, now / 1000);
    $('fps').textContent = `${debug.fps.toFixed(0)} Bilder/s (min ${debug.fpsMin.toFixed(0)}) · ${renderer.domElement.width}×${renderer.domElement.height} · ${QUALITY[quality].name}`;
    fpsFrames = 0; fpsTime = 0;
  }
  requestAnimationFrame(frame);
}

// Zugriff für Tests in der Konsole
const debug = {
  fps: 0, fpsMin: 0, waves, ocean, cond, view, ui, renderer, camera, touch, setQuality,
  get state() { return s; },
  restart, applyConditions, setToggle, auto,
  keys,
  // Rechnet die Physik ohne Bildausgabe vor (Sekunden, Eingabe oder 'auto')
  env, setDiscipline,
  advance(seconds, inp = { steer: 0, pump: false, wing: false }) {
    for (let i = 0, n = Math.round(seconds / DT); i < n; i++) {
      const input = inp === 'auto' ? autopilotInput(ap, s, waves, env) : inp;
      step(s, input, DT, waves, env);
      if (s.mode === 'foil') run.foilTime += DT;
      run.time += DT;
      if (typeof inp === 'object') ui.wing = !!inp.wing;
    }
    return s;
  },
};
window.__dw = debug;

buildPanel();
applyConditions();
setQuality('auto');
// Dem Entwicklungsserver melden, dass die Seite bis hierher gekommen ist (hilft bei der Fehlersuche am Handy)
if (location.protocol === 'https:' && /^517[3-5]$/.test(location.port)) {
  setTimeout(() => {
    const gl = renderer.getContext();
    fetch('/fehler', { method: 'POST', body: `Spiel läuft: ${debug.fps.toFixed(0)} Bilder/s, ${renderer.domElement.width}×${renderer.domElement.height}, WebGL ${gl.getParameter(gl.VERSION)}, Berührung ${isTouch}` }).catch(() => {});
  }, 4000);
}
restart();
cam.y = s.y;
requestAnimationFrame(frame);
