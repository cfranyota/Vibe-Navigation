// Street scenery drawn in the three.js layer: trees lining the route and working traffic
// signals at every intersection the Directions API marks with `traffic_signal`.
// Everything is placed in metres relative to an anchor near the car (re-anchored as it
// moves), so positions stay exact however long the route is. Frame: x east, y north, z up.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;
const VIEW_RADIUS = 520;          // metres around the car that get scenery
const MAX_TREES_PER_KIND = 420;
const MAX_SIGNALS = 10;
const MAX_SIGNS = 24;            // stop / yield signs in view
const GREEN_RADIUS = 240;         // metres around the car that get bushes and grass
const GREEN_CELL = 3.2;           // one plant at most per cell of this size
const MAX_BUSHES = 700;
const MAX_TUFTS = 2600;
const TUFT_RADIUS = 100;          // grass tufts are small: only near the car

// Signal timing (seconds): green, then amber, then red; both directions of the route share it.
export const SIGNAL = { cycle: 40, green: 19, amber: 3.5 };

const hash = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const toXY = (ll, ref) => {
  const k = DEG * R_EARTH;
  return [(ll[0] - ref[0]) * k * Math.cos(ref[1] * DEG), (ll[1] - ref[1]) * k];
};
const toLL = (x, y, ref) => {
  const k = DEG * R_EARTH;
  return [ref[0] + x / (k * Math.cos(ref[1] * DEG)), ref[1] + y / k];
};

/** Phase of a signal at time t (s): 'g' | 'a' | 'r'. */
function cyclePhase(sig, t) {
  const p = ((t + sig.off) % SIGNAL.cycle + SIGNAL.cycle) % SIGNAL.cycle;
  return p < SIGNAL.green ? 'g' : p < SIGNAL.green + SIGNAL.amber ? 'a' : 'r';
}
export function signalPhase(sig, t) {
  const h = sig.hold;
  if (!h) return cyclePhase(sig, t);
  if (h.want === 'go') return 'g';
  return h.from === 'g' && t - h.t < SIGNAL.amber ? 'a' : 'r';   // a green goes amber first
}
/** Make a signal turn green now (used when the car has waited long enough at a red). */
export function forceGreen(sig, t) {
  sig.hold = null;
  sig.off = -t % SIGNAL.cycle;
}
/**
 * Take over a signal from its timer: 'go' turns it green now; 'stop' turns it red (through
 * amber if it was green). Used with live GPS so the lights follow how you actually drive.
 */
export function holdSignal(sig, want, t) {
  if (sig.hold?.want === want) return;
  sig.hold = { want, t, from: signalPhase(sig, t) };
}

// Roughly California: its outline as [lon, lat] (the Nevada line runs diagonally).
const CALIFORNIA = [[-124.5, 42], [-120, 42], [-120, 39], [-114.6, 35.0], [-114.4, 34.1], [-114.7, 32.7],
  [-117.1, 32.5], [-118.6, 33.0], [-121.0, 34.3], [-122.6, 36.7], [-123.9, 39.2], [-124.6, 40.4]];
export function inCalifornia([lon, lat]) {
  let inside = false;
  for (let i = 0, j = CALIFORNIA.length - 1; i < CALIFORNIA.length; j = i++) {
    const [xi, yi] = CALIFORNIA[i], [xj, yj] = CALIFORNIA[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/* ───────────────────────── models ───────────────────────── */

// Jitter a geometry's vertices with smooth-ish noise so canopies read as foliage, not spheres.
function lumpy(geo, amount, seed) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 - seed) * Math.sin(z * 3.7 + seed * 2);
    const k = 1 + n * amount;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

function paint(geo, top, bottom, zMin, zMax) {
  const p = geo.attributes.position;
  const c = new Float32Array(p.count * 3);
  const a = new THREE.Color(bottom), b = new THREE.Color(top), t = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const k = THREE.MathUtils.clamp((p.getZ(i) - zMin) / (zMax - zMin), 0, 1);
    t.copy(a).lerp(b, k);
    const v = 0.88 + hash(i, 7) * 0.24;   // per-vertex variation
    c[i * 3] = t.r * v; c[i * 3 + 1] = t.g * v; c[i * 3 + 2] = t.b * v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

function trunk(h, r0, r1, color, bend = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, h, 10, 6, false);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, h / 2);
  if (bend) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setX(i, p.getX(i) + bend * (z / h) ** 2); }
    g.computeVertexNormals();
  }
  return paint(g, color, color, 0, h);
}

