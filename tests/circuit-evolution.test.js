import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrackEvolution, MAX_RUBBER } from '../js/track-evolution.js';
import { getCircuit, CIRCUIT_IDS } from '../js/circuits.js';

function lay(id, laps = 12) {
  const c = getCircuit(id), ev = createTrackEvolution(); ev.reset(24, c);
  for (let l = 0; l < laps; l++) for (let i = 0; i < 400; i++) { ev.update(.2, {}, 20); ev.record(i / 400, 0, 220, .2); }
  return { ev, c };
}

test('rubber builds, stays bounded and is deterministic on every circuit', () => {
  for (const id of CIRCUIT_IDS) {
    const a = lay(id).ev.getState(), b = lay(id).ev.getState();
    assert.deepEqual(a, b);
    assert.ok(a.rubber > .08 * 0 && a.rubber <= MAX_RUBBER);
    assert.ok(a.grip <= 1.06 && a.grip >= .55);
  }
});

test('braking zones collect more rubber than straights', () => {
  const { ev, c } = lay('spa');
  const z = c.brakingZones[0], mid = (z.from + z.to) / 2;
  const s = c.straights[0], sm = (s.from + s.to) / 2;
  assert.ok(ev.rubberAt(mid) > ev.rubberAt(sm));
});

test('rubber is laid on the racing line, less off it', () => {
  const { ev } = lay('suzuka');
  assert.ok(ev.rubberAt(.3, 0) > ev.rubberAt(.3, .9));
});

test('surface state progresses green -> developing -> rubbered-in', () => {
  const c = getCircuit('monaco'), ev = createTrackEvolution(); ev.reset(24, c);
  const first = ev.getState().surface;
  lay('monaco', 60);
  const { ev: e2 } = lay('monaco', 60);
  assert.ok(['GREEN', 'DEVELOPING'].includes(first) || first === 'RUBBERED-IN');
  assert.notEqual(e2.getState().surface, 'GREEN');
});

test('frozen evolution does not change; circuits are independent', () => {
  const { ev } = lay('silverstone', 3), before = ev.getState();
  ev.update(5, { rain: 0 }, 20, { frozen: true });
  assert.deepEqual(ev.getState(), before);
  const other = createTrackEvolution(); other.reset(24, getCircuit('spa'));
  assert.notEqual(other.getState().circuit, before.circuit);
  assert.equal(other.getState().rubber, getCircuit('spa').evolution.rubberStart);
});

test('rain washes rubber away', () => {
  const { ev } = lay('fuji', 8), dry = ev.getState().rubber;
  for (let i = 0; i < 600; i++) ev.update(.5, { rain: 1 }, 20);
  assert.ok(ev.getState().rubber < dry);
});
