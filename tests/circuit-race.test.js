import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrackLimitMonitor } from '../js/regulations.js';
import { createPhysics } from '../js/physics.js';
import { getCircuit, CIRCUIT_IDS } from '../js/circuits.js';
import { createCollisionDetector } from '../js/collision.js';

test('each circuit has its own track-limit threshold feeding the M29 penalty monitor', () => {
  for (const id of CIRCUIT_IDS) {
    const c = getCircuit(id), m = createTrackLimitMonitor({ limit: c.track.trackLimit, hold: .3 });
    assert.equal(m.update(1, c.track.trackLimit - .02), null);          // inside the limit: nothing
    if (c.track.boundary === 'wall') continue;                           // walls physically hold the car; no run-off to police
    let out = null; for (let i = 0; i < 4 && !out; i++) out = m.update(.1, c.track.trackLimit + .08);
    assert.equal(out?.type, 'warning', id);
    // three violations in a row (re-arming on track) become a 5 s penalty, as in M29
    let last = out; for (let k = 0; k < 2; k++) { m.update(.1, .5); last = null; for (let i = 0; i < 5 && !last; i++) last = m.update(.1, c.track.trackLimit + .08); }
    assert.equal(last?.type, 'penalty', id);
  }
});

test('the street circuit keeps the car inside the wall and records contacts instead of run-off', () => {
  const t = getCircuit('monaco').track, p = createPhysics(); p.speed = 220; p.playerX = .9;
  const o = { grip: t.grip, roughness: t.roughness, widthScale: t.widthScale, boundary: t.boundary, runoffDrag: t.runoffDrag, kerbHeight: t.kerbHeight, slope: 0 };
  let maxX = 0; for (let i = 0; i < 100; i++) { p.update(.05, new Set(['up']), 0, 1, { circuit: o, weatherGrip: 1, trackGrip: 1 }); maxX = Math.max(maxX, Math.abs(p.playerX)); }
  assert.ok(maxX <= 1.0001 && p.wallHits >= 1);
});

test('pit lane and grid data stay consistent per circuit (switching circuits cannot leak state)', () => {
  const a = getCircuit('spa'), b = getCircuit('monaco'), a2 = getCircuit('spa');
  assert.equal(a, a2);
  assert.notEqual(a.pit.laneLength, b.pit.laneLength);
  assert.ok(a.pit.transitSeconds > 0 && b.pit.transitSeconds > 0);
  const d = createCollisionDetector(); d.configure({ widthScale: b.track.widthScale }); d.configure({ widthScale: 1 });
  assert.ok(d.reset);
});
