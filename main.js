import * as THREE from 'three';
import { WaveField, DEFAULT_CONDITIONS } from './waves.js';
import { FOIL, FOILS, WING_SIZES, setFoil, setWingSize, createState, step } from './foiler.js';
import { createAutopilot, autopilotInput } from './autopilot.js';
import { createOcean } from './ocean.js';
import { createRider } from './rider.js';
import { createSpray } from './spray.js';
import { createTouchControls } from './touch.js';
import { createSpot } from './spot.js';
import { MALIKO } from './maliko.js';
import { RUEGEN } from './ruegen.js';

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
  // far: Feinheit des Wellennetzes in der Ferne. Größere Werte halten ferne Wellen in der Form des Meeres,
  // sodass der Horizont bei großer See nicht flach wirkt.
  auto: { name: 'Auto', ratio: isTouch ? 1.25 : 1.5, segments: isTouch ? 320 : 512, detail: isTouch ? 256 : 512, far: isTouch ? 16000 : 30000 },
  hoch: { name: 'Hoch', ratio: 1.5, segments: 512, detail: 512, far: 30000 },
  mittel: { name: 'Mittel', ratio: 1.1, segments: 384, detail: 256, far: 16000 },
  niedrig: { name: 'Niedrig', ratio: 0.8, segments: 256, detail: 256, far: 6500 },
};
let quality = 'auto';
const auto = { phase: 'res', note: '', meshTried: false, ratio: QUALITY.auto.ratio, max: QUALITY.auto.ratio, low: 0, high: 0, check: 0, fpsBefore: 0, noGain: 0, lastRaise: -99 };
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.5, 90000);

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
const sunLight = new THREE.DirectionalLight(0xfff0d8, 2.6);
const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x0b3a4a, 0.45);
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
let pumpVis = 0, strokeVis = 0;
const ui = { overlay: false, auto: false, cam: 0, wing: false, spot: 'frei' };
const q = {};
const trail = []; // Kielwasser: letzte Positionen mit Zeit, Stärke und Breite
let trailTimer = 0;

const uq = {};
// --- Orte ---------------------------------------------------------------------
// "frei" ist das offene Meer ohne Land; ein Spot bringt Gelände, Strecke und eigene Bedingungen mit.
// Vorgaben in der Adresse (für Vorführungen):  ?ort=ruegen  Spot gleich wählen,  &auto  Autopilot an
const params = new URLSearchParams(location.search);
const SPOTS = { frei: null, maliko: MALIKO, ruegen: RUEGEN };
const spotCache = {};
let spot = null;
const course = { time: 0, foilTime: 0, path: 0, starts: 0, restarts: 0, finished: false, track: [], trackTimer: 0, lastWater: [0, 0], aground: 0, reefHit: false, surf: 0, inSurf: 0 };
const surfQ = {};

