import test from 'node:test';
import assert from 'node:assert/strict';
import { getCircuit, listCircuits, CIRCUIT_IDS, validateCircuit, signedArea, selfIntersections, REFERENCE_WIDTH } from '../js/circuits.js';
import * as legacy from './fixtures/legacy-fuji-track.js';
import { curveAt, elevationAt, trackInfo, LAP_DISTANCE, TOTAL_LAPS, TOTAL_DISTANCE } from '../js/track.js';

test('Fuji migration: the circuit engine reproduces the V1.30.6 track exactly', () => {
  assert.equal(LAP_DISTANCE, legacy.LAP_DISTANCE);
  assert.equal(TOTAL_LAPS, legacy.TOTAL_LAPS);
  assert.equal(TOTAL_DISTANCE, legacy.TOTAL_DISTANCE);
  for (let i = -50; i <= 5050; i++) {
    const p = i / 5000;
    assert.equal(curveAt(p), legacy.curveAt(p), 'curve at ' + p);
    assert.equal(elevationAt(p), legacy.elevationAt(p), 'elevation at ' + p);
    assert.deepEqual(trackInfo(p), legacy.trackInfo(p));
  }
});

test('all five circuits load with independent, valid geometry', () => {
  assert.deepEqual([...CIRCUIT_IDS], ['fuji', 'monaco', 'silverstone', 'spa', 'suzuka']);
  const circuits = listCircuits();
  assert.equal(circuits.length, 5);
  for (const c of circuits) assert.deepEqual(validateCircuit(c), [], c.id);
  assert.equal(new Set(circuits.map(c => c.lapDistance)).size, 5, 'every circuit has its own length');
  // No circuit may reuse another circuit's curvature profile.
  for (const a of circuits) for (const b of circuits) {
    if (a === b) continue;
    let active = 0, same = 0;
    for (let i = 0; i < 1000; i++) { const x = a.curveAt(i / 1000), y = b.curveAt(i / 1000); if (Math.max(Math.abs(x), Math.abs(y)) > .05) { active++; if (Math.abs(x - y) < 1e-3) same++; } }
    assert.ok(same / active < .1, `${a.id} and ${b.id} share geometry`);
  }
});

test('published lap lengths are marked verified, estimated data is labelled', () => {
  const lengths = { fuji: 4.563, monaco: 3.337, silverstone: 5.891, spa: 7.004, suzuka: 5.807 };
  for (const c of listCircuits()) {
    assert.equal(c.official.lengthKm, lengths[c.id]);
    assert.equal(c.official.lengthVerified, true);
    assert.equal(c.official.cornersVerified, false, 'corner counts were not verified, so they must not be presented as official');
    assert.match(c.dataQuality, /estimated/i);
    assert.match(c.dataQuality, /arcade reconstruction/i);
  }
});

test('track direction, grid, pit lane, sectors and finish line are consistent per circuit', () => {
  for (const c of listCircuits()) {
    assert.equal(c.direction, 'clockwise');
    assert.ok(c.sectors[0] > 0 && c.sectors[0] < c.sectors[1] && c.sectors[1] < 1);
    assert.equal([1, 2, 3].join(), [c.sectorAt(.05), c.sectorAt((c.sectors[0] + c.sectors[1]) / 2), c.sectorAt(.97)].join());
    assert.equal(c.sectorAt(c.sectors[0] - 1e-6), 1); assert.equal(c.sectorAt(c.sectors[0] + 1e-6), 2);
    assert.equal(c.sectorAt(1.01), c.sectorAt(.01), 'lap position wraps at the finish line');
    // The pit lane runs through the start/finish line: entry before it, exit after it.
    const span = ((c.pit.exitProgress - c.pit.entryProgress + 1) % 1) * c.lapDistance;
    assert.ok(span >= c.pit.laneLength * .5 && span < c.lapDistance * .15, c.id + ' pit span ' + span);
    assert.ok(c.pit.entryTime > 0.5 && c.pit.exitTime > .4);
    assert.ok(c.grid.spacing > 4 && c.grid.spacing < 14);
    // 20 grid slots must fit behind the line without wrapping into the pit entry.
    assert.ok(20 * c.grid.spacing < (1 - c.pit.entryProgress) * c.lapDistance + c.pit.entryProgress * c.lapDistance);
  }
  assert.equal(getCircuit('fuji').pit.entryTime, 1.6, 'Fuji pit timing is unchanged');
  assert.equal(getCircuit('fuji').pit.exitTime, 1.25);
});

