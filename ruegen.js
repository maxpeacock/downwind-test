// Rügen, Nordküste der Halbinsel Wittow: vom Nordstrand (Strandzugang bei Putgarten) nach Westen bis vor
// Kreptitz, gefahren bei Ostnordost. Start, Wegpunkt und Ziel sind von Hand gesetzte Punkte auf dem Wasser:
// der Start rund 500 m vor dem Strand, der Wegpunkt vor der Landnase bei Bakenberg (auf gerader Linie
// läge dort Land), das Ziel rund 300 m vor der Treppe von Kreptitz.
// Karten: tools/ruegen.py. Gelände, Bewuchs und Luftbild © GeoBasis-DE/M-V 2026 (CC BY 4.0), Wassertiefe
// EMODnet Bathymetry (aus dem Modell des BSH), in Ufernähe geschätzt.

import { RUEGEN_DATA, RUEGEN_FINE, RUEGEN_IMAGES } from './ruegen-daten.js';
import { BAEUME_OSTSEE } from './baeume-ostsee.js';

const box = RUEGEN_IMAGES.coast;

export const RUEGEN = {
  key: 'ruegen',
  name: 'Nordstrand – Kreptitz',
  region: 'Rügen, Ostsee',
  // Pflichtvermerk der Kartenquellen, steht im Spiel an der Übersichtskarte
  credit: 'Karten: © GeoBasis-DE/M-V 2026 · Tiefen: EMODnet Bathymetry / BSH',
  data: RUEGEN_DATA,
  fine: RUEGEN_FINE, // Küste im 30-m-Raster; das Meer steht darin als 0, eine eigene Küstenlinie braucht es nicht
  images: {
    coast: { url: new URL('./ruegen-kueste.jpg', import.meta.url).href, ...RUEGEN_IMAGES.coast },
    island: { url: new URL('./ruegen-insel.jpg', import.meta.url).href, ...RUEGEN_IMAGES.island },
  },
  // Wassertiefe in Achtelmetern im 15-m-Raster; näher als etwa 250 m am Ufer geschätzt (gleichmäßig abfallender
  // Grund, Sandbänke nach dem Luftbild)
  depth: { url: new URL('./ruegen-tiefe.png', import.meta.url).href, lon0: box.lon0, lat0: box.lat0, lon1: box.lon1, lat1: box.lat1, scale: 8 },
  // Küstenrelief im 10-m-Raster und Wald aus der vermessenen Bewuchshöhe
  shore: { url: new URL('./ruegen-ufer.png', import.meta.url).href, lon0: box.lon0, lat0: box.lat0, lon1: box.lon1, lat1: box.lat1, scale: 10 },
  start: { lat: 54.6871, lon: 13.3955, name: 'Nordstrand' },
  via: [{ lat: 54.6780, lon: 13.2900, name: 'Bakenberg' }],
  finish: { lat: 54.6640, lon: 13.2558, name: 'Kreptitz', radius: 250 },
  windFromDeg: 67.5, // Ostnordost
  // Rettungsturm der Wasserrettung am Strand vor dem Zeltplatz Nonnevitz, am Waldrand neben dem Strandweg.
  // Die Lage ist im Luftbild des Landes abgelesen (dort als kleines helles Dach am Dünenrand zu sehen);
  // etwas größer als in echt, damit man ihn vom Wasser aus erkennt.
  // Bakenberg: Rettungsturm ebenerdig auf dem Dünenkamm (nach Ortskenntnis; im Luftbild steht er bei 13.30119)
  landmarks: [{ type: 'duenenturm', lat: 54.67299, lon: 13.30119, faceDeg: 350, scale: 1.0, clear: 11, open: 45 }],
  // Düne vor Bakenberg und Nonnevitz: laut Geländemodell ein Kamm von 8 bis 9 m, der Waldboden dahinter 5 bis 7 m.
  // Mit Strandhafer, zum Kamm hin Büsche; der Kamm ist um 1,5 m angehoben (das 10-m-Raster flacht ihn ab).
  // pathEvery: alle 200 m ein Strandaufgang; einer liegt (vom Meer gesehen) rund 10 m links vom Rettungsturm.
  // Hinter dem Knick am Mövenort ist die Düne zum Strand hin kahler Sand (bare).
  dunes: [
    { west: 13.2885, east: 13.313, south: 54.668, beach: 30, scarp: 9, raise: 1.0, pathEvery: 200, pathAnchor: 13.30138 },
    { west: 13.2835, east: 13.2885, south: 54.666, bare: true },
  ],
  // Holztreppen: am Mövenort hinauf zum Zeltplatz und in Kreptitz die Kliffkante hinauf (Lagen nach Luftbild geschätzt)
  accesses: [
    { lat: 54.6727, lon: 13.2863, stairs: true },
    { lat: 54.6620, lon: 13.2587, stairs: true },
  ],
  // Strandleben am Zeltplatz: Windschutze, und links vom Turm ein Volleyballfeld, gespielt wird längs zum Ufer
  beach: [
    { type: 'volleyball', lon: 13.30192, south: 54.668, inland: 11 },
    { type: 'windschutz', west: 13.2950, east: 13.3080, south: 54.668, count: 90, inland: [14, 21] },
    { type: 'windschutz', west: 13.2965, east: 13.3065, south: 54.668, count: 22, inland: [7, 13] },
  ],
  mapMargin: { e: 1800, s: 2600, n: 1800 },
  // Ostsee: kein Grundswell aus der Ferne, nur Windsee. In Richtung Ostnordost liegt nach rund 100 km Bornholm.
  // Wellenhöhe nach der Erfahrung des Nutzers, der dort fährt: Bei 22 kn, die lange blasen, sind es rund
  // 1,80 m. Das Wellenmodell des Spiels liefert das mit 60 km Windstrecke (5,5 s Periode). Die Formeln der
  // Handbücher liegen für die echten 100 km je nach Ausgabe zwischen 1,8 und 2,3 m.
  // Der kleine "Swell" steht für die geordnete, lange Dünung der Windsee, an der die Sets hängen.
  conditions: { windKn: 22, fetchKm: 60, swellH: 0.3, swellT: 6, swellDirDeg: 0, steep: 1.0 },
  // Eigene Vorgaben für das Bedienfeld statt der allgemeinen (die bringen einen Grundswell von 9 bis 12 s mit,
  // den es in der Ostsee nicht gibt). Fest ist nur die Angabe des Nutzers für 22 kn (rund 1,80 m); die
  // beiden anderen sind davon mit den Formeln für begrenzte Windstrecken hochgerechnet: 15 kn rund 1,1 m,
  // 30 kn rund 2,6 m. Die Windstrecke ist jeweils so gewählt, dass das Wellenmodell diese Höhe liefert.
  presets: [
    { name: 'Leicht · 15 kn', c: { windKn: 15, fetchKm: 50, swellH: 0.2, swellT: 6, swellDirDeg: 0 } },
    { name: 'Klassisch · 22 kn', c: { windKn: 22, fetchKm: 60, swellH: 0.3, swellT: 6, swellDirDeg: 0 } },
    { name: 'Stark · 30 kn', c: { windKn: 30, fetchKm: 70, swellH: 0.4, swellT: 6.5, swellDirDeg: 0 } },
  ],
  // Wasser: graugrün statt tiefblau, heller Sandgrund scheint nur bis etwa 3 m durch
  water: { deep: [0.01, 0.046, 0.058], scat: [0.035, 0.18, 0.145], reefA: [0.05, 0.22, 0.17], reefB: [0.2, 0.42, 0.3], shallow: 2.2 },
  // Hier bricht die Windsee selbst auf den Sandbänken (auf Maui ist es vor allem der Swell am Riff). Der
  // Anteil ist nach Gefühl gestellt: Mit 0,8 lag der Schaum bis 160 m vor dem Ufer, das war dem Nutzer, der
  // dort fährt, zu weit draußen; mit 0,58 bricht es bei 22 kn meist erst auf den letzten 40 bis 80 m.
  // Versucht und vom Nutzer wieder verworfen (Dezember 2026): Strandprofil nach Dean, Brechhöhe nach
  // Kamphuis und Höhenverlust beim Eindrehen (breaker: 'kamphuis', incidence: true). Damit brach es bei
  // starkem Wind zu weit draußen. Die Rechenwege dafür sind in waves.js, ocean.js und spot.js noch vorhanden.
  surfWind: 0.58,
  // Aussehen nach Fotos des Nutzers von diesem Küstenabschnitt: Die Steilküste ist fast überall dicht mit
  // Gebüsch und Buchen bewachsen, kahl sind nur einzelne Abbrüche aus hellem Lehm und Sand. Oben steht
  // hoher Buchen- und Kiefernwald, der Strand ist fast weißer Sand mit Geröllsäumen, und im flachen Wasser
  // liegen hier und da dunkle, rundgeschliffene Findlinge. Keine Palmen.
  // Das Küstenrelief ist hier viel feiner als auf Maui, Steilhang gilt deshalb erst ab deutlicher Neigung.
  look: {
    photoGain: 1.25, photoSat: 1.1, greyShore: 0, rockSlope: [0.12, 0.26, 0.07, 0.16],
    rockA: [0.50, 0.45, 0.35], rockB: [0.74, 0.69, 0.56], earthA: [0.52, 0.44, 0.30], earthB: [0.70, 0.62, 0.44],
    wet: [0.24, 0.23, 0.2, 0.5], palms: false,
    cliffGreen: 0.86, bushes: 0.85, boulders: 0.16, treeHeight: [12, 19], treeWidth: 0.62, treeCrown: 1.5, treeNear: 280,
    // Bäume und Gebüsch als Bildtafeln mit selbst gerenderten Buchen, Kiefern und Büschen (tools/baeume.py)
    sprites: { url: new URL('./baeume-ostsee.png', import.meta.url).href, cells: BAEUME_OSTSEE, main: 'buche', low: 'kiefer', bush: 'busch' }, spriteGain: 1.0,
  },
};
