// Data-driven circuit engine (Milestone 31). Every circuit is plain data; one runtime builder turns it into the
// object the game, physics, AI, renderer and HUD consume. Nothing outside this file knows which circuit is loaded.
//
// Honesty about the data:
//  * `official.lengthKm` are published lap lengths. Corner counts, widths, pit-lane lengths and elevation are estimated, and
//    every layout is an arcade reconstruction (curvature by lap progress), not survey data. `dataQuality` says so per circuit.
//  * Positive curvature bends the road to the right (clockwise circuits have more right than left turning).
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const wrap01 = p => ((Number(p) % 1) + 1) % 1;
export const DEFAULT_CIRCUIT = 'fuji';
export const REFERENCE_WIDTH = 15;          // metres: the width Fuji's handling was calibrated on (widthScale = 1)
export const HILL_HEIGHT_M = 7;             // metres of vertical range per unit of sampled elevation (road-path.js)
export const SLOPE_GAIN = 6;                // arcade amplification of gravity along the slope

// ---- Fuji (reference implementation): the legacy curvature / elevation tables, unchanged. ----
const FUJI_SECTIONS = [
  [0.00, 0.02], [0.055, 0.02], [0.085, 0.58], [0.115, 0.72],
  [0.145, -0.42], [0.19, -0.72], [0.225, 0.18], [0.27, 0.12],
  [0.315, -0.66], [0.35, -0.74], [0.385, 0.24], [0.43, 0.08],
  [0.48, 0.78], [0.515, 0.82], [0.55, -0.18], [0.60, -0.08],
  [0.65, 0.62], [0.69, 0.7], [0.73, -0.42], [0.78, -0.55],
  [0.82, 0.18], [0.87, 0.08], [0.91, -0.38], [0.95, -0.2], [1, 0.02]
];
const FUJI_ELEVATION = [
  [0, 0.08], [0.12, 0.24], [0.24, 0.08], [0.36, -0.18],
  [0.49, -0.28], [0.61, -0.06], [0.74, 0.22], [0.86, 0.1], [1, 0.08]
];
function samplePoints(points, progress) {
  const p = wrap01(progress);
  let i = 0;
  while (i < points.length - 2 && p > points[i + 1][0]) i++;
  const [x0, y0] = points[i], [x1, y1] = points[i + 1];
  const t = clamp((p - x0) / (x1 - x0), 0, 1);
  return y0 + (y1 - y0) * (t * t * (3 - 2 * t));
}
// Corner list -> curvature: each corner is a smooth cosine bump (peak `k`, half-width `w` in lap progress), periodic over the lap.
function bumpCurve(corners, progress) {
  const p = wrap01(progress);
  let sum = 0;
  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    const d = ((p - c.at + .5) % 1 + 1) % 1 - .5;
    const a = d < 0 ? -d : d;
    if (a < c.w) sum += c.k * .5 * (1 + Math.cos(Math.PI * d / c.w));
  }
  return clamp(sum, -1.1, 1.1);
}
const C = (at, k, w, name) => ({ at, k, w, name });