test('corners, straights and braking zones are derived from the driven curvature', () => {
  for (const c of listCircuits()) {
    assert.ok(c.corners.length >= 7 && c.straights.length >= 1 && c.brakingZones.length >= 5, c.id);
    for (const z of c.brakingZones) {
      const corner = c.corners.find(k => k.n === z.corner);
      assert.ok(corner && Math.abs(corner.curve) >= .45);
      const mid = (z.from <= z.to ? (z.from + z.to) / 2 : (z.from + z.to + 1) / 2) % 1;
      assert.ok(c.inBrakingZone(mid), 'zone lookup works');
      const d = ((corner.at - z.to) + 1) % 1; assert.ok(d <= corner.halfWidth + 1e-9, c.id + ' braking zone must end at the corner entry');
      assert.ok(c.upcomingCurve(z.to, corner.halfWidth) >= .4, c.id + ' the corner follows the braking zone');
    }
    for (const s of c.straights) {
      const mid = (s.from + s.to) / 2; assert.ok(Math.abs(c.curveAt(mid)) < .16);
      assert.ok(s.length >= 280);
    }
  }
  assert.ok(getCircuit('spa').straights.some(s => s.length > 1000), 'Spa has a long straight');
  assert.ok(Math.max(...getCircuit('monaco').straights.map(s => s.length)) < 500, 'Monaco has no long straight');
});

test('circuit characteristics differ in the ways the brief describes', () => {
  const m = getCircuit('monaco'), s = getCircuit('spa'), f = getCircuit('fuji'), sv = getCircuit('silverstone'), z = getCircuit('suzuka');
  assert.ok(m.track.width < f.track.width && m.track.width < sv.track.width, 'Monaco is the narrowest');
  assert.equal(m.track.boundary, 'wall'); assert.equal(f.track.boundary, 'grass');
  assert.ok(m.track.widthScale > 1.3 && f.track.widthScale === 1);
  assert.ok(s.elevationScale > m.elevationScale && s.elevationScale > sv.elevationScale);
  const range = c => { let lo = 9, hi = -9; for (let i = 0; i < 400; i++) { const e = c.elevationAt(i / 400) * c.elevationScale; lo = Math.min(lo, e); hi = Math.max(hi, e); } return hi - lo; };
  assert.ok(range(s) > range(sv) * 2.5, 'Spa has far more elevation change than Silverstone');
  assert.ok(m.track.roughness > f.track.roughness);
  assert.ok(m.track.grip < f.track.grip && sv.track.grip > f.track.grip);
  assert.ok(m.evolution.rubberStart < f.evolution.rubberStart, 'Monaco starts greener');
  assert.ok(z.figureEight && !f.figureEight);
  assert.ok(selfIntersections(z.map) >= 1, 'Suzuka map crosses itself (figure eight)');
  assert.equal(REFERENCE_WIDTH, 15);
});

test('circuit objects are shared static data: no per-call allocation of geometry, and they cannot be mutated', () => {
  assert.equal(getCircuit('spa'), getCircuit('spa'));
  assert.equal(getCircuit('nonsense').id, 'fuji', 'unknown ids fall back to the default circuit');
  assert.ok(Object.isFrozen(getCircuit('monaco')));
  const a = getCircuit('suzuka').mapPointAt(.37), b = getCircuit('suzuka').mapPointAt(1.37);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(signedArea(getCircuit('fuji').map)) > 100);
});
