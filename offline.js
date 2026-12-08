// Offline maps: US states downloaded on the device (Android app only) and the map style
// that draws them. Tiles are OpenStreetMap data from the daily Protomaps planet build; the
// native OfflineMaps plugin downloads them and serves them at /_offline/tiles/{z}/{x}/{y}.mvt.
import { Capacitor, registerPlugin } from '@capacitor/core';

export const OFFLINE_SUPPORTED = Capacitor.isNativePlatform();
export const OfflineMaps = OFFLINE_SUPPORTED ? registerPlugin('OfflineMaps') : null;

// [id, name, west, south, east, north]
export const STATES = [
  ['al', 'Alabama', -88.48, 30.13, -84.88, 35.02], ['ak', 'Alaska', -179.15, 51.2, -129.97, 71.55],
  ['az', 'Arizona', -114.82, 31.32, -109.04, 37.01], ['ar', 'Arkansas', -94.62, 33.0, -89.64, 36.5],
  ['ca', 'California', -124.48, 32.52, -114.13, 42.02], ['co', 'Colorado', -109.06, 36.99, -102.04, 41.01],
  ['ct', 'Connecticut', -73.73, 40.98, -71.78, 42.06], ['de', 'Delaware', -75.79, 38.45, -75.04, 39.84],
  ['dc', 'District of Columbia', -77.12, 38.79, -76.91, 39.0], ['fl', 'Florida', -87.64, 24.39, -79.97, 31.01],
  ['ga', 'Georgia', -85.61, 30.35, -80.84, 35.01], ['hi', 'Hawaii', -160.25, 18.9, -154.8, 22.24],
  ['id', 'Idaho', -117.25, 41.98, -111.04, 49.01], ['il', 'Illinois', -91.52, 36.97, -87.49, 42.51],
  ['in', 'Indiana', -88.1, 37.77, -84.78, 41.77], ['ia', 'Iowa', -96.64, 40.37, -90.14, 43.51],
  ['ks', 'Kansas', -102.06, 36.99, -94.59, 40.01], ['ky', 'Kentucky', -89.58, 36.49, -81.96, 39.15],
  ['la', 'Louisiana', -94.05, 28.92, -88.81, 33.02], ['me', 'Maine', -71.09, 42.97, -66.94, 47.46],
  ['md', 'Maryland', -79.49, 37.91, -75.04, 39.73], ['ma', 'Massachusetts', -73.51, 41.23, -69.92, 42.89],
  ['mi', 'Michigan', -90.42, 41.69, -82.41, 48.31], ['mn', 'Minnesota', -97.24, 43.49, -89.49, 49.39],
  ['ms', 'Mississippi', -91.66, 30.17, -88.09, 35.01], ['mo', 'Missouri', -95.78, 35.99, -89.1, 40.62],
  ['mt', 'Montana', -116.05, 44.35, -104.03, 49.01], ['ne', 'Nebraska', -104.06, 39.99, -95.3, 43.01],
  ['nv', 'Nevada', -120.01, 35.0, -114.03, 42.01], ['nh', 'New Hampshire', -72.56, 42.69, -70.6, 45.31],
  ['nj', 'New Jersey', -75.57, 38.92, -73.88, 41.36], ['nm', 'New Mexico', -109.06, 31.33, -103.0, 37.0],
  ['ny', 'New York', -79.77, 40.49, -71.85, 45.02], ['nc', 'North Carolina', -84.33, 33.84, -75.45, 36.59],
  ['nd', 'North Dakota', -104.06, 45.93, -96.55, 49.01], ['oh', 'Ohio', -84.83, 38.4, -80.51, 42.33],
  ['ok', 'Oklahoma', -103.01, 33.61, -94.43, 37.01], ['or', 'Oregon', -124.57, 41.99, -116.46, 46.3],
  ['pa', 'Pennsylvania', -80.53, 39.71, -74.68, 42.27], ['ri', 'Rhode Island', -71.91, 41.14, -71.11, 42.02],
  ['sc', 'South Carolina', -83.36, 32.03, -78.53, 35.22], ['sd', 'South Dakota', -104.06, 42.47, -96.43, 45.95],
  ['tn', 'Tennessee', -90.32, 34.98, -81.64, 36.68], ['tx', 'Texas', -106.65, 25.83, -93.5, 36.51],
  ['ut', 'Utah', -114.06, 36.99, -109.04, 42.01], ['vt', 'Vermont', -73.44, 42.72, -71.46, 45.02],
  ['va', 'Virginia', -83.68, 36.54, -75.23, 39.47], ['wa', 'Washington', -124.85, 45.54, -116.91, 49.01],
  ['wv', 'West Virginia', -82.65, 37.2, -77.71, 40.64], ['wi', 'Wisconsin', -92.89, 42.49, -86.24, 47.31],
  ['wy', 'Wyoming', -111.06, 40.99, -104.05, 45.01],
].map(([id, name, w, s, e, n]) => ({ id, name, bounds: [w, s, e, n] }));

/** States whose box contains a point, smallest first (the box of a neighbour can overlap). */
export function statesAt([lon, lat]) {
  return STATES
    .filter(({ bounds: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n)
    .sort((a, b) => area(a.bounds) - area(b.bounds));
}
const area = ([w, s, e, n]) => (e - w) * (n - s);

export function regionCovers(region, [lon, lat]) {
  const [w, s, e, n] = region.bounds;
  return lon >= w && lon <= e && lat >= s && lat <= n;
}

export function fmtBytes(n) {
  if (!n) return '0 MB';
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(n / 1e6))} MB`;
}

let layersPromise = null;
/** Night map style over the downloaded tiles. maxzoom: deepest zoom every region has. */
export async function offlineStyle(maxzoom = 15) {
  layersPromise ||= fetch('vendor/offline-layers.json').then((r) => r.json());
  const layers = await layersPromise;
  const base = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
  return {
    version: 8,
    name: 'Nightdrive offline',
    glyphs: `${base}offline/fonts/{fontstack}/{range}.pbf`,
    sprite: `${base}offline/sprites/dark`,
    sources: {
      offline: {
        type: 'vector',
        tiles: [`${base}_offline/tiles/{z}/{x}/{y}.mvt`],
        minzoom: 0, maxzoom,
        attribution: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>',
      },
    },
    fog: { range: [1, 12], color: '#0b0f16', 'high-color': '#101826', 'space-color': '#05070a', 'horizon-blend': 0.08 },
    lights: [
      { id: 'ambient', type: 'ambient', properties: { color: '#8aa0c8', intensity: 0.35 } },
      { id: 'moon', type: 'directional', properties: { color: '#c9d6ff', intensity: 0.25, direction: [210, 40] } },
    ],
    layers: JSON.parse(JSON.stringify(layers)),
  };
}