function merge(parts) {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  g.computeBoundingSphere();
  return g;
}

function blob(r, x, y, z, seed) {
  const g = lumpy(new THREE.IcosahedronGeometry(r, 3), 0.16, seed);
  g.translate(x, y, z);
  return g;
}

// Broad deciduous street tree (London plane / maple look).
function deciduous(seed) {
  const parts = [trunk(3.4, 0.24, 0.16, '#3b2a1e')];
  const blobs = [[0, 0, 5.4, 2.3], [1.3, 0.4, 4.8, 1.6], [-1.2, -0.5, 4.9, 1.7], [0.3, -1.3, 5.0, 1.5], [-0.4, 1.2, 5.2, 1.6], [0.2, 0.1, 6.6, 1.5]];
  blobs.forEach(([x, y, z, r], i) => parts.push(paint(blob(r * (0.9 + hash(seed, i) * 0.2), x, y, z, seed + i), '#5f8a3f', '#1f3a1c', 3, 8)));
  return merge(parts);
}

// Narrow columnar tree (cypress / poplar).
function columnar(seed) {
  const parts = [trunk(1.6, 0.18, 0.14, '#3a2b20')];
  const g = lumpy(new THREE.SphereGeometry(1.25, 18, 22), 0.12, seed);
  g.scale(1, 1, 3.4);
  g.translate(0, 0, 5.6);
  parts.push(paint(g, '#3f6b38', '#142a15', 1.5, 10));
  return merge(parts);
}

// Conifer: stacked, slightly drooping cones.
function conifer(seed) {
  const parts = [trunk(2.2, 0.22, 0.12, '#3a2a1f')];
  for (let i = 0; i < 4; i++) {
    const r = 2.3 - i * 0.48, h = 2.6 - i * 0.25;
    const g = lumpy(new THREE.ConeGeometry(r, h, 14, 3), 0.08, seed + i);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 2.0 + i * 1.55 + h / 2);
    parts.push(paint(g, '#2f5a3a', '#11261a', 1.5, 9));
  }
  return merge(parts);
}

// Palm: curved trunk and arching fronds.
function palm(seed) {
  const parts = [trunk(7.5, 0.26, 0.18, '#6b5640', 0.9)];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + hash(seed, i);
    const len = 3.2 + hash(seed, i + 9) * 0.8;
    const g = new THREE.PlaneGeometry(len, 0.75, 10, 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k) + len / 2, w = p.getY(k) * Math.sin((x / len) * Math.PI);
      p.setXYZ(k, x, w, -0.22 * x * x / len);
    }
    g.computeVertexNormals();
    g.rotateZ(a);
    g.translate(0.9, 0, 7.5);
    parts.push(paint(g, '#4f7d3a', '#2a4a22', 6, 7.6));
  }
  return merge(parts);
}

// Shrub: a few overlapping leafy lumps.
function bush(seed) {
  const parts = [];
  const lumps = [[0, 0, 0.55, 0.75], [0.55, 0.2, 0.42, 0.55], [-0.5, -0.15, 0.45, 0.58], [0.1, -0.5, 0.4, 0.5]];
  lumps.forEach(([x, y, z, r], i) => {
    if (seed > 3 && i === 3) return;
    const g = lumpy(new THREE.IcosahedronGeometry(r * (0.85 + hash(seed, i) * 0.3), 2), 0.2, seed * 7 + i);
    g.scale(1, 1, 0.82);
    g.translate(x, y, z);
    parts.push(paint(g, seed > 3 ? '#5d8f3a' : '#4a7a33', '#1b3416', 0, 1.2));
  });
  return merge(parts);
}

