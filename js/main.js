import { createGame } from './game.js';
import { bindControls } from './controls.js';
import { createEngineAudio } from './audio.js';
import { createChampionship } from './championship.js';
import { createGarage, CARS } from './garage.js';
import { createDataManager } from './data-manager.js';
import { createRaceEngineer } from './race-engineer.js';
import { createRaceWeekend } from './race-weekend.js';
import { createCareer } from './career.js';
import { createTeamManagement } from './team-management.js';
import { createTeamUi } from './team-ui.js';
import { TOTAL_LAPS, normalizeRaceLaps, getCircuit, listCircuits, isCircuitId, DEFAULT_CIRCUIT } from './track.js';
import { PLATFORMS, detectPlatform, loadSettings, saveSetting, controlHint } from './platform.js';
import { formatGap } from './timing.js';

const canvas = document.querySelector('#race-canvas');
const leaderboard = document.querySelector('#leaderboard-list');
const startScreen = document.querySelector('#start-screen');
const startButton = document.querySelector('#start-button');
const championshipButton = document.querySelector('#championship-button');
const careerButton = document.querySelector('#career-button');
const championshipSummary = document.querySelector('#championship-summary');
const audioButton = document.querySelector('#audio-button');
const gridPositionSelect = document.querySelector('#grid-position');
const quickRaceLapsSelect = document.querySelector('#quick-race-laps');
const raceDistanceMeta = document.querySelector('#race-distance-meta');
// Circuit selector (M31). The selected circuit id is remembered per device; storage may be unavailable.
const circuitSelect = document.querySelector('#circuit-select');
let selectedCircuitId = DEFAULT_CIRCUIT;
try { const saved = localStorage.getItem('f1race.circuit'); if (isCircuitId(saved)) selectedCircuitId = saved; } catch { /* storage unavailable */ }
for (const c of listCircuits()) circuitSelect.add(new Option(`${c.name.toUpperCase()} · ${c.country.toUpperCase()}`, c.id));
function circuitLengthLabel(c) { return `${(c.lapDistance / 1000).toFixed(3)} KM${c.official.lengthVerified ? '' : ' (EST.)'}`; }
function updateQuickRaceDistance() {
  const c = getCircuit(selectedCircuitId);
  const laps = normalizeRaceLaps(quickRaceLapsSelect.value, 10);
  raceDistanceMeta.innerHTML = `${(c.lapDistance * laps / 1000).toFixed(2)} KM <small>RACE DISTANCE</small>`;
}
function applyCircuitUi() {
  const c = getCircuit(selectedCircuitId);
  circuitSelect.value = c.id;
  document.title = `The F1 Race — ${c.name}`;
  document.querySelector('#race-canvas')?.setAttribute('aria-label', `Full-screen ${c.name} racing game`);
  const trackName = document.querySelector('.track-name');
  if (trackName) trackName.innerHTML = `<i></i> ${c.short.toUpperCase()} <span>·</span> ${c.country.toUpperCase()}`;
  document.querySelector('#circuit-eyebrow').textContent = `${c.country.toUpperCase()} · ${c.location.toUpperCase()}`;
  document.querySelector('#corners-meta').innerHTML = `${c.official.corners}${c.official.cornersVerified ? '' : '*'} <small>CORNERS</small>`;
  document.querySelector('#circuit-name').textContent = c.name.toUpperCase();
  document.querySelector('#circuit-facts').textContent = `${circuitLengthLabel(c)} · ${c.direction.toUpperCase()} · ${c.straights.length} STRAIGHTS · ${c.track.boundary.toUpperCase()}`;
  document.querySelector('#circuit-note').textContent = `${c.blurb} ${c.recommended.note}`;
  document.querySelector('#circuit-map-line').setAttribute('points', c.map.map(([x, y]) => `${x},${y}`).join(' ') + ` ${c.map[0][0]},${c.map[0][1]}`);
  const sp = c.mapPointAt(0), dot = document.querySelector('#circuit-map-start');
  dot.setAttribute('cx', sp[0]); dot.setAttribute('cy', sp[1]);
  const msg = document.querySelector('#race-message');
  if (msg && startScreen && !startScreen.classList.contains('hidden')) msg.innerHTML = `${c.name.toUpperCase()} <span>—</span> ${normalizeRaceLaps(quickRaceLapsSelect.value, 10)} LAP GRAND PRIX`;
  updateQuickRaceDistance();
  if (typeof game !== 'undefined' && !game.isRunning?.()) game.setCircuit?.(c.id);   // menu backdrop previews the chosen circuit
}
circuitSelect.addEventListener('change', () => {
  selectedCircuitId = isCircuitId(circuitSelect.value) ? circuitSelect.value : DEFAULT_CIRCUIT;
  try { localStorage.setItem('f1race.circuit', selectedCircuitId); } catch { /* ignore */ }
  applyCircuitUi();
});
quickRaceLapsSelect.addEventListener('change', applyCircuitUi);
const FORECAST_LABELS = { dry:'DRY', cloudy:'CLOUDY', lightRain:'LIGHT RAIN', heavyRain:'HEAVY RAIN' };
const audio = createEngineAudio();
const championship = createChampionship();
const garage = createGarage();
const dataManager = createDataManager();
const raceEngineer = createRaceEngineer();
const weekend = createRaceWeekend();
const career = createCareer();
let careerModeActive = false;
let teamRaceRound = null;        // Team Career (M32): the round being raced, or null in every other mode
let teamResultPending = false;
let activeWeekendSession = null;
let finishedSessionType = null;
let raceRewardRecorded = false;
let lastLeaderboardRefresh = 0;
let championshipActive = false;
let roundRecorded = false;

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
function showEngineerAlert(alert) {
  if(!alert)return;
  document.querySelector('#engineer-panel').hidden=false;
  document.querySelector('#engineer-level').textContent=alert.level.toUpperCase();
  document.querySelector('#engineer-title').textContent=alert.title;
  document.querySelector('#engineer-message').textContent=alert.message;
  document.querySelector('#engineer-action').textContent=alert.action;
  document.querySelector('#engineer-panel').dataset.level=alert.level;
  retrigger('#engineer-panel', 'alert-in');
  if(alert.isAlert&&(alert.level==='warning'||alert.level==='critical'))audio.playRadio(alert.message);
}