const DEFINITIONS = {
  fuji: {
    id: 'fuji', name: 'Fuji International Speedway', short: 'FUJI', country: 'Japan', location: 'Oyama, Shizuoka', direction: 'clockwise',
    lapDistance: 4563, official: { lengthKm: 4.563, lengthVerified: true, corners: 16, cornersVerified: false },
    blurb: 'Mount Fuji backdrop, a long main straight and a technical final sector.',
    layout: { type: 'sections', sections: FUJI_SECTIONS, elevation: FUJI_ELEVATION, elevationScale: 1 },
    track: { width: 15, grip: 1, roughness: .25, kerbHeight: .5, boundary: 'grass', runoffDrag: 1, trackLimit: .92, trackTempOffset: 5 },
    evolution: { rubberStart: .08, rubberRate: 1 },
    pit: { laneLength: 380, entryProgress: .975, exitProgress: .025 },
    sectors: [1 / 3, 2 / 3], grid: { spacing: 8 },
    ai: { cornerPace: 1, brakeCaution: 1, overtakeGap: 1, sideBySide: 1, smoothness: 1, elevationCare: .2, straightAttack: 1.15 },
    environment: { backdrop: 'fuji', ground: [[.27, .45, .29], [.31, .5, .32]], road: [[.19, .21, .23], [.22, .24, .26]], kerb: [[.88, .85, .78], [.78, .18, .2]],
      barrier: 'none', trees: 1, stands: 1, buildings: 0, sky: [.5, .72, .95] },
    map: [[12, 24], [78, 22], [90, 32], [86, 48], [68, 52], [76, 64], [58, 76], [36, 72], [28, 58], [42, 46], [26, 38], [12, 32]],
    recommended: { laps: 5, note: 'Balanced: heavy braking at the end of the straight, medium tyre wear.' },
    dataQuality: 'Length published; corner count, width, pit-lane length estimated; layout is an arcade reconstruction.'
  },
  monaco: {
    id: 'monaco', name: 'Circuit de Monaco', short: 'MONACO', country: 'Monaco', location: 'Monte Carlo', direction: 'clockwise',
    lapDistance: 3337, official: { lengthKm: 3.337, lengthVerified: true, corners: 19, cornersVerified: false },
    blurb: 'Tight street circuit: barriers either side, a slow hairpin and almost no room to pass.',
    layout: { type: 'corners', elevationScale: 1.2, elevation: [[0, 0], [.08, .05], [.2, .35], [.27, .4], [.34, .1], [.5, -.05], [.7, -.2], [.9, -.1], [1, 0]],
      corners: [C(.078, .85, .022, 'Sainte Devote'), C(.185, -.5, .026, 'Massenet'), C(.225, .55, .02, 'Casino'), C(.285, .62, .02, 'Mirabeau'),
        C(.335, 1, .028, 'Grand Hotel hairpin'), C(.375, .55, .018, 'Mirabeau Bas'), C(.41, .6, .02, 'Portier'), C(.545, -.75, .016, 'Nouvelle chicane'),
        C(.575, .75, .016, 'Nouvelle chicane'), C(.625, -.6, .022, 'Tabac'), C(.67, -.5, .016, 'Swimming Pool'), C(.7, .5, .016, 'Swimming Pool'),
        C(.73, -.55, .016, 'Swimming Pool'), C(.76, .5, .016, 'Swimming Pool'), C(.875, .95, .022, 'La Rascasse'), C(.925, .6, .018, 'Anthony Noghes')] },
    track: { width: 10.5, grip: .95, roughness: .6, kerbHeight: .4, boundary: 'wall', runoffDrag: 1, trackLimit: 1.02, trackTempOffset: 6 },
    evolution: { rubberStart: .02, rubberRate: 1.4, greenPenalty: .03 },
    pit: { laneLength: 250, entryProgress: .965, exitProgress: .03 },
    sectors: [.3, .62], grid: { spacing: 8 },
    ai: { cornerPace: .93, brakeCaution: 1.25, overtakeGap: .55, sideBySide: .35, smoothness: 1.1, elevationCare: .35, straightAttack: .7 },
    environment: { backdrop: 'harbour', ground: [[.4, .4, .38], [.43, .43, .41]], road: [[.17, .17, .18], [.19, .19, .2]], kerb: [[.9, .9, .88], [.8, .15, .15]],
      barrier: 'wall', trees: .15, stands: .5, buildings: 1, sky: [.56, .76, .93] },
    map: [[14, 40], [36, 36], [56, 30], [72, 32], [80, 44], [74, 56], [60, 60], [48, 66], [36, 72], [22, 70], [12, 60], [10, 50]],
    recommended: { laps: 5, note: 'Qualifying-style track: protect the car, pass only on strategy.' },
    dataQuality: 'Length published; corner count, width, pit-lane length estimated; layout is an arcade reconstruction.'
  },
  silverstone: {
    id: 'silverstone', name: 'Silverstone Circuit', short: 'SILVERSTONE', country: 'United Kingdom', location: 'Silverstone, Northamptonshire', direction: 'clockwise',
    lapDistance: 5891, official: { lengthKm: 5.891, lengthVerified: true, corners: 18, cornersVerified: false },
    blurb: 'Fast, flowing corners: Maggotts-Becketts-Chapel and the Hangar Straight.',
    layout: { type: 'corners', elevationScale: .5, elevation: [[0, 0], [.2, .1], [.4, -.05], [.6, .08], [.8, -.08], [1, 0]],
      corners: [C(.06, .55, .011, 'Abbey'), C(.095, -.35, .012, 'Farm'), C(.135, .8, .009, 'Village'), C(.155, -.8, .009, 'The Loop'), C(.185, -.45, .012, 'Aintree'),
        C(.31, -.75, .011, 'Brooklands'), C(.345, .9, .014, 'Luffield'), C(.385, .5, .014, 'Woodcote'), C(.485, .6, .012, 'Copse'), C(.535, -.55, .009, 'Maggotts'),
        C(.55, .65, .008, 'Becketts'), C(.565, -.6, .008, 'Becketts'), C(.585, .35, .009, 'Chapel'), C(.745, .7, .013, 'Stowe'), C(.79, -.6, .011, 'Vale'), C(.84, .75, .013, 'Club')] },
    track: { width: 15.5, grip: 1.02, roughness: .2, kerbHeight: .55, boundary: 'grass', runoffDrag: 1.1, trackLimit: .92, trackTempOffset: 3 },
    evolution: { rubberStart: .08, rubberRate: 1, greenPenalty: .02 },
    pit: { laneLength: 400, entryProgress: .975, exitProgress: .02 },
    sectors: [.32, .66], grid: { spacing: 8 },
    ai: { cornerPace: 1.06, brakeCaution: .9, overtakeGap: 1.1, sideBySide: 1.1, smoothness: 1.15, elevationCare: .1, straightAttack: 1.05 },
    environment: { backdrop: 'hills', ground: [[.3, .5, .3], [.34, .55, .33]], road: [[.2, .21, .22], [.23, .24, .25]], kerb: [[.9, .9, .9], [.2, .35, .75]],
      barrier: 'tyre', trees: .7, stands: 1.4, buildings: .3, sky: [.6, .72, .84] },
    map: [[14, 44], [26, 34], [36, 24], [48, 22], [58, 30], [70, 26], [82, 36], [78, 50], [66, 60], [54, 62], [46, 56], [34, 62], [16, 60]],
    recommended: { laps: 5, note: 'High-speed: downforce and tyre wear in the fast corners matter.' },
    dataQuality: 'Length published; corner count, width, pit-lane length estimated; layout is an arcade reconstruction.'
  },
  spa: {
    id: 'spa', name: 'Circuit de Spa-Francorchamps', short: 'SPA', country: 'Belgium', location: 'Stavelot, Wallonia', direction: 'clockwise',
    lapDistance: 7004, official: { lengthKm: 7.004, lengthVerified: true, corners: 19, cornersVerified: false },
    blurb: 'Forest circuit with huge elevation: Eau Rouge, the Kemmel Straight and Pouhon.',
    layout: { type: 'corners', elevationScale: 2.2, elevation: [[0, 0], [.04, -.1], [.09, -.45], [.12, .1], [.2, .5], [.33, .55], [.5, .3], [.63, -.1], [.78, .1], [.9, .1], [1, 0]],
      corners: [C(.02, 1, .008, 'La Source'), C(.1, -.55, .005, 'Eau Rouge'), C(.113, .6, .006, 'Raidillon'), C(.335, .65, .007, 'Les Combes'), C(.35, -.55, .007, 'Les Combes'),
        C(.43, .35, .01, 'Malmedy'), C(.49, .85, .014, 'Rivage'), C(.63, -.8, .02, 'Pouhon'), C(.7, .6, .007, 'Fagnes'), C(.715, -.6, .007, 'Fagnes'),
        C(.785, .55, .012, 'Stavelot'), C(.885, -.4, .02, 'Blanchimont'), C(.955, -.85, .006, 'Bus Stop'), C(.968, .85, .006, 'Bus Stop')] },
    track: { width: 15, grip: 1, roughness: .3, kerbHeight: .7, boundary: 'gravel', runoffDrag: 1.7, trackLimit: .9, trackTempOffset: 1 },
    evolution: { rubberStart: .08, rubberRate: .9, greenPenalty: .02 },
    pit: { laneLength: 420, entryProgress: .975, exitProgress: .015 },
    sectors: [.3, .66], grid: { spacing: 8 },
    ai: { cornerPace: 1.02, brakeCaution: 1, overtakeGap: 1.3, sideBySide: 1, smoothness: 1.05, elevationCare: .9, straightAttack: 1.3 },
    environment: { backdrop: 'forest', ground: [[.2, .38, .22], [.23, .42, .24]], road: [[.19, .2, .21], [.22, .23, .24]], kerb: [[.9, .88, .8], [.75, .15, .18]],
      barrier: 'armco', trees: 1.8, stands: .5, buildings: .1, sky: [.52, .64, .78] },
    map: [[18, 70], [30, 56], [38, 40], [52, 24], [66, 18], [78, 26], [84, 42], [78, 56], [62, 64], [46, 72], [34, 80], [22, 78]],
    recommended: { laps: 5, note: 'Long lap: elevation changes and high speed, pit window opens early.' },
    dataQuality: 'Length published; corner count, width, pit-lane length, elevation estimated; layout is an arcade reconstruction.'
  },
  suzuka: {
    id: 'suzuka', name: 'Suzuka International Racing Course', short: 'SUZUKA', country: 'Japan', location: 'Suzuka, Mie', direction: 'clockwise',
    lapDistance: 5807, official: { lengthKm: 5.807, lengthVerified: true, corners: 18, cornersVerified: false }, figureEight: true,
    blurb: 'Figure-eight layout: the S-curves, Degner, the hairpin and the fearsome 130R.',
    layout: { type: 'corners', elevationScale: 1.2, elevation: [[0, 0], [.2, .15], [.3, -.1], [.45, .1], [.6, .25], [.8, .2], [.93, .05], [1, 0]],
      corners: [C(.035, .8, .012, 'Turn 1'), C(.06, -.6, .01, 'Turn 2'), C(.1, .55, .006, 'S Curves'), C(.118, -.6, .006, 'S Curves'), C(.136, .55, .006, 'S Curves'),
        C(.154, -.6, .006, 'S Curves'), C(.205, -.4, .012, 'Dunlop'), C(.27, .8, .009, 'Degner 1'), C(.292, 1, .009, 'Degner 2'), C(.43, -.8, .012, 'Hairpin'),
        C(.6, -.6, .008, 'Spoon'), C(.625, -.65, .008, 'Spoon'), C(.83, -.45, .012, '130R'), C(.925, -.7, .006, 'Casio Triangle'), C(.945, .85, .006, 'Casio Triangle')] },
    track: { width: 12.5, grip: 1.01, roughness: .3, kerbHeight: .65, boundary: 'gravel', runoffDrag: 1.5, trackLimit: .9, trackTempOffset: 5 },
    evolution: { rubberStart: .08, rubberRate: 1.1, greenPenalty: .02 },
    pit: { laneLength: 330, entryProgress: .98, exitProgress: .02 },
    sectors: [.28, .62], grid: { spacing: 8 },
    ai: { cornerPace: 1.03, brakeCaution: 1.05, overtakeGap: .9, sideBySide: .85, smoothness: 1.3, elevationCare: .5, straightAttack: .95 },
    environment: { backdrop: 'ferris', ground: [[.28, .46, .28], [.32, .5, .31]], road: [[.18, .19, .21], [.21, .22, .24]], kerb: [[.92, .92, .9], [.82, .14, .16]],
      barrier: 'armco', trees: 1.1, stands: .9, buildings: .35, sky: [.55, .74, .92] },
    map: [[22, 28], [44, 22], [60, 30], [66, 46], [52, 56], [40, 60], [34, 72], [48, 80], [66, 74], [78, 60], [70, 44], [56, 38], [40, 46], [26, 52], [16, 40]],
    recommended: { laps: 5, note: 'Technical and rhythmic: smooth direction changes beat raw speed.' },
    dataQuality: 'Length published; corner count, width, pit-lane length, elevation estimated; layout is an arcade reconstruction; the figure-eight crossing is shown on the map only.'
  }
};
export const CIRCUIT_IDS = Object.freeze(Object.keys(DEFINITIONS));

