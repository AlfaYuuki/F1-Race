import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhysics } from '../js/physics.js';
import { getCircuit, CIRCUIT_IDS } from '../js/circuits.js';

const opts = id => { const t = getCircuit(id).track; return { grip: t.grip, roughness: t.roughness, widthScale: t.widthScale, boundary: t.boundary, runoffDrag: t.runoffDrag, kerbHeight: t.kerbHeight, slope: 0 }; };
function run(id, { steer = 0, seconds = 8, slope, start = 0 } = {}) {
  const p = createPhysics(); p.speed = start || 200;
  const c = { ...opts(id) }; if (slope !== undefined) c.slope = slope;
  for (let i = 0; i < seconds * 20; i++) p.update(.05, new Set(['up']), 0, steer, { circuit: c, weatherGrip: 1, trackGrip: 1, ambient: 24 });
  return p;
}

test('Fuji reference values leave physics identical to no circuit', () => {
  const a = createPhysics(), b = createPhysics(); a.speed = b.speed = 180;
  for (let i = 0; i < 200; i++) {
    a.update(.05, new Set(['up']), .3, .4, { weatherGrip: 1, trackGrip: 1 });
    b.update(.05, new Set(['up']), .3, .4, { weatherGrip: 1, trackGrip: 1, circuit: opts('fuji') });
  }
  assert.equal(a.speed, b.speed); assert.equal(a.playerX, b.playerX); assert.equal(a.distance, b.distance);
});

test('uphill slows and downhill speeds up the car', () => {
  const up = run('spa', { slope: .1, seconds: 4 }), flat = run('spa', { slope: 0, seconds: 4 }), down = run('spa', { slope: -.1, seconds: 4 });
  assert.ok(up.speed < flat.speed && flat.speed < down.speed);
});

test('walled street circuit: hitting the barrier damages and holds the car on track', () => {
  const p = createPhysics(); p.speed = 200; p.playerX = .95;
  const c = opts('monaco');
  for (let i = 0; i < 60; i++) p.update(.05, new Set(['up']), 0, 1, { circuit: c, weatherGrip: 1, trackGrip: 1 });
  assert.ok(Math.abs(p.playerX) <= 1.0001);
  assert.ok(p.wallHits >= 1);
});

test('gravel run-off (Spa) costs more speed than grass (Fuji)', () => {
  const go = id => { const p = createPhysics(); p.speed = 200; p.playerX = 1.1; const c = opts(id);
    for (let i = 0; i < 20; i++) p.update(.05, new Set(), 0, 0, { circuit: c, weatherGrip: 1, trackGrip: 1 }); return p.speed; };
  assert.ok(go('spa') < go('fuji'));
});

test('every circuit runs deterministically and finitely', () => {
  for (const id of CIRCUIT_IDS) {
    const a = run(id, { steer: .2 }), b = run(id, { steer: .2 });
    assert.ok(Number.isFinite(a.speed) && a.speed >= 0 && Number.isFinite(a.playerX));
    assert.equal(a.speed, b.speed); assert.equal(a.playerX, b.playerX);
  }
});
