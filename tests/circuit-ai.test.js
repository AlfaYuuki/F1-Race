import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpponents } from '../js/opponents.js';
import { getCircuit, CIRCUIT_IDS } from '../js/circuits.js';

function drive(id, seconds = 120) {
  const c = getCircuit(id), o = createOpponents(c.lapDistance); o.setCircuit(c);
  o.reset?.(); let t = 0;
  for (let i = 0; i < seconds * 20; i++, t += .05) o.update(.05, -50 + t * 40, c.curveAt, {});
  return o.drivers.map(d => d.distance);
}

test('AI runs every circuit finitely and deterministically with the same physics', () => {
  for (const id of CIRCUIT_IDS) {
    const a = drive(id, 60), b = drive(id, 60);
    assert.deepEqual(a, b);
    assert.ok(a.every(Number.isFinite) && Math.max(...a) > 0);
  }
});

test('circuit AI profiles differ in style but stay within sane bounds', () => {
  const p = id => getCircuit(id).ai;
  assert.ok(p('monaco').cornerPace < p('silverstone').cornerPace);
  assert.ok(p('monaco').overtakeGap < p('spa').overtakeGap);
  assert.ok(p('spa').elevationCare > p('silverstone').elevationCare);
  assert.ok(p('suzuka').smoothness >= Math.max(...['fuji', 'monaco', 'silverstone', 'spa'].map(i => p(i).smoothness)));
  assert.ok(p('fuji').straightAttack > 1);
  for (const id of CIRCUIT_IDS) for (const v of Object.values(p(id))) assert.ok(v > 0 && v < 2);
});