// Shoelace area on screen coordinates (y down): positive = clockwise.
export function signedArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) { const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length]; a += x0 * y1 - x1 * y0; }
  return a / 2;
}
function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return (o(a, b, c) > 0) !== (o(a, b, d) > 0) && (o(c, d, a) > 0) !== (o(c, d, b) > 0);
}
export function selfIntersections(points) {
  let n = 0;
  for (let i = 0; i < points.length; i++) for (let j = i + 2; j < points.length; j++) {
    if (i === 0 && j === points.length - 1) continue;
    if (segmentsCross(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length])) n++;
  }
  return n;
}

function build(def) {
  const L = def.lapDistance;
  const layout = def.layout;
  const curveAt = layout.type === 'sections' ? p => samplePoints(layout.sections, p) : p => bumpCurve(layout.corners, p);
  const elevationAt = p => samplePoints(layout.elevation, p);
  const dp = 8 / L;
  // Gradient (rise over run, dimensionless) at a lap position; positive = uphill.
  const slopeAt = p => (elevationAt(p + dp) - elevationAt(p - dp)) / (2 * dp * L) * HILL_HEIGHT_M * layout.elevationScale;
  // Static analysis done once: corners, straights and braking zones come from the same curvature the car drives.
  const N = Math.round(L / 5);
  const table = new Float32Array(N);
  for (let i = 0; i < N; i++) table[i] = curveAt(i / N);
  const corners = [];
  if (layout.type === 'corners') layout.corners.forEach((c, i) => corners.push({ n: i + 1, name: c.name, at: c.at, curve: c.k, side: c.k > 0 ? 'R' : 'L', halfWidth: c.w }));
  else {
    for (let i = 0; i < N; i++) {
      const v = table[i], a = Math.abs(v);
      if (a >= .15 && a >= Math.abs(table[(i + N - 1) % N]) && a > Math.abs(table[(i + 1) % N]) && Math.sign(v) === Math.sign(table[(i + N - 1) % N] || v)) corners.push({ n: corners.length + 1, name: 'Turn ' + (corners.length + 1), at: i / N, curve: v, side: v > 0 ? 'R' : 'L', halfWidth: .02 });
    }
  }
  const straights = [];
  let start = -1;
  for (let i = 0; i <= N; i++) {
    const low = i < N && Math.abs(table[i]) < .16;
    if (low && start < 0) start = i;
    if (!low && start >= 0) { if ((i - start) * 5 >= 280) straights.push({ from: start / N, to: i / N, length: (i - start) * 5 }); start = -1; }
  }
  const brakingZones = corners.filter(c => Math.abs(c.curve) >= .45).map(c => {
    const entry = wrap01(c.at - c.halfWidth), len = clamp(70 + Math.abs(c.curve) * 180, 70, 250) / L;
    return { from: wrap01(entry - len), to: entry, corner: c.n, severity: Math.abs(c.curve) };
  });
  const widthScale = REFERENCE_WIDTH / def.track.width;      // >1 on a narrow track: the same steering covers more of the road
  const pitScale = def.pit.laneLength / 380;
  const gradients = new Float32Array(N);
  for (let i = 0; i < N; i++) gradients[i] = slopeAt(i / N);
  const runtime = {
    id: def.id, name: def.name, short: def.short, country: def.country, location: def.location, direction: def.direction, blurb: def.blurb,
    lapDistance: L, official: def.official, figureEight: !!def.figureEight, dataQuality: def.dataQuality, recommended: def.recommended,
    track: { ...def.track, widthScale, halfWidthM: def.track.width / 2 },
    evolution: def.evolution, ai: def.ai, environment: def.environment, map: def.map, grid: def.grid,
    elevationScale: layout.elevationScale,
    sectors: [def.sectors[0], def.sectors[1]],
    pit: { ...def.pit, limit: 80, entryTime: 1.6 * pitScale, exitTime: 1.25 * pitScale, transitSeconds: def.pit.laneLength / (80 / 3.6) },
    corners, straights, brakingZones,
    curveAt, elevationAt, slopeAt,
    gradientAt: p => gradients[Math.floor(wrap01(p) * N) % N],
    trackInfo: p => { const q = wrap01(p); return { curve: curveAt(q), elevation: elevationAt(q), progress: q }; },
    sectorAt: p => { const q = wrap01(p); return q < def.sectors[0] ? 1 : q < def.sectors[1] ? 2 : 3; },
    inBrakingZone: p => { const q = wrap01(p); for (const z of brakingZones) { if (z.from <= z.to ? q >= z.from && q <= z.to : q >= z.from || q <= z.to) return z; } return null; },
    upcomingCurve: (p, ahead = .012) => { const a = Math.abs(curveAt(p)), b = Math.abs(curveAt(p + ahead)), c = Math.abs(curveAt(p + ahead * 2)); return Math.max(a, b, c); },
    mapPointAt: p => {
      const pts = def.map, n = pts.length;
      const f = wrap01(p) * n, i = Math.floor(f) % n, t = f - Math.floor(f), a = pts[i], b = pts[(i + 1) % n];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  };
  return Object.freeze(runtime);
}

const cache = new Map();
export function getCircuit(id = DEFAULT_CIRCUIT) {
  const key = DEFINITIONS[id] ? id : DEFAULT_CIRCUIT;
  if (!cache.has(key)) cache.set(key, build(DEFINITIONS[key]));
  return cache.get(key);
}
export const isCircuitId = id => Object.prototype.hasOwnProperty.call(DEFINITIONS, id);
export function listCircuits() { return CIRCUIT_IDS.map(id => getCircuit(id)); }

// Structural validation used by the tests and by the validator script. Returns a list of problems (empty = valid).
export function validateCircuit(c) {
  const problems = [];
  const bad = (cond, msg) => { if (cond) problems.push(`${c.id}: ${msg}`); };
  bad(!(c.lapDistance > 2000 && c.lapDistance < 9000), 'lap distance out of range');
  bad(Math.abs(c.official.lengthKm * 1000 - c.lapDistance) > 1, 'lap distance does not match the published length');
  bad(c.direction !== 'clockwise' && c.direction !== 'anticlockwise', 'invalid direction');
  let prev = c.curveAt(0), maxJump = 0, pos = 0, neg = 0;
  for (let i = 1; i <= 2000; i++) {
    const v = c.curveAt(i / 2000), e = c.elevationAt(i / 2000);
    bad(!Number.isFinite(v) || !Number.isFinite(e), 'non-finite curvature/elevation at ' + i);
    maxJump = Math.max(maxJump, Math.abs(v - prev)); prev = v;
    if (v > 0) pos += v; else neg -= v;
  }
  bad(maxJump > .12, 'curvature is not continuous (jump ' + maxJump.toFixed(3) + ')');
  bad(Math.abs(c.curveAt(0) - c.curveAt(1)) > 1e-9, 'curvature does not close at the start/finish line');
  bad(Math.abs(c.elevationAt(0) - c.elevationAt(1)) > 1e-9, 'elevation does not close at the start/finish line');
  const turning = (pos - neg) / (pos + neg);
  if (c.figureEight) bad(Math.abs(turning) > .25, 'figure-eight net turning should be near zero (' + turning.toFixed(2) + ')');
  else bad((c.direction === 'clockwise') !== (turning > 0), 'driving direction contradicts the curvature');
  bad(c.corners.length < 8, 'too few corners (' + c.corners.length + ')');
  bad(c.straights.length < 1, 'no straight');
  bad(!(c.track.width >= 8 && c.track.width <= 20), 'implausible width');
  bad(!(c.track.grip > .85 && c.track.grip < 1.15), 'grip base out of range');
  bad(!(c.sectors[0] > .1 && c.sectors[0] < c.sectors[1] && c.sectors[1] < .9), 'sector boundaries are not ordered');
  bad(!(c.pit.entryProgress > .9 && c.pit.exitProgress < .1), 'pit entry/exit must straddle the start/finish line');
  const span = ((c.pit.exitProgress - c.pit.entryProgress + 1) % 1) * c.lapDistance;
  bad(span < c.pit.laneLength * .5, 'pit entry/exit are not connected by a lane of the stated length');
  bad(c.map.length < 8 || c.map.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1])), 'invalid map');
  const area = signedArea(c.map);
  if (c.figureEight) bad(selfIntersections(c.map) < 1, 'figure-eight map must cross itself');
  else { bad(selfIntersections(c.map) > 0, 'map crosses itself'); bad((area > 0) !== (c.direction === 'clockwise'), 'map winding contradicts the driving direction'); }
  return problems;
}