function renderChampionshipSummary() {
  const season = championship.getState();
  if (!season.hasSeason) {
    championshipSummary.textContent = '5 ROUNDS · POINTS SERIES · YOUR RESULTS SAVE ON THIS DEVICE';
    return;
  }
  const player = season.standings.find(driver => driver.id === 'player');
  const leader = season.standings[0];
  const status = season.completed ? 'SEASON COMPLETE' : `ROUND ${season.round + 1}/${championship.rounds}`;
  championshipSummary.textContent = `${status} · YOU: ${player?.points ?? 0} PTS · LEADER: ${leader.name} ${leader.points} PTS`;
  championshipButton.textContent = season.completed ? 'START NEW SEASON 🏆' :
    season.round > 0 ? 'NEXT CHAMPIONSHIP ROUND ↗' : 'START CHAMPIONSHIP 🏆';
}


function renderCareer() {
  const state=career.getState();
  document.querySelector('#career-team').textContent=state.active?state.team:'NO TEAM SIGNED';
  document.querySelector('#career-round').textContent=state.completed?'SEASON COMPLETE':state.active? `ROUND ${state.round+1}/${career.rounds}`:'10-ROUND CHAMPIONSHIP';
  document.querySelector('#career-starts').textContent=state.stats.starts;
  document.querySelector('#career-wins').textContent=state.stats.wins;
  document.querySelector('#career-podiums').textContent=state.stats.podiums;
  document.querySelector('#career-points').textContent=state.stats.points;
  const objectives=document.querySelector('#career-objectives');
  objectives.innerHTML=state.objectives.length?state.objectives.map(o=>`<p class="${o.done?'done':''}"><b>${o.done?'✓':'○'}</b> ${escapeHtml(o.title)}</p>`).join(''):'<p>Complete a Grand Prix to receive your team objectives.</p>';
  document.querySelector('#career-standings').innerHTML=state.standings.map((d,i)=>`<li class="${d.id==='player'?'player':''}"><span>${i+1}. ${escapeHtml(d.name)}</span><b>${d.points} PTS</b></li>`).join('');
  const bestLap=state.stats.bestLapMs?((state.stats.bestLapMs/1000).toFixed(3)+'s'):'—';
  document.querySelector('#career-record-summary').textContent=state.stats.starts
    ? `BEST FINISH P${state.stats.bestFinish} · PERSONAL BEST LAP ${bestLap} · ${state.round} / ${career.rounds} ROUNDS`
    :'No Grand Prix completed yet.';
  document.querySelector('#career-history').innerHTML=state.results.length?state.results.slice().reverse().map(r=>`<li><span>ROUND ${r.round} · P${r.position}</span><b>${r.bestLapMs?((r.bestLapMs/1000).toFixed(3)+'s'):'NO LAP'}</b><em>${r.rewardCredits?'+CR '+r.rewardCredits.toLocaleString():''}</em></li>`).join(''):'<li>No rounds completed yet.</li>';
  document.querySelector('#career-achievement-list').innerHTML=career.achievements.map(a=>{
    const unlocked=state.achievements.includes(a.id);
    return `<span class="career-achievement ${unlocked?'unlocked':'locked'}" title="${escapeHtml(a.detail)}">${unlocked?'🏆':'◇'} ${escapeHtml(a.title)}</span>`;
  }).join('')||'<p>Achievements will appear here as you progress.</p>';
  document.querySelector('#career-feedback').textContent=state.completed
    ? (state.standings[0].id==='player'?'CAREER CHAMPION — TITLE SECURED':'SEASON COMPLETE — REVIEW YOUR RECORDS')
    : state.active?'Team contract active · Complete the race weekend to progress.':'Sign a team contract and start your first race weekend.';
  document.querySelector('#career-enter').textContent=state.active&&!state.completed?'ENTER CAREER WEEKEND':'START DRIVER CAREER';
}
function openCareer() {
  if(game.getState()==='running') game.togglePause();
  controls?.releaseAll();
  renderCareer();
  document.querySelector('#career-screen').hidden=false;
}
function closeCareer(){document.querySelector('#career-screen').hidden=true;}

function renderWeekendPanel() {
  const state = weekend.getState();
  document.querySelector('#weekend-status').textContent =
    state.weekendComplete ? `ROUND ${state.round} · WEEKEND COMPLETE` :
    `ROUND ${state.round} · ${state.completed.length}/3 SESSIONS COMPLETE`;
  document.querySelector('#weekend-session-buttons').innerHTML = state.sessions.map(session => {
    const detail = session.id === 'practice' ? '3 LAPS' : session.id === 'qualifying' ? '1 LAP' : '5 LAPS';
    const action = session.status === 'complete' ? '✓ COMPLETE' : session.status === 'locked' ? 'LOCKED' : 'START';
    return `<button type="button" data-weekend-session="${session.id}" class="weekend-session ${session.status}" ${session.status !== 'available' ? 'disabled' : ''}>
      <span><b>${session.label}</b><small>${detail}</small></span><em>${action}</em>
    </button>`;
  }).join('');
  document.querySelector('#weekend-new').hidden = !state.weekendComplete;
}


