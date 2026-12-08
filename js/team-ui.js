// Team Career management interface (Milestone 32). A full-screen dialog shown only between races, so it never covers the racing view.
import { TEAM_NATIONALITIES, TEAM_LOGOS, RD_BUDGETS, RD_CATEGORIES, ATTRIBUTES, MAX_FACILITY_LEVEL } from './team-data.js';

const TABS = [['overview', 'TEAM'], ['drivers', 'DRIVERS'], ['vehicle', 'VEHICLE'], ['rd', 'R&D'], ['finance', 'FINANCE'], ['sponsors', 'SPONSORS'], ['standings', 'STANDINGS'], ['calendar', 'CALENDAR']];
const LOGO_GLYPH = { bolt: '⚡', chevron: '❯', ring: '◎', wing: '✈', diamond: '◆', star: '★' };
const CIRCUIT_NAMES = { fuji: 'FUJI', monaco: 'MONACO', silverstone: 'SILVERSTONE', spa: 'SPA', suzuka: 'SUZUKA' };
const ATTR_LABEL = { pace: 'PACE', consistency: 'CONSISTENCY', racecraft: 'RACECRAFT', overtaking: 'OVERTAKING', defense: 'DEFENCE', wet: 'WET', technical: 'TECH FEEDBACK', experience: 'EXPERIENCE', potential: 'POTENTIAL' };
const money = k => `${k < 0 ? '−' : ''}$${Math.abs(Math.round(k)).toLocaleString('en-US')}K`;
const pct = (v, inv = false) => { const d = (inv ? 1 - v : v - 1) * 100; return `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}%`; };