// Grass tuft: a ring of thin, slightly bent blades.
function tuft() {
  const parts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + hash(i, 3), h = 0.28 + hash(i, 5) * 0.26, lean = 0.08 + hash(i, 8) * 0.1;
    const g = new THREE.BufferGeometry();
    const w = 0.035, ca = Math.cos(a), sa = Math.sin(a);
    const v = [-w * sa, w * ca, 0, w * sa, -w * ca, 0, lean * ca, lean * sa, h];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
    g.computeVertexNormals();
    g.translate(ca * 0.06, sa * 0.06, 0);
    parts.push(paint(g, '#86b24c', '#2e5a1f', 0, 0.5));
  }
  return merge(parts);
}

// Point-in-polygon (rings of [x, y]; first ring outer, the rest holes).
function inside(rings, x, y) {
  let ins = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
    }
  }
  return ins;
}

const TREE_KINDS = ['deciduous', 'deciduous2', 'columnar', 'conifer', 'palm'];
function treeGeometry(kind) {
  if (kind === 'deciduous') return deciduous(1);
  if (kind === 'deciduous2') return deciduous(5);
  if (kind === 'columnar') return columnar(3);
  if (kind === 'conifer') return conifer(4);
  return palm(2);
}

// US-style mast-arm signal: pole on the far right corner, arm over the lanes, two heads
// facing approaching traffic. Returns { object, lenses: { r, a, g } } with per-signal materials.
function buildSignalPole(shared) {
  const root = new THREE.Group();
  const { metal, housing, plate, dimR, dimA, dimG, glowTex } = shared;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 6.6, 14), metal);
  pole.rotation.x = Math.PI / 2; pole.position.z = 3.3;
  root.add(pole);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.5, 14), metal);
  base.rotation.x = Math.PI / 2; base.position.z = 0.25;
  root.add(base);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 7.4, 10), metal);
  arm.rotation.z = Math.PI / 2; arm.position.set(-3.6, 0, 6.15);
  root.add(arm);
  const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.6, 6), metal);
  brace.rotation.z = Math.PI / 2 - 0.45; brace.position.set(-1.15, 0, 5.62);
  root.add(brace);

  const on = {
    r: new THREE.MeshBasicMaterial({ color: 0xff2a1a }),
    a: new THREE.MeshBasicMaterial({ color: 0xffb21a }),
    g: new THREE.MeshBasicMaterial({ color: 0x23ff9a }),
  };
  const glow = {
    r: new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff3a22, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    a: new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffa020, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    g: new THREE.MeshBasicMaterial({ map: glowTex, color: 0x30ffb0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
  const lensGeo = new THREE.CircleGeometry(0.13, 24);
  // Half-tube along y (towards drivers) shading the top of each lens.
  const visorGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.24, 16, 1, true, -Math.PI / 2, Math.PI);
  const heads = [];
  for (const x of [-2.9, -5.9]) {
    const head = new THREE.Group();
    head.position.set(x, 0, 5.55);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 1.08), housing);
    head.add(box);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.03, 1.34), plate);
    back.position.y = 0.17;
    head.add(back);
    const lenses = {};
    [['r', 0.34], ['a', 0], ['g', -0.34]].forEach(([k, z]) => {
      const lens = new THREE.Mesh(lensGeo, k === 'r' ? dimR : k === 'a' ? dimA : dimG);
      lens.rotation.x = Math.PI / 2; lens.position.set(0, -0.152, z);
      head.add(lens);
      const visor = new THREE.Mesh(visorGeo, housing);
      visor.position.set(0, -0.27, z + 0.02);
      head.add(visor);
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), glow[k]);
      halo.rotation.x = Math.PI / 2; halo.position.set(0, -0.2, z);
      halo.visible = false;
      head.add(halo);
      lenses[k] = { lens, halo, dim: lens.material };
    });
    heads.push(lenses);
    root.add(head);
  }
  root.visible = false;
  return {
    object: root,
    set(phase) {
      for (const h of heads) {
        for (const k of ['r', 'a', 'g']) {
          const lit = phase === k;
          h[k].lens.material = lit ? on[k] : h[k].dim;
          h[k].halo.visible = lit;
        }
      }
    },
  };
}