function toStart() {
  s.x = 0; s.z = 0;
  restart();
  Object.assign(course, { time: 0, foilTime: 0, path: 0, starts: 0, restarts: 0, finished: false, track: [[s.x, s.z]], trackTimer: 0, lastWater: [s.x, s.z], aground: 0, reefHit: false, surf: 0, inSurf: 0, length: 0, partial: false });
  $('result').classList.remove('show');
}
// Auf der Karte angetippte Stelle: von dort fliegend weiterfahren. Liegt sie auf Land oder im Flachen, gilt
// die nächste Stelle mit genug Wasser im Umkreis von 300 m (weiter nicht, sonst landet man hinter einer
// Landzunge in einem Binnengewässer). Die Uhr läuft neu, gewertet wird nur die Reststrecke.
const JUMP_DEPTH = 2.5;
function jumpTo(x, z) {
  if (!spot) return false;
  const free = (px, pz) => !(spot.heightAt(px, pz) > 0.3) && spot.depthAt(px, pz) >= JUMP_DEPTH;
  let tx = x, tz = z, found = free(x, z);
  for (let r = 30; r <= 300 && !found; r += 30) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI, px = x + r * Math.sin(a), pz = z + r * Math.cos(a);
      if (free(px, pz)) { tx = px; tz = pz; found = true; break; }
    }
  }
  if (!found) return false;
  s.x = tx; s.z = tz;
  restart();
  Object.assign(course, { time: 0, foilTime: 0, path: 0, starts: 0, restarts: 0, finished: false, track: [[s.x, s.z]], trackTimer: 0, lastWater: [s.x, s.z], aground: 0, reefHit: false, surf: 0, inSurf: 0, length: Math.max(spot.distanceLeft(s) - spot.def.finish.radius, 1), partial: true });   // gewertet wird bis zum Rand des Zielkreises
  $('result').classList.remove('show');
  return true;
}
function setSpot(key) {
  if (spot) { scene.remove(spot.terrain, spot.marker); spot = null; }
  ui.spot = key;
  if (SPOTS[key]) {
    spot = spotCache[key] || (spotCache[key] = createSpot(SPOTS[key], ocean.shared, { low: isTouch, anisotropy: renderer.capabilities.getMaxAnisotropy() }));
    scene.add(spot.terrain, spot.marker);
    // Riff: dieselbe Tiefenkarte für Wellenrechnung, Bild und Autopilot
    waves.depthAt = spot.depthAt; waves.lagAt = spot.lagAt; env.depthAt = spot.depthAt; ocean.setReef(spot.depth);
    ocean.setWater(spot.def.water);
    waves.surfWind = spot.def.surfWind ?? 0.4;
    waves.kamphuis = spot.def.breaker === 'kamphuis'; waves.incAt = spot.incAt;   // wie stark die Windsee über flachem Grund mitbricht
    $('mapCredit').textContent = spot.def.credit || ''; $('credit2').textContent = spot.def.credit || '';
    Object.assign(cond, spot.def.conditions);
    sliderEls.forEach((f) => f());
    applyConditions();
    document.body.classList.add('spot');
    toStart();
  } else {
    document.body.classList.remove('spot');
    $('credit2').textContent = '';
    waves.depthAt = null; waves.lagAt = null; env.depthAt = null; ocean.setReef(null); ocean.setWater(null); waves.surfWind = 0.4; waves.kamphuis = false; waves.incAt = null;
    env.aim = 0;
    $('result').classList.remove('show');
  }
  showSpot();
  showPresets();
}
let showSpot = () => {}, showPresets = () => {};

