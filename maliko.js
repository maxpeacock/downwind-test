// Maliko Run an der Nordküste von Maui: vom Maliko Gulch nach Westen bis vor den Hafen von Kahului.
// Koordinaten von Start und Ziel sind von Hand gesetzt (Punkte auf dem Wasser vor Bucht und Hafeneinfahrt).

import { MALIKO_DATA } from './maliko-daten.js';
import { MALIKO_FINE, MALIKO_IMAGES } from './maliko-fein.js';
import { MALIKO_COASTLINE } from './maliko-kueste.js';

export const MALIKO = {
  key: 'maliko',
  name: 'Maliko Run',
  region: 'Maui, Hawaii',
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
  // Typischer Passattag: kräftiger Wind, lange Windstrecke über den offenen Pazifik
  conditions: { windKn: 24, fetchKm: 90, swellH: 0.9, swellT: 10, swellDirDeg: -10, steep: 1.0 },
};
