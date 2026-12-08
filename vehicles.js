// High-detail procedural vehicles. Each body is lofted from ~150 cross-sections that follow
// measured proportions (length, wheelbase, overhangs, roof and belt lines, windshield rake),
// with real wheel-arch cut-outs, glass, pillars, door shut lines, lamps and grilles placed
// on the surface itself. Wheels have lathe-profiled tyres, machined multi-spoke rims, brake
// discs and calipers. Frame: +X right, +Y forward, +Z up, metres, origin at the car's centre.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ───────────────────────── catalog ───────────────────────── */

export const CAR_COLORS = [
  { id: 'pearl', name: 'Pearl white', hex: 0xeef0f2, metal: 0.1, rough: 0.26 },
  { id: 'black', name: 'Solid black', hex: 0x0a0b0d, metal: 0.3, rough: 0.2 },
  { id: 'silver', name: 'Quicksilver', hex: 0xa9b0b8, metal: 0.85, rough: 0.28 },
  { id: 'graphite', name: 'Graphite', hex: 0x3b3f46, metal: 0.7, rough: 0.3 },
  { id: 'blue', name: 'Deep blue', hex: 0x15398c, metal: 0.7, rough: 0.26 },
  { id: 'red', name: 'Ultra red', hex: 0xa4111a, metal: 0.55, rough: 0.24 },
  { id: 'green', name: 'Forest green', hex: 0x1f3e2d, metal: 0.6, rough: 0.28 },
  { id: 'sand', name: 'Desert sand', hex: 0xb8a07a, metal: 0.4, rough: 0.34 },
  { id: 'orange', name: 'Sunset orange', hex: 0xd2570f, metal: 0.5, rough: 0.26 },
  { id: 'white', name: 'Solid white', hex: 0xf3f4f2, metal: 0, rough: 0.3 },
  { id: 'cement', name: 'Cement grey', hex: 0x8d9294, metal: 0.2, rough: 0.36 },
  { id: 'yellow', name: 'Racing yellow', hex: 0xf0c000, metal: 0.3, rough: 0.24 },
  { id: 'steel', name: 'Brushed steel', hex: 0xb4b8bb, metal: 1, rough: 0.42, coat: 0 },
];

