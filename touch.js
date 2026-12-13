// Bedienung per Berührung und durch Neigen des Geräts.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TILT_FULL = Math.sin((22 * Math.PI) / 180); // bei 22 Grad Neigung voller Lenkausschlag
const TILT_DEAD = Math.sin((1.5 * Math.PI) / 180);

export function createTouchControls({ canvas, onRestart, onToolTap }) {
  const st = {
    steer: null,   // Lenken durch Wischen: -1..1, null = Finger nicht auf dem Bild
    tilt: null,    // Lenken durch Neigen: -1..1, null = keine Messwerte
    tiltOn: false, invert: false,
    pitch: 0, pump: false, tool: false,
  };
  const $ = (id) => document.getElementById(id);

  // Taste, die wirkt, solange sie gehalten wird
  function hold(id, down, up) {
    const el = $(id);
    if (!el) return;
    const press = (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* Zeiger nicht mehr aktiv */ }
      el.classList.add('down'); down();
    };
    const release = (e) => { e.preventDefault(); el.classList.remove('down'); up(); };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  hold('tVor', () => { st.pitch = 1; }, () => { st.pitch = 0; });
  hold('tRueck', () => { st.pitch = -1; }, () => { st.pitch = 0; });
  hold('tPump', () => { st.pump = true; }, () => { st.pump = false; });
  hold('tTool', () => { st.tool = true; onToolTap?.(); }, () => { st.tool = false; });
  hold('tRestart', () => onRestart?.(), () => {});

  // Wischen auf dem Bild lenkt: Ausschlag relativ zum Punkt, an dem der Finger aufgesetzt hat
  let dragId = null, dragX = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || dragId !== null) return;
    dragId = e.pointerId; dragX = e.clientX; st.steer = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    st.steer = clamp((e.clientX - dragX) / Math.max(window.innerWidth * 0.16, 60), -1, 1);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
    canvas.addEventListener(ev, (e) => { if (e.pointerId === dragId) { dragId = null; st.steer = null; } });
  }

  // Neigen: Anteil der Schwerkraft entlang der rechten Bildschirmkante.
  // Aus beta/gamma folgt die Schwerkraft im Gerätesystem zu (cos b sin g, -sin b, -cos b cos g).
  function onOrientation(e) {
    if (e.beta === null || e.gamma === null) return;
    const b = (e.beta * Math.PI) / 180, g = (e.gamma * Math.PI) / 180;
    const gx = Math.cos(b) * Math.sin(g), gy = -Math.sin(b);
    const angle = ((screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360;
    let side = gx;                     // Hochformat
    if (angle === 90) side = -gy;      // Querformat, Oberkante links
    else if (angle === 270) side = gy; // Querformat, Oberkante rechts
    else if (angle === 180) side = -gx;
    if (Math.abs(side) < TILT_DEAD) side = 0;
    else side -= Math.sign(side) * TILT_DEAD;
    st.tilt = clamp(((st.invert ? -1 : 1) * side) / TILT_FULL, -1, 1);
  }

  // Muss aus einer Berührung heraus aufgerufen werden (iOS fragt dann um Erlaubnis).
  async function enableTilt() {
    if (typeof DeviceOrientationEvent === 'undefined') return 'Dieses Gerät meldet keine Neigung.';
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') return 'Zugriff auf die Neigung wurde nicht erlaubt.';
      }
    } catch (err) {
      return 'Neigung ist hier nicht verfügbar (braucht eine https-Adresse).';
    }
    window.addEventListener('deviceorientation', onOrientation);
    st.tiltOn = true;
    return '';
  }
  function disableTilt() {
    window.removeEventListener('deviceorientation', onOrientation);
    st.tiltOn = false; st.tilt = null;
  }

  return { state: st, enableTilt, disableTilt };
}