function openDataManager() {
  if(game.getState()==='running') game.togglePause();
  controls?.releaseAll();
  const summary=dataManager.getSummary();
  document.querySelector('#data-autosave').textContent=summary.available?'AUTO-SAVE ACTIVE':'DEVICE STORAGE UNAVAILABLE';
  document.querySelector('#data-summary').textContent=summary.available
    ? `${summary.keys.length} SAVE RECORDS · ${(summary.bytes/1024).toFixed(1)} KB STORED ON THIS DEVICE`
    : 'Your browser is blocking local storage. Backups and progress saving may not work.';
  document.querySelector('#data-feedback').textContent='Backups include garage progress, championship and race-weekend results, and control preferences.';
  document.querySelector('#data-screen').hidden=false;
}
function closeDataManager() { document.querySelector('#data-screen').hidden=true; }

function renderGarage() {
  const state = garage.getState();
  document.querySelector('#garage-credits').textContent = 'CR ' + state.credits.toLocaleString();
  document.querySelector('#garage-cars').innerHTML = CARS.map(car => {
    const owned = state.ownedCars.includes(car.id);
    const selected = state.selectedCar === car.id;
    return `<button type="button" class="garage-car ${selected?'selected':''}" data-car="${car.id}" style="--car-color:${car.id==='falcon'?state.livery:car.color}">
      <span class="car-swatch"></span><span><b>${car.name}</b><small>${car.className}</small><p>${car.description}</p><em>${owned?(selected?'SELECTED':'OWNED'):'CR '+car.price.toLocaleString()}</em></span></button>`;
  }).join('');
  const labels={power:'ENGINE',grip:'AERO / GRIP',braking:'BRAKES',durability:'CHASSIS'};
  document.querySelector('#garage-upgrades').innerHTML=Object.entries(state.upgrades).map(([key,level])=>{
    const price=350+level*300;
    return `<div class="garage-upgrade"><b>${labels[key]} · LV ${level}/5</b><small>LEVEL ${level} → ${Math.min(5,level+1)}</small><button type="button" data-upgrade="${key}" ${level>=5?'disabled':''}>${level>=5?'MAX LEVEL':'UPGRADE · CR '+price.toLocaleString()}</button></div>`;
  }).join('');
  document.querySelectorAll('[data-setup]').forEach(input=>{input.value=state.setup[input.dataset.setup];});
  document.querySelector('#garage-livery').value=state.livery;
  document.querySelector('#garage-feedback').textContent='Selected: '+garage.getCar().name+' · Upgrades and setup save on this device.';
}
function openGarage() {
  if(game.getState()==='running') game.togglePause();
  controls?.releaseAll();
  renderGarage();
  document.querySelector('#garage-screen').hidden=false;
}
function closeGarage() { document.querySelector('#garage-screen').hidden=true; }

// ---- Platform / control scheme ----
const platformScreen = document.querySelector('#platform-screen');
const platformClose = document.querySelector('#platform-close');
const tiltToggle = document.querySelector('#tilt-toggle');
const tiltInvertToggle = document.querySelector('#tilt-invert');
const tiltStatus = document.querySelector('#tilt-status');
const settings = loadSettings();
const detectedPlatform = detectPlatform();
let platform = settings.platform ?? detectedPlatform;
let hasChosenPlatform = settings.platform !== null;
let tiltEnabled = settings.tilt;
let tiltInvert = settings.tiltInvert;
let tiltReady = false;
let controls;

function applyPlatform() {
  const tiltOn = platform === 'android' && tiltEnabled;
  document.documentElement.dataset.platform = platform;
  document.body.classList.toggle('tilt-on', tiltOn && tiltReady);
  document.querySelector('#controls-help').textContent = controlHint(platform, tiltOn && tiltReady);
  document.querySelector('#platform-current').textContent = PLATFORMS[platform].label + (tiltOn ? ' + TILT' : '');
  for (const id of Object.keys(PLATFORMS)) {
    const card = document.querySelector(`#card-${id}`);
    card.classList.toggle('is-current', id === platform);
    card.classList.toggle('is-detected', id === detectedPlatform);
  }
  tiltToggle.checked = tiltEnabled;
  tiltInvertToggle.checked = tiltInvert;
  controls?.syncTilt();
}

function openPlatformPicker() {
  if (game.getState() === 'running') game.togglePause();
  controls?.releaseAll();
  tiltStatus.textContent = '';
  applyPlatform();
  platformClose.hidden = !hasChosenPlatform;
  platformScreen.hidden = false;
  document.querySelector(`#platform-${platform}`).focus();
}

function closePlatformPicker() {
  platformScreen.hidden = true;
}

function choosePlatform(id) {
  platform = id;
  hasChosenPlatform = true;
  saveSetting('platform', id);
  applyPlatform();
  closePlatformPicker();
}

// ---- Cheap, cached HUD writers ----
const hudElements = new Map(), hudValues = new Map();
let lastHudWrite = 0;
function hudElement(selector) {
  let element = hudElements.get(selector);
  if (!element) { element = document.querySelector(selector); hudElements.set(selector, element); }
  return element;
}
function hudWrite(kind, selector, value, apply) {
  const key = kind + selector, text = String(value);
  if (hudValues.get(key) === text) return;
  hudValues.set(key, text);
  const element = hudElement(selector);
  if (element) apply(element, value);
}
const setText = (selector, value) => hudWrite('t', selector, value, (el, v) => { el.textContent = v; });
const setHtml = (selector, value) => hudWrite('h', selector, value, (el, v) => { el.innerHTML = v; });
const setWidth = (selector, value) => hudWrite('w', selector, typeof value === 'number' ? Math.round(value * 10) / 10 + '%' : value, (el, v) => { el.style.width = v; });
const setAttr = (selector, name, value) => hudWrite('a' + name, selector, value, (el, v) => { el.setAttribute(name, v); });
const setHiddenEl = (selector, value) => hudWrite('x', selector, !!value, (el, v) => { el.hidden = v; });
const setDisabled = (selector, value) => hudWrite('d', selector, !!value, (el, v) => { el.disabled = v; });