// s = metres back from the front bumper, z = metres above the road.
// top/bottom/belt: profile control points [s, z]. ws/rg: windshield and rear-glass spans.
// side: side-window span; pillars: B (and C) pillar centres; seams: door shut lines.
// A grid of small square lamps (Ioniq-style pixel lights), mirrored left/right.
const pix = (k, d, x, z, nx, nz, gap = 0.008) => {
  const out = [], w = (x[1] - x[0] - gap * (nx - 1)) / nx, h = (z[1] - z[0] - gap * (nz - 1)) / nz;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x0 = x[0] + i * (w + gap), z0 = z[0] + j * (h + gap);
    out.push({ k, d, x: [x0, x0 + w], z: [z0, z0 + h], shape: 20, off: 0.011 });
  }
  return out;
};
export const CARS = [
  /* Teslas */
  {
    id: 'ev-crossover', name: 'Electric crossover', like: 'Tesla Model Y',
    L: 4.75, W: 1.92, wb: 2.89, fo: 0.92, wr: 0.36, tw: 0.255, rim: 0.245, clear: 0.16,
    top: [[0, 0.55], [0.08, 0.69], [0.45, 0.8], [1.2, 0.98], [2.05, 1.58], [2.4, 1.62], [3.0, 1.6], [4.38, 1.13], [4.6, 1.1], [4.75, 1.0]],
    bottom: [[0, 0.33], [0.5, 0.16], [4.15, 0.16], [4.75, 0.42]],
    belt: [[0.9, 0.93], [1.5, 1.0], [4.3, 1.1]],
    ws: [1.2, 2.05], rg: [3.0, 4.38], side: [1.38, 4.0], pillars: [2.42], tumble: 0.74, glassRoof: true,
    endF: [0.45, 2.4], endR: [0.35, 2.8],
    head: { z: [0.49, 0.565], x: [0.56, 0.84], slant: 0.015, shape: 6 }, tail: { z: [0.93, 1.03], x: [0.42, 0.9] }, plate: 0.76,
    seams: [1.42, 2.42, 3.45], handles: 'flush', wheel: 'aero', rimColor: 'graphite', caliper: 0x5c6066,
    grille: { z: [0.36, 0.42], x: 0.46, shape: 6 }, bumper: { rear: 0.56, mat: 'trim' }, spoiler: { type: 'lip', s: 4.42 },
    decals: [{ k: 'lamp', d: 1, x: [0.02, 0.86], z: [0.646, 0.674], shape: 12, slant: -0.012 }, { k: 'head', d: 1, x: [0.03, 0.85], z: [0.654, 0.666], shape: 14, slant: -0.012 }],
  },
  {
    id: 'ev-sedan', name: 'Electric sedan', like: 'Tesla Model 3',
    L: 4.72, W: 1.85, wb: 2.88, fo: 0.86, wr: 0.35, tw: 0.235, rim: 0.23, clear: 0.14,
    top: [[0, 0.5], [0.08, 0.64], [0.4, 0.75], [1.15, 0.92], [2.02, 1.42], [2.5, 1.44], [2.9, 1.42], [3.9, 1.04], [4.55, 1.03], [4.72, 0.92]],
    bottom: [[0, 0.3], [0.5, 0.14], [4.2, 0.14], [4.72, 0.38]],
    belt: [[0.9, 0.88], [1.5, 0.95], [3.9, 1.0]],
    ws: [1.15, 2.02], rg: [2.9, 3.9], side: [1.32, 3.6], pillars: [2.35], tumble: 0.72, glassRoof: true,
    endF: [0.42, 2.4], endR: [0.3, 2.6],
    head: { z: [0.6, 0.645], x: [0.5, 0.84], slant: 0.05, shape: 4 }, tail: { z: [0.89, 0.945], x: [0.44, 0.86], slant: 0.02, shape: 8 }, plate: 0.64,
    seams: [1.38, 2.35, 3.35], handles: 'flush', wheel: 'aero', rimColor: 'silver', caliper: 0x5c6066,
    grille: { z: [0.31, 0.37], x: 0.5, shape: 6 }, bumper: { rear: 0.5, mat: 'trim' }, spoiler: { type: 'lip', s: 4.6 },
    decals: [{ k: 'tail', d: -1, x: [0.8, 0.86], z: [0.83, 0.945], shape: 10 }, { k: 'tail', d: -1, x: [0.62, 0.86], z: [0.83, 0.85], shape: 10 }],
  },
  {
    id: 'ev-liftback', name: 'Electric liftback', like: 'Tesla Model S',
    L: 4.97, W: 1.96, wb: 2.96, fo: 0.96, wr: 0.35, tw: 0.245, rim: 0.245, clear: 0.14,
    top: [[0, 0.52], [0.08, 0.66], [0.45, 0.77], [1.25, 0.93], [2.15, 1.42], [2.55, 1.445], [3.0, 1.42], [4.35, 1.07], [4.82, 1.05], [4.97, 0.94]],
    bottom: [[0, 0.31], [0.5, 0.14], [4.4, 0.14], [4.97, 0.4]],
    belt: [[0.95, 0.9], [1.6, 0.97], [4.1, 1.05]],
    ws: [1.25, 2.15], rg: [3.0, 4.35], side: [1.42, 3.95], pillars: [2.5], tumble: 0.72, glassRoof: true,
    endF: [0.45, 2.4], endR: [0.32, 2.7],
    head: { z: [0.6, 0.69], x: [0.5, 0.88], slant: 0.05, shape: 3 }, tail: { z: [0.92, 1.0], x: [0.45, 0.92] }, plate: 0.6,
    seams: [1.45, 2.5, 3.5], handles: 'flush', wheel: 'aero', rimColor: 'silver', caliper: 0x5c6066,
    grille: { z: [0.32, 0.41], x: 0.6, shape: 6 }, bumper: { rear: 0.52, mat: 'trim' }, spoiler: { type: 'lip', s: 4.86 },
  },
  {
    id: 'ev-suv', name: 'Electric SUV', like: 'Tesla Model X',
    L: 5.04, W: 2.0, wb: 2.97, fo: 0.98, wr: 0.37, tw: 0.265, rim: 0.255, clear: 0.17,
    top: [[0, 0.66], [0.08, 0.82], [0.5, 0.92], [1.15, 1.06], [2.3, 1.64], [2.75, 1.68], [3.6, 1.64], [4.55, 1.24], [4.88, 1.18], [5.04, 1.06]],
    bottom: [[0, 0.38], [0.55, 0.17], [4.4, 0.17], [5.04, 0.45]],
    belt: [[1.0, 1.04], [1.7, 1.1], [4.4, 1.18]],
    ws: [1.15, 2.75], rg: [3.6, 4.55], side: [1.35, 4.1], pillars: [2.65], tumble: 0.72, glassRoof: true,
    endF: [0.45, 2.6], endR: [0.3, 2.8],
    head: { z: [0.76, 0.85], x: [0.52, 0.9], slant: 0.05, shape: 4 }, tail: { z: [1.08, 1.16], x: [0.5, 0.95] }, plate: 0.82,
    seams: [1.4, 2.65, 3.7], handles: 'flush', wheel: 'aero', rimColor: 'silver', caliper: 0x5c6066,
    grille: { z: [0.42, 0.5], x: 0.56, shape: 6 }, bumper: { rear: 0.56, mat: 'trim' },
  },
  {
    id: 'ev-truck', name: 'Electric wedge truck', like: 'Tesla Cybertruck',
    L: 5.68, W: 2.03, wb: 3.81, fo: 0.94, wr: 0.42, tw: 0.29, rim: 0.255, clear: 0.28, flat: true,
    top: [[0, 0.98], [0.05, 1.05], [1.0, 1.369], [2.25, 1.79], [2.35, 1.79], [4.0, 1.503], [5.62, 1.222], [5.68, 1.12]],
    bottom: [[0, 0.5], [0.5, 0.32], [5.1, 0.32], [5.68, 0.55]],
    belt: [[1.4, 1.25], [2.4, 1.3], [3.4, 1.34], [5.6, 1.18]],
    ws: [1.45, 2.25], rg: [2.4, 2.95], side: [1.62, 3.35], pillars: [2.5], tumble: 0.6,
    endF: [0.06, 6], endR: [0.05, 6],
    head: { z: [1.0, 1.025], x: [0.03, 0.96] }, tail: { z: [1.1, 1.13], x: [0.03, 0.96] },
    bumper: { front: 0.66, rear: 0.62, mat: 'trim' }, plate: 0.42,
    flare: 0.05, archTrim: true, seams: [1.65, 2.5, 3.4], handles: 'none', wheel: 'aero', rimColor: 'graphite', caliper: 0x2a2c30,
  },
  /* Toyota */
  {
    id: 'hybrid', name: 'Hybrid liftback', like: 'Toyota Prius',
    L: 4.54, W: 1.76, wb: 2.7, fo: 0.92, wr: 0.32, tw: 0.195, rim: 0.2, clear: 0.13,
    top: [[0, 0.5], [0.06, 0.62], [0.4, 0.72], [1.0, 0.86], [2.15, 1.45], [2.35, 1.47], [2.7, 1.45], [3.2, 1.37], [4.1, 1.1], [4.2, 1.085], [4.4, 0.97], [4.47, 0.92], [4.54, 0.82]],
    bottom: [[0, 0.3], [0.5, 0.13], [4.0, 0.13], [4.54, 0.4]],
    belt: [[1.0, 0.85], [1.6, 0.92], [3.9, 1.02]],
    ws: [1.0, 2.15], rg: [2.7, 4.1], side: [1.2, 3.85], pillars: [2.38, 3.42], tumble: 0.72, blackPillars: true,
    endF: [0.45, 2.4], endR: [0.28, 2.6],
    head: { z: [0.62, 0.7], x: [0.38, 0.84], slant: 0.12, shape: 4 }, grille: { z: [0.31, 0.44], x: 0.48, taper: 0.3, shape: 8 },
    tail: { z: [0.62, 1.0], x: [0.8, 0.87], shape: 8 }, plate: 0.44, rearWin: { z: [0.975, 1.05], x: 0.5 },
    decals: [
      { k: 'trim', d: 1, x: [0.63, 0.69], z: [0.31, 0.56], slant: 0.03, shape: 6 }, { k: 'lamp', d: 1, x: [0.64, 0.68], z: [0.47, 0.53], shape: 6 },
      { k: 'tail', d: -1, x: [0.66, 0.87], z: [0.62, 0.66], shape: 8 }, { k: 'trim', d: -1, x: [-0.72, 0.72], z: [0.42, 0.52], mirror: false, shape: 10 },
    ],
    seams: [1.4, 2.38, 3.4], handles: 'flush', wheel: 'multi', rimColor: 'gunmetal', caliper: 0x34373c,
  },
  {
    id: 'compact-sedan', name: 'Compact sedan', like: 'Toyota Corolla',
    L: 4.63, W: 1.78, wb: 2.7, fo: 0.92, wr: 0.315, tw: 0.215, rim: 0.215, clear: 0.14,
    top: [[0, 0.56], [0.09, 0.71], [0.5, 0.81], [1.25, 0.93], [2.1, 1.4], [2.45, 1.43], [2.95, 1.4], [3.8, 1.03], [4.45, 1.02], [4.63, 0.93]],
    bottom: [[0, 0.32], [0.5, 0.14], [4.05, 0.14], [4.63, 0.4]],
    belt: [[1.0, 0.9], [1.6, 0.95], [3.85, 1.01]],
    ws: [1.25, 2.1], rg: [2.95, 3.8], side: [1.42, 3.62], pillars: [2.33], tumble: 0.74, blackPillars: true,
    endF: [0.4, 2.4], endR: [0.3, 2.6],
    head: { z: [0.64, 0.71], x: [0.44, 0.84], slant: 0.08, shape: 4 }, grille: { z: [0.26, 0.54], x: 0.6, taper: 0.25, shape: 8 },
    tail: { z: [0.88, 0.97], x: [0.42, 0.86] }, plate: 0.7,
    seams: [1.45, 2.33, 3.3], handles: 'bar', wheel: 'multi', rimColor: 'silver', caliper: 0x34373c, ice: true,
    bumper: { rear: 0.47, mat: 'trim' },
    decals: [{ k: 'grille', d: 1, x: [-0.36, 0.36], z: [0.6, 0.63], mirror: false, shape: 12 }, { k: 'trim', d: 1, x: [0.63, 0.8], z: [0.3, 0.44], slant: 0.03, shape: 4 }],
  },
  {
    id: 'midsize-sedan', name: 'Midsize sedan', like: 'Toyota Camry',
    L: 4.92, W: 1.84, wb: 2.825, fo: 0.98, wr: 0.335, tw: 0.235, rim: 0.235, clear: 0.14,
    top: [[0, 0.56], [0.09, 0.7], [0.5, 0.8], [1.35, 0.92], [2.25, 1.42], [2.65, 1.445], [3.15, 1.41], [4.1, 1.04], [4.75, 1.03], [4.92, 0.93]],
    bottom: [[0, 0.32], [0.55, 0.14], [4.35, 0.14], [4.92, 0.4]],
    belt: [[1.0, 0.9], [1.6, 0.96], [4.0, 1.03]],
    ws: [1.35, 2.25], rg: [3.15, 4.1], side: [1.52, 3.85], pillars: [2.5], tumble: 0.73, blackPillars: true,
    endF: [0.42, 2.4], endR: [0.3, 2.6],
    head: { z: [0.66, 0.74], x: [0.44, 0.86], slant: 0.09, shape: 4 }, grille: { z: [0.24, 0.54], x: 0.7, taper: 0.22, shape: 9 },
    tail: { z: [0.9, 0.98], x: [0.36, 0.88], bar: true }, plate: 0.7,
    seams: [1.55, 2.5, 3.45], handles: 'bar', wheel: 'multi', rimColor: 'gunmetal', caliper: 0x34373c, ice: true, exhaust: true,
    bumper: { rear: 0.48, mat: 'trim' }, spoiler: { type: 'lip', s: 4.78 },
    decals: [{ k: 'grille', d: 1, x: [-0.42, 0.42], z: [0.6, 0.66], mirror: false, shape: 12 }],
  },
  {
    id: 'compact-suv', name: 'Compact SUV', like: 'Toyota RAV4',
    L: 4.6, W: 1.86, wb: 2.69, fo: 0.93, wr: 0.365, tw: 0.235, rim: 0.23, clear: 0.2,
    top: [[0, 0.66], [0.08, 0.84], [0.8, 1.02], [1.05, 1.07], [1.85, 1.65], [2.2, 1.69], [3.9, 1.68], [4.32, 1.6], [4.5, 1.15], [4.6, 1.05]],
    bottom: [[0, 0.4], [0.55, 0.2], [4.0, 0.2], [4.6, 0.45]],
    belt: [[0.9, 1.03], [1.5, 1.08], [4.2, 1.16]],
    ws: [1.05, 1.85], rg: [4.32, 4.5], side: [1.25, 4.1], pillars: [2.25, 3.3], tumble: 0.8, blackPillars: true,
    endF: [0.3, 3], endR: [0.22, 3.2],
    head: { z: [0.84, 0.94], x: [0.54, 0.88], slant: 0.02, shape: 6 }, grille: { z: [0.56, 0.86], x: 0.52, taper: 0.25, shape: 6 },
    tail: { z: [0.98, 1.12], x: [0.5, 0.9] }, plate: 0.78,
    cladding: 0.5, flare: 0.02, rails: true, seams: [1.3, 2.25, 3.2], handles: 'bar', wheel: 'five', rimColor: 'silver', caliper: 0x34373c, ice: true,
    archTrim: true, bumper: { rear: 0.5, mat: 'trim' }, spoiler: { type: 'roof' },
    decals: [{ k: 'grille', d: 1, x: [-0.5, 0.5], z: [0.42, 0.52], mirror: false, taper: 0.2, shape: 8 }],
  },
  /* Honda */
  {
    id: 'sport-compact', name: 'Sport compact', like: 'Honda Civic',
    L: 4.67, W: 1.8, wb: 2.735, fo: 0.94, wr: 0.33, tw: 0.235, rim: 0.23, clear: 0.13,
    top: [[0, 0.55], [0.09, 0.69], [0.5, 0.78], [1.32, 0.9], [2.2, 1.38], [2.5, 1.415], [2.95, 1.39], [3.95, 1.03], [4.5, 1.02], [4.67, 0.92]],
    bottom: [[0, 0.31], [0.5, 0.13], [4.1, 0.13], [4.67, 0.39]],
    belt: [[1.05, 0.88], [1.7, 0.91], [3.95, 0.97]],
    ws: [1.32, 2.2], rg: [2.95, 3.95], side: [1.5, 3.75], pillars: [2.42], tumble: 0.73, blackPillars: true,
    endF: [0.4, 2.4], endR: [0.3, 2.6],
    head: { z: [0.64, 0.7], x: [0.42, 0.86], slant: 0.02, shape: 6 }, grille: { z: [0.32, 0.5], x: 0.6, taper: 0.1, shape: 10 },
    tail: { z: [0.88, 0.95], x: [0.32, 0.88], slant: 0.02, shape: 6 }, plate: 0.68,
    seams: [1.55, 2.42, 3.4], handles: 'bar', wheel: 'five', rimColor: 'black', caliper: 0x34373c, ice: true, exhaust: { x: 0.36, r: 0.045 },
    bumper: { rear: 0.5, mat: 'trim' }, spoiler: { type: 'wing', s: 4.56, h: 0.035, mat: 'trim' },
    decals: [{ k: 'grille', d: 1, x: [-0.42, 0.42], z: [0.6, 0.68], mirror: false, shape: 14 }, { k: 'grille', d: 1, x: [0.64, 0.8], z: [0.32, 0.46], slant: -0.02, shape: 6 }],
  },
  {
    id: 'fastback-sedan', name: 'Fastback sedan', like: 'Honda Accord',
    L: 4.97, W: 1.86, wb: 2.83, fo: 0.99, wr: 0.345, tw: 0.235, rim: 0.245, clear: 0.14,
    top: [[0, 0.56], [0.09, 0.7], [0.5, 0.79], [1.38, 0.91], [2.25, 1.42], [2.6, 1.45], [3.05, 1.42], [4.2, 1.04], [4.8, 1.03], [4.97, 0.93]],
    bottom: [[0, 0.32], [0.55, 0.14], [4.4, 0.14], [4.97, 0.4]],
    belt: [[1.05, 0.89], [1.7, 0.93], [4.05, 1.0]],
    ws: [1.38, 2.25], rg: [3.05, 4.2], side: [1.55, 3.95], pillars: [2.5], tumble: 0.73, blackPillars: true,
    endF: [0.42, 2.4], endR: [0.3, 2.6],
    head: { z: [0.66, 0.73], x: [0.5, 0.88], slant: 0.04, shape: 4 }, grille: { z: [0.36, 0.635], x: 0.58, bars: 4, shape: 8 },
    tail: { z: [0.9, 0.98], x: [0.3, 0.88], slant: 0.015, shape: 5 }, plate: 0.72,
    seams: [1.58, 2.5, 3.5], handles: 'bar', wheel: 'sport', rimColor: 'black', caliper: 0x34373c, ice: true,
    exhaust: { x: 0.52, r: 0.05 }, bumper: { rear: 0.46, mat: 'trim' }, spoiler: { type: 'lip', s: 4.8 },
    decals: [
      { k: 'chrome', d: 1, x: [-0.64, 0.64], z: [0.648, 0.668], mirror: false, shape: 20 }, { k: 'trim', d: 1, x: [0.6, 0.82], z: [0.3, 0.44], slant: 0.03, shape: 6 },
      { k: 'chrome', d: 1, x: [0.6, 0.82], z: [0.445, 0.457], slant: 0.03, shape: 20 }, { k: 'chrome', d: -1, x: [-0.3, 0.3], z: [0.93, 0.946], mirror: false, shape: 20 },
    ],
  },
  /* Hyundai / Kia */
  {
    id: 'lightbar-sedan', name: 'Light-bar sedan', like: 'Hyundai Sonata · Kia K5',
    L: 4.91, W: 1.86, wb: 2.84, fo: 0.96, wr: 0.34, tw: 0.235, rim: 0.24, clear: 0.14,
    top: [[0, 0.56], [0.09, 0.7], [0.5, 0.8], [1.3, 0.92], [2.25, 1.41], [2.6, 1.445], [3.0, 1.41], [4.25, 1.04], [4.75, 1.03], [4.91, 0.93]],
    bottom: [[0, 0.32], [0.55, 0.14], [4.35, 0.14], [4.91, 0.4]],
    belt: [[1.0, 0.89], [1.6, 0.95], [4.0, 1.03]],
    ws: [1.3, 2.25], rg: [3.0, 4.25], side: [1.48, 3.95], pillars: [2.48], tumble: 0.72, blackPillars: true,
    endF: [0.42, 2.4], endR: [0.3, 2.6],
    head: { z: [0.715, 0.745], x: [0.03, 0.87] }, grille: { z: [0.26, 0.6], x: 0.7, taper: -0.1, shape: 8 },
    tail: { z: [0.93, 0.975], x: [0.03, 0.88] }, plate: 0.55,
    seams: [1.5, 2.48, 3.45], handles: 'bar', wheel: 'multi', rimColor: 'gunmetal', caliper: 0x34373c, ice: true, exhaust: true,
    bumper: { rear: 0.46, mat: 'trim' }, spoiler: { type: 'lip', s: 4.78 },
    decals: [{ k: 'tail', d: -1, x: [0.82, 0.88], z: [0.86, 0.975], shape: 10 }],
  },
  {
    id: 'wedge-sedan', name: 'Wedge sedan', like: 'Hyundai Elantra',
    L: 4.675, W: 1.825, wb: 2.72, fo: 0.92, wr: 0.33, tw: 0.225, rim: 0.23, clear: 0.13,
    top: [[0, 0.55], [0.09, 0.68], [0.5, 0.78], [1.25, 0.9], [2.15, 1.385], [2.45, 1.415], [2.85, 1.39], [4.05, 1.02], [4.52, 1.01], [4.675, 0.92]],
    bottom: [[0, 0.31], [0.5, 0.13], [4.1, 0.13], [4.675, 0.39]],
    belt: [[1.0, 0.87], [1.6, 0.93], [3.9, 1.0]],
    ws: [1.25, 2.15], rg: [2.85, 4.05], side: [1.42, 3.82], pillars: [2.36, 3.36], tumble: 0.72, blackPillars: true,
    endF: [0.4, 2.3], endR: [0.28, 2.6],
    head: { z: [0.665, 0.705], x: [0.46, 0.87], slant: 0.03, shape: 8 }, grille: { z: [0.3, 0.6], x: 0.64, taper: -0.12, shape: 8 },
    tail: { z: [0.965, 0.995], x: [0.03, 0.88], shape: 14 }, plate: 0.5,
    seams: [1.45, 2.36, 3.3], handles: 'bar', wheel: 'multi', rimColor: 'silver', caliper: 0x34373c, ice: true,
    bumper: { rear: 0.46, mat: 'trim' }, spoiler: { type: 'lip', s: 4.55 },
    decals: [
      { k: 'head', d: 1, x: [0.03, 0.46], z: [0.69, 0.7], shape: 14, off: 0.009 }, { k: 'grille', d: 1, x: [0.6, 0.84], z: [0.26, 0.44], slant: -0.08, shape: 3 },
      { k: 'tail', d: -1, x: [0.81, 0.88], z: [0.84, 0.995], shape: 12 }, { k: 'lamp', d: -1, x: [0.03, 0.8], z: [0.93, 0.962], shape: 14, off: 0.006 },
    ],
  },
  {
    id: 'ev-hatch', name: 'Electric hatch', like: 'Hyundai Ioniq 5',
    L: 4.635, W: 1.89, wb: 3.0, fo: 0.77, wr: 0.365, tw: 0.255, rim: 0.255, clear: 0.16,
    top: [[0, 0.62], [0.06, 0.78], [0.5, 0.88], [0.98, 0.95], [1.85, 1.55], [2.2, 1.6], [3.2, 1.58], [4.05, 1.49], [4.2, 1.46], [4.5, 1.1], [4.58, 1.05], [4.635, 0.96]],
    bottom: [[0, 0.36], [0.5, 0.16], [4.05, 0.16], [4.635, 0.42]],
    belt: [[0.95, 0.97], [1.6, 1.01], [4.2, 1.04]],
    ws: [0.98, 1.85], rg: [4.2, 4.5], side: [1.16, 3.72], pillars: [2.3], tumble: 0.76, blackPillars: true,
    endF: [0.28, 3.4], endR: [0.18, 3.8],
    head: { z: [0.705, 0.775], x: [0.6, 0.84], shape: 20, strip: false }, grille: { z: [0.41, 0.5], x: 0.62, shape: 8 },
    tail: { z: [0.955, 1.005], x: [0.5, 0.86], shape: 20 }, plate: 0.5,
    seams: [1.22, 2.3, 3.3], handles: 'flush', wheel: 'aero', rimColor: 'silver', caliper: 0x5c6066,
    cladding: 0.38, archTrim: true, bumper: { rear: 0.44, mat: 'trim' }, spoiler: { type: 'roof' },
    decals: [
      { k: 'lamp', d: 1, x: [-0.6, 0.6], z: [0.72, 0.76], mirror: false, shape: 20 }, { k: 'disc', d: 1, x: [-0.66, 0.66], z: [0.375, 0.395], mirror: false, shape: 20 },
      ...pix('head', 1, [0.62, 0.82], [0.72, 0.762], 4, 2),
      { k: 'lamp', d: -1, x: [-0.88, 0.88], z: [0.92, 1.05], mirror: false, shape: 20, off: 0.005 }, { k: 'disc', d: -1, x: [-0.8, 0.8], z: [0.45, 0.48], mirror: false, shape: 20 },
      ...pix('lamp', -1, [0.5, 0.86], [0.955, 1.005], 6, 1, 0.012).map((e) => ({ ...e, x: [e.x[1], e.x[1] + 0.012] })),
    ],
  },
  /* Subaru */
  {
    id: 'wagon', name: 'Lifted wagon', like: 'Subaru Outback',
    L: 4.87, W: 1.855, wb: 2.745, fo: 0.97, wr: 0.35, tw: 0.225, rim: 0.23, clear: 0.22,
    top: [[0, 0.68], [0.08, 0.85], [0.7, 0.98], [1.15, 1.03], [2.0, 1.55], [2.4, 1.6], [4.4, 1.56], [4.7, 1.48], [4.81, 1.08], [4.87, 1.0]],
    bottom: [[0, 0.42], [0.6, 0.22], [4.2, 0.22], [4.87, 0.48]],
    belt: [[1.1, 1.0], [1.7, 1.05], [4.5, 1.12]],
    ws: [1.15, 2.0], rg: [4.7, 4.81], side: [1.32, 4.48], pillars: [2.3, 3.42], tumble: 0.8, blackPillars: true,
    endF: [0.3, 3], endR: [0.2, 3.4],
    head: { z: [0.84, 0.94], x: [0.5, 0.86] }, grille: { z: [0.52, 0.84], x: 0.5, taper: 0.12, bars: 2, shape: 6 },
    tail: { z: [0.95, 1.12], x: [0.56, 0.9] }, plate: 0.8,
    cladding: 0.47, flare: 0.025, rails: true, seams: [1.36, 2.3, 3.36], handles: 'bar', wheel: 'five', rimColor: 'gunmetal', caliper: 0x34373c, ice: true,
    archTrim: true, bumper: { front: 0.42, rear: 0.46, mat: 'trim' }, spoiler: { type: 'roof' },
  },
  {
    id: 'boxy-suv', name: 'Upright SUV', like: 'Subaru Forester',
    L: 4.64, W: 1.815, wb: 2.67, fo: 0.93, wr: 0.345, tw: 0.225, rim: 0.23, clear: 0.22,
    top: [[0, 0.72], [0.08, 0.9], [0.75, 1.04], [1.0, 1.08], [1.75, 1.68], [2.05, 1.73], [4.35, 1.72], [4.48, 1.66], [4.58, 1.14], [4.64, 1.05]],
    bottom: [[0, 0.44], [0.55, 0.22], [4.0, 0.22], [4.64, 0.48]],
    belt: [[0.95, 1.03], [1.6, 1.05], [4.3, 1.09]],
    ws: [1.0, 1.75], rg: [4.48, 4.58], side: [1.18, 4.32], pillars: [2.2, 3.3], tumble: 0.83, blackPillars: true,
    endF: [0.25, 3.2], endR: [0.18, 3.6],
    head: { z: [0.84, 0.95], x: [0.52, 0.86], slant: 0.03, shape: 5 }, grille: { z: [0.56, 0.88], x: 0.5, taper: 0.12, bars: 3, shape: 6 },
    tail: { z: [1.0, 1.2], x: [0.6, 0.88] }, plate: 0.84,
    cladding: 0.45, flare: 0.02, rails: true, seams: [1.22, 2.2, 3.25], handles: 'bar', wheel: 'five', rimColor: 'silver', caliper: 0x34373c, ice: true,
    archTrim: true, bumper: { front: 0.44, rear: 0.46, mat: 'trim' }, spoiler: { type: 'roof' },
    decals: [{ k: 'head', d: 1, x: [0.66, 0.76], z: [0.34, 0.4], shape: 4 }],
  },
  {
    id: 'lifted-hatch', name: 'Lifted hatchback', like: 'Subaru Crosstrek',
    L: 4.48, W: 1.8, wb: 2.67, fo: 0.9, wr: 0.34, tw: 0.225, rim: 0.215, clear: 0.22,
    top: [[0, 0.66], [0.08, 0.82], [0.7, 0.95], [1.08, 1.0], [1.95, 1.52], [2.25, 1.56], [3.7, 1.53], [3.85, 1.5], [4.28, 1.12], [4.4, 1.06], [4.48, 0.98]],
    bottom: [[0, 0.42], [0.55, 0.22], [3.9, 0.22], [4.48, 0.48]],
    belt: [[1.0, 0.97], [1.6, 1.01], [3.9, 1.1]],
    ws: [1.08, 1.95], rg: [3.85, 4.28], side: [1.26, 3.8], pillars: [2.25, 3.3], tumble: 0.78, blackPillars: true,
    endF: [0.3, 3], endR: [0.2, 3.2],
    head: { z: [0.8, 0.9], x: [0.5, 0.85] }, grille: { z: [0.48, 0.8], x: 0.48, taper: 0.12, bars: 2, shape: 6 },
    tail: { z: [0.95, 1.08], x: [0.55, 0.86] }, plate: 0.76,
    cladding: 0.5, flare: 0.035, rails: true, seams: [1.3, 2.25, 3.25], handles: 'bar', wheel: 'five', rimColor: 'black', caliper: 0x34373c, ice: true,
    archTrim: true, bumper: { front: 0.42, rear: 0.46, mat: 'trim' }, spoiler: { type: 'roof' },
  },
  /* Ford, Dodge */
  {
    id: 'pickup', name: 'Full-size pickup', like: 'Ford F-150',
    L: 5.89, W: 2.03, wb: 3.68, fo: 0.98, wr: 0.42, tw: 0.275, rim: 0.255, clear: 0.24,
    top: [[0, 1.12], [0.05, 1.22], [0.35, 1.26], [1.62, 1.33], [1.75, 1.37], [2.38, 1.93], [2.6, 1.96], [3.5, 1.95], [3.58, 1.62], [3.68, 1.46], [5.82, 1.45], [5.89, 1.35]],
    bottom: [[0, 0.42], [0.6, 0.26], [5.2, 0.26], [5.89, 0.5]],
    belt: [[1.6, 1.33], [2.4, 1.38], [3.5, 1.4], [5.8, 1.42]],
    ws: [1.75, 2.38], rg: [3.5, 3.6], side: [1.95, 3.42], pillars: [2.78], tumble: 0.86, bed: [3.68, 5.8],
    endF: [0.16, 4], endR: [0.14, 4.5],
    head: { z: [0.94, 1.08], x: [0.66, 0.95], shape: 8 }, grille: { z: [0.66, 1.08], x: 0.56, bars: 2, shape: 10 },
    tail: { z: [0.95, 1.35], x: [0.86, 1.0] }, bumper: { front: 0.5, rear: 0.62, mat: 'trim' }, plate: 0.44,
    seams: [1.95, 2.78, 3.56, 3.66], handles: 'bar', wheel: 'six', rimColor: 'black', caliper: 0x34373c,
    flare: 0.03, mirrors: 'big', ice: true,
    steps: true,
    decals: [
      { k: 'head', d: 1, x: [0.62, 0.645], z: [0.8, 1.08], shape: 20 }, { k: 'head', d: 1, x: [0.62, 0.8], z: [0.8, 0.82], shape: 20 },
      { k: 'head', d: 1, x: [0.64, 0.8], z: [0.54, 0.58], shape: 10 },
    ],
  },
  {
    id: 'muscle', name: 'Muscle sedan', like: 'Dodge Charger',
    L: 5.1, W: 1.905, wb: 3.05, fo: 1.0, wr: 0.345, tw: 0.255, rim: 0.255, clear: 0.14,
    top: [[0, 0.66], [0.06, 0.8], [0.45, 0.88], [1.45, 0.98], [2.4, 1.46], [2.75, 1.48], [3.3, 1.45], [4.3, 1.08], [4.95, 1.07], [5.1, 0.98]],
    bottom: [[0, 0.36], [0.55, 0.15], [4.5, 0.15], [5.1, 0.42]],
    belt: [[1.2, 0.98], [1.9, 1.04], [4.2, 1.1]],
    ws: [1.45, 2.4], rg: [3.3, 4.3], side: [1.65, 4.0], pillars: [2.68], tumble: 0.72, blackPillars: true,
    endF: [0.3, 3], endR: [0.25, 3],
    head: { z: [0.66, 0.82], x: [0.58, 0.88], shape: 14 }, grille: { z: [0.58, 0.82], x: 0.58, shape: 14 },
    tail: { z: [0.95, 1.02], x: [0.03, 0.9] }, plate: 0.62,
    seams: [1.7, 2.68, 3.65], handles: 'bar', wheel: 'five', rimColor: 'black', caliper: 0xd0141c, ice: true, exhaust: true,
    flare: 0.05, scoop: { s: [0.55, 1.25], w: 0.55, h: 0.05 }, spoiler: { type: 'lip', s: 4.98 }, bumper: { rear: 0.5, mat: 'trim' },
    decals: [{ k: 'grille', d: 1, x: [-0.8, 0.8], z: [0.38, 0.5], mirror: false, shape: 10 }],
  },
  /* Exotics */
  {
    id: 'supercar', name: 'Mid-engine supercar', like: 'Ferrari 458 · F8',
    L: 4.565, W: 1.958, wb: 2.6, fo: 1.03, wr: 0.33, tw: 0.285, rim: 0.255, clear: 0.1,
    top: [[0, 0.36], [0.08, 0.5], [0.6, 0.65], [1.3, 0.79], [2.0, 1.15], [2.3, 1.187], [2.6, 1.16], [3.05, 1.05], [4.1, 0.97], [4.45, 0.97], [4.565, 0.82]],
    bottom: [[0, 0.18], [0.45, 0.1], [4.05, 0.1], [4.565, 0.26]],
    belt: [[1.2, 0.76], [2.0, 0.84], [2.6, 0.9], [3.2, 0.92], [4.4, 0.94]],
    ws: [1.3, 2.0], rg: [2.6, 3.05], side: [1.5, 2.55], pillars: [], tumble: 0.6,
    endF: [0.55, 2.0], endR: [0.35, 2.6],
    head: { z: [0.55, 0.62], x: [0.5, 0.86], slant: 0.07, shape: 3 }, grille: { z: [0.18, 0.34], x: 0.78, shape: 6 },
    tail: { z: [0.8, 0.92], x: [0.7, 0.84], shape: 2 }, plate: 0.48, intake: { s: [2.9, 3.22], z: [0.5, 0.68] },
    seams: [1.55, 2.6], handles: 'none', wheel: 'sport', rimColor: 'silver', caliper: 0xe8b400, ice: true, exhaust: { x: 0, n: 3, r: 0.045, gap: 0.11, z: 0.36 },
    decals: [
      { k: 'tail', d: -1, x: [0.52, 0.64], z: [0.81, 0.91], shape: 2 }, { k: 'grille', d: -1, x: [-0.5, 0.5], z: [0.72, 0.86], mirror: false, shape: 6 },
      { k: 'trim', d: -1, x: [-0.86, 0.86], z: [0.28, 0.44], mirror: false, shape: 8 },
    ],
  },
  {
    id: 'gt', name: 'Grand tourer', like: 'Ferrari Roma',
    L: 4.656, W: 1.974, wb: 2.67, fo: 0.96, wr: 0.345, tw: 0.275, rim: 0.255, clear: 0.11,
    top: [[0, 0.46], [0.08, 0.6], [0.6, 0.72], [1.75, 0.88], [2.45, 1.27], [2.8, 1.3], [3.1, 1.26], [4.2, 0.98], [4.5, 0.97], [4.656, 0.86]],
    bottom: [[0, 0.22], [0.5, 0.11], [4.1, 0.11], [4.656, 0.32]],
    belt: [[1.6, 0.84], [2.4, 0.9], [4.0, 0.97]],
    ws: [1.75, 2.45], rg: [3.1, 4.2], side: [1.95, 3.35], pillars: [], tumble: 0.64,
    endF: [0.5, 2.2], endR: [0.32, 2.7],
    head: { z: [0.655, 0.7], x: [0.48, 0.86], slant: 0.08 }, grille: { z: [0.22, 0.48], x: 0.62 },
    tail: { z: [0.84, 0.9], x: [0.55, 0.86] }, plate: 0.45,
    seams: [1.98, 3.15], handles: 'flush', wheel: 'five', rimColor: 'silver', caliper: 0xd0141c, ice: true, exhaust: true,
  },
  {
    id: 'sports', name: 'Sports car', like: 'Chevrolet Corvette · Porsche 911',
    L: 4.63, W: 1.93, wb: 2.72, fo: 1.0, wr: 0.35, tw: 0.285, rim: 0.255, clear: 0.1,
    top: [[0, 0.42], [0.08, 0.58], [0.6, 0.7], [1.35, 0.83], [1.5, 0.86], [2.15, 1.2], [2.45, 1.23], [2.8, 1.13], [4.25, 0.98], [4.5, 1.0], [4.63, 0.86]],
    bottom: [[0, 0.2], [0.45, 0.1], [4.1, 0.1], [4.63, 0.3]],
    belt: [[1.2, 0.8], [2.0, 0.86], [3.0, 0.95], [4.3, 0.97]],
    ws: [1.5, 2.15], rg: [2.8, 3.9], side: [1.65, 2.75], pillars: [], tumble: 0.68,
    endF: [0.5, 2.2], endR: [0.3, 3],
    head: { z: [0.58, 0.66], x: [0.52, 0.88], slant: 0.1, shape: 4 }, grille: { z: [0.22, 0.44], x: 0.6, shape: 8 },
    tail: { z: [0.78, 0.88], x: [0.42, 0.9], slant: 0.05, shape: 12 }, plate: 0.62, intake: { s: [2.95, 3.45], z: [0.45, 0.76] },
    seams: [1.62, 2.8], handles: 'none', wheel: 'sport', rimColor: 'black', caliper: 0xd0141c, ice: true, exhaust: { x: 0, n: 4, r: 0.04, gap: 0.095, z: 0.42 },
    roofBlack: true, spoiler: { type: 'wing', s: 4.45, h: 0.08, mat: 'trim' },
    decals: [
      { k: 'grille', d: 1, x: [0.62, 0.86], z: [0.22, 0.5], shape: 4 }, { k: 'grille', d: -1, x: [0.32, 0.82], z: [0.5, 0.66], shape: 10 },
      { k: 'trim', d: -1, x: [-0.86, 0.86], z: [0.32, 0.47], mirror: false, shape: 8 },
    ],
  },
  /* Family haulers */
  {
    id: 'three-row', name: 'Three-row SUV', like: 'Toyota Highlander · Kia Telluride',
    L: 5.0, W: 1.99, wb: 2.9, fo: 0.97, wr: 0.385, tw: 0.255, rim: 0.255, clear: 0.2,
    top: [[0, 0.74], [0.07, 0.94], [0.9, 1.12], [1.12, 1.15], [1.95, 1.76], [2.3, 1.79], [4.6, 1.78], [4.76, 1.72], [4.92, 1.18], [5.0, 1.08]],
    bottom: [[0, 0.42], [0.6, 0.2], [4.4, 0.2], [5.0, 0.46]],
    belt: [[1.0, 1.1], [1.6, 1.14], [4.6, 1.2]],
    ws: [1.12, 1.95], rg: [4.76, 4.92], side: [1.3, 4.55], pillars: [2.3, 3.45], tumble: 0.84, blackPillars: true,
    endF: [0.22, 3.4], endR: [0.18, 3.6],
    head: { z: [0.92, 1.03], x: [0.55, 0.92] }, grille: { z: [0.5, 1.0], x: 0.58 },
    tail: { z: [1.05, 1.2], x: [0.45, 0.95], bar: true }, plate: 0.86,
    cladding: 0.4, flare: 0.02, rails: true, seams: [1.32, 2.3, 3.35], handles: 'bar', wheel: 'multi', rimColor: 'silver', caliper: 0x34373c, ice: true,
    bumper: { rear: 0.5, mat: 'trim' }, spoiler: { type: 'roof' },
  },
  {
    id: 'minivan', name: 'Minivan', like: 'Toyota Sienna · Honda Odyssey',
    L: 5.09, W: 1.99, wb: 3.03, fo: 0.98, wr: 0.36, tw: 0.235, rim: 0.23, clear: 0.16,
    top: [[0, 0.68], [0.08, 0.86], [0.65, 1.02], [0.85, 1.06], [1.95, 1.72], [2.4, 1.77], [4.75, 1.76], [4.9, 1.7], [5.02, 1.18], [5.09, 1.08]],
    bottom: [[0, 0.38], [0.55, 0.16], [4.4, 0.16], [5.09, 0.44]],
    belt: [[1.0, 1.0], [1.6, 1.04], [4.8, 1.12]],
    ws: [0.85, 1.95], rg: [4.9, 5.02], side: [1.05, 4.7], pillars: [2.1, 3.75], tumble: 0.82, blackPillars: true,
    endF: [0.3, 3], endR: [0.2, 3.4],
    head: { z: [0.82, 0.93], x: [0.5, 0.9] }, grille: { z: [0.38, 0.8], x: 0.6 },
    tail: { z: [1.0, 1.3], x: [0.75, 0.95] }, plate: 0.9,
    seams: [1.08, 2.1, 3.75], handles: 'bar', wheel: 'multi', rimColor: 'silver', caliper: 0x34373c, ice: true,
    spoiler: { type: 'roof' },
  },
  {
    id: 'offroader', name: 'Off-roader', like: 'Jeep Wrangler · Ford Bronco',
    L: 4.82, W: 1.9, wb: 3.01, fo: 0.72, wr: 0.42, tw: 0.3, rim: 0.215, clear: 0.26,
    top: [[0, 1.06], [0.04, 1.14], [0.2, 1.16], [1.3, 1.2], [1.4, 1.23], [1.62, 1.84], [1.8, 1.87], [4.7, 1.87], [4.78, 1.84], [4.82, 1.74]],
    bottom: [[0, 0.5], [0.4, 0.3], [4.3, 0.3], [4.82, 0.55]],
    belt: [[1.3, 1.2], [1.8, 1.22], [4.7, 1.24]],
    ws: [1.4, 1.62], roofEnd: 4.8, rearWin: { z: [1.32, 1.74], x: 0.72 }, side: [1.7, 4.6], pillars: [2.6, 3.65], tumble: 0.94, roofBlack: true,
    endF: [0.08, 5], endR: [0.08, 5],
    head: { round: true, z: 0.93, x: 0.62, r: 0.1 }, grille: { z: [0.7, 1.04], x: 0.46 },
    tail: { z: [0.85, 1.15], x: [0.82, 0.95] }, bumper: { front: 0.68, rear: 0.7, mat: 'trim' }, plate: 0.72,
    flare: 0.09, archTrim: true, spare: true, seams: [1.72, 2.6, 3.65], handles: 'bar', mirrors: 'big',
    wheel: 'offroad', rimColor: 'black', caliper: 0x2a2c30, tread: 'at', ice: true,
  },
];
export const CAR_BY_ID = Object.fromEntries(CARS.map((c) => [c.id, c]));
export const DEFAULT_CAR = 'ev-crossover';