/* ───────────────────────── scenery ───────────────────────── */

// A sign face printed on a canvas: a red STOP octagon, or a red-rimmed YIELD triangle.
const signTextures = {};
function signTexture(kind) {
  if (signTextures[kind]) return signTextures[kind];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const poly = (pts) => { x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); };
  if (kind === 'stop') {
    const oct = (r) => Array.from({ length: 8 }, (_, i) => [64 + r * Math.cos((i + 0.5) * Math.PI / 4), 64 + r * Math.sin((i + 0.5) * Math.PI / 4)]);
    x.fillStyle = '#fff'; poly(oct(63)); x.fill();
    x.fillStyle = '#c3141c'; poly(oct(57)); x.fill();
    x.fillStyle = '#fff'; x.font = 'bold 38px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('STOP', 64, 66);
  } else {
    x.fillStyle = '#c3141c'; poly([[4, 12], [124, 12], [64, 120]]); x.fill();
    x.fillStyle = '#fff'; poly([[30, 26], [98, 26], [64, 90]]); x.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (signTextures[kind] = t);
}

export class Scenery {
  constructor() {
    this.object = new THREE.Group();
    this.trees = [];       // { ll, kind, s, rot }
    this.signals = [];     // { d, ll, h, side, off, stopFwd, stopBack }
    this.anchor = null;
    this.lastRebuild = { ll: null, t: 0 };
    this.green = [];       // green-area polygons from the map, as [lon, lat] rings
    this.greenKey = '';
    this.greenAt = null;   // where bushes and grass were last scattered
    this.avoid = null;     // grid of route samples: no plants on the road or sidewalk
    this.signs = [];       // { ll, h, kind: 'stop' | 'yield' } road signs facing traffic heading h
    this.detail = 1;       // share of plants and trees drawn (graphics quality)
    this.elev = null;      // ll → ground height in metres (null while unknown), when there are hills
    this.zRef = 0;         // ground height under our car: the scene's zero

    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    this.treeMeshes = {};
    for (const kind of TREE_KINDS) {
      const mesh = new THREE.InstancedMesh(treeGeometry(kind), leafMat, MAX_TREES_PER_KIND);
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.treeMeshes[kind] = mesh;
      this.object.add(mesh);
    }

    const glowTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const shared = {
      metal: new THREE.MeshStandardMaterial({ color: 0x5b6068, metalness: 0.7, roughness: 0.45 }),
      housing: new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide }),
      plate: new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.7, emissive: 0x2a2405, emissiveIntensity: 0.4 }),
      dimR: new THREE.MeshStandardMaterial({ color: 0x3a0a08, roughness: 0.2, metalness: 0.1 }),
      dimA: new THREE.MeshStandardMaterial({ color: 0x3a2806, roughness: 0.2, metalness: 0.1 }),
      dimG: new THREE.MeshStandardMaterial({ color: 0x06301f, roughness: 0.2, metalness: 0.1 }),
      glowTex,
    };
    const plantMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    this.bushMeshes = [bush(1), bush(5)].map((g) => {
      const m = new THREE.InstancedMesh(g, plantMat, MAX_BUSHES);
      m.count = 0; m.frustumCulled = false; return m;
    });
    this.tuftMesh = new THREE.InstancedMesh(tuft(), plantMat, MAX_TUFTS);
    this.tuftMesh.count = 0; this.tuftMesh.frustumCulled = false;
    // Plants have their own anchor (they're re-placed less often than trees).
    this.plants = new THREE.Group();
    this.plants.add(...this.bushMeshes, this.tuftMesh);
    this.object.add(this.plants);

    // Stop and yield signs: a post and a printed face (instanced; a handful in view).
    const post = new THREE.CylinderGeometry(0.035, 0.035, 2.1, 6).rotateX(Math.PI / 2).translate(0, 0, 1.05);
    this.signPosts = new THREE.InstancedMesh(post, shared.metal, MAX_SIGNS);
    const face = new THREE.PlaneGeometry(0.76, 0.76).rotateX(Math.PI / 2).translate(0, -0.05, 2.35);
    const back = new THREE.PlaneGeometry(0.7, 0.7).rotateX(-Math.PI / 2).translate(0, -0.045, 2.35);
    this.signFaces = {};
    for (const kind of ['stop', 'yield']) {
      const mat = new THREE.MeshStandardMaterial({ map: signTexture(kind), transparent: true, alphaTest: 0.5, roughness: 0.5, emissive: 0xffffff, emissiveMap: signTexture(kind), emissiveIntensity: 0.25 });
      this.signFaces[kind] = new THREE.InstancedMesh(face, mat, MAX_SIGNS);
    }
    this.signBacks = new THREE.InstancedMesh(back, new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 0.6, metalness: 0.5 }), MAX_SIGNS);
    for (const m of [this.signPosts, this.signBacks, ...Object.values(this.signFaces)]) { m.count = 0; m.frustumCulled = false; this.object.add(m); }

    this.poles = [];
    for (let i = 0; i < MAX_SIGNALS * 2; i++) {
      const p = buildSignalPole(shared);
      this.poles.push(p);
      this.object.add(p.object);
    }
  }

  /**
   * Plan scenery for a route. route: Route (metres from route.ref), legs: Directions legs.
   * side(d, s): the roadside at route distance d on side s (1 right, −1 left):
   * { edge: metres from the centre line to the curb, tree: where trees stand, walk }.
   */
  setRoute(route, legs, projectNear, side = null) {
    this.trees = [];
    this.signals = [];
    this.lastRebuild = { ll: null, t: 0 };
    this.origin = route.ref;
    this.greenAt = null;
    // Route samples on a 30 m grid (origin metres), each with the half-width that's road.
    const grid = new Map();
    for (let d = 0; d <= route.length; d += 4) {
      const p = route.pointAt(d);
      const w = side ? Math.max(side(d, 1).edge, side(d, -1).edge) + 4.2 : 12;
      const k = `${Math.floor(p[0] / 30)},${Math.floor(p[1] / 30)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([p[0], p[1], w]);
    }
    this.avoid = grid;
    const ints = [];
    let hint = 0;
    for (const s of legs.flatMap((l) => l.steps)) {
      for (const x of s.intersections || []) {
        const pr = projectNear(route, toXY(x.location, route.ref), hint);
        hint = pr.i;
        if (pr.dist > 6) continue;
        ints.push({ d: pr.d, x, cls: x.mapbox_streets_v8?.class || '', lanes: x.lanes?.length || 0, branches: x.bearings?.length || 0 });
      }
    }
    ints.sort((a, b) => a.d - b.d);

    // Signals (one per intersection; the API sometimes repeats one a few metres apart).
    for (const it of ints) {
      if (!it.x.traffic_signal || it.d < 12 || it.d > route.length - 5) continue;
      if (this.signals.length && it.d - this.signals[this.signals.length - 1].d < 25) continue;
      const [lon, lat] = it.x.location;
      this.signals.push({ d: it.d, h: route.headingAt(it.d, 6), off: hash(lon * 1000, lat * 1000) * SIGNAL.cycle, ll: it.x.location, kerb: 0 });
    }

    // Trees: both kerbs, every ~13 m, not on motorways/tunnels, clear of junctions and signals.
    const at = (d) => { let c = ints[0] || { cls: '', lanes: 0 }; for (const it of ints) { if (it.d > d) break; c = it; } return c; };
    // Kerb distance from the route line (the road's centre): wider roads push trees out.
    const half = (it) => Math.max({ primary: 10, secondary: 8.6, tertiary: 7.8 }[it.cls] || 7, it.lanes * 3.3 + 3);
    for (const sg of this.signals) {
      sg.kerbR = side ? side(sg.d - 15, 1).edge : half(at(sg.d - 15));
      sg.kerbL = side ? side(sg.d + 15, -1).edge : half(at(sg.d - 15));
    }
    const nearJunction = (d) => ints.some((it) => it.branches >= 3 && Math.abs(it.d - d) < 17);
    const lat0 = route.ref[1];
    const california = inCalifornia(route.ref);
    let palmDue = 0.35;                                    // California: exactly 70% palms
    const kindFor = (r) => {
      if (california) {
        palmDue += 0.7;
        if (palmDue >= 1) { palmDue -= 1; return 'palm'; }
        return r < 0.34 ? 'columnar' : r < 0.67 ? 'deciduous' : 'deciduous2';
      }
      if (Math.abs(lat0) < 34 && r < 0.35) return 'palm';
      if (Math.abs(lat0) > 44 && r < 0.4) return 'conifer';
      if (r < 0.12) return 'conifer';
      if (r < 0.3) return 'columnar';
      return r < 0.65 ? 'deciduous' : 'deciduous2';
    };
    for (let i = 0, d = 8; d < route.length - 8; i++, d += 11 + hash(i, 3) * 5) {
      const it = at(d);
      if (/motorway|trunk|link/.test(it.cls) || nearJunction(d)) continue;
      const kerb = half(it);
      const p = route.pointAt(d), h = route.headingAt(d, 4);
      for (const s of [1, -1]) {
        if (hash(i, s + 5) < 0.3) continue;
        const off = s * (side ? side(d, s).tree + (hash(i, s + 9) - 0.5) * 0.3 : kerb + 0.6 + hash(i, s + 9) * 1.4);
        const sd = s;
        const x = p[0] + Math.cos(h) * off, y = p[1] - Math.sin(h) * off;
        this.trees.push({
          ll: toLL(x, y, route.ref), kind: kindFor(hash(i, sd + 13)),
          s: 0.8 + hash(i, sd + 17) * 0.45, rot: hash(i, sd + 21) * Math.PI * 2,
        });
      }
    }
    return this.signals;
  }

  /** Road signs along the route: [{ ll, h, kind }] (kind 'stop' or 'yield', h the traffic's heading). */
  setSigns(list) {
    this.signs = list;
    this.lastRebuild = { ll: null, t: 0 };
  }

  /** Hills: `fn(ll)` gives the ground height there (or null if not loaded yet); null for a flat map. */
  setElevation(fn) {
    if (fn === this.elev) return;
    this.elev = fn;
    for (const t of this.trees) t.z = undefined;
    for (const g of this.signs) g.z = undefined;
    this.greenAt = null;
    this.lastRebuild = { ll: null, t: 0 };
  }

  // Ground height at ll, remembered on `item` once known; our own car's height until then.
  ground(ll, item = null) {
    if (!this.elev) return 0;
    if (item && item.z != null) return item.z;
    const e = this.elev(ll);
    if (e == null || Number.isNaN(e)) return this.zRef;
    if (item) item.z = e;
    return e;
  }

  /** Graphics quality: share (0…1) of trees, bushes and grass tufts drawn. */
  setDetail(f) {
    if (f === this.detail) return;
    this.detail = f;
    this.greenAt = null;
    this.lastRebuild = { ll: null, t: 0 };
  }

  /** Green areas (parks, grass, woods) from the map: arrays of [lon, lat] rings. */
  setGreen(polys) {
    const key = polys.length + ':' + polys.slice(0, 6).map((p) => p[0]?.[0]?.join()).join('|');
    if (key === this.greenKey) return;
    this.greenKey = key;
    this.green = polys;
    this.greenAt = null;
  }

  // Scatter shrubs and grass tufts over green areas near the car, on a world-fixed grid so
  // the same plants come back in the same places. Nothing on the road or sidewalks.
  scatterGreen() {
    const here = this.greenAt;
    const origin = this.origin || here;
    const [ox, oy] = toXY(origin, here);                   // origin, in plant-anchor metres
    const [cx, cy] = toXY(here, origin);                   // car, in origin metres
    const R = GREEN_RADIUS;
    const polys = [];
    for (const rings of this.green) {
      const local = rings.map((r) => r.map((ll) => toXY(ll, origin)));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of local[0] || []) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (x1 < cx - R || x0 > cx + R || y1 < cy - R || y0 > cy + R) continue;
      polys.push({ local, x0, y0, x1, y1 });
    }
    const onRoad = (x, y) => {
      if (!this.avoid) return false;
      const gx = Math.floor(x / 30), gy = Math.floor(y / 30);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const [px, py, w] of this.avoid.get(`${gx + i},${gy + j}`) || []) if ((px - x) ** 2 + (py - y) ** 2 < w * w) return true;
      }
      return false;
    };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1);
    const nb = [0, 0];
    let nt = 0;
    const maxB = Math.round(MAX_BUSHES * this.detail), maxT = Math.round(MAX_TUFTS * this.detail * this.detail);
    if (polys.length) {
      const C = GREEN_CELL;
      for (let gx = Math.floor((cx - R) / C); gx <= Math.ceil((cx + R) / C); gx++) {
        for (let gy = Math.floor((cy - R) / C); gy <= Math.ceil((cy + R) / C); gy++) {
          const r = hash(gx, gy);
          if (r > 0.72) continue;
          const x = (gx + hash(gx + 0.5, gy)) * C, y = (gy + hash(gx, gy + 0.5)) * C;
          if ((x - cx) ** 2 + (y - cy) ** 2 > R * R) continue;
          if (!polys.some((p) => x > p.x0 && x < p.x1 && y > p.y0 && y < p.y1 && inside(p.local, x, y))) continue;
          if (onRoad(x, y)) continue;
          const s = 0.7 + hash(gy, gx) * 0.7;
          q.setFromAxisAngle(zAxis, hash(gx * 3, gy) * Math.PI * 2);
          v.set(x + ox, y + oy, this.elev ? this.ground(toLL(x, y, origin)) : 0);
          if (r < 0.13) {
            const k = r < 0.065 ? 0 : 1;
            if (nb[k] >= maxB) continue;
            m.compose(v, q, sc.set(s, s, s * (0.8 + hash(gx, gy * 3) * 0.5)));
            this.bushMeshes[k].setMatrixAt(nb[k]++, m);
          } else if (nt < maxT && (x - cx) ** 2 + (y - cy) ** 2 < TUFT_RADIUS * TUFT_RADIUS) {
            m.compose(v, q, sc.set(s, s, s));
            this.tuftMesh.setMatrixAt(nt++, m);
          }
        }
      }
    }
    this.bushMeshes.forEach((b, k) => { b.count = nb[k]; b.instanceMatrix.needsUpdate = true; });
    this.tuftMesh.count = nt;
    this.tuftMesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.trees = [];
    this.signals = [];
    this.signs = [];
    for (const m of [this.signPosts, this.signBacks, ...Object.values(this.signFaces)]) m.count = 0;
    this.avoid = null;
    for (const m of Object.values(this.treeMeshes)) m.count = 0;
    for (const p of this.poles) p.object.visible = false;
  }

  /** Re-place visible scenery around the car (cheap; done every ~40 m or second). */
  rebuild(carLL) {
    this.anchor = carLL.slice();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const counts = Object.fromEntries(TREE_KINDS.map((k) => [k, 0]));
    const treeR = VIEW_RADIUS * (0.55 + 0.45 * this.detail);
    for (const t of this.trees) {
      const [x, y] = toXY(t.ll, this.anchor);
      if (x * x + y * y > treeR * treeR) continue;
      const mesh = this.treeMeshes[t.kind];
      const n = counts[t.kind];
      if (n >= MAX_TREES_PER_KIND) continue;
      q.setFromAxisAngle(zAxis, t.rot);
      m.compose(v.set(x, y, this.ground(t.ll, t)), q, sc.set(t.s, t.s, t.s));
      mesh.setMatrixAt(n, m);
      counts[t.kind] = n + 1;
    }
    for (const k of TREE_KINDS) {
      this.treeMeshes[k].count = counts[k];
      this.treeMeshes[k].instanceMatrix.needsUpdate = true;
    }

    // Stop / yield signs: nearest first.
    const sc1 = sc.set(1, 1, 1);
    const signs = this.signs.map((g) => ({ g, xy: toXY(g.ll, this.anchor) }))
      .filter((o) => o.xy[0] ** 2 + o.xy[1] ** 2 < (VIEW_RADIUS * 0.6) ** 2)
      .sort((a, b) => a.xy[0] ** 2 + a.xy[1] ** 2 - (b.xy[0] ** 2 + b.xy[1] ** 2)).slice(0, MAX_SIGNS);
    const nf = { stop: 0, yield: 0 };
    signs.forEach(({ g, xy }, i) => {
      q.setFromAxisAngle(zAxis, -g.h);
      m.compose(v.set(xy[0], xy[1], this.ground(g.ll, g)), q, sc1);
      this.signPosts.setMatrixAt(i, m);
      this.signBacks.setMatrixAt(i, m);
      this.signFaces[g.kind].setMatrixAt(nf[g.kind]++, m);
    });
    this.signPosts.count = this.signBacks.count = signs.length;
    for (const k in this.signFaces) { this.signFaces[k].count = nf[k]; this.signFaces[k].instanceMatrix.needsUpdate = true; }
    this.signPosts.instanceMatrix.needsUpdate = this.signBacks.instanceMatrix.needsUpdate = true;

    // Two poles per signal: far-right for our direction, and one for oncoming traffic.
    const near = this.signals
      .map((s) => ({ s, xy: toXY(s.ll, this.anchor) }))
      .filter((o) => o.xy[0] ** 2 + o.xy[1] ** 2 < VIEW_RADIUS ** 2)
      .sort((a, b) => a.xy[0] ** 2 + a.xy[1] ** 2 - (b.xy[0] ** 2 + b.xy[1] ** 2))
      .slice(0, MAX_SIGNALS);
    this.visibleSignals = [];
    this.poles.forEach((p) => { p.object.visible = false; });
    near.forEach(({ s, xy }, i) => {
      for (const dir of [1, -1]) {
        const pole = this.poles[i * 2 + (dir === 1 ? 0 : 1)];
        const h = s.h + (dir === 1 ? 0 : Math.PI);
        const fx = Math.sin(h), fy = Math.cos(h);          // forward
        const rx = Math.cos(h), ry = -Math.sin(h);          // right
        const k = (dir === 1 ? s.kerbR : s.kerbL) + 0.55;
        const px = xy[0] + fx * 9 + rx * k, py = xy[1] + fy * 9 + ry * k;
        pole.object.position.set(px, py, this.ground(toLL(px, py, this.anchor)));
        // Pole frame: arm along local -x (over the road, leftwards), heads face local -y (toward drivers).
        pole.object.rotation.set(0, 0, -h);
        pole.object.visible = true;
        this.visibleSignals.push({ pole, sig: s });
      }
    });
  }

  /** Per frame: follow the car, refresh lights. o: MercatorCoordinate of the car; s: metres→mercator; zRef: ground height there. */
  update(carLL, o, s, time, zRef = 0) {
    this.zRef = zRef;
    const lr = this.lastRebuild;
    const moved = !lr.ll || Math.hypot(...toXY(carLL, lr.ll)) > 40;
    if ((this.trees.length || this.signals.length || this.signs.length || this.green.length) && (moved || time - lr.t > 2)) {
      this.rebuild(carLL);
      this.lastRebuild = { ll: carLL.slice(), t: time };
    }
    // Plants are re-scattered less often (every ~70 m, or when the map's green areas change).
    if (this.anchor && (!this.greenAt || Math.hypot(...toXY(carLL, this.greenAt)) > 70)) {
      this.greenAt = carLL.slice();
      this.scatterGreen();
    }
    if (this.greenAt) { const [px, py] = toXY(this.greenAt, this.anchor); this.plants.position.set(px, py, 0); }
    if (!this.anchor) return;
    const a = mapboxgl.MercatorCoordinate.fromLngLat(this.anchor, 0);
    this.object.position.set((a.x - o.x) / s, -(a.y - o.y) / s, -zRef);   // scenery heights are absolute
    for (const { pole, sig } of this.visibleSignals || []) pole.set(signalPhase(sig, time));
  }
}