// ---- Small UI animation helpers (transform/opacity keyframes defined in CSS) ----
function retrigger(selector, className) {
  const element = hudElement(selector);
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth; // restart the CSS animation
  element.classList.add(className);
}
const clampPercent = value => Math.max(0, Math.min(100, value));
let driveThruActive = false;
// Race control banner: flag state, speed cap, rule reminders and the penalty ledger.
function updateRaceControlHud(rc, penalties, retired, state, formation) {
  if (formation) {
    setHiddenEl('#flag-banner', false);
    setAttr('#flag-banner', 'data-tone', 'sc'); setAttr('#flag-overlay', 'data-tone', 'green');
    setText('#flag-title', 'FORMATION LAP'); setText('#flag-detail', 'MAX 150 KM/H · NO OVERTAKING · STOP ON YOUR GRID SLOT'); setText('#flag-penalty', '');
    return;
  }
  const seconds = penalties ? penalties.seconds : 0;
  const pending = penalties ? penalties.pendingDriveThrough : 0;
  const show = !!rc && state !== 'ready' && (rc.mode !== 'green' || seconds > 0 || pending > 0 || rc.flash > 0 || retired);
  setHiddenEl('#flag-banner', !show);
  if (!rc) { setAttr('#flag-overlay', 'data-tone', 'green'); return; }
  const tone = rc.mode === 'green' && !retired ? 'green' : rc.tone;
  setAttr('#flag-banner', 'data-tone', tone);
  setAttr('#flag-overlay', 'data-tone', rc.mode === 'green' ? 'green' : rc.tone);
  setText('#flag-title', retired ? 'RETIRED' : rc.label);
  let detail = '';
  if (retired) detail = retired;
  else if (rc.red) detail = 'RACE SUSPENDED · PIT LANE CLOSED';
  else if (rc.restart) detail = 'STANDING RESTART';
  else if (rc.neutralised) detail = (rc.cap ? 'MAX ' + rc.cap + ' KM/H' : '') + (rc.overtaking ? '' : ' · NO OVERTAKING');
  else detail = 'RACING';
  setText('#flag-detail', detail);
  setText('#flag-penalty', (seconds > 0 ? '+' + seconds + 'S' : '') + (pending ? ' DRIVE-THRU ×' + pending : ''));
}
function setFlag(selector, className, on) {
  const element = hudElement(selector);
  if (element && element.classList.contains(className) !== !!on) element.classList.toggle(className, !!on);
}
let lastAnimatedPosition = 0, lastAnimatedGear = '', lastAnimatedLap = '', flashPlayerRow = false;
function animateHud({ playerPosition, displayGear, lastLap, lastLapMs, bestLapMs, fuel, tireWear, damage, state, vehicle }) {
  if (state !== 'running') { lastAnimatedPosition = 0; return; }
  if (playerPosition && lastAnimatedPosition && playerPosition !== lastAnimatedPosition) {
    retrigger('#position-label', playerPosition < lastAnimatedPosition ? 'pos-up' : 'pos-down');
    flashPlayerRow = playerPosition < lastAnimatedPosition ? 'gain' : 'loss';
  }
  if (playerPosition) lastAnimatedPosition = playerPosition;
  if (String(displayGear) !== lastAnimatedGear) {
    if (lastAnimatedGear) retrigger('#gear-label', 'gear-pop');
    lastAnimatedGear = String(displayGear);
  }
  if (lastLap && lastLap !== lastAnimatedLap) {
    if (lastAnimatedLap) retrigger('#last-lap-label', lastLapMs != null && lastLapMs === bestLapMs ? 'lap-best' : 'lap-flash');
    lastAnimatedLap = lastLap;
  }
  setFlag('#fuel-value', 'is-warning', fuel < 15);
  setFlag('#tyre-value', 'is-warning', tireWear > 75);
  setFlag('#damage-value', 'is-warning', damage > 45);
  setFlag('#pit-button', 'is-suggested', (tireWear > 70 || fuel < 20 || damage > 50 || (vehicle && (vehicle.brakeWear > 75 || vehicle.engineWear > 70 || vehicle.engineTemp > 124 || vehicle.gearboxWear >= 80))));
}