/* ───────────────────────── materials ───────────────────────── */

const RIM_COLORS = {
  silver: { color: 0xc8cdd3, metalness: 1, roughness: 0.2 },
  gunmetal: { color: 0x4a4f56, metalness: 1, roughness: 0.28 },
  graphite: { color: 0x2c2f34, metalness: 0.8, roughness: 0.32 },
  black: { color: 0x16171a, metalness: 0.6, roughness: 0.3 },
};

let MATS = null;
function shared() {
  if (MATS) return MATS;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  MATS = {
    glass: new THREE.MeshPhysicalMaterial({ color: 0x080c12, metalness: 0.3, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide }),
    frame: new THREE.MeshPhysicalMaterial({ color: 0x060708, metalness: 0.3, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide }),
    trim: std({ color: 0x15171a, metalness: 0.1, roughness: 0.62, side: THREE.DoubleSide }),
    under: std({ color: 0x07080a, metalness: 0, roughness: 0.9, side: THREE.DoubleSide }),
    chrome: std({ color: 0xe3e7ec, metalness: 1, roughness: 0.1, side: THREE.DoubleSide }),
    lamp: new THREE.MeshPhysicalMaterial({ color: 0x0b0e12, metalness: 0.85, roughness: 0.08, clearcoat: 1, side: THREE.DoubleSide }),
    plate: std({ color: 0xd9dee4, roughness: 0.45, emissive: 0x2a2c30, side: THREE.DoubleSide }),
    gap: new THREE.MeshBasicMaterial({ color: 0x030304, side: THREE.DoubleSide }),
    grille: new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, metalness: 0.5, roughness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide }),
    tire: std({ color: 0x141517, metalness: 0, roughness: 0.86, side: THREE.DoubleSide }),
    rimIn: std({ color: 0x2a2d31, metalness: 0.8, roughness: 0.45, side: THREE.DoubleSide }),
    disc: std({ color: 0x8c9096, metalness: 0.9, roughness: 0.38 }),
    rims: Object.fromEntries(Object.entries(RIM_COLORS).map(([k, v]) => [k, std({ ...v, side: THREE.DoubleSide })])),
    calipers: new Map(),
  };
  return MATS;
}
function caliperMat(hex) {
  const m = shared().calipers;
  if (!m.has(hex)) m.set(hex, new THREE.MeshStandardMaterial({ color: hex, metalness: 0.3, roughness: 0.4 }));
  return m.get(hex);
}

