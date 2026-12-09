// Copies the libraries the app needs into vendor/ (so it starts without a CDN),
// then assembles the web app into www/ for Capacitor to package.
//   node scripts/build.mjs               vendor + www
//   node scripts/build.mjs --vendor-only vendor only (for running in a browser)
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { layers as pmLayers, namedFlavor } from '@protomaps/basemaps';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (p) => join(root, 'node_modules', p);

const VENDOR = [
  ['mapbox-gl/dist/mapbox-gl.js', 'mapbox-gl.js'],
  ['mapbox-gl/dist/mapbox-gl.css', 'mapbox-gl.css'],
  ['three/build/three.module.js', 'three/three.module.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/addons/utils/BufferGeometryUtils.js'],
  ['three/examples/jsm/loaders/GLTFLoader.js', 'three/addons/loaders/GLTFLoader.js'],
  ['three/examples/jsm/loaders/DRACOLoader.js', 'three/addons/loaders/DRACOLoader.js'],
  ['three/examples/jsm/libs/meshopt_decoder.module.js', 'three/addons/libs/meshopt_decoder.module.js'],
  ['three/examples/jsm/libs/draco/gltf/draco_decoder.wasm', 'three/addons/libs/draco/gltf/draco_decoder.wasm'],
  ['three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js', 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js'],
  ['three/examples/jsm/libs/draco/gltf/draco_decoder.js', 'three/addons/libs/draco/gltf/draco_decoder.js'],
  ['@capacitor/core/dist/index.js', 'capacitor-core.js'],
];

const vendorDir = join(root, 'vendor');
for (const [from, to] of VENDOR) {
  const src = nm(from);
  if (!existsSync(src)) throw new Error(`Missing ${from}. Run "npm install" first.`);
  const dest = join(vendorDir, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest);
}
writeFileSync(join(vendorDir, 'offline-layers.json'), JSON.stringify(offlineLayers()));
console.log(`vendor/: ${VENDOR.length + 1} files`);

// Map layers for downloaded OpenStreetMap tiles (Protomaps schema), recoloured to match the
// online night map: near-black land, deep blue water, blue-grey roads, extruded buildings.
function offlineLayers() {
  const flavor = {
    ...namedFlavor('dark'),
    background: '#07090d', earth: '#0b0e13', water: '#0a1624', glacier: '#10141b',
    park_a: '#0c1612', park_b: '#0d1a14', wood_a: '#0c1310', wood_b: '#0c1310', scrub_a: '#0d1110', scrub_b: '#0d1110',
    hospital: '#120f12', industrial: '#0f1115', school: '#110f12', pedestrian: '#10131a', aerodrome: '#0f1218',
    beach: '#16161a', sand: '#131317', zoo: '#0d1311', military: '#111214',
    minor_service: '#222935', minor_a: '#2b3341', minor_b: '#262d3a', other: '#222935', link: '#36404f',
    major: '#3e4a5c', highway: '#52617a', bridges_minor: '#2b3341', bridges_link: '#36404f',
    bridges_major: '#3e4a5c', bridges_highway: '#52617a', bridges_other: '#222935',
    roads_label_minor: '#6b7689', roads_label_major: '#8a96aa',
    tunnel_minor: '#161b22', tunnel_link: '#1a2029', tunnel_major: '#1d232d', tunnel_highway: '#212836', tunnel_other: '#161b22',
    buildings: '#161c26', boundaries: '#3d475a', railway: '#1b2029',
  };
  return pmLayers('offline', flavor, { lang: 'en' }).map((l) => {
    if (l.id !== 'buildings') return l;
    // 3D buildings from the OSM height tags, lit a little from within like the online map.
    return {
      id: 'buildings', type: 'fill-extrusion', source: 'offline', 'source-layer': 'buildings', minzoom: 14,
      filter: l.filter,
      paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'height'], 8], 0, '#151b25', 60, '#1d2533', 200, '#26303f'],
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, ['coalesce', ['get', 'height'], 8]],
        'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0],
        'fill-extrusion-opacity': 0.92,
        'fill-extrusion-emissive-strength': 0.35,
      },
    };
  });
}

// The project sits in iCloud Drive, whose sync sometimes leaves "name 2" copies of generated
// files. Android's build rejects them, so clear them out of generated folders first.
function removeSyncCopies(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (/ \d+(\.[^.]+)?$/.test(e.name)) { rmSync(p, { recursive: true, force: true }); continue; }
    if (e.isDirectory() && e.name !== 'node_modules') removeSyncCopies(p);
  }
}
for (const d of ['vendor', 'android/app/src', 'android/capacitor-cordova-android-plugins', 'android/app/src/main/assets']) removeSyncCopies(join(root, d));

if (!process.argv.includes('--vendor-only')) {
  const www = join(root, 'www');
  rmSync(www, { recursive: true, force: true });
  mkdirSync(www);
  for (const f of ['index.html', 'app.js', 'scenery.js', 'roads.js', 'lanes.js', 'traffic-density.js', 'perception.js', 'weather.js', 'quality.js',
    'updater.js', 'gps.js', 'drivetime.js', 'vehicles.js', 'offline.js', 'styles.css', 'icon.svg', 'manifest.webmanifest']) {
    if (existsSync(join(root, f))) cpSync(join(root, f), join(www, f));
  }
  cpSync(vendorDir, join(www, 'vendor'), { recursive: true });
  cpSync(join(root, 'offline'), join(www, 'offline'), { recursive: true });
  cpSync(join(root, 'icons'), join(www, 'icons'), { recursive: true });
  console.log('www/: ready');
}