const game = createGame(canvas, {
  onUpdate: ({ speed, rpm, gear, lap, totalLaps = TOTAL_LAPS, sessionType, time, state, position, standings, offRoad, lastLap, bestLap, lastLapMs, bestLapMs, sector, sectorTime, fuel, tireWear, compound, damage, pitStops, pitPhase, raceControl, penalties, retired, formation, vehicle, weather, track, throttle, skid, telemetry = {} }) => {
    const raceOrder = standings || [];
    const playerPosition = raceOrder.length ? raceOrder.findIndex(driver => driver.isPlayer || driver.id === 'player') + 1 : position;
    const displayGear = speed < 8 ? 'N' : gear;
    const live = telemetry || {};
    const engineerAlert = raceEngineer.update({
      state, position:playerPosition, standings, lap, totalLaps,
      fuel, tireWear, compound, damage, offRoad, weather, sector, sectorTime, pitPhase,
      lastLapMs, bestLapMs, fuelFlow:live.fuelFlow, telemetry:live, vehicle, speed, now:performance.now()
    });
    if (engineerAlert) showEngineerAlert(engineerAlert);

    // The HUD is DOM-heavy: refresh it ~15 times a second while racing (every frame otherwise)
    // and skip writes whose value did not change, so phones spend their time rendering.
    const hudNow = performance.now();
    if (state !== 'running' || hudNow - lastHudWrite >= 66) {
      lastHudWrite = hudNow;
      setText('#speed-label', String(Math.round(speed)).padStart(3, '0'));
      setWidth('#speed-bar', `${Math.min(100, speed / 330 * 100)}%`);
      setText('#gear-label', displayGear || 'N');
      setText('#rpm-label', `${Math.round(rpm / 100) * 100} RPM`);
      setWidth('#rpm-bar', `${Math.min(100, rpm / 12000 * 100)}%`);
      setText('#last-lap-label', lastLap || '--:--.---');
      setText('#best-lap-label', bestLap || '--:--.---');
      setText('#sector-label', `${sector || 'S1'} ${sectorTime || '--:--.---'}`);
      setText('#time-label', time);
      setHtml('#lap-label', `${String(lap).padStart(2, '0')}<span> / ${String(totalLaps).padStart(2, '0')}</span>`);
      setHtml('#position-label', `P${playerPosition || position}<span> / ${raceOrder.length || 20}</span>`);
      setText('#status-label', pitPhase ? 'PIT LANE' : offRoad ? 'OFF TRACK' :
        state === 'running' ? 'ENGINE ACTIVE' :
        state === 'finished' ? 'SESSION COMPLETE' :
        state === 'paused' ? 'PAUSED' : 'ENGINE STANDBY');

      setText('#fuel-value', Math.round(fuel)+'%');
      setWidth('#fuel-bar', fuel+'%');
      setText('#tyre-value', compound+' · '+Math.round(tireWear)+'%');
      setWidth('#tyre-bar', tireWear+'%');
      setText('#damage-value', Math.round(damage)+'%');
      setText('#pit-stops-value', String(pitStops));
      const throttlePct=Math.max(0,Math.min(100,Number(live.throttle)||0));
      const brakePct=Math.max(0,Math.min(100,Number(live.brake)||0));
      setText('#throttle-value', Math.round(throttlePct)+'%');
      setWidth('#throttle-bar', throttlePct+'%');
      setText('#brake-value', Math.round(brakePct)+'%');
      setWidth('#brake-bar', brakePct+'%');
      setText('#steering-value', (Number(live.steering)||0)>0?'+ '+Math.round(live.steering)+'%':Math.round(Number(live.steering)||0)+'%');
      setText('#lateral-g-value', (Number(live.lateralG)||0).toFixed(2)+' G');
      setText('#longitudinal-g-value', (Number(live.longitudinalG)||0).toFixed(2)+' G');
      setText('#grip-value', Math.round(Number(live.grip)||0)+'%');
      setText('#surface-value', track?.condition||'DRY');
      setText('#track-temp-value', (track?.trackTemperature??weather?.temperature??29)+'°C');
      setText('#surface-grip-value', Math.round((track?.grip??1)*100)+'%');
      setText('#tyre-temp-value', Math.round(Number(live.tyreTemp)||0)+'°C');
      setText('#brake-temp-value', Math.round(Number(live.brakeTemp)||0)+'°C');
      if (vehicle) {
        setText('#engine-temp-value', Math.round(vehicle.engineTemp) + '°C');
        setText('#brake-wear-value', Math.round(vehicle.brakeWear) + '%');
        setText('#gearbox-wear-value', Math.round(vehicle.gearboxWear) + '%');
        setText('#weight-balance-value', Math.round(clampPercent(50 - vehicle.pitch * 8)) + '%');
        setAttr('#engine-temp-value', 'data-stage', vehicle.engineTemp >= 118 && vehicle.stages.engine === 'ok' ? 'warning' : vehicle.stages.engine);
        setAttr('#brake-wear-value', 'data-stage', vehicle.stages.brakes);
        setAttr('#gearbox-wear-value', 'data-stage', vehicle.stages.gearbox);
      }
      setText('#fuel-flow-value', (Number(live.fuelFlow)||0).toFixed(2)+'%/MIN');
      const driveThru = !!(penalties && penalties.pendingDriveThrough);
      setText('#pit-button', pitPhase ? (pitPhase==='service'?'IN BOX':(driveThru||pitPhase==='entry'&&driveThruActive?'DRIVE-THRU':'PIT '+pitPhase.toUpperCase())) : (driveThru ? 'DRIVE-THRU ↗' : 'BOX ↗'));
      setDisabled('#pit-button', state!=='running' || (!!raceControl && !raceControl.pitsOpen));
      setFlag('#pit-button', 'is-penalty', driveThru);
      updateRaceControlHud(raceControl, penalties, retired, state, formation);
      animateHud({ playerPosition: playerPosition || position, displayGear, lastLap, lastLapMs, bestLapMs, fuel, tireWear, damage, state, vehicle });
    }
    audio.update(rpm, throttle ?? 0, gear, state === 'running', { skid: skid ?? 0, rain: weather?.rain ?? 0 });
    if (state === 'finished') {
      if (!raceRewardRecorded && teamRaceRound === null && !['practice','qualifying'].includes(finishedSessionType)) { const reward=garage.awardCredits(position); raceRewardRecorded=true; document.querySelector('#garage-feedback').textContent='RACE REWARD · CR '+reward.toLocaleString(); renderGarage(); }
      if (championshipActive && !roundRecorded && !['practice','qualifying'].includes(finishedSessionType)) {
        const season = championship.recordResult(standings);
        roundRecorded = true;
        const player = season.standings.find(driver => driver.id === 'player');
        const playerPosition = standings.findIndex(driver => driver.isPlayer) + 1;
        document.querySelector('#race-message').textContent = season.completed
          ? `CHAMPIONSHIP COMPLETE — YOU FINISHED P${season.standings.findIndex(driver => driver.id === 'player') + 1} · ${player.points} PTS`
          : `ROUND ${season.round} COMPLETE — P${playerPosition} · ${player.points} CHAMPIONSHIP POINTS`;
        renderChampionshipSummary();
      }
      startScreen.classList.remove('hidden');
      applyCircuitUi();
      if (teamResultPending) { teamResultPending = false; teamRaceRound = null; teamUi.show('standings'); }
      startButton.textContent = 'QUICK RACE ↗';
      championshipButton.classList.remove('hidden');
    }
    if (raceOrder.length) {
      const now = performance.now();
      if (state !== 'running' || now - lastLeaderboardRefresh >= 300) {
        leaderboard.innerHTML = raceOrder.map((driver, index) => {
          const ahead = raceOrder[index - 1];
          const gapLabel = driver.retired ? 'OUT' : driver.pitTimer > 0 || (driver.isPlayer && pitPhase)
            ? 'PIT'
            : formatGap({
              position:index + 1,
              state,
              distance:driver.distance,
              aheadDistance:ahead?.distance,
              lapDistance:getCircuit(selectedCircuitId).lapDistance
            });
          return `<li class="${driver.isPlayer || driver.id === 'player' ? 'player-row' : ''}"><span class="rank">${String(index + 1).padStart(2, '0')}</span><i style="--driver-color:${driver.color}"></i><span>${escapeHtml(driver.name)}</span><b>${gapLabel}</b></li>`;
        }).join('');
        lastLeaderboardRefresh = now;
        if (flashPlayerRow) { const row = leaderboard.querySelector('.player-row'); if (row) row.classList.add(flashPlayerRow === 'gain' ? 'row-gain' : 'row-loss'); flashPlayerRow = false; }
        // On small screens the tower scrolls: keep the player's row centred.
        const playerRow = leaderboard.querySelector('.player-row');
        if (playerRow && leaderboard.scrollHeight > leaderboard.clientHeight) {
          const row = playerRow.getBoundingClientRect(), list = leaderboard.getBoundingClientRect();
          leaderboard.scrollTop += (row.top + row.height / 2) - (list.top + list.height / 2);
        }
      }
    }
  },
  onFinish: result => {
    if (teamRaceRound !== null) {
      const outcome = teamMgmt.recordRaceResult(teamRaceRound, result.standings);
      if (outcome.ok) {
        teamUi.setLastRace(outcome);
        const mine = outcome.rows.find(r => r.id === 'player');
        document.querySelector('#race-message').textContent = `TEAM ROUND ${outcome.round} COMPLETE · ${mine.status === 'FIN' ? 'P' + mine.position : mine.status} · ${outcome.completed ? 'SEASON COMPLETE' : 'STANDINGS UPDATED'}`;
        teamUi.say(outcome.events.map(e => e.text).join(' · '), true);
      } else { teamUi.say(outcome.error); }
      teamResultPending = true;
      return;
    }
    const completedWeekendSession=activeWeekendSession;
    finishedSessionType = result.sessionType;
    if (activeWeekendSession) {
      const recorded = weekend.recordResult(activeWeekendSession, {
        order: result.standings,
        bestLapMs: result.bestLapMs,
        elapsedMs: result.elapsedMs
      });
      if (recorded.ok) {
        const playerPosition = recorded.result.playerPosition;
        const label = activeWeekendSession === 'practice' ? 'PRACTICE COMPLETE' :
          activeWeekendSession === 'qualifying' ? 'QUALIFYING COMPLETE' : 'GRAND PRIX COMPLETE';
        document.querySelector('#race-message').textContent =
          playerPosition ? `${label} — YOU P${playerPosition}` : label;
      } else {
        document.querySelector('#race-message').textContent = recorded.error;
      }
      activeWeekendSession = null;
      renderWeekendPanel();
    }
    if (careerModeActive && completedWeekendSession === 'race') {
      const outcome=career.recordRace(result.standings,result.bestLapMs);
      careerModeActive=false;
      if(outcome.ok) {
        if(outcome.rewardCredits) {
          garage.addCredits(outcome.rewardCredits);
          renderGarage();
        }
        const rewardText=outcome.rewardCredits? ` · ACHIEVEMENT BONUS CR ${outcome.rewardCredits.toLocaleString()}`:'';
        document.querySelector('#race-message').textContent=
          `CAREER ROUND ${outcome.state.round} COMPLETE · P${outcome.result.position} · ${outcome.state.stats.points} PTS${rewardText}`;
      }
      renderCareer();
    }
  },
  onSector: ({sector,time}) => { const alert=raceEngineer.recordSector({sector,time,now:performance.now()}); if(alert)showEngineerAlert(alert); },
  onMessage: message => {
    if (/PIT|YELLOW FLAG|GREEN FLAG|SAFETY CAR|TIME PENALTY|CONTACT|CHEQUERED/i.test(message)) audio.playRadio(message);
    document.querySelector('#race-message').textContent = platform === 'android'
      ? message.replace('PRESS ESC OR ▶', 'TAP ▶')
      : message;
    retrigger('#race-message', 'msg-in');
  },
  onStart: () => {
    raceEngineer.reset();
    document.querySelector('#engineer-panel').hidden=false;
    document.querySelector('#engineer-panel').dataset.level='info';
    document.querySelector('#engineer-level').textContent='LIVE';
    document.querySelector('#engineer-title').textContent='ENGINEER ONLINE';
    document.querySelector('#engineer-message').textContent='Monitoring fuel, tyres, pace and track conditions.';
    document.querySelector('#engineer-action').textContent='PUSH WHEN READY';
    raceRewardRecorded=false;
    audio.resume();
    controls?.calibrate();
    startScreen.classList.add('hidden');
    roundRecorded = false;
    startButton.textContent = 'QUICK RACE ↗';
  },
  onPitService: active => { document.querySelector('#pit-overlay').hidden=!active; if(active)controls?.releaseAll(); },
  onWeather: weather => {
    const root=document.querySelector('.race-game');
    root.dataset.weather=weather.rain>.65?'heavyRain':weather.rain>.12?'lightRain':weather.label==='OVERCAST'?'cloudy':'dry';
    const label=document.querySelector('.race-bottom>span:first-child');
    label.innerHTML='<i></i> '+(weather.safetyCar?'SAFETY CAR':weather.yellowFlag?'YELLOW FLAG':weather.label)+' · '+(weather.track?.condition||'TRACK')+' · NEXT '+(FORECAST_LABELS[weather.forecast]||'DRY');
  },
  onPause: paused => {
    document.querySelector('#pause-button').textContent = paused ? '▶' : 'Ⅱ';
  }
});
if (new URLSearchParams(location.search).has('e2e')) window.__game = game; // test hook only