/* ───────────────────────── helpers ───────────────────────── */

// Monotone cubic interpolation (no overshoot), so profiles stay smooth but never bulge.
function pchip(pts) {
  const n = pts.length, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const h = [], d = [];
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  const m = new Array(n);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}
const inR = (v, r) => v >= r[0] && v <= r[1];

// Geometry reduced to position + normal, non-indexed, so parts can be merged per material.
function clean(g) {
  let out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal') out.deleteAttribute(k);
  if (!out.attributes.normal) out.computeVertexNormals();
  return out;
}

class Parts {
  constructor() { this.by = new Map(); }
  add(key, g) { if (!this.by.has(key)) this.by.set(key, []); this.by.get(key).push(clean(g)); }
  /** One geometry with a group per material key, plus the keys in group order. */
  build() {
    const keys = [], geos = [];
    for (const [k, list] of this.by) { keys.push(k); geos.push(list.length === 1 ? list[0] : mergeGeometries(list)); }
    const g = mergeGeometries(geos, true);
    g.computeBoundingSphere();
    return { geo: g, keys };
  }
}

/* ───────────────────────── body ───────────────────────── */

function buildBody(S) {
  const L = S.L, hw0 = S.W / 2;
  const top = pchip(S.top), bot = pchip(S.bottom), belt = pchip(S.belt);
  const axles = [S.fo, S.fo + S.wb];
  const ra = S.wr + 0.06;
  const roofZ = Math.max(...S.top.map((p) => p[1]));
  const beltMid = belt(S.ws[1] + 0.3);
  const tumbleSlope = (hw0 * (1 - S.tumble)) / Math.max(0.2, roofZ - beltMid);
  const roofEnd = S.rg ? S.rg[0] : S.roofEnd ?? L;
  const pillars = S.pillars || [];
  const yOf = (s) => L / 2 - s;
  // Heights where lamps, grilles, plates and bumpers start and stop: every section gets a
  // ring point there, so those edges come out as clean lines instead of stair steps.
  const feat = [];
  const addZ = (...z) => z.forEach((v) => v != null && feat.push(v));
  addZ(S.bumper?.front, S.bumper?.rear, S.cladding, ...(S.intake?.z || []));
  const FEAT = [...new Set(feat.map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);

  const plan = (s) => {
    const [rf, pf] = S.endF, [rr, pr] = S.endR;
    if (s < rf) { const t = 1 - s / rf; return Math.pow(Math.max(0, 1 - Math.pow(t, pf)), 1 / pf); }
    if (s > L - rr) { const t = (s - (L - rr)) / rr; return Math.pow(Math.max(0, 1 - Math.pow(t, pr)), 1 / pr); }
    return 1;
  };
  const archTop = (s, r = ra) => {
    let z = -1;
    for (const a of axles) { const d = s - a; if (Math.abs(d) < r) z = Math.max(z, S.wr + Math.sqrt(r * r - d * d)); }
    return z;
  };
  const flareAt = (s) => {
    let f = 0;
    for (const a of axles) { const u = Math.abs(s - a) / (ra + 0.24); if (u < 1) f = Math.max(f, (1 - u * u) ** 2); }
    return f * (S.flare || 0);
  };

  // Right half of the cross-section at s, from the bottom centre round to the top centre.
  function section(s) {
    const zt = top(s);
    const zbl = Math.min(belt(s), zt - 0.04);
    const zb = Math.min(bot(s), zbl - 0.24);
    const rb = Math.min(S.flat ? 0.03 : 0.11, (zbl - zb) * 0.3), rs = S.flat ? 0.025 : 0.07;
    const te = S.flat ? 14 : 3.2;
    const pts = [], band = [], idx = [];
    let bi = 0, cur = '';
    const push = (x, z, b) => { if (b !== cur) { cur = b; bi = 0; } pts.push([x, z]); band.push(b); idx.push(bi++); };
    for (let k = 0; k <= 3; k++) push((hw0 - rb) * k / 3, zb, 'bottom');
    for (let k = 1; k <= 4; k++) { const a = -Math.PI / 2 + (k / 4) * Math.PI / 2; push(hw0 - rb + rb * Math.cos(a), zb + rb + rb * Math.sin(a), 'side'); }
    const z0 = zb + rb, z1 = zbl - rs;
    const zs = [];
    for (let k = 1; k <= 8; k++) zs.push(z0 + ((z1 - z0) * k) / 9);
    for (const f of FEAT) zs.push(Math.min(z1 - 0.003, Math.max(z0 + 0.003, f)));
    zs.sort((a, b) => a - b).push(z1);
    for (const z of zs) {
      const u = (z - (z0 + (z1 - z0) * 0.45)) / (z1 - z0 || 1);
      push(hw0 - 0.05 * u * u, z, 'side');
    }
    const xs = pts[pts.length - 1][0];
    for (let k = 1; k <= 3; k++) { const a = (k / 3) * Math.PI / 2; push(xs - rs + rs * Math.cos(a), z1 + rs * Math.sin(a), 'side'); }
    const xsh = xs - rs, zre = Math.max(zbl, zt - 0.06);
    for (let k = 1; k <= 5; k++) {
      const z = zbl + ((zre - zbl) * k) / 5;
      push(xsh - (z - zbl) * tumbleSlope - 0.012 * Math.sin((Math.PI * k) / 5), z, 'green');
    }
    const rx = pts[pts.length - 1][0];
    for (let k = 1; k <= 10; k++) {
      const p = (k / 10) * Math.PI / 2;
      push(k === 10 ? 0 : rx * Math.pow(Math.cos(p), 2 / te), zre + (zt - zre) * Math.pow(Math.sin(p), 2 / te), 'top');
    }
    // Wheel arches: lift everything below the arch line up onto it, leaving the panel above untouched.
    const at = archTop(s);
    if (at > 0) for (let i = 0; i < pts.length; i++) if ((band[i] === 'bottom' || band[i] === 'side') && pts[i][1] < at) pts[i][1] = at;
    const fl = flareAt(s), f = plan(s);
    for (let i = 0; i < pts.length; i++) {
      if (band[i] !== 'green' && band[i] !== 'top' && pts[i][1] < zbl - 0.08) {
        pts[i][0] += fl * Math.min(1, (zbl - 0.08 - pts[i][1]) / 0.15) * (pts[i][0] / hw0);
      }
      pts[i][0] *= f;
    }
    return { pts, band, idx, zbl, zre, zb, zt };
  }

  // Stations: dense at the rounded ends, and exactly on every edge we colour against.
  const [rf] = S.endF, [rr] = S.endR;
  const st = [];
  const K = 18;
  for (let k = 0; k <= K; k++) { st.push(rf * (k / K) ** 2, L - rr * (k / K) ** 2); }
  for (let s = rf; s < L - rr; s += 0.045) st.push(s);
  for (const a of axles) for (let k = 0; k <= 18; k++) st.push(a - ra * Math.cos((k / 18) * Math.PI));
  const edges = [...S.ws, ...(S.rg || []), ...S.side, ...(S.bed || []), S.ws[0] - 0.06, ...(S.intake?.s || [])];
  for (const b of pillars) edges.push(b - 0.045, b + 0.045);
  for (const m of S.seams) edges.push(m - 0.004, m + 0.004);
  st.push(...edges);
  const ss = st.filter((s) => s > 0.0015 && s < L - 0.0015).sort((a, b) => a - b).filter((s, i, a) => i === 0 || s - a[i - 1] > 0.0015);
  ss.unshift(0); ss.push(L);   // the closed ends must always be there

  const secs = ss.map(section);
  const N = secs[0].pts.length, R = 2 * N - 2;
  const pos = new Float32Array(ss.length * R * 3);
  ss.forEach((s, i) => {
    const { pts } = secs[i];
    for (let j = 0; j < R; j++) {
      const p = j < N ? pts[j] : pts[2 * N - 2 - j];
      const x = j < N ? p[0] : -p[0];
      const o = (i * R + j) * 3;
      pos[o] = x; pos[o + 1] = yOf(s); pos[o + 2] = p[1];
    }
  });

  const pillarAt = (s) => pillars.some((b) => Math.abs(s - b) < 0.045);
  const seamAt = (s) => S.seams.some((m) => Math.abs(s - m) < 0.004);
  const lastGreen = 4;

  function classify(sc, ax, z, ny, band, bi, sec) {
    if (band === 'bottom') return 'under';
    if (band === 'top') {
      if (inR(sc, S.ws)) return bi < 1 ? 'frame' : 'glass';
      if (S.rg && inR(sc, S.rg)) return bi < 1 ? 'frame' : 'glass';
      if (sc > S.ws[1] && sc < roofEnd) return S.glassRoof ? (bi < 2 ? 'frame' : 'glass') : S.roofBlack ? 'frame' : 'paint';
      if (S.bed && inR(sc, S.bed)) return bi < 1 ? 'paint' : 'trim';
      if (sc > S.ws[0] - 0.06 && sc < S.ws[0]) return 'trim';
    }
    if (band === 'green') {
      const inSide = sc > S.side[0] && sc < S.side[1];
      if (inSide && !pillarAt(sc)) return bi >= lastGreen ? 'frame' : 'glass';
      if (inSide) return 'frame';
      if (sec.zre - sec.zbl > 0.08) return S.blackPillars ? 'frame' : 'paint';
    }
    // Lamps, grilles and plates are separate projected patches (see decal below).
    const front = ny > 0.3, rear = ny < -0.25;
    if (front && S.bumper && z < S.bumper.front) return S.bumper.mat;
    if (rear && S.bumper && z < S.bumper.rear) return S.bumper.mat;
    if (band === 'side' && !front && !rear) {
      if (seamAt(sc) && z > sec.zb + 0.07 && z < sec.zbl - 0.03) return 'gap';
      if (S.intake && inR(sc, S.intake.s) && inR(z, S.intake.z)) return 'grille';
    }
    if (band === 'side' && S.cladding && z < S.cladding) return 'trim';
    return 'paint';
  }

  const tris = new Map();
  const all = [];
  const add = (k, a, b, c) => { if (!tris.has(k)) tris.set(k, []); tris.get(k).push(a, b, c); all.push(a, b, c); };
  const P = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  for (let i = 0; i < ss.length - 1; i++) {
    const sc = (ss[i] + ss[i + 1]) / 2;
    const sec = secs[i + 1].zt < secs[i].zt ? secs[i] : secs[i + 1];
    for (let j = 0; j < R; j++) {
      const j1 = (j + 1) % R;
      const a = i * R + j, b = (i + 1) * R + j, c = (i + 1) * R + j1, d = i * R + j1;
      const pa = P(a), pb = P(b), pc = P(c), pd = P(d);
      // Face normal from the diagonals (outward with this winding).
      const ux = pc[0] - pa[0], uy = pc[1] - pa[1], uz = pc[2] - pa[2];
      const vx = pd[0] - pb[0], vy = pd[1] - pb[1], vz = pd[2] - pb[2];
      // (c−a)×(d−b) points inward with this winding, so flip it.
      let nx = -(uy * vz - uz * vy), ny = -(uz * vx - ux * vz), nz = -(ux * vy - uy * vx);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      // Each edge belongs to the band of its upper right-half point (mirrored on the left).
      const e = j < N - 1 ? j + 1 : 2 * N - 2 - j;
      const half = secs[i].band[e], bi = secs[i].idx[e];
      const x = (pa[0] + pb[0] + pc[0] + pd[0]) / 4, z = (pa[2] + pb[2] + pc[2] + pd[2]) / 4;
      const key = classify(sc, Math.abs(x), z, ny, half, bi, sec);
      add(key, a, c, b);
      add(key, a, d, c);
    }
  }
  // Smooth normals over the whole shell, then split into per-material pieces.
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  shell.setIndex(all);
  shell.computeVertexNormals();
  const nor = shell.attributes.normal.array;
  const parts = new Parts();
  for (const [k, list] of tris) {
    const p = new Float32Array(list.length * 3), n = new Float32Array(list.length * 3);
    list.forEach((v, i) => { for (let c = 0; c < 3; c++) { p[i * 3 + c] = pos[v * 3 + c]; n[i * 3 + c] = nor[v * 3 + c]; } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    parts.add(k, g);
  }

  /* projected patches: lamps, grilles, plates */
  // Depth maps of the nose and tail, seen head-on: for any (x, z), where the body surface is
  // and which way it faces. Built by rasterising the end triangles once (a few ms).
  // (offset by a fraction of a cell so no column ever sits exactly on the centre seam)
  const RES = 0.008, gx0 = -hw0 - 0.25 - RES * 0.37, nxC = Math.ceil((2 * hw0 + 0.5) / RES), nzC = Math.ceil((roofZ + 0.3) / RES);
  function depthMap(dir) {
    const Y = new Float32Array(nxC * nzC).fill(NaN), NN = new Float32Array(nxC * nzC * 3);
    const lim = L / 2 - 1.0;
    for (let t = 0; t < all.length; t += 3) {
      const ia = all[t], ib = all[t + 1], ic = all[t + 2];
      const ya = pos[ia * 3 + 1], yb = pos[ib * 3 + 1], yc = pos[ic * 3 + 1];
      if (dir > 0 ? Math.max(ya, yb, yc) < lim : Math.min(ya, yb, yc) > -lim) continue;
      const ax = pos[ia * 3], az = pos[ia * 3 + 2], bx = pos[ib * 3], bz = pos[ib * 3 + 2], cx = pos[ic * 3], cz = pos[ic * 3 + 2];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-10) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - gx0) / RES - 0.5)), i1 = Math.min(nxC - 1, Math.ceil((Math.max(ax, bx, cx) - gx0) / RES));
      const k0 = Math.max(0, Math.floor(Math.min(az, bz, cz) / RES - 0.5)), k1 = Math.min(nzC - 1, Math.ceil(Math.max(az, bz, cz) / RES));
      for (let k = k0; k <= k1; k++) {
        const pz = (k + 0.5) * RES;
        for (let i = i0; i <= i1; i++) {
          const px = gx0 + (i + 0.5) * RES;
          const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det;
          const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * ya + l2 * yb + l3 * yc, o = k * nxC + i;
          if (!(dir * y <= dir * Y[o])) {
            Y[o] = y;
            for (let c = 0; c < 3; c++) NN[o * 3 + c] = l1 * nor[ia * 3 + c] + l2 * nor[ib * 3 + c] + l3 * nor[ic * 3 + c];
          }
        }
      }
    }
    return { Y, NN };
  }
  const maps = {};
  const surfaceAt = (dir, x, z) => {
    const m = (maps[dir] ||= depthMap(dir));
    const fi = (x - gx0) / RES - 0.5, fk = z / RES - 0.5;
    const i = Math.round(fi), k = Math.round(fk);
    if (i < 0 || k < 0 || i >= nxC || k >= nzC) return null;
    // Bilinear when the four surrounding cells are all on the body: smooth on curved corners.
    const i0 = Math.floor(fi), k0 = Math.floor(fk), u = fi - i0, v = fk - k0;
    if (i0 >= 0 && k0 >= 0 && i0 + 1 < nxC && k0 + 1 < nzC) {
      const o = [k0 * nxC + i0, k0 * nxC + i0 + 1, (k0 + 1) * nxC + i0, (k0 + 1) * nxC + i0 + 1];
      if (o.every((q) => !Number.isNaN(m.Y[q]))) {
        const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
        let y = 0; const n = new THREE.Vector3();
        o.forEach((q, j) => { y += m.Y[q] * w[j]; n.x += m.NN[q * 3] * w[j]; n.y += m.NN[q * 3 + 1] * w[j]; n.z += m.NN[q * 3 + 2] * w[j]; });
        return { p: new THREE.Vector3(x, y, z), n: n.normalize() };
      }
    }
    // Nearest filled cell (search a little if this one is empty).
    for (let r = 0; r <= 2; r++) {
      for (let dk = -r; dk <= r; dk++) for (let di = -r; di <= r; di++) {
        const ii = i + di, kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= nxC || kk >= nzC) continue;
        const o = kk * nxC + ii;
        if (Number.isNaN(m.Y[o])) continue;
        const n = new THREE.Vector3(m.NN[o * 3], m.NN[o * 3 + 1], m.NN[o * 3 + 2]).normalize();
        return { p: new THREE.Vector3(x, m.Y[o], z), n };
      }
    }
    return null;
  };
  /**
   * A patch that hugs the body, seen from the front (dir 1) or rear (dir −1).
   * x/z: extent in metres; slant: how much the centre line rises toward the outer end;
   * round: superellipse exponent of the outline (lower = rounder ends); off: lift off the paint.
   */
  // taper: how much wider the bottom edge is than the top (trapezoid grilles; negative = wider top).
  function decal(key, { dir, x, z, slant = 0, round = 6, off = 0.004, mirror = true, nu = 16, nv = 5, taper = 0 }) {
    const grid = [];
    const xc = (x[0] + x[1]) / 2;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu, uu = 2 * u - 1, x0 = x[0] + (x[1] - x[0]) * u;
      const sh = round >= 12 ? 1 : Math.pow(Math.max(0, 1 - Math.pow(Math.abs(uu), round)), 1 / round);
      const zc = (z[0] + z[1]) / 2 + slant * u, hh = ((z[1] - z[0]) / 2) * Math.max(0.12, sh);
      const row = [];
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, zz = zc - hh + 2 * hh * v;
        const xx = xc + (x0 - xc) * (1 + taper * (0.5 - v)) + 1e-4;   // never exactly on the centre seam
        const h = surfaceAt(dir, xx, zz);
        row.push(h ? h.p.addScaledVector(h.n, off) : null);
      }
      grid.push(row);
    }
    const P = [];
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        if (!a || !b || !c || !d) continue;
        P.push(a, b, c, a, c, d);
      }
    }
    if (!P.length) return;
    const g = new THREE.BufferGeometry().setFromPoints(P);
    g.computeVertexNormals();
    parts.add(key, g);
    if (mirror) {
      const m = g.clone(), q = m.attributes.position;
      for (let i = 0; i < q.count; i++) q.setX(i, -q.getX(i));
      m.computeVertexNormals();
      parts.add(key, m);
    }
  }
  if (S.head && !S.head.round) {
    const h = S.head;
    const r = h.shape ?? 5;
    decal('lamp', { dir: 1, x: h.x, z: h.z, slant: h.slant ?? 0.02, round: r });
    const strip = Math.min(0.02, (h.z[1] - h.z[0]) * 0.4);
    if (h.strip !== false) decal('head', { dir: 1, x: [h.x[0] + 0.02, h.x[1] - 0.01], z: [h.z[1] - strip - 0.01, h.z[1] - 0.008], slant: h.slant ?? 0.02, round: Math.min(r, 4), off: 0.008, nv: 2 });
  }
  if (S.grille) {
    const g = S.grille, tp = g.taper || 0;
    if (g.chrome) decal('chrome', { dir: 1, x: [-g.x - 0.045, g.x + 0.045], z: [g.z[0] - 0.045, g.z[1] + 0.045], round: g.shape ?? 12, taper: tp, off: 0.004, mirror: false, nu: 24, nv: 8 });
    decal('grille', { dir: 1, x: [-g.x, g.x], z: g.z, round: g.shape ?? 10, taper: tp, off: 0.007, mirror: false, nu: 24, nv: 8 });
    // Horizontal grille bars, each as wide as the grille is at its height.
    for (let b = 1; b <= (g.bars || 0); b++) {
      const v = b / (g.bars + 1), zb = g.z[0] + (g.z[1] - g.z[0]) * v, w = g.x * (1 + tp * (0.5 - v)) - 0.03;
      decal(g.chrome ? 'chrome' : 'disc', { dir: 1, x: [-w, w], z: [zb - 0.007, zb + 0.007], round: 20, off: 0.01, mirror: false, nu: 24, nv: 1 });
    }
  }
  // Anything else on the nose or tail: fog blades, light bars, diffusers, pixel lamps…
  // { k: material, d: 1 front / −1 rear, x, z, slant, shape, taper, mirror (default true) }
  for (const e of S.decals || []) {
    decal(e.k, { dir: e.d, x: e.x, z: e.z, slant: e.slant ?? 0, round: e.shape ?? 8, taper: e.taper ?? 0, mirror: e.mirror ?? true,
      off: e.off ?? (e.k === 'trim' || e.k === 'grille' ? 0.005 : 0.009), nu: e.mirror === false ? 24 : 16, nv: 4 });
  }
  {
    const t = S.tail;
    decal('tail', { dir: -1, x: t.x, z: t.z, slant: t.slant ?? 0.015, round: t.shape ?? 5, off: 0.008 });
    if (t.bar) { const m = (t.z[0] + t.z[1]) / 2; decal('tail', { dir: -1, x: [-t.x[0] - 0.02, t.x[0] + 0.02], z: [m - 0.011, m + 0.011], round: 20, mirror: false, nu: 20, nv: 1 }); }
  }
  if (S.plate != null) decal('plate', { dir: -1, x: [-0.26, 0.26], z: [S.plate, S.plate + 0.15], round: 14, mirror: false, nu: 10, nv: 3, off: 0.006 });
  if (S.rearWin) decal('glass', { dir: -1, x: [-S.rearWin.x, S.rearWin.x], z: S.rearWin.z, round: 8, mirror: false, nu: 20, nv: 6, off: 0.005 });

  /* extras */
  const sideX = (s, z) => {
    const { pts } = section(s);
    for (let i = 8; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      if (z >= z0 && z <= z1) return x0 + ((x1 - x0) * (z - z0)) / (z1 - z0 || 1);
    }
    return hw0;
  };
  // Wheel-well liners close the arch tunnels.
  for (const a of axles) {
    const g = new THREE.CylinderGeometry(ra - 0.01, ra - 0.01, 2 * (hw0 + (S.flare || 0)) - 0.12, 28, 1, true, -Math.PI / 2, Math.PI);
    g.rotateZ(Math.PI / 2);
    g.translate(0, yOf(a), S.wr);
    parts.add('under', g);
  }
  // Fender flares / arch mouldings: a bevelled arc around each wheel opening.
  if (S.cladding || S.archTrim) {
    const wide = S.archTrim ? 0.12 : 0.075, out = S.archTrim ? 0.05 : 0.022;
    for (const a of axles) {
      const shape = new THREE.Shape();
      const r0 = ra - 0.005, r1 = ra + wide, a0 = -0.12, a1 = Math.PI + 0.12;
      shape.absarc(0, 0, r1, a0, a1, false);
      shape.absarc(0, 0, r0, a1, a0, true);
      const g = new THREE.ExtrudeGeometry(shape, { depth: out, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 36 });
      // Shape is in the x/y plane: x → along the car, y → up, extrusion → outward.
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i), v = p.getY(i), w = p.getZ(i);
        p.setXYZ(i, w, -u, v);
      }
      g.computeVertexNormals();
      const xs = hw0 + (S.flare || 0) - 0.03;
      for (const sgn of [-1, 1]) {
        const m = g.clone();
        if (sgn < 0) {
          const q = m.attributes.position;
          for (let i = 0; i < q.count; i++) q.setX(i, -q.getX(i));
          m.index && m.setIndex(m.index.array.slice().reverse());
          m.computeVertexNormals();
        }
        m.translate(sgn * xs, yOf(a), S.wr);
        parts.add('trim', m);
      }
    }
  }
  // Mirrors.
  {
    const sm = S.side[0] + 0.1, sec = section(sm);
    const big = S.mirrors === 'big';
    for (const sgn of [-1, 1]) {
      const xs = sideX(sm, sec.zbl - 0.02);
      const shell = new THREE.SphereGeometry(1, 20, 14);
      shell.scale(big ? 0.1 : 0.085, big ? 0.075 : 0.06, big ? 0.11 : 0.07);
      shell.translate(sgn * (xs + 0.14), yOf(sm) - 0.03, sec.zbl + 0.1);
      parts.add(big ? 'trim' : 'paint', shell);
      const glass = new THREE.CircleGeometry(1, 20);
      glass.scale(big ? 0.085 : 0.07, big ? 0.095 : 0.055, 1);
      glass.rotateX(Math.PI / 2);
      glass.translate(sgn * (xs + 0.14), yOf(sm) - 0.03 - (big ? 0.075 : 0.06) + 0.004, sec.zbl + 0.1);
      parts.add('chrome', glass);
      const arm = new THREE.BoxGeometry(0.14, 0.05, 0.03);
      arm.translate(sgn * (xs + 0.06), yOf(sm) - 0.02, sec.zbl + 0.06);
      parts.add('trim', arm);
    }
  }
  // Door handles.
  if (S.handles === 'bar') {
    const at = [pillars[0] - 0.22, S.seams[2] != null ? S.seams[2] - 0.22 : null].filter((s) => s && s > S.side[0]);
    for (const s of at) {
      const z = belt(s) - 0.11, x = sideX(s, z);
      for (const sgn of [-1, 1]) {
        const g = new THREE.BoxGeometry(0.026, 0.2, 0.034);
        g.translate(sgn * (x + 0.008), yOf(s), z);
        parts.add('chrome', g);
      }
    }
  }
  // Roof rails.
  if (S.rails) {
    for (const sgn of [-1, 1]) {
      const pts = [];
      for (let s = S.ws[1] + 0.12; s <= roofEnd - 0.06; s += 0.12) {
        const sec = section(s);
        const ri = sec.band.indexOf('top');
        pts.push(new THREE.Vector3(sgn * sec.pts[ri][0] * 0.8, yOf(s), sec.zt + 0.045));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.017, 8);
      parts.add('trim', tube);
      for (const p of [pts[0], pts[pts.length - 1]]) {
        const foot = new THREE.BoxGeometry(0.05, 0.12, 0.06);
        foot.translate(p.x, p.y, p.z - 0.03);
        parts.add('trim', foot);
      }
    }
  }
  // Exhaust tips.
  // exhaust: true (one each side) or { x: centre of each group, n: tips per group, gap, r, z }.
  if (S.exhaust) {
    const E = S.exhaust === true ? {} : S.exhaust;
    const r = E.r ?? 0.042, n = E.n ?? 1, gap = E.gap ?? r * 2.4, cx = E.x ?? 0.48;
    const z = E.z ?? bot(L - 0.15) + 0.06;
    const xs = [];
    for (const sgn of cx === 0 ? [1] : [-1, 1]) for (let k = 0; k < n; k++) xs.push(sgn * cx + (k - (n - 1) / 2) * gap);
    for (const x of xs) {
      const g = new THREE.CylinderGeometry(r, r, 0.14, 18, 1, true);
      g.translate(x, -L / 2 + 0.1, z);
      parts.add('chrome', g);
      const inner = new THREE.CircleGeometry(r * 0.9, 18);
      inner.rotateX(Math.PI / 2);
      inner.translate(x, -L / 2 + 0.06, z);
      parts.add('gap', inner);
    }
  }
  const topHalf = (s) => { const sec = section(s); return sec.pts[sec.band.indexOf('top')][0]; };
  // Spoilers. lip: a small ducktail on the boot lid; wing: a blade on two posts;
  // roof: a peak over the tailgate glass.
  if (S.spoiler) {
    const P = S.spoiler, mat = P.mat || 'paint';
    if (P.type === 'roof') {
      const s = roofEnd, w = 2 * topHalf(s - 0.05) * 0.96, z = top(s - 0.02);
      const g = new THREE.BoxGeometry(w, 0.2, 0.035, 6, 2, 1);
      const q = g.attributes.position;
      for (let i = 0; i < q.count; i++) { const x = q.getX(i) / (w / 2); q.setZ(i, q.getZ(i) - 0.03 * x * x - (0.1 - q.getY(i)) * 0.18); }
      g.computeVertexNormals();
      g.translate(0, yOf(s) - 0.06, z + 0.01);
      parts.add(mat, g);
    } else {
      const s = P.s, z = top(s), w = 2 * topHalf(s) * (P.type === 'wing' ? 0.88 : 0.9);
      const lift = P.type === 'wing' ? P.h ?? 0.1 : 0;
      const g = new THREE.BoxGeometry(w, P.type === 'wing' ? 0.2 : 0.1, P.type === 'wing' ? 0.022 : 0.03, 6, 1, 1);
      const q = g.attributes.position;
      for (let i = 0; i < q.count; i++) { const x = q.getX(i) / (w / 2); q.setZ(i, q.getZ(i) - 0.025 * x * x + (q.getY(i) < 0 ? 0.02 : 0)); }
      g.computeVertexNormals();
      g.translate(0, yOf(s), z + lift + 0.012);
      parts.add(mat, g);
      if (lift) for (const sgn of [-1, 1]) {
        const post = new THREE.BoxGeometry(0.03, 0.08, lift + 0.03);
        post.translate(sgn * w * 0.3, yOf(s), z + lift / 2);
        parts.add('trim', post);
      }
    }
  }
  // Hood scoop: a raised duct on the bonnet with a black mouth.
  if (S.scoop) {
    const [s0, s1] = S.scoop.s, w = S.scoop.w, h = S.scoop.h ?? 0.05;
    const g = new THREE.BoxGeometry(w, s1 - s0, 1, 6, 14, 1);
    const q = g.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const s = (s0 + s1) / 2 - q.getY(i), u = (s - s0) / (s1 - s0), xr = Math.abs(q.getX(i)) / (w / 2);
      const up = q.getZ(i) > 0 ? h * Math.min(1, u * 4) * (1 - u * 0.6) * (1 - 0.6 * xr ** 4) : -0.03;
      q.setZ(i, top(s) + up);
    }
    g.computeVertexNormals();
    g.translate(0, yOf((s0 + s1) / 2), 0);
    parts.add('paint', g);
    const mouth = new THREE.PlaneGeometry(w * 0.82, h * 0.75);
    mouth.rotateX(Math.PI / 2);
    mouth.translate(0, yOf(s0 + (s1 - s0) * 0.26) + 0.002, top(s0 + (s1 - s0) * 0.26) + h * 0.48);
    parts.add('gap', mouth);
  }
  // Running boards between the wheel arches.
  if (S.steps) {
    const s0 = axles[0] + ra + 0.06, s1 = axles[1] - ra - 0.06;
    for (const sgn of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.16, s1 - s0, 0.045);
      g.translate(sgn * (hw0 - 0.03), yOf((s0 + s1) / 2), bot((s0 + s1) / 2) + 0.02);
      parts.add('trim', g);
    }
  }
  // Round headlamps.
  const faceY = (ax) => {
    let s = 0;
    while (s < S.endF[0] && plan(s) * hw0 < ax + 0.02) s += 0.004;
    return yOf(s);
  };
  if (S.head?.round) {
    const h = S.head;
    for (const sgn of [-1, 1]) {
      const y = faceY(h.x + h.r) + 0.012;
      const ring = new THREE.TorusGeometry(h.r, 0.02, 10, 40);
      ring.rotateX(-Math.PI / 2);
      ring.translate(sgn * h.x, y, h.z);
      parts.add('chrome', ring);
      const lens = new THREE.CircleGeometry(h.r - 0.01, 40);
      lens.rotateX(-Math.PI / 2);
      lens.translate(sgn * h.x, y + 0.004, h.z);
      parts.add('lamp', lens);
      const led = new THREE.RingGeometry(h.r - 0.035, h.r - 0.018, 40);
      led.rotateX(-Math.PI / 2);
      led.translate(sgn * h.x, y + 0.008, h.z);
      parts.add('head', led);
    }
  }
  return { parts, faceY, section, yOf, top, bot, belt };
}