const SURF_DEPTH = 1.3;   // erst in flacherem Wasser holt einen das Weißwasser vom Foil (m)
// Je Rechenschritt: Strecke mitzählen, Land und Ziel prüfen
function courseStep(dt) {
  if (!spot) return;
  const aimAt = spot.target(s);
  env.aim = Math.atan2(aimAt.x - s.x, -(aimAt.z - s.z));
  // Grund: an Land, oder das Foil schlägt auf dem Riff auf (Unterkante des Foils tiefer als der Grund)
  const dep = spot.depthAt(s.x, s.z);
  const onLand = spot.heightAt(s.x, s.z) > 0.5, onReef = !onLand && s.y - FOIL.mast < -dep + 0.05;
  if (onLand || onReef) {
    // zurück an die letzte Stelle mit genug Wasser, Fahrt weg
    s.x = course.lastWater[0]; s.z = course.lastWater[1];
    s.vx = 0; s.vz = 0; s.speedW = 0; s.speed = 0; s.mode = 'water';
    course.aground = 3; course.reefHit = onReef; course.surf = 0;
  } else if (dep > 1.8) { course.lastWater[0] = s.x; course.lastWater[1] = s.z; }
  course.aground = Math.max(0, course.aground - dt);
  // Brandung: Brechende Kämme und das Weißwasser dahinter fährt man auf dem Foil durch, solange genug
  // Wasser unter dem Flügel ist. Kritisch wird es erst im Flachen (Vorgabe des Nutzers: ab etwa 1,30 m
  // Wassertiefe grenzwertig): Dort holt einen das Weißwasser herunter, wenn man länger darin bleibt, und
  // je flacher, desto schneller.
  waves.locate(s.x, s.z, s.t, surfQ, 2);
  const washed = surfQ.surf > 0.5 && dep < SURF_DEPTH;
  course.surf = clamp(course.surf + (washed ? dt : -2 * dt), 0, 2);
  course.inSurf = Math.max(0, course.inSurf - dt);
  const surfTime = 0.35 + 0.55 * clamp((dep - 0.7) / (SURF_DEPTH - 0.7), 0, 1);   // 0,9 s bei 1,30 m, 0,35 s ab 0,70 m
  if (s.mode === 'foil' && course.surf > surfTime) {
    s.mode = 'water'; s.speedW = s.speed * 0.45; s.vx *= 0.45; s.vz *= 0.45; s.vy = 0; s.drops++;
    course.surf = 0; course.inSurf = 3;
  }
  if (course.finished) return;
  course.time += dt; course.path += s.speed * dt;
  if (s.mode === 'foil') course.foilTime += dt;
  course.trackTimer -= dt;
  if (course.trackTimer <= 0) { course.trackTimer = 3; course.track.push([s.x, s.z]); }
  if (spot.distanceToFinish(s) < spot.def.finish.radius) finishCourse();
}
const clock = (sec) => { const t = Math.floor(sec); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
function finishCourse() {
  course.finished = true;
  const length = course.partial ? course.length : spot.courseLength, km = length / 1000, hours = course.time / 3600;
  const rows = [
    ['Zeit', clock(course.time)],
    ['Schnitt', `${de(km / hours)} km/h (${de(km / hours / 1.852)} kn)`],
    ['Auf dem Foil', Math.round((100 * course.foilTime) / Math.max(course.time, 1)) + ' %'],
    [env.discipline === 'sup' ? 'Paddle-ups' : 'Wasserstarts', String(course.starts + s.starts)],
    ['Neustarts im Flug', String(course.restarts)],
    ['Mehrstrecke', Math.round(100 * (course.path / length - 1)) + ' %'],
  ];
  $('resultSpot').textContent = `${spot.def.name} · ${de(km)} km${course.partial ? ' (Teilstrecke ab Karte)' : ''}`;
  $('resultRows').innerHTML = rows.map(([a, b]) => `<div class="row"><span>${a}</span><b>${b}</b></div>`).join('');
  $('result').classList.add('show');
}

function restart() {
  // Auf einer Strecke zählen Neustarts mit, die bisherigen Wasserstarts bleiben erhalten
  if (!course.finished) { course.starts += s.starts; course.restarts++; }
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

// Spiegelungen: Himmel als Umgebungstextur, neu erzeugt, wenn sich der Sonnenstand geändert hat
let envTarget = null, envKey = '', envTimer = 0;
function scheduleEnvironment() {
  const key = view.sunAz + '/' + view.sunEl;
  if (key === envKey) return;
  envKey = key;
  clearTimeout(envTimer);
  envTimer = setTimeout(() => {
    const rt = ocean.makeEnvironment(renderer);
    scene.environment = rt.texture;
    if (envTarget) envTarget.dispose();
    envTarget = rt;
  }, envTarget ? 250 : 0);
}

function applyConditions() {
  waves.configure(cond);
  // Riff: das Eindrehen der Wellen hängt von Richtung und Länge des Swells ab
  if (spot) spot.setSwell((cond.swellDirDeg * Math.PI) / 180, waves.kSwell);
  env.windZ = -waves.stats.windMs;
  ocean.applyConditions();
  ocean.setSun(view.sunAz, view.sunEl);
  scheduleEnvironment();
  const st = waves.stats;
  // Windsee (entsteht aus Wind und Windstrecke) und Grundswell (die Regler unten) getrennt ausweisen;
  // beide haben eigene Perioden, die Höhen addieren sich nicht einfach
  $('seaStats').innerHTML =
    `Wellenhöhe zusammen <b>${de(st.hs)} m</b><br>` +
    `Windsee <b>${de(st.hsWind)} m</b> · <b>${de(st.tp)} s</b> · ${de(st.lambdaP, 0)} m lang · ${de(st.cp / KN, 0)} kn<br>` +
    (cond.swellH > 0.05 ? `Grundswell <b>${de(cond.swellH)} m</b> · <b>${de(cond.swellT)} s</b> · ${de(st.swellLambda, 0)} m lang · ${de(st.swellC / KN, 0)} kn` : 'kein Grundswell');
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
  // Großer Tag: hoher, langer Grundswell unter der Windsee, wie ihn Spiele gern als Vorgabe nehmen
  { name: 'Großer Swell · 22 kn', c: { windKn: 22, fetchKm: 60, swellH: 3.0, swellT: 9, swellDirDeg: 5 } },
  { name: 'Sturm · 38 kn', c: { windKn: 38, fetchKm: 200, swellH: 2.0, swellT: 12, swellDirDeg: 10 } },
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
  const spotBox = $('spots'), spotButtons = {};
  for (const [key, name, sub] of [['frei', 'Offenes Meer', 'ohne Land'], ['maliko', MALIKO.name, MALIKO.region], ['ruegen', RUEGEN.name, RUEGEN.region]]) {
    const b = document.createElement('button');
    b.innerHTML = `${name}<small>${sub}</small>`;
    b.addEventListener('click', () => { setSpot(key); b.blur(); });
    spotButtons[key] = b;
    spotBox.appendChild(b);
  }
  showSpot = () => { for (const k in spotButtons) spotButtons[k].classList.toggle('on', k === ui.spot); };
  showSpot();
  $('btnToStart').addEventListener('click', (e) => { toStart(); e.target.blur(); });
  $('resultAgain').addEventListener('click', () => toStart());
  // Anzeigen einklappen, damit beim Fahren wenig verdeckt ist: Ein Tipp auf die Anzeige lässt nur Tempo und
  // Ausdauer stehen (und blendet Energie und Flughöhe aus), ein Tipp auf die Zeile unter der Karte klappt die
  // Karte weg. Am Handy ist beides anfangs eingeklappt; die Wahl bleibt gespeichert.
  const kept = (key, first) => { try { const v = localStorage.getItem(key); return v === null ? first : v === '1'; } catch (e) { return first; } };
  const keep = (key, on) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* ohne Speicher gilt es nur für diese Sitzung */ } };
  document.body.classList.toggle('slim', kept('dw.slim', isTouch));
  document.body.classList.toggle('mapMin', kept('dw.mapMin', isTouch));
  $('hud').addEventListener('pointerdown', (e) => { e.preventDefault(); keep('dw.slim', document.body.classList.toggle('slim')); });
  $('mapRow').addEventListener('pointerdown', (e) => { e.preventDefault(); keep('dw.mapMin', document.body.classList.toggle('mapMin')); mapTimer = 0; });
  // Karte antippen: von dort weiterfahren; ohne Wasser in der Nähe blinkt der Rand kurz rot
  $('mapCanvas').addEventListener('pointerdown', (e) => {
    if (!spot) return;
    e.preventDefault(); e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const p = spot.mapToGame((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
    if (!jumpTo(p.x, p.z)) { const el = $('map'); el.classList.add('miss'); setTimeout(() => el.classList.remove('miss'), 450); }
  });
  $('resultOn').addEventListener('click', () => $('result').classList.remove('show'));
  // Vorgaben der Bedingungen: Hat der Ort eigene (def.presets), gelten die; sonst die allgemeinen und
  // davor eine Schaltfläche, die zu den Bedingungen des Orts zurückführt.
  showPresets = () => {
    const pre = $('presets');
    pre.textContent = '';
    const add = (name, c) => {
      const b = document.createElement('button');
      b.textContent = name;
      b.addEventListener('click', () => { Object.assign(cond, c); sliderEls.forEach((f) => f()); applyConditions(); b.blur(); });
      pre.appendChild(b);
    };
    const own = spot && spot.def.presets;
    if (spot && !own) add('Wie am Ort üblich', spot.def.conditions);
    for (const p of own || PRESETS) add(p.name, p.c);
  };
  showPresets();
  const discBox = $('disciplines'), discButtons = {};
  for (const [key, name, sub] of [['sup', 'SUP', 'Paddel'], ['parawing', 'Parawing', '3,5 m²']]) {
    const b = document.createElement('button');
    b.innerHTML = `${name}<small>${sub}</small>`;
    b.addEventListener('click', () => { setDiscipline(key); b.blur(); });
    discButtons[key] = b;
    discBox.appendChild(b);
  }
  const sizeBox = $('wingSizes'), sizeButtons = [];
  for (const area of WING_SIZES) {
    const b = document.createElement('button');
    b.innerHTML = `${de(area)}<small>m²</small>`;
    b.addEventListener('click', () => { setWingSize(area); rider.setWingSize(area); showDiscipline(); b.blur(); });
    sizeButtons.push([area, b]);
    sizeBox.appendChild(b);
  }
  showDiscipline = () => {
    for (const k in discButtons) discButtons[k].classList.toggle('on', k === env.discipline);
    for (const [area, b] of sizeButtons) b.classList.toggle('on', area === FOIL.wingArea);
    const sup = env.discipline === 'sup';
    $('wingSizeRow').style.display = sup ? 'none' : '';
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
  if (key === 'auto') Object.assign(auto, { phase: 'res', note: '', meshTried: false, ratio: QUALITY.auto.ratio, max: QUALITY.auto.ratio, low: 0, high: 0, check: 0, noGain: 0 });
  applyRatio(QUALITY[key].ratio);
  ocean.setDetail(QUALITY[key].segments, QUALITY[key].far);
  ocean.setDetailRes(renderer, QUALITY[key].detail);
  showQuality();
}
// Einmal je Sekunde: Auflösung senken, wenn die Bildrate zu niedrig ist, und vorsichtig wieder anheben.
// Bringt das Senken nichts (Bildrate vom Gerät gedeckelt, etwa im Stromsparmodus), bleibt die Auflösung.
const COARSE_SEGMENTS = isTouch ? 224 : 320;
function adaptQuality(fps, now) {
  if (quality !== 'auto' || auto.phase === 'capped' || document.hidden) return;

  // Nach einer Änderung zwei bis drei Sekunden später prüfen, ob sie etwas gebracht hat
  if (auto.check > 0 && --auto.check === 0) {
    if (auto.phase === 'mesh') {
      if (fps >= auto.fpsBefore * 1.12) {
        auto.phase = 'res'; auto.noGain = 0;      // das gröbere Netz hilft: behalten
      } else {
        ocean.setDetail(QUALITY.auto.segments, QUALITY.auto.far);   // hilft auch nicht: das Gerät begrenzt die Bildrate selbst
        auto.phase = 'capped';
        auto.note = fps > 26 && fps < 34 ? 'vom Gerät auf 30 begrenzt' : 'begrenzt';
      }
      return;
    }
    if (fps < auto.fpsBefore * 1.08) {
      if (++auto.noGain >= 2) {
        // Weniger Auflösung bringt nichts. Auflösung zurücksetzen und einmal ein gröberes Netz versuchen.
        auto.ratio = QUALITY.auto.ratio; applyRatio(auto.ratio);
        if (auto.meshTried) { auto.phase = 'capped'; auto.note = fps > 26 && fps < 34 ? 'vom Gerät auf 30 begrenzt' : 'begrenzt'; return; }
        auto.meshTried = true; auto.phase = 'mesh'; auto.fpsBefore = fps; auto.check = 3;
        ocean.setDetail(COARSE_SEGMENTS);
        return;
      }
    } else auto.noGain = 0;
  }
  if (auto.phase !== 'res') return;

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
  rider.setBoard(key);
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
  // Blick fest nach Lee (lee): Die Kamera bleibt in Windrichtung hinter dem Fahrer und dreht in Kurven nicht mit.
  // So sieht man, wie er vor dem Wind hin- und herfährt und wie die Wellen von hinten durchlaufen.
  { dist: 11, height: 5.2, look: 12, lookY: 0.3, lee: true },
  { dist: 16, height: 9, look: 12, lookY: 0 },
  { dist: 5.5, height: 2.3, look: 10, lookY: 0.8 },
  { dist: 2.9, height: 1.85, look: 30, lookY: 1.3 }, // Schulterblick auf Augenhöhe: so groß wirken die Wellen vom Brett aus
  // Blick auf den Fahrer: schräg von vorn und von der Seite. Negativer Abstand = vor dem Brett, side = nach rechts.
  // follow: wie schnell die Kamera Kurven mitdreht; nah am Fahrer muss das zügig gehen, sonst läuft er aus dem Bild
  { dist: -3.1, side: 2.0, height: 1.4, look: 0, lookY: 0.9, follow: 9 },
  { dist: 0.3, side: 4.6, height: 1.0, look: 0, lookY: 0.8, follow: 9 },
];
const cam = { fov: 58, heading: 0, y: 0, side: 0, dist: CAMS[0].dist, height: CAMS[0].height, look: CAMS[0].look, lookY: CAMS[0].lookY };

function updateCamera(dt) {
  const p = CAMS[ui.cam];
  const k = Math.min(1, dt * 3);
  cam.dist += (p.dist - cam.dist) * k; cam.height += (p.height - cam.height) * k;
  cam.look += (p.look - cam.look) * k; cam.lookY += (p.lookY - cam.lookY) * k;
  cam.side += ((p.side || 0) - cam.side) * k;
  let dh = (p.lee ? 0 : s.heading) - cam.heading;
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  cam.heading += dh * Math.min(1, dt * (p.follow || 2.4));
  cam.y += (s.y - cam.y) * Math.min(1, dt * 2.5);
  const fx = Math.sin(cam.heading), fz = -Math.cos(cam.heading);
  const cx = -fx * cam.dist - fz * cam.side, cz = -fz * cam.dist + fx * cam.side;
  let cy = cam.y + cam.height;
  waves.locate(s.x + cx, s.z + cz, s.t, q, 2);
  cy = Math.max(cy, q.h + 1.2);
  const fovT = 56 + 11 * clamp((s.speed - 5) / 6, 0, 1);
  cam.fov += (fovT - cam.fov) * Math.min(1, dt * 2);
  if (Math.abs(camera.fov - cam.fov) > 0.02) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
  camera.position.set(cx, cy, cz);
  camera.lookAt(fx * cam.look, cam.y + cam.lookY, fz * cam.look);
  // Zum Begutachten der Modelle: feste Kamera relativ zum Fahrer (über die Konsole gesetzt)
  if (debug.inspect) {
    const v = debug.inspect;
    camera.position.set(v[0], s.y + v[1], v[2]);
    camera.lookAt(v[3] || 0, s.y + (v[4] || 0), v[5] || 0);
  }
}

// --- Anzeigen ---------------------------------------------------------------
let mapTimer = 0;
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
  if (spot) {
    mapTimer -= 0.08;
    if (mapTimer <= 0) {
      mapTimer = 0.25;
      const cv = $('mapCanvas');
      const w = Math.round(cv.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
      if (w > 0 && cv.width !== w) { cv.width = w; cv.height = Math.round(w / spot.mapAspect); }
      if (cv.width > 0) spot.drawMap(cv, s, course.track);
      const bear = spot.bearingToFinish(s);
      $('mapDist').textContent = `Ziel ${de(spot.distanceLeft(s) / 1000)} km · ${Math.abs(bear) < 3 ? 'voraus' : de(Math.abs(bear), 0) + '° ' + (bear > 0 ? 'rechts' : 'links')}`;
      $('mapTime').textContent = clock(course.time);
    }
  }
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
  const doing = s.pumping && s.paddlePhase >= 0 ? 'pumpt + paddelt' : s.pumping ? 'pumpt' : s.paddlePhase >= 0 ? 'paddelt' : '';
  $('pumpState').textContent = doing ? `${s.exhausted ? 'erschöpft' : doing} · ${de(s.powerNow, 0)} W` : s.wing ? `Parawing ${de(s.wingLoad, 0)} N` : `${de(s.powerNow, 0)} W`;

  const v = clamp(varioSmooth / 1.5, -1, 1);
  const fill = $('varioFill');
  fill.style.background = v >= 0 ? 'var(--good)' : 'var(--bad)';
  fill.style.top = (v >= 0 ? 50 - v * 50 : 50) + '%';
  fill.style.height = Math.abs(v) * 50 + '%';
  $('varioVal').textContent = (varioSmooth >= 0 ? '+' : '−') + de(Math.abs(varioSmooth));

  const hRel = clamp(s.clear / FOIL.mast, 0, 1);
  $('heightMark').style.top = (100 - hRel * 100) + '%';
  $('heightVal').textContent = de(Math.max(s.clear, 0) * 100, 0) + ' cm';

  if (spot && course.aground > 0) setStatus(course.reefHit ? 'Aufs Riff gelaufen<small>Zu flach für das Foil. In tieferes Wasser drehen und neu anfahren</small>' : 'Auf Grund gelaufen<small>Vom Ufer wegdrehen und neu anfahren</small>');
  else if (spot && course.inSurf > 0) setStatus('Von der Brandung erwischt<small>Hier brechen die Wellen. Weiter draußen bleiben oder zwischen den Sets durch</small>');
  else if (s.mode === 'water') {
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
const wingDir = new THREE.Vector3(0, 0.5, -1).normalize(), wingWind = new THREE.Vector3(0, 0, -1);
const airLocal = new THREE.Vector3();
const wingLocal = new THREE.Vector3(), chordLocal = new THREE.Vector3(), invMat = new THREE.Matrix4();
const wT = new THREE.Vector3();
function updateWingAim(dt) {
  // scheinbarer Wind (Richtung, in die er weht)
  wingWind.set(env.windX - s.vx, 0, env.windZ - s.vz);
  if (wingWind.lengthSq() < 0.01) wingWind.set(0, 0, -1);
  wingWind.normalize();
  // Zugrichtung: waagerechter Anteil der Flügelkraft, etwas nach oben
  wT.set(s.wingFx, 0, s.wingFz);
  if (wT.lengthSq() < 1) wT.copy(wingWind); else wT.normalize();
  wT.y = 0.55; wT.normalize();
  wingDir.lerp(wT, Math.min(1, dt * 4)).normalize();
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
    courseStep(DT);
    if (s.mode === 'foil') run.foilTime += DT;
    acc -= DT;
  }

  // Fahrer
  const g = rider.group;
  g.position.set(0, s.y - (s.mode === 'water' ? 0.04 : 0), 0);
  // Beim Pumpen wippt das Brett sichtbar um die Querachse
  pumpVis += ((s.pumping && s.mode === 'foil' ? 1 : 0) - pumpVis) * Math.min(1, dtReal * 7);
  // Beim Paddelschlag arbeitet das Brett mit: Beim Eintauchen drückt der vordere Fuß die Nase hinunter,
  // beim Hochkommen wird der Fahrer leicht und die Nase kommt hoch.
  strokeVis += ((s.paddlePhase >= 0 ? 1 : 0) - strokeVis) * Math.min(1, dtReal * 8);
  const nose = -(s.mode === 'water' ? 0.08 : 0.03) * strokeVis * Math.cos(2 * Math.PI * (Math.max(s.paddlePhase, 0) - 0.04));
  g.rotation.set(s.pitch + 0.07 * pumpVis * Math.cos(s.pumpPhase) + nose, -s.heading, -(s.bank + s.trim), 'YXZ');
  // Im Gleiten aufrecht; in Kurven und wenn das Brett tief fliegt, geht der Fahrer in die Knie
  let crouch = 0.1 + Math.abs(s.bank) * 1.25 + Math.max(0, FOIL.rideHeight - s.rideTarget) * 0.9;
  if (s.pumping) crouch = 0.42 + 0.36 * Math.sin(s.pumpPhase);
  if (s.paddlePhase >= 0) {
    // Die Beine arbeiten im Takt des Schlags mit: beim Eintauchen in die Knie (der Fahrer fängt sich mit dem
    // Paddel ab), im Zug strecken, beim Herausziehen leicht werden.
    const down = 0.5 + 0.5 * Math.cos(2 * Math.PI * (s.paddlePhase - 0.04));
    crouch = 0.14 + (s.pumping ? 0.56 : 0.46) * down + (s.mode === 'water' ? 0 : 0.14); // im Flug etwas tiefer, sonst gleich
  }
  else if (s.mode === 'water') crouch = env.discipline === 'sup' ? 0.22 : 0.85;
  updateWingAim(dtReal);
  g.updateMatrixWorld(true);
  invMat.copy(g.matrixWorld).invert();
  wingLocal.copy(wingDir).transformDirection(invMat);
  chordLocal.copy(rider.chordWorld).transformDirection(invMat);
  // Fahrtwind, wie ihn der Fahrer spürt (Richtung und Stärke im System des Bretts): bewegt die Kleidung
  const airSpeed = Math.hypot(env.windX - s.vx, env.windZ - s.vz);
  airLocal.set(env.windX - s.vx, 0, env.windZ - s.vz);
  if (airSpeed > 1e-3) airLocal.transformDirection(invMat).multiplyScalar(airSpeed);
  rider.pose({
    dt: dtReal, crouch, lean: (s.bank + s.trim) / 0.6,
    tool: env.discipline === 'sup' ? 'paddle' : 'wing',
    paddlePhase: s.paddlePhase, waterY: -s.clear, wingOn: s.wing, wingDir: wingLocal, wingChord: chordLocal,
    air: airLocal, wingLoad: s.wingLoad / FOIL.wingHold, pumping: s.pumping, pumpPhase: s.pumpPhase, vy: s.vy, speed: s.speed, afloat: s.mode === 'water',
  });
  rider.updateWing(wingDir, wingWind, dtReal);
  for (let i = 0; i < 4; i++) {
    const sp = rider.shadowPoints[i];
    tmp.copy(sp.p).applyMatrix4(g.matrixWorld);
    ocean.uniforms.uShadow.value[i].set(tmp.x, tmp.y, tmp.z, sp.r);
  }

  updateEffects(simDt);
  updateCamera(dtReal);
  if (spot) spot.update(s);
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
    $('fps').textContent = `${debug.fps.toFixed(0)} Bilder/s (min ${debug.fpsMin.toFixed(0)}) · ${renderer.domElement.width}×${renderer.domElement.height} · ${QUALITY[quality].name}${quality === 'auto' && auto.note ? ' (' + auto.note + ')' : ''}${quality === 'auto' && ocean.segments !== QUALITY.auto.segments ? ' · grobes Netz' : ''}`;
    fpsFrames = 0; fpsTime = 0;
  }
  requestAnimationFrame(frame);
}

// Zugriff für Tests in der Konsole
const debug = {
  inspect: null, rider, setSpot, toStart, jumpTo, course,
  get spot() { return spot; },
  fps: 0, fpsMin: 0, waves, ocean, cond, view, ui, renderer, camera, touch, setQuality,
  get state() { return s; },
  restart, applyConditions, setToggle, auto, adaptQuality,
  keys,
  // Rechnet die Physik ohne Bildausgabe vor (Sekunden, Eingabe oder 'auto')
  env, setDiscipline,
  advance(seconds, inp = { steer: 0, pump: false, wing: false }) {
    for (let i = 0, n = Math.round(seconds / DT); i < n; i++) {
      const input = inp === 'auto' ? autopilotInput(ap, s, waves, env) : inp;
      step(s, input, DT, waves, env);
      courseStep(DT);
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
if (SPOTS[params.get('ort')]) setSpot(params.get('ort'));
if (params.has('auto')) setToggle('auto', true);
requestAnimationFrame(frame);