controls = bindControls(game, {
  getPlatform: () => platform,
  getTilt: () => ({ enabled: tiltEnabled, invert: tiltInvert }),
  isBlocked: () => !platformScreen.hidden || !document.querySelector('#pit-dialog').hidden || !document.querySelector('#pit-overlay').hidden || !document.querySelector('#garage-screen').hidden || !document.querySelector('#data-screen').hidden,
  onTilt: axis => document.querySelector('#tilt-dot').style.setProperty('--tilt', axis.toFixed(2)),
  onTiltReady: ready => { tiltReady = ready; applyPlatform(); }
});
const pitDialog=document.querySelector('#pit-dialog');
document.querySelector('#pit-button').addEventListener('click',()=>{if(game.getState()==='running'&&hudValues.get('d#pit-button')!==true&&document.querySelector('#pit-button').textContent.startsWith('DRIVE-THRU')){driveThruActive=true;controls.releaseAll();game.requestDriveThrough();return;}if(game.getState()==='running'){controls.releaseAll();pitDialog.hidden=false;}});
document.querySelector('#pit-cancel').addEventListener('click',()=>{pitDialog.hidden=true;});
document.querySelector('#pit-confirm').addEventListener('click',()=>{if(game.requestPit(document.querySelector('#pit-compound').value,Number(document.querySelector('#pit-fuel').value),document.querySelector('#pit-repair').checked))pitDialog.hidden=true;});
document.querySelector('#pit-fuel').addEventListener('input',event=>{document.querySelector('#fuel-choice').textContent=event.target.value+'%';});