/* ───────────────────────── wheels ───────────────────────── */

const RIM_STYLES = {
  aero: { n: 5, hw: 0.06, r0: 0.55, r1: 0.84 },
  multi: { n: 10, hw: 0.013, r0: 0.3, r1: 0.88 },
  five: { n: 5, hw: 0.03, r0: 0.3, r1: 0.88 },
  six: { n: 6, hw: 0.04, r0: 0.34, r1: 0.86 },
  sport: { n: 10, hw: 0.011, r0: 0.28, r1: 0.9 },
  offroad: { holes: 8, hr: 0.11, at: 0.6 },
};

function rimFace(style, rr) {
  const outer = rr - 0.006;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const st = RIM_STYLES[style];
  if (st.holes) {
    for (let k = 0; k < st.holes; k++) {
      const a = (k / st.holes) * Math.PI * 2;
      const p = new THREE.Path();
      p.absarc(Math.cos(a) * st.at * rr, Math.sin(a) * st.at * rr, st.hr * rr, 0, Math.PI * 2, true);
      shape.holes.push(p);
    }
  } else {
    const { n, hw } = st;
    const r1 = st.r1 * rr, r0 = Math.max(st.r0 * rr, (hw / Math.sin(Math.PI / n)) * 1.08);
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
      const d1 = Math.asin(Math.min(0.95, hw / r1)), d0 = Math.asin(Math.min(0.95, hw / r0));
      const p = new THREE.Path();
      const seg = 10;
      for (let i = 0; i <= seg; i++) {
        const a = a0 + d1 + ((a1 - d1 - (a0 + d1)) * i) / seg;
        i ? p.lineTo(Math.cos(a) * r1, Math.sin(a) * r1) : p.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      }
      for (let i = seg; i >= 0; i--) {
        const a = a0 + d0 + ((a1 - d0 - (a0 + d0)) * i) / seg;
        p.lineTo(Math.cos(a) * r0, Math.sin(a) * r0);
      }
      shape.holes.push(p);
    }
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.026, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2, curveSegments: 40 });
  // Concave dish: the centre sits deeper than the rim edge.
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getY(i)) / outer;
    p.setZ(i, p.getZ(i) - 0.04 * (1 - r * r));
  }
  g.computeVertexNormals();
  g.rotateY(Math.PI / 2);   // extrusion (+z) now points outboard (+x)
  return g;
}

