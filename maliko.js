// Maliko Run an der Nordküste von Maui: vom Maliko Gulch nach Westen bis vor den Hafen von Kahului.
// Koordinaten von Start und Ziel sind von Hand gesetzt (Punkte auf dem Wasser vor Bucht und Hafeneinfahrt).

import { MALIKO_DATA } from './maliko-daten.js';
import { MALIKO_FINE, MALIKO_IMAGES } from './maliko-fein.js';
import { MALIKO_COASTLINE } from './maliko-kueste.js';
import { BAEUME_TROPEN } from './baeume-tropen.js';

export const MALIKO = {
  key: 'maliko',
  name: 'Maliko Run',
  region: 'Maui, Hawaii',
  // Quellenvermerk, steht im Spiel an der Übersichtskarte
  credit: 'Karten: USGS, NOAA NCEI, NASA SRTM',
  data: MALIKO_DATA,
  fine: MALIKO_FINE, // Küste im 45-m-Raster (an steilen Ufern ungenau, deshalb mit eigener Küstenlinie)
  coastline: MALIKO_COASTLINE, // Land/Meer im 50-m-Raster
  // Luftbilder (USGS The National Map, Orthoimagery): Datei und Ausschnitt in Länge/Breite
  images: {
    coast: { url: new URL('./maliko-kueste.jpg', import.meta.url).href, ...MALIKO_IMAGES.coast },
    island: { url: new URL('./maliko-insel.jpg', import.meta.url).href, ...MALIKO_IMAGES.island },
  },
  // Wassertiefe für Riff und Brandung: vermessene Tiefen aus dem Küstenmodell von NOAA NCEI (Continuously
  // Updated DEM, 1/9 Bogensekunde, Stand 2021, gemeinfrei, Quelle nennen), auf etwa 25 m gemittelt (tools/riff.py).
  // Graustufen in Achtelmetern, Ausschnitt wie das Küstenluftbild.
  depth: { url: new URL('./maliko-tiefe.png', import.meta.url).href, lon0: MALIKO_IMAGES.coast.lon0, lat0: MALIKO_IMAGES.coast.lat0, lon1: MALIKO_IMAGES.coast.lon1, lat1: MALIKO_IMAGES.coast.lat1, scale: 8 },
  // Feines Relief des Küstenstreifens (NOAA NCEI, wie die Wassertiefen) und Bewuchs aus dem Luftbild (tools/relief.py)
  shore: { url: new URL('./maliko-ufer.png', import.meta.url).href, lon0: MALIKO_IMAGES.coast.lon0, lat0: MALIKO_IMAGES.coast.lat0, lon1: MALIKO_IMAGES.coast.lon1, lat1: MALIKO_IMAGES.coast.lat1, scale: 10 },
  start: { lat: 20.9425, lon: -156.3400, name: 'Maliko Gulch' },
  finish: { lat: 20.9030, lon: -156.4725, name: 'Kahului', radius: 300 },
  windFromDeg: 68, // Passat aus Ostnordost
  // Bäume als Bildtafeln mit selbst gerenderten Kokospalmen und Laubbäumen mit Schirmkrone (tools/baeume.py)
  look: {
    sprites: { url: new URL('./baeume-tropen.png', import.meta.url).href, cells: BAEUME_TROPEN, main: 'laub', palm: 'palme', bush: 'busch' },
    spriteGain: 1.0, treeHeight: [7, 12],
    highDark: 1,   // Berge dunkelgrün, wie auf Fotos von Hookipa mit den West-Maui-Bergen im Hintergrund
    // Steilküste wie auf Drohnenbildern vom Maliko Gulch: Die Wände sind fast ganz grün bewachsen, nur die
    // untersten Meter sind dunkler Fels, davor liegen Basaltblöcke im Wasser
    cliffGreen: 0.8, cliffFoot: [5, 13], cliffTint: 0.95, bushes: 1.0, boulders: 0.2, boulderTone: 0.5,
  },
  // Hookipa Beach Park, nach Fotos: geschwungener Sandstrand, davor eine dunkle Lavafelsplatte, dahinter eine
  // Reihe Kokospalmen und Bäume mit offenen Pavillons, an der Böschung dichter Bewuchs
  groves: [
    { kind: 'palm', count: 70, width: 28, height: [1.6, 8], path: [[20.93318, -156.3603], [20.93312, -156.3590], [20.93318, -156.3577], [20.9337, -156.3569], [20.9341, -156.3564]] },
    { kind: 'tree', count: 90, width: 40, height: [5, 16], path: [[20.9329, -156.3607], [20.93285, -156.3590], [20.9329, -156.3576], [20.9335, -156.3564], [20.9342, -156.3558]] },
    { kind: 'tree', count: 30, width: 60, height: [3, 18], path: [[20.9328, -156.3609], [20.9325, -156.3614]] },
  ],
  rocks: [
    { count: 260, width: 26, path: [[20.93355, -156.3607], [20.93352, -156.3592], [20.93356, -156.3580], [20.9338, -156.3572], [20.9341, -156.3568], [20.9345, -156.3562]] },
    { count: 90, width: 45, path: [[20.9336, -156.3610], [20.9337, -156.3602]] },
  ],
  landmarks: [
    { type: 'pavillon', lat: 20.93306, lon: -156.3589, faceDeg: 0, clear: 7 },
    { type: 'pavillon', lat: 20.93306, lon: -156.3584, faceDeg: 0, clear: 7 },
    { type: 'pavillon', lat: 20.93310, lon: -156.3579, faceDeg: 0, clear: 7 },
  ],
  // Typischer Passattag: kräftiger Wind, lange Windstrecke über den offenen Pazifik
  conditions: { windKn: 24, fetchKm: 90, swellH: 0.9, swellT: 10, swellDirDeg: -10, steep: 1.0 },
};