document.querySelector('#weekend-session-buttons').addEventListener('click', event => {
  const button = event.target.closest('[data-weekend-session]');
  if (!button) return;
  const config = weekend.startSession(button.dataset.weekendSession);
  if (!config) return;
  activeWeekendSession = config.id;
  finishedSessionType = null;
  championshipActive = false;
  roundRecorded = false;
  raceRewardRecorded = false;
  game.setCarConfig(garage.getCar());
  game.setRoster(null); teamRaceRound = null; teamResultPending = false;
  gridPositionSelect.value = String(config.gridPosition);
  startScreen.classList.add('hidden');
  document.querySelector('#race-message').textContent = `ROUND ${weekend.getState().round} · ${config.label}`;
  game.start(config.gridPosition, { ...config, type:config.id, circuit:selectedCircuitId });
});
document.querySelector('#weekend-new').addEventListener('click', () => {
  weekend.startNewWeekend();
  renderWeekendPanel();
});

startButton.addEventListener('click', () => {
  careerModeActive = false;
  championshipActive = false;
  activeWeekendSession = null;
  finishedSessionType = null;
  startScreen.classList.add('hidden');
  game.setCarConfig(garage.getCar());
  game.setRoster(null); teamRaceRound = null; teamResultPending = false;
  game.start(Number(gridPositionSelect.value), { type:'race', laps:normalizeRaceLaps(quickRaceLapsSelect.value, 10), circuit:selectedCircuitId });
});
championshipButton.addEventListener('click', () => {
  careerModeActive = false;
  let season = championship.getState();
  if (!season.hasSeason || season.completed) season = championship.startNewSeason();
  championshipActive = true;
  activeWeekendSession = null;
  finishedSessionType = null;
  startScreen.classList.add('hidden');
  game.setCarConfig(garage.getCar());
  game.setRoster(null); teamRaceRound = null; teamResultPending = false;
  renderChampionshipSummary();
  document.querySelector('#race-message').textContent = `CHAMPIONSHIP ROUND ${season.round + 1} OF ${championship.rounds}`;
  game.start(Number(gridPositionSelect.value), { type:'race', laps:TOTAL_LAPS, circuit:selectedCircuitId });
});
applyCircuitUi();
// ---- Team Career (M32): a separate mode from Quick Race ----
const teamMgmt = createTeamManagement();
const teamScreen = document.querySelector('#team-screen');
const teamUi = createTeamUi({ team: teamMgmt, root: teamScreen, escapeHtml, getCircuit,
  onClose: () => { teamUi.hide(); },
  onStartRace: event => {
    const rank = teamMgmt.getState().car.rank;
    teamUi.hide();
    careerModeActive = false; championshipActive = false; activeWeekendSession = null; finishedSessionType = null; raceRewardRecorded = false;
    teamRaceRound = event.round; teamResultPending = false;
    startScreen.classList.add('hidden');
    game.setCarConfig(teamMgmt.carConfig(garage.getCar()));
    game.setRoster(teamMgmt.rosterForRace());
    const circuit = getCircuit(event.circuit);
    document.querySelector('#race-message').innerHTML = `TEAM CAREER · ROUND ${event.round} · ${circuit.name.toUpperCase()} <span>—</span> ${event.laps} LAP GRAND PRIX`;
    game.start(Math.max(1, Math.min(20, 2 * rank - 1)), { type: 'race', laps: event.laps, circuit: event.circuit });
  } });