function buildWheel(S) {
  const R = S.wr, rr = S.rim, w = S.tw;
  const spin = new Parts(), fixed = new Parts();
  // Tyre: bead → bulging sidewall → shoulder → grooved tread → back down the other side.
  const P = [];
  const bead = rr + 0.004, sw = 9;
  const side = (sgn, rev) => {
    const out = [];
    for (let k = 0; k <= sw; k++) {
      const u = k / sw, r = bead + 0.012 + (R - 0.032 - bead - 0.012) * u;
      out.push([r, sgn * (w * 0.5 + 0.014 * Math.sin(Math.PI * u))]);
    }
    return rev ? out.reverse() : out;
  };
  P.push([bead, -w * 0.4], ...side(-1, false), [R - 0.012, -w * 0.48], [R, -w * 0.43]);
  const grooves = S.tread === 'at' ? [] : [-0.24, -0.08, 0.08, 0.24].map((f) => f * w);
  for (const a of grooves) P.push([R, a - 0.008], [R - 0.01, a - 0.005], [R - 0.01, a + 0.005], [R, a + 0.008]);
  P.push([R, w * 0.43], [R - 0.012, w * 0.48], ...side(1, true), [bead, w * 0.4]);
  const tire = new THREE.LatheGeometry(P.map(([r, a]) => new THREE.Vector2(r, a)), 84);
  tire.rotateZ(-Math.PI / 2);
  spin.add('tire', tire);
  if (S.tread === 'at') {
    for (let k = 0; k < 40; k++) {
      for (const [a, off] of [[-0.22, 0], [0.22, 0.5], [0, 0.25]]) {
        const b = new THREE.BoxGeometry(k % 2 ? 0.075 : 0.06, 0.07, 0.026);
        b.translate(a * w, 0, R + 0.006);
        b.rotateX(((k + off) / 40) * Math.PI * 2);
        spin.add('tire', b);
      }
    }
  }
  const faceX = w * 0.5 - 0.07;
  const face = rimFace(S.wheel, rr);
  face.translate(faceX, 0, 0);
  spin.add('rim', face);
  const lip = new THREE.TorusGeometry(rr - 0.004, 0.009, 8, 64);
  lip.rotateY(Math.PI / 2);
  lip.translate(faceX + 0.03, 0, 0);
  spin.add('rim', lip);
  const barrel = new THREE.CylinderGeometry(rr - 0.004, rr - 0.004, w * 0.8, 48, 1, true);
  barrel.rotateZ(Math.PI / 2);
  spin.add('rimIn', barrel);
  const cap = new THREE.CylinderGeometry(0.048, 0.055, 0.03, 28);
  cap.rotateZ(Math.PI / 2);
  cap.translate(faceX + 0.005, 0, 0);
  spin.add('rim', cap);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const lug = new THREE.CylinderGeometry(0.011, 0.012, 0.03, 8);
    lug.rotateZ(Math.PI / 2);
    lug.translate(faceX - 0.002, Math.cos(a) * 0.075, Math.sin(a) * 0.075);
    spin.add('rimIn', lug);
  }
  const disc = new THREE.CylinderGeometry(rr * 0.8, rr * 0.8, 0.026, 48);
  disc.rotateZ(Math.PI / 2);
  disc.translate(faceX - 0.075, 0, 0);
  fixed.add('disc', disc);
  const cal = new THREE.BoxGeometry(0.06, 0.17, 0.075);
  cal.translate(faceX - 0.058, 0, rr * 0.74);
  cal.rotateX(0.65);
  fixed.add('caliper', cal);
  return { spin: spin.build(), fixed: fixed.build() };
}