export function createTeamUi({ team, root, escapeHtml: esc, onStartRace, onClose, getCircuit }) {
  let tab = 'overview', feedback = '', draft = { rdBudget: 'standard', rdEngineers: 1, compare: [null, null], lastRace: null, contractYears: 1 };
  const q = sel => root.querySelector(sel);

  function say(text, ok = false) { feedback = text ? `${ok ? '✓' : '✕'} ${text}` : ''; const el = q('#team-feedback'); if (el) { el.textContent = feedback; el.dataset.ok = ok ? '1' : '0'; } }

  const bar = (value, max = 100) => `<i class="tm-bar"><b style="width:${Math.max(0, Math.min(100, value / max * 100))}%"></b></i>`;
  const tag = (label, value) => `<span class="tm-chip"><small>${label}</small><b>${value}</b></span>`;

  function createForm() {
    return `<form id="team-create" class="tm-form" autocomplete="off">
      <h3>ESTABLISH YOUR TEAM</h3>
      <label>TEAM NAME<input name="name" maxlength="24" value="Sakura Works" required></label>
      <label>ABBREVIATION<input name="abbr" maxlength="4" value="SKW" required></label>
      <label>NATIONALITY<select name="nationality">${TEAM_NATIONALITIES.map(n => `<option>${n}</option>`).join('')}</select></label>
      <label>LOGO<select name="logo">${TEAM_LOGOS.map(l => `<option value="${l}">${LOGO_GLYPH[l]} ${l.toUpperCase()}</option>`).join('')}</select></label>
      <label>PRIMARY COLOUR<input name="primary" type="color" value="#ed3548"></label>
      <label>SECONDARY COLOUR<input name="secondary" type="color" value="#f2f4f8"></label>
      <label class="wide">DESCRIPTION<input name="description" maxlength="140" value="A new team chasing the horizon."></label>
      <button type="submit" class="tm-primary wide">CREATE TEAM · $40,000K STARTING FUNDS</button>
    </form>`;
  }

  function renderOverview(st) {
    const t = st.team;
    return `<div class="tm-hero" style="--p:${t.primary};--s:${t.secondary}"><span class="tm-logo">${LOGO_GLYPH[t.logo]}</span><div><b>${esc(t.name.toUpperCase())}</b><small>${esc(t.abbr)} · ${esc(t.nationality.toUpperCase())}</small><em>${esc(t.description)}</em></div></div>
      <div class="tm-chips">${tag('FUNDS', money(st.funds))}${tag('DEVELOPMENT', st.overallDevelopment + '%')}${tag('CAR INDEX', st.car.index.toFixed(3))}${tag('CAR RANK', 'P' + st.car.rank + ' / 10')}</div>
      <h3>FACILITIES</h3><div class="tm-list">${st.facilities.map(f => `<div class="tm-row"><div><b>${f.name}</b><small>${f.effect}</small></div><div class="tm-lv">${bar(f.level, MAX_FACILITY_LEVEL)}<small>LV ${f.level}/${f.max} · upkeep ${money(f.upkeep)}/race</small></div>
        <button data-act="facility" data-id="${f.id}" ${f.nextCost == null ? 'disabled' : ''}>${f.nextCost == null ? 'MAX' : 'UPGRADE ' + money(f.nextCost)}</button></div>`).join('')}</div>`;
  }

  function driverCard(d, extra = '') {
    return `<div class="tm-card"><div class="tm-card-head"><b>${esc(d.name)}</b><span>OVR ${d.overall}</span></div><small>${esc(d.nationality.toUpperCase())} · AGE ${d.age} · ${d.contract ? `SALARY ${money(d.contract.salary)}/SEASON · ${d.contract.seasons} SEASON${d.contract.seasons > 1 ? 'S' : ''} LEFT` : `ASKING ${money(d.salary)}/SEASON`}</small>
      <div class="tm-attrs">${ATTRIBUTES.map(k => `<span>${ATTR_LABEL[k]}<b>${d.attributes[k]}</b>${bar(d.attributes[k])}</span>`).join('')}</div>
      <small>RACES ${d.stats.races} · PTS ${d.stats.points} · WINS ${d.stats.wins} · PODIUMS ${d.stats.podiums} · BEST ${d.stats.best ? 'P' + d.stats.best : '—'} · DNF ${d.stats.dnf}</small>${extra}</div>`;
  }
  function renderDrivers(st) {
    const seatName = i => (st.seats[i] ? esc(st.roster.find(d => d.id === st.seats[i]).name) : 'EMPTY');
    const opt = i => `<select data-seat="${i}"><option value="">— EMPTY —</option>${st.roster.map(d => `<option value="${d.id}" ${st.seats[i] === d.id ? 'selected' : ''}>${esc(d.name)} (${d.overall})</option>`).join('')}</select>`;
    const cmpA = draft.compare[0], cmpB = draft.compare[1];
    const all = [...st.roster, ...st.market];
    const cmp = cmpA && cmpB && cmpA !== cmpB ? (() => { const a = all.find(d => d.id === cmpA), b = all.find(d => d.id === cmpB); return a && b ? `<table class="tm-table"><tr><th></th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr>${['overall', ...ATTRIBUTES].map(k => { const x = k === 'overall' ? a.overall : a.attributes[k], y = k === 'overall' ? b.overall : b.attributes[k]; return `<tr><td>${k === 'overall' ? 'OVERALL' : ATTR_LABEL[k]}</td><td class="${x > y ? 'hi' : ''}">${x}</td><td class="${y > x ? 'hi' : ''}">${y}</td></tr>`; }).join('')}</table>` : ''; })() : '<small>Pick two drivers to compare.</small>';
    return `<h3>RACE SEATS</h3><div class="tm-seats"><label>SEAT 1 · YOU DRIVE ${opt(0)}</label><label>SEAT 2 · AI TEAMMATE ${opt(1)}</label></div><small>Seat 1 is the car you drive. Seat 2 is driven by the AI using the driver's attributes. Seats lock once the season starts. Current: ${seatName(0)} / ${seatName(1)}</small>
      <h3>YOUR DRIVERS (${st.roster.length}/4)</h3><div class="tm-grid">${st.roster.map(d => driverCard(d, `<div class="tm-actions"><button data-act="renew" data-id="${d.id}">RENEW</button><button data-act="release" data-id="${d.id}">RELEASE</button><button data-act="compare" data-id="${d.id}">COMPARE</button></div>`)).join('') || '<p class="tm-empty">No drivers yet. Recruit two below.</p>'}</div>
      <h3>DRIVER MARKET <label class="tm-inline">CONTRACT <select id="team-years">${[1, 2, 3].map(n => `<option value="${n}" ${draft.contractYears === n ? 'selected' : ''}>${n} SEASON${n > 1 ? 'S' : ''}</option>`).join('')}</select></label></h3>
      <div class="tm-grid">${st.market.map(d => driverCard(d, `<div class="tm-actions"><button data-act="recruit" data-id="${d.id}">RECRUIT · FEE ${money(Math.round(d.salary * .35))}</button><button data-act="compare" data-id="${d.id}">COMPARE</button></div>`)).join('')}</div>
      <h3>COMPARE</h3>${cmp}`;
  }

  function effectLines(mods) {
    const L = [];
    const add = (label, v, good, fmt) => { if (Math.abs(v) > 1e-6) L.push(`<li class="${good ? 'good' : 'bad'}"><span>${label}</span><b>${fmt}</b></li>`); };
    add('ENGINE POWER', mods.power - 1, mods.power >= 1, pct(mods.power));
    add('MECHANICAL GRIP', mods.grip - 1, mods.grip >= 1, pct(mods.grip));
    add('BRAKING', mods.braking - 1, mods.braking >= 1, pct(mods.braking));
    add('AERO DRAG', mods.drag - 1, mods.drag <= 1, pct(mods.drag));
    add('DOWNFORCE', mods.downforce - 1, mods.downforce >= 1, pct(mods.downforce));
    add('HIGH-SPEED STABILITY', mods.hsStability, true, '+' + (mods.hsStability * 100).toFixed(1) + '% grip');
    add('WEIGHT', mods.weight - 1, mods.weight >= 1, pct(mods.weight));
    add('FUEL BURN', mods.fuelBurn - 1, mods.fuelBurn <= 1, pct(mods.fuelBurn));
    add('ENGINE HEAT', mods.engineHeat - 1, mods.engineHeat <= 1, pct(mods.engineHeat));
    add('BRAKE HEAT', mods.brakeHeat - 1, mods.brakeHeat <= 1, pct(mods.brakeHeat));
    add('BRAKE PAD WEAR', mods.brakeWear - 1, mods.brakeWear <= 1, pct(mods.brakeWear));
    add('TYRE WEAR', mods.tyreWear - 1, mods.tyreWear <= 1, pct(mods.tyreWear));
    add('KERB GRIP LOSS', mods.kerb - 1, mods.kerb <= 1, pct(mods.kerb));
    add('ROUGH-SURFACE UPSET', mods.handling - 1, mods.handling <= 1, pct(mods.handling));
    add('CONTACT DAMAGE', mods.damageTaken - 1, mods.damageTaken <= 1, pct(mods.damageTaken));
    add('PIT STOP TIME', mods.pitService - 1, mods.pitService <= 1, pct(mods.pitService));
    return L.length ? `<ul class="tm-effects">${L.join('')}</ul>` : '<p class="tm-empty">Stock car. Complete R&D projects to change how it drives.</p>';
  }
  function renderVehicle(st) {
    return `<div class="tm-chips">${tag('CAR INDEX', st.car.index.toFixed(3))}${tag('RANK', 'P' + st.car.rank + ' / 10')}${tag('PROJECTS DONE', Object.values(st.rd.levels).reduce((a, b) => a + b, 0))}</div>
      <h3>CAR PERFORMANCE · WHAT YOUR UPGRADES CHANGE ON TRACK</h3>${effectLines(st.car.mods)}
      <h3>DEVELOPMENT HISTORY</h3>${st.rd.log.length ? `<ol class="tm-log">${st.rd.log.slice().reverse().map(l => `<li><b>${esc(st.rd.projects.find(p => p.id === l.project).name)} T${l.tier}</b><span>S${l.season} R${l.round} · index ${l.indexBefore.toFixed(3)} → ${l.indexAfter.toFixed(3)}</span></li>`).join('')}</ol>` : '<p class="tm-empty">No completed development yet.</p>'}
      <h3>RIVAL CONSTRUCTORS' CARS</h3><ol class="tm-log">${st.aiTeams.slice().sort((a, b) => b.index - a.index).map(t => `<li><b>${esc(t.name)}</b><span>index ${t.index.toFixed(3)} · ${esc(t.strategy)} · ${t.completed.length} upgrades</span></li>`).join('')}</ol>`;
  }

  function renderRd(st) {
    const free = st.rd.engineers.max - st.rd.engineers.used;
    const byCat = Object.entries(RD_CATEGORIES).map(([cat, label]) => `<h4>${label}</h4><div class="tm-list">${st.rd.projects.filter(p => p.category === cat).map(p => `<div class="tm-row"><div><b>${p.name} <em>T${p.tier}/3</em></b><small>${esc(p.tip)}</small></div>
        <button data-act="project" data-id="${p.id}" ${p.nextCost == null || p.busy || free < 1 ? 'disabled' : ''}>${p.nextCost == null ? 'COMPLETE' : p.busy ? 'IN PROGRESS' : 'START · ' + money(Math.round(p.nextCost * RD_BUDGETS[draft.rdBudget].cost))}</button></div>`).join('')}</div>`).join('');
    return `<div class="tm-chips">${tag('ENGINEERS', `${st.rd.engineers.used}/${st.rd.engineers.max} IN USE`)}${tag('FUNDS', money(st.funds))}</div>
      <div class="tm-seats"><label>BUDGET<select id="rd-budget">${Object.entries(RD_BUDGETS).map(([k, b]) => `<option value="${k}" ${draft.rdBudget === k ? 'selected' : ''}>${b.label} · cost x${b.cost} · speed x${b.speed}</option>`).join('')}</select></label>
      <label>ENGINEERS TO ASSIGN<input id="rd-engineers" type="number" min="1" max="${st.rd.engineers.max}" value="${Math.min(draft.rdEngineers, st.rd.engineers.max)}"></label></div>
      <h3>ACTIVE PROJECTS</h3>${st.rd.active.length ? st.rd.active.map(a => `<div class="tm-row"><div><b>${esc(st.rd.projects.find(p => p.id === a.project).name)} T${a.tier}</b><small>${a.engineers} engineer${a.engineers > 1 ? 's' : ''} · ${RD_BUDGETS[a.budget].label} · ~${a.eta} race${a.eta === 1 ? '' : 's'} left</small></div><div class="tm-lv">${bar(a.percent)}<small>${a.percent}%</small></div></div>`).join('') : '<p class="tm-empty">Nothing in development. Pick a project below. Research advances after each race.</p>'}
      <h3>PROJECTS</h3>${byCat}`;
  }

  function renderFinance(st) {
    const f = st.finance, tot = f.totals;
    const cats = Object.entries(tot).map(([k, v]) => `<tr><td>${k.toUpperCase()}</td><td class="pos">${money(v.income)}</td><td class="neg">${money(-v.expense)}</td></tr>`).join('');
    return `<div class="tm-chips">${tag('BALANCE', money(f.funds))}${tag('SALARIES / RACE', money(f.perRace.salaries))}${tag('UPKEEP / RACE', money(f.perRace.upkeep))}${tag('OPERATIONS / RACE', money(f.perRace.operations))}</div>
      ${f.funds < 0 ? '<p class="tm-warn">The team is in debt. Spending is blocked until the balance is positive: finish races, collect prize money and sponsor income, or release a reserve driver.</p>' : ''}
      <h3>TOTALS BY CATEGORY</h3><table class="tm-table"><tr><th>CATEGORY</th><th>INCOME</th><th>EXPENSE</th></tr>${cats}</table>
      <h3>TRANSACTION HISTORY</h3><table class="tm-table tm-ledger"><tr><th>#</th><th>S/R</th><th>NOTE</th><th>AMOUNT</th><th>BALANCE</th></tr>${f.ledger.map(e => `<tr><td>${e.id}</td><td>${e.season}/${e.round}</td><td>${esc(e.note)}</td><td class="${e.amount >= 0 ? 'pos' : 'neg'}">${money(e.amount)}</td><td>${money(e.balance)}</td></tr>`).join('')}</table>`;
  }

  function renderSponsors(st) {
    const sp = st.sponsors;
    return `<div class="tm-chips">${tag('SLOTS', `${sp.active.length}/${sp.slots}`)}${tag('HQ LEVEL', st.facilities.find(f => f.id === 'hq').level)}</div>
      <h3>ACTIVE CONTRACTS</h3>${sp.active.length ? sp.active.map(a => `<div class="tm-row"><div><b>${esc(a.name)}</b><small>${esc(a.text)} · ${a.left} race${a.left === 1 ? '' : 's'} left · met ${a.met}/${a.need}</small></div><div class="tm-lv"><small>${money(a.perRace)}/race · bonus ${money(a.bonus)}</small></div></div>`).join('') : '<p class="tm-empty">No sponsors. Sign one below.</p>'}
      <h3>AVAILABLE</h3><div class="tm-list">${sp.available.map(a => `<div class="tm-row"><div><b>${esc(a.name)}</b><small>${esc(a.text)} · ${a.races} races</small></div><button data-act="sponsor" data-id="${a.id}">SIGN · ${money(a.perRace)}/race + ${money(a.bonus)}</button></div>`).join('') || '<p class="tm-empty">No more sponsors at this headquarters level.</p>'}</div>
      ${sp.completed.length ? `<h3>COMPLETED · RENEW</h3><div class="tm-list">${sp.completed.map(id => `<div class="tm-row"><div><b>${esc(id.toUpperCase())}</b></div><button data-act="renew-sponsor" data-id="${id}">RENEW</button></div>`).join('')}</div>` : ''}
      <h3>TEAM OBJECTIVES</h3>${st.objectives.length ? `<div class="tm-list">${st.objectives.map(o => `<div class="tm-row"><div><b>${o.status === 'done' ? '✓' : o.status === 'failed' ? '✕' : '○'} ${esc(o.text)}${o.rival ? ' · ' + esc(o.rival.toUpperCase()) : ''}</b><small>${o.status.toUpperCase()}${o.round ? ' (round ' + o.round + ')' : ''}</small></div><div class="tm-lv"><small>${money(o.reward)}</small></div></div>`).join('')}</div>` : '<p class="tm-empty">Objectives are set when a season starts.</p>'}`;
  }

  function renderStandings(st) {
    if (!st.season) return '<p class="tm-empty">Start a season to see the Constructors\' Championship.</p>';
    const lead = st.standings[0];
    const race = draft.lastRace;
    return `<div class="tm-chips">${tag('SEASON', st.season.year)}${tag('ROUND', `${st.season.round}/${st.season.calendar.length}`)}${tag('LEADER', esc(lead.abbr) + ' ' + lead.points)}</div>
      ${race ? `<h3>LAST RACE · ROUND ${race.round}</h3><table class="tm-table"><tr><th>POS</th><th>DRIVER</th><th>TEAM</th><th>PTS</th></tr>${race.rows.filter(r => r.position <= 10).map(r => `<tr class="${r.teamId === 'player' ? 'me' : ''}"><td>${r.status === 'FIN' ? r.position : r.status}</td><td>${esc(r.name)}</td><td>${esc(r.teamId)}</td><td>${r.points}</td></tr>`).join('')}</table>` : ''}
      <h3>CONSTRUCTORS' CHAMPIONSHIP</h3><table class="tm-table"><tr><th>#</th><th>TEAM</th><th>DRIVERS</th><th>PTS</th></tr>${st.standings.map(t => `<tr class="${t.isPlayer ? 'me' : ''}"><td>${t.position}</td><td><i class="tm-dot" style="background:${t.color}"></i>${esc(t.name)}</td><td>${t.drivers.map(d => esc(d.name) + ' ' + d.points).join(' · ') || '—'}</td><td>${t.points}</td></tr>`).join('')}</table>
      <h3>POINTS HISTORY</h3>${st.season.history.length ? `<table class="tm-table"><tr><th>RND</th>${st.standings.slice(0, 5).map(t => `<th>${esc(t.abbr)}</th>`).join('')}</tr>${st.season.history.map(h => `<tr><td>${h.round}</td>${st.standings.slice(0, 5).map(t => `<td>${h.points[t.id]}</td>`).join('')}</tr>`).join('')}</table>` : '<p class="tm-empty">No races yet.</p>'}
      <h3>DRIVERS' STANDINGS</h3><table class="tm-table">${st.driverStandings.slice(0, 10).map(d => `<tr class="${d.teamId === 'player' ? 'me' : ''}"><td>${d.position}</td><td>${esc(d.name)}</td><td>${d.points}</td></tr>`).join('')}</table>
      ${st.summaries.length ? `<h3>PREVIOUS SEASONS</h3><ol class="tm-log">${st.summaries.slice().reverse().map(s => `<li><b>SEASON ${s.year} · CHAMPION ${esc(s.champion)}</b><span>You: P${s.playerRank} · ${s.playerPoints} pts · reward ${money(s.reward)}</span></li>`).join('')}</ol>` : ''}`;
  }

  function renderCalendar(st) {
    const z = st.season;
    const ready = st.seats[0] && st.seats[1];
    if (!z || z.completed) {
      return `<p>${z?.completed ? `SEASON ${z.year} COMPLETE.` : 'NO SEASON IN PROGRESS.'} A season is five Grands Prix, one on each circuit, ${z?.calendar?.[0]?.laps ?? 5} laps each.</p>
        <button data-act="season" class="tm-primary" ${ready ? '' : 'disabled'}>${ready ? 'START SEASON ' + ((z?.year ?? 0) + 1) : 'ASSIGN BOTH RACE SEATS FIRST'}</button>`;
    }
    const next = z.calendar[z.round];
    return `<div class="tm-list">${z.calendar.map(e => `<div class="tm-row ${e.round === z.round + 1 ? 'next' : ''}"><div><b>ROUND ${e.round} · ${CIRCUIT_NAMES[e.circuit]}</b><small>${esc(getCircuit(e.circuit).name)} · ${e.laps} laps · ${(getCircuit(e.circuit).lapDistance * e.laps / 1000).toFixed(1)} km</small></div><div class="tm-lv"><small>${e.done ? 'COMPLETE' : e.round === z.round + 1 ? 'NEXT' : 'UPCOMING'}</small></div></div>`).join('')}</div>
      <button data-act="race" class="tm-primary">RACE ROUND ${next.round} · ${CIRCUIT_NAMES[next.circuit]} ↗</button><small>Your driver starts from a grid slot set by your car's rank. R&D research, finances, sponsors and objectives update from the real result.</small>`;
  }

  const RENDER = { overview: renderOverview, drivers: renderDrivers, vehicle: renderVehicle, rd: renderRd, finance: renderFinance, sponsors: renderSponsors, standings: renderStandings, calendar: renderCalendar };
  function render() {
    const st = team.getState();
    const body = q('#team-body');
    q('#team-tabs').hidden = !st.hasTeam;
    q('#team-title').textContent = st.hasTeam ? st.team.name.toUpperCase() : 'TEAM CAREER';
    if (!st.hasTeam) { body.innerHTML = (st.note ? `<p class="tm-warn">${esc(st.note)}</p>` : '') + createForm(); return; }
    for (const b of root.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    body.innerHTML = RENDER[tab](st);
    const fb = q('#team-feedback'); fb.textContent = feedback;
  }
  const run = (result, okText) => { if (result.ok) say(okText, true); else say(result.error); render(); return result; };

  root.addEventListener('click', event => {
    const t = event.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; render(); return; }
    if (event.target.closest('#team-close')) { onClose?.(); return; }
    const b = event.target.closest('[data-act]'); if (!b) return;
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'facility': run(team.upgradeFacility(id), 'FACILITY UPGRADED'); break;
      case 'recruit': run(team.recruitDriver(id, draft.contractYears), 'DRIVER RECRUITED'); break;
      case 'release': run(team.releaseDriver(id), 'DRIVER RELEASED'); break;
      case 'renew': run(team.renewContract(id, draft.contractYears), 'CONTRACT RENEWED'); break;
      case 'compare': draft.compare = [draft.compare[1], id]; if (draft.compare[0] === null) draft.compare[0] = id; render(); break;
      case 'project': run(team.startProject({ project: id, budget: draft.rdBudget, engineers: draft.rdEngineers }), 'PROJECT STARTED'); break;
      case 'sponsor': run(team.signSponsor(id), 'SPONSOR SIGNED'); break;
      case 'renew-sponsor': run(team.renewSponsor(id), 'SPONSOR RENEWED'); break;
      case 'season': run(team.startSeason(), 'SEASON STARTED'); break;
      case 'race': { const e = team.nextEvent(); if (e) { say(''); onStartRace?.(e); } break; }
      default: break;
    }
  });
  root.addEventListener('change', event => {
    const el = event.target;
    if (el.matches('[data-seat]')) run(team.assignSeat(Number(el.dataset.seat), el.value || null), 'SEAT ASSIGNED');
    else if (el.id === 'rd-budget') { draft.rdBudget = el.value; render(); }
    else if (el.id === 'rd-engineers') { draft.rdEngineers = Math.max(1, Math.round(Number(el.value) || 1)); render(); }
    else if (el.id === 'team-years') { draft.contractYears = Number(el.value) || 1; }
  });
  root.addEventListener('submit', event => {
    if (event.target.id !== 'team-create') return;
    event.preventDefault();
    const f = Object.fromEntries(new FormData(event.target).entries());
    const r = team.createTeam(f);
    if (r.ok) { tab = 'drivers'; say('TEAM CREATED — NOW RECRUIT TWO DRIVERS', true); } else say(r.error);
    render();
  });

  root.innerHTML = `<div class="tm-panel"><div class="tm-head"><div><p class="eyebrow">THE F1 RACE · TEAM CAREER</p><h2 id="team-title">TEAM CAREER</h2></div><button id="team-close" type="button" aria-label="Close team career">✕</button></div>
    <nav id="team-tabs" class="tm-tabs" role="tablist">${TABS.map(([id, label]) => `<button role="tab" data-tab="${id}" aria-selected="false">${label}</button>`).join('')}</nav>
    <div id="team-body" class="tm-body"></div><p id="team-feedback" class="tm-feedback" role="status" aria-live="polite"></p></div>`;
  render();
  return { render, show(which) { if (which) tab = which; root.hidden = false; render(); }, hide() { root.hidden = true; }, setLastRace(r) { draft.lastRace = r; }, say, getTab: () => tab };
}
