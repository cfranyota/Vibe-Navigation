// Street trees: how many palms, how varied, and that every model builds at a sane size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeKindPicker, treeGeometry, TREE_KINDS, PALMS, PALM_SHARE } from '../scenery.js';

const plant = (opts, n = 1000) => {
  const kindFor = treeKindPicker(opts), out = [];
  for (let i = 0; i < n / 2; i++) for (const s of [1, -1]) out.push(kindFor(i, i * 13, s));
  return out;
};
const isPalm = (k) => k in PALMS;

test('in California exactly 1 tree in 10 is a palm, spread out', () => {
  const kinds = plant({ california: true, lat: 37.8 });
  const palms = kinds.filter(isPalm).length;
  assert.ok(Math.abs(palms - kinds.length * PALM_SHARE) <= 1, `${palms} palms of ${kinds.length}`);
  // never a run of palms next to each other
  for (let i = 1; i < kinds.length; i++) assert.ok(!(isPalm(kinds[i]) && isPalm(kinds[i - 1])));
  // all three palm species turn up
  assert.equal(new Set(kinds.filter(isPalm)).size, 3);
});

test('no palms where they do not grow; conifers lead in the north', () => {
  assert.equal(plant({ california: false, lat: 41 }).filter(isPalm).length, 0);
  const north = plant({ california: false, lat: 47 });
  const counts = {};
  for (const k of north) counts[k] = (counts[k] || 0) + 1;
  assert.equal(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0], 'conifer');
});

test('plenty of variety, with each block led by one species', () => {
  const kinds = plant({ california: true, lat: 34.05 });
  assert.ok(new Set(kinds).size >= 12, `${new Set(kinds).size} kinds`);
  // within one 150 m block the most common tree is clearly dominant
  const kindFor = treeKindPicker({ california: true, lat: 34.05 }), block = [];
  for (let i = 0; i < 40; i++) block.push(kindFor(i, 300 + i * 3, 1));
  const counts = {};
  for (const k of block.filter((k) => !isPalm(k))) counts[k] = (counts[k] || 0) + 1;
  const top = Math.max(...Object.values(counts));
  assert.ok(top / block.length > 0.45, `main species ${top} of ${block.length}`);
});

test('every tree model builds, stands on the ground, and stays light enough to instance', () => {
  for (const k of TREE_KINDS) {
    const g = treeGeometry(k);
    g.computeBoundingBox();
    const b = g.boundingBox, tris = g.attributes.position.count / 3;
    assert.ok(b.min.z > -0.5 && b.min.z < 0.5, `${k} base at ${b.min.z}`);
    assert.ok(b.max.z > 3 && b.max.z < 18, `${k} height ${b.max.z}`);   // fan palms grow tall
    assert.ok(tris < 9000, `${k} has ${tris} triangles`);
    assert.ok(g.attributes.color, `${k} has colours`);
  }
  // palms are tall with their leaves at the top
  for (const k of Object.keys(PALMS)) {
    const g = treeGeometry(k); g.computeBoundingBox();
    assert.ok(g.boundingBox.max.z > 7, `${k} height ${g.boundingBox.max.z}`);
  }
});