/* ───────────────────────── assembly ───────────────────────── */

let plane = null;
const PLANE = () => (plane ||= new THREE.PlaneGeometry(1, 1));

const cache = new Map();
/** Build (and cache) a model's geometry ahead of time, so buildVehicle for it is instant. */
export function prepareVehicle(id) { if (CAR_BY_ID[id]) assets(id); }
function assets(id) {
  if (cache.has(id)) return cache.get(id);
  const S = CAR_BY_ID[id];
  const body = buildBody(S);
  const wheel = buildWheel(S);
  if (S.spare) {
    // Spare wheel on the tailgate, reusing the road wheel's geometry.
    const g = wheel.spin.geo.clone();
    g.rotateZ(-Math.PI / 2);
    g.translate(0, -S.L / 2 - S.tw / 2 - 0.03, 1.08);
    // Split the cloned wheel back into tyre/rim groups.
    wheel.spin.keys.forEach((k, gi) => {
      const grp = g.groups[gi];
      const sub = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) {
        const a = g.attributes[name];
        sub.setAttribute(name, new THREE.BufferAttribute(a.array.slice(grp.start * 3, (grp.start + grp.count) * 3), 3));
      }
      body.parts.add(k, sub);
    });
  }
  const built = body.parts.build();
  const tex = textures();
  const out = { S, body: built, wheel, helpers: body, tex };
  cache.set(id, out);
  return out;
}

let TEX = null;
function textures() {
  if (TEX) return TEX;
  const canvas = (w, h, draw) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  TEX = {
    shadow: canvas(128, 256, (x, w, h) => {
      const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h / 2);
      g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.5, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    }),
    glow: canvas(128, 64, (x, w, h) => {
      const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    }),
    beam: canvas(128, 256, (x, w, h) => {
      x.filter = 'blur(10px)';
      const g = x.createLinearGradient(0, h, 0, 0);
      g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.35, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.beginPath();
      x.moveTo(w * 0.36, h - 6); x.lineTo(w * 0.64, h - 6); x.lineTo(w - 10, 12); x.lineTo(10, 12); x.closePath(); x.fill();
    }),
  };
  return TEX;
}

export function paintFor(color) {
  const c = typeof color === 'string' ? CAR_COLORS.find((k) => k.id === color) || CAR_COLORS[0] : null;
  return c || { hex: color, metal: 0.5, rough: 0.3 };
}

/**
 * Build a car. Returns { object, materials, update({dist, steer, brake, lights}), spec, length }.
 * color: a CAR_COLORS id or a hex number.
 */