teamUi.hide();
document.querySelector('#team-button').addEventListener('click', () => teamUi.show());
if (new URLSearchParams(location.search).has('e2e')) window.__team = teamMgmt;   // test hook only
audioButton.addEventListener('click', () => {
  const enabled = audio.toggle();
  audioButton.classList.toggle('muted', !enabled);
  audioButton.textContent = enabled ? '♫' : '♪';
});
window.addEventListener('keydown', event => {
  if (!platformScreen.hidden) {
    if (event.code === 'Escape' && hasChosenPlatform) { event.preventDefault(); closePlatformPicker(); }
    return;
  }
  if (event.repeat) return;
  if (event.code === 'KeyM') {
    const enabled = audio.toggle();
    audioButton.classList.toggle('muted', !enabled);
    audioButton.textContent = enabled ? '♫' : '♪';
  } else if (event.code === 'KeyF') {
    toggleFullscreen();
  }
});
document.querySelector('#pause-button').addEventListener('click', () => game.togglePause());
document.querySelector('#data-open').addEventListener('click',openDataManager);
document.querySelector('#data-close').addEventListener('click',closeDataManager);
document.querySelector('#data-back').addEventListener('click',closeDataManager);
document.querySelector('#data-export').addEventListener('click',()=>{
  try {
    const backup=dataManager.createBackup();
    const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;
    link.download=`the-f1-race-backup-${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
    document.querySelector('#data-feedback').textContent='Backup downloaded. Keep this JSON file somewhere safe.';
  } catch(error) {
    document.querySelector('#data-feedback').textContent=error.message||'Could not create a backup on this device.';
  }
});
document.querySelector('#data-import').addEventListener('click',()=>document.querySelector('#data-file').click());
document.querySelector('#data-file').addEventListener('change',async event=>{
  const file=event.target.files?.[0];if(!file)return;
  try {
    if(file.size>1024*1024)throw new Error('Backup file is too large (maximum 1 MB).');
    const backup=JSON.parse(await file.text());
    if(!window.confirm('Restore this backup? Your current F1 Race save data will be replaced.'))return;
    const result=dataManager.restoreBackup(backup);
    if(!result.ok)throw new Error(result.error);
    window.alert('Backup restored. The game will reload with your restored progress.');
    window.location.reload();
  } catch(error) {
    document.querySelector('#data-feedback').textContent=error instanceof SyntaxError
      ? 'That file is not valid JSON. No data was changed.'
      : error.message||'Could not restore this backup.';
  } finally { event.target.value=''; }
});
document.querySelector('#data-delete').addEventListener('click',()=>{
  const confirmed=window.confirm('DELETE ALL F1 RACE SAVE DATA? This permanently removes your garage, credits, upgrades, championship and race-weekend results, and control preferences from this device. This cannot be undone unless you have a backup.');
  if(!confirmed)return;
  const result=dataManager.deleteAll();
  if(!result.ok){document.querySelector('#data-feedback').textContent=result.error;return;}
  window.alert('All F1 Race save data has been deleted. The game will now reload with a fresh save.');
  window.location.reload();
});
careerButton.addEventListener('click',openCareer);
document.querySelector('#career-close').addEventListener('click',closeCareer);
document.querySelector('#career-enter').addEventListener('click',()=>{
  let state=career.getState();
  if(!state.active||state.completed) state=career.start();
  if(weekend.getState().weekendComplete) weekend.startNewWeekend();
  renderWeekendPanel();
  careerModeActive=true;
  closeCareer();
  document.querySelector('#race-message').textContent=`CAREER SEASON · ROUND ${state.round+1} OF ${career.rounds} · ${state.team}`;
  renderCareer();
});
document.querySelector('#career-reset').addEventListener('click',()=>{
  if(!window.confirm('Start a new driver career? Your current career records and achievements will be replaced.'))return;
  career.start();
  careerModeActive=true;
  renderCareer();
});
document.querySelector('#garage-open').addEventListener('click', openGarage);
document.querySelector('#garage-close').addEventListener('click', closeGarage);
document.querySelector('#garage-screen').addEventListener('click', event => {
  const carButton=event.target.closest('[data-car]');
  const upgradeButton=event.target.closest('[data-upgrade]');
  if(carButton){const id=carButton.dataset.car;const ok=garage.selectCar(id)||garage.purchaseCar(id);if(ok){game.setCarConfig(garage.getCar());renderGarage();}else document.querySelector('#garage-feedback').textContent='Not enough credits to unlock this car.';}
  if(upgradeButton){const ok=garage.upgrade(upgradeButton.dataset.upgrade);if(ok){game.setCarConfig(garage.getCar());renderGarage();}else document.querySelector('#garage-feedback').textContent='Upgrade unavailable — check credits or level cap.';}
});
document.querySelectorAll('[data-setup]').forEach(input=>input.addEventListener('input',()=>{garage.setSetup(input.dataset.setup,input.value);game.setCarConfig(garage.getCar());}));
document.querySelector('#garage-livery').addEventListener('input',event=>{garage.setLivery(event.target.value);renderGarage();game.setCarConfig(garage.getCar());});
async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    document.querySelector('#race-message').textContent = 'FULLSCREEN IS NOT AVAILABLE IN THIS BROWSER';
  }
}
document.querySelector('#fullscreen-button').addEventListener('click', toggleFullscreen);

// ---- Platform picker events ----
document.querySelector('#controls-button').addEventListener('click', openPlatformPicker);
document.querySelector('#platform-change').addEventListener('click', openPlatformPicker);
platformClose.addEventListener('click', closePlatformPicker);
document.querySelectorAll('.platform-choice').forEach(button => {
  button.addEventListener('click', () => choosePlatform(button.dataset.platform));
});
tiltToggle.addEventListener('change', async () => {
  if (!tiltToggle.checked) {
    tiltEnabled = false;
    saveSetting('tilt', false);
    tiltStatus.textContent = '';
    applyPlatform();
    return;
  }
  tiltStatus.textContent = 'CHECKING TILT SENSOR…';
  const ok = await controls.requestTiltAccess();
  tiltEnabled = ok;
  saveSetting('tilt', ok);
  tiltStatus.textContent = ok ? 'TILT READY — HOLD YOUR PHONE LEVEL, LIKE A WHEEL' : 'NO TILT SENSOR FOUND — USING BUTTONS INSTEAD';
  applyPlatform();
});
tiltInvertToggle.addEventListener('change', () => {
  tiltInvert = tiltInvertToggle.checked;
  saveSetting('tiltInvert', tiltInvert);
});

renderChampionshipSummary();
renderWeekendPanel();
renderCareer();
renderGarage();
game.init();
applyPlatform();
if (!hasChosenPlatform) openPlatformPicker();