export function buildVehicle(id = DEFAULT_CAR, { color = 'pearl', scale = 1, beam = true, vary = false } = {}) {
  if (!CAR_BY_ID[id]) id = DEFAULT_CAR;
  const A = assets(id), S = A.S, M = shared();
  const pc = paintFor(color);
  const paint = new THREE.MeshPhysicalMaterial({
    color: pc.hex, metalness: pc.metal, roughness: pc.rough, clearcoat: pc.coat ?? 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide,
  });
  // Real paint comes in many shades of each colour: nudge hue, saturation and lightness a little.
  if (vary) paint.color.offsetHSL((Math.random() - 0.5) * 0.025, (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.07);
  const head = new THREE.MeshBasicMaterial({ color: 0xf2f8ff, side: THREE.DoubleSide });
  const tail = new THREE.MeshBasicMaterial({ color: 0xb0101a, side: THREE.DoubleSide });
  const mats = { ...M, paint, head, tail, rim: M.rims[S.rimColor] || M.rims.silver, caliper: caliperMat(S.caliper) };

  const root = new THREE.Group();
  const car = new THREE.Group();
  car.scale.setScalar(scale);
  root.add(car);

  const shadow = new THREE.Mesh(PLANE(), new THREE.MeshBasicMaterial({ map: A.tex.shadow, transparent: true, depthWrite: false }));
  shadow.scale.set(S.W + 0.6, S.L + 0.9, 1);
  shadow.position.z = 0.02;
  shadow.renderOrder = -1;
  car.add(shadow);

  const body = new THREE.Mesh(A.body.geo, A.body.keys.map((k) => mats[k]));
  car.add(body);

  // Wheels: a steering pivot, a spinning part, and the fixed brake parts.
  const wheels = [];
  const track = S.W / 2 - S.tw / 2 - 0.035 + (S.flare || 0) * 0.85;
  for (const [s, front] of [[S.fo, true], [S.fo + S.wb, false]]) {
    for (const sgn of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(sgn * track, S.L / 2 - s, S.wr);
      const side = new THREE.Group();
      side.scale.x = sgn;   // mirror for the left side so rims face out
      pivot.add(side);
      const spin = new THREE.Mesh(A.wheel.spin.geo, A.wheel.spin.keys.map((k) => mats[k]));
      side.add(spin);
      side.add(new THREE.Mesh(A.wheel.fixed.geo, A.wheel.fixed.keys.map((k) => mats[k])));
      car.add(pivot);
      wheels.push({ pivot, spin, front });
    }
  }

  // Light glows and the headlight pool on the road.
  const tailC = [(S.tail.x[0] + S.tail.x[1]) / 2, (S.tail.z[0] + S.tail.z[1]) / 2];
  const glowMat = new THREE.MeshBasicMaterial({ map: A.tex.glow, color: 0xff1f2e, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const glows = [];
  for (const sgn of [-1, 1]) {
    const g = new THREE.Mesh(PLANE(), glowMat);
    g.rotation.x = Math.PI / 2;
    g.position.set(sgn * tailC[0], -S.L / 2 - 0.06, tailC[1]);
    car.add(g);
    glows.push(g);
  }
  const headC = S.head.round ? [S.head.x, S.head.z] : [(S.head.x[0] + S.head.x[1]) / 2, S.head.z[1] - 0.015];
  const haloMat = new THREE.MeshBasicMaterial({ map: A.tex.glow, color: 0xd8ecff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const halos = [];
  for (const sgn of [-1, 1]) {
    const g = new THREE.Mesh(PLANE(), haloMat);
    g.rotation.x = Math.PI / 2;
    g.scale.set(0.55, 0.22, 1);
    g.position.set(sgn * headC[0], S.L / 2 + 0.04, headC[1]);
    car.add(g);
    halos.push(g);
  }
  // Amber turn signals at each corner, front and rear.
  const blinkMat = { L: null, R: null };
  for (const side of ['L', 'R']) {
    const m = new THREE.MeshBasicMaterial({ map: A.tex.glow, color: 0xffa01e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    blinkMat[side] = m;
    const sgn = side === 'L' ? -1 : 1;
    const fx = S.head.round ? S.head.x + 0.1 : Math.min(S.W / 2 - 0.1, S.head.x[1] - 0.02), fz = S.head.round ? S.head.z - 0.12 : (S.head.z[0] + S.head.z[1]) / 2;
    const rx = Math.min(S.W / 2 - 0.1, S.tail.x[1] - 0.04), rz = (S.tail.z[0] + S.tail.z[1]) / 2;
    for (const [x, y, z] of [[fx, S.L / 2 + 0.05, fz], [rx, -S.L / 2 - 0.08, rz]]) {
      const g = new THREE.Mesh(PLANE(), m);
      g.rotation.x = Math.PI / 2;
      g.scale.set(0.5, 0.34, 1);
      g.position.set(sgn * x, y, z);
      car.add(g);
    }
  }
  let beamMesh = null;
  if (beam) {
    beamMesh = new THREE.Mesh(PLANE(), new THREE.MeshBasicMaterial({ map: A.tex.beam, color: 0xbcd8ff, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }));
    beamMesh.scale.set(5.5, 17, 1);
    beamMesh.position.set(0, S.L / 2 + 8.5, 0.05);
    car.add(beamMesh);
  }

  return {
    object: root,
    spec: S,
    length: S.L * scale,
    materials: [paint, M.glass, M.frame, M.trim, M.chrome, M.lamp, M.grille, M.tire, M.rimIn, M.disc, mats.rim, mats.caliper],
    update({ dist = 0, steer = 0, brake = false, lights = true, blink = null }) {
      const on = blink && performance.now() % 740 < 400;
      blinkMat.L.opacity = on && blink === 'L' ? 1 : 0;
      blinkMat.R.opacity = on && blink === 'R' ? 1 : 0;
      for (const w of wheels) {
        w.spin.rotation.x -= dist / (S.wr * scale);
        if (w.front) w.pivot.rotation.z = steer;
      }
      tail.color.setHex(brake ? 0xff3434 : lights ? 0xc0121c : 0x6a0c12);
      glowMat.opacity = brake ? 0.95 : lights ? 0.45 : 0;
      for (const g of glows) g.scale.set(brake ? 1.7 : 1.3, brake ? 0.8 : 0.55, 1);
      head.color.setHex(lights ? 0xf2f8ff : 0xb4bcc6);
      haloMat.opacity = lights ? 0.4 : 0;
      if (beamMesh) beamMesh.visible = lights;
    },
    dispose() {
      paint.dispose(); head.dispose(); tail.dispose(); glowMat.dispose(); haloMat.dispose(); blinkMat.L.dispose(); blinkMat.R.dispose();
      shadow.material.dispose(); beamMesh?.material.dispose();
    },
  };
}

/* ───────────────────────── reflections ───────────────────────── */

/**
 * A car-studio environment for reflections: dark floor, a soft bright horizon band and a few
 * overhead softboxes, so paint and glass show long smooth highlights instead of a room.
 * Returns a PMREM texture for scene.environment.
 */
export function studioEnvironment(renderer, { strength = 1 } = {}) {
  const scene = new THREE.Scene();
  const c = document.createElement('canvas'); c.width = 16; c.height = 512;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#2a3342'); g.addColorStop(0.36, '#5d6b80'); g.addColorStop(0.47, '#c9d4e4');
  g.addColorStop(0.5, '#8e9bb0'); g.addColorStop(0.53, '#232934'); g.addColorStop(1.0, '#07080b');
  x.fillStyle = g; x.fillRect(0, 0, 16, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 48, 32), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide }));
  dome.rotation.x = Math.PI / 2;   // the gradient runs along the sphere's Y; the scene is Z-up
  scene.add(dome);
  const box = (w, h, pos, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.material.color.setScalar(k * strength);
    m.position.copy(pos);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  box(26, 7, new THREE.Vector3(0, 0, 22), 2.4);          // long overhead strip
  box(10, 14, new THREE.Vector3(-20, 8, 14), 1.6);       // key softbox
  box(10, 14, new THREE.Vector3(22, -10, 12), 1.1);      // fill
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  tex.dispose();
  return env;
}

/* ───────────────────────── turntable preview ───────────────────────── */

/** A small separate renderer that shows one car slowly turning; drag to spin it. */
export class CarPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.scene = new THREE.Scene();
    this.scene.environment = studioEnvironment(this.renderer);
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
    this.camera.up.set(0, 0, 1);
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-4, 6, 8);
    const rim = new THREE.DirectionalLight(0x7fa8ff, 1.2); rim.position.set(5, -6, 3);
    this.scene.add(key, rim, new THREE.HemisphereLight(0xc4d6ff, 0x101216, 0.5));
    // Floor: a soft spotlight disc.
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'); const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(70,90,120,.55)'); g.addColorStop(0.6, 'rgba(40,50,70,.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    const ft = new THREE.CanvasTexture(c); ft.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.6, 64), new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false }));
    this.scene.add(floor);
    this.angle = -0.75; this.elev = 0.2; this.spinV = 0.25; this.dragging = false;
    this.car = null; this.running = false;
    this.bindDrag();
  }

  bindDrag() {
    let px = 0, py = 0, last = 0;
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => { this.dragging = true; px = e.clientX; py = e.clientY; last = performance.now(); el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - px, dy = e.clientY - py, now = performance.now();
      px = e.clientX; py = e.clientY;
      this.angle -= dx * 0.01;
      this.elev = Math.min(1.1, Math.max(0.02, this.elev + dy * 0.005));
      this.spinV = (-dx * 0.01) / Math.max(0.008, (now - last) / 1000);
      last = now;
      this.render();
    });
    const up = () => { this.dragging = false; this.spinV = Math.max(-3, Math.min(3, this.spinV)); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  /** id: a catalog id, or a function that builds a car (used for imported models). */
  show(id, color) {
    if (this.car) { this.scene.remove(this.car.object); this.car.dispose(); }
    this.car = typeof id === 'function' ? id({ beam: false }) : buildVehicle(id, { color, beam: false });
    this.car.update({ lights: true });
    this.scene.add(this.car.object);
    this.render();
  }

  resize() {
    const w = this.canvas.clientWidth || 300, h = this.canvas.clientHeight || 200;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    if (!this.car) return;
    const L = this.car.spec.L;
    const d = L * 1.2 + 1.3;
    this.camera.position.set(Math.sin(this.angle) * d * Math.cos(this.elev), -Math.cos(this.angle) * d * Math.cos(this.elev), 0.6 + d * Math.sin(this.elev));
    this.camera.lookAt(0, 0, 0.62);
    this.renderer.render(this.scene, this.camera);
  }

  /** A still image of a car at a three-quarter view, for the picker list. */
  snapshot(id, color, w = 240, h = 140) {
    const prev = { angle: this.angle, elev: this.elev, id: this.car?.spec.id, color: this.color };
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.angle = -0.8; this.elev = 0.22;
    this.show(id, color);
    const url = this.canvas.toDataURL('image/png');
    this.renderer.setSize(size.x, size.y, false);
    this.camera.aspect = size.x / size.y; this.camera.updateProjectionMatrix();
    this.angle = prev.angle; this.elev = prev.elev;
    return url;
  }

  start() {
    if (this.running) return;
    this.running = true;
    let t0 = performance.now();
    const tick = (t) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (t - t0) / 1000); t0 = t;
      if (!this.dragging) {
        this.spinV += (0.25 - this.spinV) * Math.min(1, dt * 1.5);
        this.angle += this.spinV * dt;
        this.render();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  stop() { this.running = false; }
}

/* ───────────────────────── your own model (.glb / .gltf) ───────────────────────── */

/**
 * Read a glTF/GLB file and return a template: { make({flip, scale, beam}), name, stats }.
 * The model is stood upright (glTF is Y-up), turned so its long side runs along the road,
 * scaled to a real car's length, centred, and set down on the road.
 */
export async function loadCustomModel(data, name = 'Your car') {
  const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath(new URL('vendor/three/addons/libs/draco/gltf/', document.baseURI).href);
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise((resolve, reject) => loader.parse(data, '', resolve, (e) => reject(e instanceof Error ? e : new Error(String(e?.message || e)))));
  draco.dispose();

  const model = gltf.scene || gltf.scenes?.[0];
  if (!model) throw new Error('No 3D scene in that file');
  let tris = 0, meshes = 0;
  model.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    o.frustumCulled = false;
    for (const m of [].concat(o.material)) if (m) m.side = THREE.DoubleSide;
  });
  if (!meshes) throw new Error('That file has no meshes');

  // Stand it up (glTF is Y-up, the map is Z-up) and find its footprint.
  const holder = new THREE.Group();
  holder.add(model);
  model.rotation.x = Math.PI / 2;
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  const sideways = size.x > size.y;   // long side along x: turn it to point down the road
  const len = Math.max(size.x, size.y);
  if (!(len > 0)) throw new Error('That model is empty');
  const fit = 4.75 / len;

  return {
    name, stats: { tris: Math.round(tris), meshes },
    make({ flip = false, scale = 1, beam = true } = {}) {
      const root = new THREE.Group();
      const car = new THREE.Group();
      root.add(car);
      const inner = new THREE.Group();
      const copy = holder.clone(true);
      inner.add(copy);
      inner.rotation.z = (sideways ? -Math.PI / 2 : 0) + (flip ? Math.PI : 0);
      inner.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(inner);
      const c = b.getCenter(new THREE.Vector3());
      copy.position.set(-c.x, -c.y, -b.min.z);   // centre on the car's origin, wheels on the road
      // (position is applied before the turn, so undo it in the turned frame)
      copy.position.applyAxisAngle(new THREE.Vector3(0, 0, 1), -inner.rotation.z);
      car.add(inner);
      car.scale.setScalar(fit * scale);
      const L = len * fit, W = Math.min(size.x, size.y) * fit;

      const tex = textures();
      const shadow = new THREE.Mesh(PLANE(), new THREE.MeshBasicMaterial({ map: tex.shadow, transparent: true, depthWrite: false }));
      shadow.scale.set((W + 0.6) * scale, (L + 0.9) * scale, 1);
      shadow.position.z = 0.02;
      shadow.renderOrder = -1;
      root.add(shadow);
      let beamMesh = null;
      if (beam) {
        beamMesh = new THREE.Mesh(PLANE(), new THREE.MeshBasicMaterial({ map: tex.beam, color: 0xbcd8ff, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }));
        beamMesh.scale.set(5.5, 17, 1);
        beamMesh.position.set(0, (L * scale) / 2 + 8.5, 0.05);
        root.add(beamMesh);
      }
      const materials = new Set();
      copy.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m) materials.add(m); });
      return {
        object: root, spec: { id: 'custom', L, W }, length: L * scale, custom: true,
        materials: [...materials],
        update({ lights = true } = {}) { if (beamMesh) beamMesh.visible = lights; },
        dispose() { shadow.material.dispose(); beamMesh?.material.dispose(); },
      };
    },
  };
}
