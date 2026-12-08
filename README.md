# The F1 Race 🏎️

A full-screen browser racing game inspired by Fuji Speedway, with Mount Fuji on the horizon. Built with HTML, CSS, JavaScript ES modules and Canvas — no framework or build step required.

## Run locally

Requires Node.js 20+ for the optional validation scripts. The game itself is static and can be served by any local HTTP server.

```bash
python -m http.server 8000
```

Open http://localhost:8000.

## Controls

On first launch the game asks what you are racing on — **Android** or **Windows** — and switches the controls and on-screen layout to match. The choice is remembered on the device; change it any time with the 🎮 button (top bar) or the **CONTROLS** link on the start card.

### Android (phone / tablet)

| Action | Control |
| --- | --- |
| Accelerate | **GO** button (hold) |
| Brake | **BRAKE** button (hold) |
| Steer | **◀ ▶** buttons, or optional **tilt steering** (turn the phone like a wheel; calibrates to your hold angle when a race starts, with an *invert* option) |
| Pause / resume | Pause button |
| Fullscreen / audio | Top-bar buttons |

A Bluetooth gamepad also works. Tilt uses the motion sensor, so it needs HTTPS (GitHub Pages is fine) and falls back to the buttons if no sensor is found.

### Windows (PC)

| Action | Control |
| --- | --- |
| Accelerate | W / ↑ |
| Brake | S / ↓ / Space |
| Steer | A D / ← → |
| Pause / resume | P / Esc |
| Fullscreen | F |
| Toggle engine audio | M |
| Gamepad | RT gas · LT brake · left stick / D-pad steer · Start pause |

## Milestones

### Milestone 4 — Fuji circuit and driving physics
- Full-viewport game canvas with floating HUD; no permanent website sidebar
- Fuji-inspired 4.563 km circuit, stylized curvature and elevation
- Throttle, braking, steering inertia, drag, off-track grip loss and contact response
- AI opponents, touch controls, pause and fullscreen

### Milestone 5 — Racing immersion
- Gear and RPM telemetry, lap/sector timing and synthesized engine audio
- Trackside grandstands, racing boards, tire smoke and impact feedback

### Milestone 6 — Reliability and quality checks
- Node-based project validation and automated core simulation tests
- Duplicate HTML ID and missing DOM-reference detection
- Relative JavaScript import checks
- Cleaned project documentation and reproducible test commands

## Quality checks

```bash
npm test
npm run check
```

The automated suite checks track sampling, physics bounds/reset behavior, AI standings, unique HTML IDs and module import paths. It does not replace testing in real desktop and mobile browsers.

## Simulation notes

This is an original arcade simulation using a Fuji-inspired layout and simplified vehicle dynamics. It is not a licensed Formula 1 product or a professional motorsport simulator. Circuit geometry is stylized, not a surveyed reproduction of the real circuit.

### Milestone 7 — Advanced AI and championship mode
- AI drivers use skill, aggression, corner confidence, traffic awareness and passing-line decisions
- Five-round championship with a points table, round results and season winner
- Championship progress is saved locally on the device; quick race remains available

### Milestone 8 — Real-time 3D and mobile rendering
- Replaced the flat road scene with a low-poly WebGL 3D scene: perspective road, elevation, curbs, trees, mountains and 3D cars
- Kept the existing 2D Canvas renderer as an automatic fallback when WebGL is unavailable
- Capped render resolution and device-pixel ratio for mobile GPU and memory budgets
- Added context-loss handling, orientation/resize updates and mobile safe-area spacing
- Preserved the existing HUD, race logic, AI, championship and touch controls


### Race-world motion and circuit atmosphere fix
- Road segments and roadside scenery now scroll continuously relative to player distance, making forward movement visible at speed.
- Added a checkered start/finish stripe at the start line and each lap crossing.
- Added spectator grandstands and coloured crowd rows on both sides of the track.
- Preserved the chase-camera view, existing controls, physics, HUD, AI and mobile layout.

### Milestone 9 — Race feel and immersion
- Added a five-light start sequence followed by a green GO prompt
- Added a smooth, partial chase-camera follow so the car visibly moves across the circuit without losing track context
- Camera height responds subtly to speed and acceleration changes
- Added suspension movement and tyre rubber marks during high lateral-load moments
- Preserved the full-screen Fuji scene, existing touch/keyboard controls, AI and championship

### Platform control picker — Android / Windows input milestone
- First-run chooser for Android (touch + optional tilt) or Windows (keyboard + gamepad), saved per device and switchable at any time
- Touch buttons are shown only in the Android profile; keyboard hints only in the Windows profile
- Analog steering axis in the physics step (used by tilt and gamepad sticks); keyboard/button steering is unchanged


### Milestone 10 — Advanced race simulation
- Added changing dry, overcast, light-rain and heavy-rain conditions with gradual grip and tyre-wear effects
- AI rivals now manage fuel, tyre wear, compound choice and pit windows, including wet-weather strategy
- Added yellow-flag cautions, safety-car pace control and three-second contact penalties
- Connected weather grip, tyre compounds, vehicle upgrades and setup values to the driving model

### Milestone 11 — Car garage and upgrades
- Added three selectable car profiles with distinct power, grip, braking and durability characteristics
- Added credits, car unlocks and five upgrade levels for engine, grip, brakes and chassis
- Added aero, suspension, brake-bias and differential setup tuning
- Added player livery customization; garage progress saves locally on the device

### Milestone 12 — Audio and immersion
- Expanded synthesized engine audio with gear-change cues, tyre-slip squeal and rain ambience
- Added optional browser speech-synthesis team-radio calls for pit events, contact and race-control messages
- Audio remains gesture-activated and can be muted from the top bar

### Milestone 13 — Performance and final polish
- Added a lower-geometry quality profile for touch devices and a bounded WebGL pixel budget
- Reduced 2D fallback pixel ratio and added canvas ResizeObserver support
- Versioned the PWA shell and added the garage/weather modules to its offline app shell
- Extended automated validation and tests for garage persistence and weather transitions

The final checks should still be run in a real browser and on a physical Android device. The automated checks validate source structure and simulation logic; they cannot fully verify GPU performance, installed-PWA update timing, audio output or touch ergonomics.


### Save manager — backup, restore and delete
- Garage progress, championship results and Android/Windows control preferences continue to auto-save locally on the device
- Added a Save Manager on the start screen with a local-save status summary
- Download a versioned JSON backup that can be kept outside the browser
- Restore a validated backup after confirmation; invalid files are rejected without replacing the current save
- Delete all known F1 Race save keys after a separate confirmation, then reload into a fresh game
- Save deletion does not clear the PWA installation, service-worker cache or unrelated browser storage


### Advanced live telemetry
- Live throttle and brake input percentages with activity meters
- Steering input percentage with left/right sign
- Longitudinal G calculated from measured speed change
- Lateral G estimate from steering, track curvature and vehicle response (an arcade-model estimate, not calibrated real-world sensor data)
- Estimated available grip based on tyre compound, wear, damage and weather grip
- Live fuel flow in percentage of tank per minute
- Dashboard uses engine RPM and gear values from the physics simulation
- Responsive multi-column telemetry panel for landscape mobile and desktop


### Race engineer and strategy intelligence
- Live race engineer panel with priority-coded radio recommendations
- Fuel-range estimate based on current fuel flow and lap duration, with pit-window guidance
- Tyre degradation and damage warnings, including repair recommendations
- Wet/dry tyre-compound strategy advice based on current track conditions
- Sector-by-sector pace comparison against the driver's personal best, plus lap-pace feedback
- Off-track recovery and nearby-rival passing opportunities
- Position-gain acknowledgement and per-alert cooldowns to prevent radio spam
- Engineer advice is advisory: it never takes control of the car or triggers a pit stop automatically


### Milestone 27 — Expanded career and game modes
- Added a persistent ten-round Driver Career with team identity, championship points and rival standings.
- Career weekends use the existing practice → qualifying → Grand Prix flow; qualifying order determines the race grid.
- Team objectives track top-ten finishes, championship points and beating the designated rival.
- Career records track starts, wins, podiums, points, best finish and personal-best lap.
- Added seven unlockable achievements, including debut, first points, podium, victory, rivalry and championship honours.
- Career progress is included in local save backups and validated on restore.
- Released as V1.27.0 with PWA shell cache v38.

## V1.29.0 — Milestone 29: Professional Race Control & Regulations

- Race control state machine: yellow, double yellow, Virtual Safety Car, Safety Car (bunch-up, restart at the line) and red flag with a standing restart and free tyre change.
- Incidents come from retirements, contact and heavy rain; severity picks the response.
- Penalties: track limits (two warnings, then +5 s), speeding and overtaking under neutralisation, jump starts, at-fault collisions, drive-throughs (served via the BOX button, converted to +20 s if unserved).
- Randomised lights-out and jump-start detection; DNF and mechanical retirements for AI and player; classification applies time penalties and ranks DNFs last.
- AI obeys flag speed caps, no overtaking, SC bunching, closed pit lane, and may pit under neutralisation.
- Races only; practice and qualifying keep the simple weather flags. Released with PWA shell cache v41.
- A rolling formation phase precedes race lights; a Safety Car is visible ahead of the leader while deployed; the layout gate now blocks web fonts so it runs offline.

### Milestone 29 completion pass

- Genuine formation lap: the player and AI drive ~1.4 km at ≤150 km/h to their grid slots in order, then the five-light start with a random hold. Releasing and re-pressing throttle during the lights is a jump start (+5 s); AI can false-start and serve a drive-through.
- Race clock freezes under red flag; ≥3 stopped cars or a severe crash also trigger a red flag; AI can never pass under a neutralisation.
- AI penalties (track limits, jump starts, drive-throughs, unserved +20 s) are applied to the final classification together with the player's; DNFs rank last.
- Race-control event history (flags, incidents, warnings, penalties, retirements, restarts, final decisions) is returned in the finish payload and via `getRaceLog()`.
- `?e2e` query exposes `window.__game` for browser regression scripts only.

## V1.30.0 — Milestone 30: Advanced Vehicle Simulation

- Shared vehicle model (`js/vehicle.js`) used by the player's physics and every AI car:
  - Suspension and weight transfer: braking loads the front axle, acceleration the rear, cornering rolls the body; the suspension setup changes how much the body moves.
  - Engine temperature and wear: heat from load, cooling from airflow (less in dirty air); overheating or over-revving costs power and life.
  - Brake pad wear: reduces braking force, with hot brakes wearing faster.
  - Gearbox wear: from shifts and over-revving; slows shifts, then limits top speed.
  - Aero damage: removes downforce and adds drag.
- Failures are progressive (warning, critical, failed) with a driving effect at each stage; the final stage retires the car with a reason (engine, gearbox, brakes, suspension).
- Pit stops replace brake pads, cool the engine and partly refresh the gearbox; AI pit for mechanical reasons too; the race engineer and pit strategy react to component condition.
- Telemetry shows engine temperature, brake pads, gearbox wear and front weight load. Released with PWA shell cache v42.

## V1.30.5 — Milestone 30.5: Vehicle Simulation Validation & Balancing

Validation, balancing and hardening of the V1.30.0 mechanical model. No new features, no tyre-model changes.

**Bugs found and fixed**
- AI brake pads wore ~5x faster than the player's (wrong braking inference, intensity x3, hard-coded hot-brake flag), which wiped out the field on long races. The AI now uses the same brake thermal model (`stepBrakeTemp`) and wear rate as the player.
- AI gearbox top-speed restriction was applied in the player's 330 km/h scale; it now applies the same relative loss (`speedLimitRatio`).
- AI refuelled every car at once on long races (fuel range estimate); stops now happen only when the tank cannot finish the race.
- A random `Math.random()` roll decided whether a brake failure caused a red flag; it is now deterministic (speed at failure >= 200 km/h).
- Red flag / restart now freeze the player's mechanical wear and failure progression (the AI already froze); failures retire the car wherever it is (grid, pit lane, track) but never while suspended.
- Engine temperature integration is exact (frame-rate independent) and bounded (ambient..170 °C); every vehicle input is sanitised (NaN/Infinity/garbage cannot create invalid conditions).
- Pit service re-arms warnings for components that recovered, so a relapse is announced again; gearbox recovery happens only on a mechanical stop or repair.

**Balancing**: pad wear 0.42 %/s at top speed, weak-car cooling fault 27 °C, fragile gearbox x3.5, mechanical pit triggers (brakes >= 78 %, engine >= 124 °C or >= 70 % wear, gearbox >= 80 %).

**AI reliability (20 repeatable seeds per distance, ambient 18-36 °C, wear scale 0.9-1.15)**: 10 laps - 1/20 races had failures (2 engine failures in that one hot race); 20 laps - 9/20 races, 13 failures; 30 laps - 9/20 races, 15 failures. Every failure was an engine failure on one of the two marginal-cooling cars; sound cars finished. Failures remain possible but are not frequent.

**Known limitations**: AI braking is inferred from its target-speed model rather than driver input; weak-car profiles are deterministic per driver; suspension condition is driven by body damage only; the 3-stop AI pit cap still applies.

## V1.30.6 — Milestone 30.6: Simulation Integrity, Reliability & Natural Race Validation

Hardening release on top of V1.30.5 (recovery point `bc7f238`). No new features, no tyre-system changes.

**Red-flag suspension (player and AI).** While a red flag / restart is active, fuel, tyre wear, tyre/brake/engine temperatures, mechanical wear and failure progression are frozen; retirements and race completion cannot happen. The roll to a stop can no longer complete a lap or the race. The free tyre change under a red flag is now tyre-only (`applyTyreService`): it no longer refuels, repairs, cools or counts as a pit stop.

**Player/AI parity.** AI cars use the shared fuel-burn and tyre-wear constants (`FUEL_BURN`, `COMPOUND_WEAR`, `fuelBurnRate`). AI cars now take damage from contact (`applyDamage`) which costs pace and drives the same suspension stage as the player. AI servicing only resets what a stop can service (pads, engine heat, part of the gearbox, damage on a mechanical stop); engine wear is never reset. AI pit stops are no longer a lock-out: after the routine 3 stops a critical part or an empty tank can still be serviced (hard ceiling 8). A hot AI engine is nursed (lift-and-coast) with hysteresis, like the engineer's advice to the player.

**Numerical hardening.** `stepBrakeTemp` sanitises every input (a `-Infinity` speed with an `Infinity` heat multiplier produced NaN).

**Test hook.** `?e2e` exposes `__debug.setLapCap(n)` so long races (20/30 laps) can be started for validation. The product limit stays Quick Race 1-10.

**Validation (exact results are in the commit message / final report).** 204 automated tests; reliability runs at 5/10/20/30 laps from 15 to 40 °C; natural browser races of 5, 10, 20 and 30 laps; a browser red-flag and restart test; 17-size layout gate; validator.

**Known limitations.** The two marginal-cooling cars (fernandez, alvarez) are deterministic weak profiles; in extreme heat (36 °C and above) over 20+ laps they fail with engine failure every time, and one natural 30-lap race (in-game weather) retired both. Natural browser races ran on a virtual clock (20 fps simulation step) with a bot driving through the public input API; they are not real-time device performance tests.

## V1.31.0 — Milestone 31: Advanced Track & Circuit Systems

Baseline: V1.30.6 (`775f0f2`). Five selectable circuits — Fuji, Monaco, Silverstone, Spa-Francorchamps, Suzuka — driven by **one** data-driven engine (`js/circuits.js`). Fuji was migrated first and is proven bit-identical to V1.30.6 (`tests/fixtures/legacy-fuji-track.js`).

- **Circuit data**: centerline curvature, elevation, width, grip, roughness, kerb height, boundary type (grass / gravel / wall), track limit, pit lane (entry/exit, length), grid spacing, sectors, environment, AI profile and a schematic map. Corners, straights and braking zones are derived from the same curvature the car drives.
- **Data honesty**: lap lengths are verified (Fuji 4.563, Monaco 3.337, Silverstone 5.891, Spa 7.004, Suzuka 5.807 km). Corner counts, widths, pit-lane lengths and elevation are **estimates**, and every layout is an arcade reconstruction, not survey data. The UI marks estimates (`*`, `EST.`).
- **Physics** consumes width, grip, roughness, slope, boundary (Monaco walls cause contact damage), run-off drag and kerb profile. Fuji's reference values are neutral.
- **Track evolution** is per circuit, deterministic and bounded: rubber builds on the line, more in braking zones and corners, more with traffic; green → developing → rubbered-in; rain washes it off; red flag freezes it.
- **AI** uses the same physics on every circuit; only the driving approach changes (corner pace, braking caution, overtake gap, elevation care, straight-line attack, smoothness).
- **Track limits** use the circuit's limit with the M29 penalty monitor. **Environments** differ per circuit (surface colours, barriers, trees, stands, backdrop). Circuit selector on the start screen (also on mobile).
- Service worker cache v45; `circuits.js` is in the PWA shell.

## V1.32.0 — Milestone 32: Team Management & Constructors' Championship

Baseline: V1.31.0 (`f68f59d`). **Team Career** is a separate mode (start screen → TEAM CAREER). Quick Race, the weekend, the old championship and Driver Career are untouched: they start with the stock AI field and the garage car (`game.setRoster(null)`), and the physics R&D hooks are neutral unless a team car is supplied.

- **Engine** (`js/team-management.js`, data in `js/team-data.js`, UI in `js/team-ui.js`): team identity, five facilities (levels 1–5), driver market and contracts, R&D, finances, sponsors, objectives, constructors' championship, AI constructors, season flow and a versioned save (`the-f1-race-team-v1`, schema 1).
- **Team and drivers**: configurable name/abbreviation/nationality/logo/colours/description. Twelve free agents with ten attributes; two race seats (seat 1 is the car you drive, seat 2 is an AI teammate driven from the driver's attributes: pace, racecraft, overtaking, defence, consistency and wet ability feed the existing AI model). Recruit, renew (final season only), release (buyout), compare, per-driver stats. Drivers grow toward their potential after each race; the training facility speeds this up.
- **R&D**: 15 projects × 3 tiers in five categories. Each project has a gain and a trade-off (for example downforce costs drag, engine power runs hotter), and is wired to a different part of the simulation: drag, downforce, high-speed grip, weight, fuel burn, engine and brake temperature, pad wear, tyre wear, kerb grip loss, rough-surface upset, contact damage and pit time. Budget level (economy/standard/accelerated), engineers and facility level set cost and speed; research advances after each race. Effects are bounded.
- **Finance** (integer $K): every transaction is a ledger entry with a unique reference (duplicate payments rejected), discretionary spending can never take the balance below zero, mandatory running costs may overdraw and then block spending until recovered. Income: headquarters grant, prize money, sponsors, objectives, season reward.
- **Sponsors/objectives**: six sponsor contracts with conditions evaluated on real results; objectives are chosen from the team's strength rank and pay once.
- **Constructors' championship**: both cars score using the existing points table (top six); DNF/DSQ score nothing; the race is processed once per round; ties are broken by countback. Nine AI constructors with the same R&D catalogue (deterministic, bounded development, own funds and priorities).
- **Season**: five rounds, one on each circuit, five laps each; rotating calendar between seasons.
- **Compatibility**: save/backup includes the team key; invalid saves are quarantined under `…-invalid`, newer saves are never overwritten, `reset` needs confirmation and keeps `…-previous`.
- PWA cache v46 with the three new modules.

Limitations: the human seat's attributes affect only research (technical feedback) and statistics, since the player drives it. Season length is fixed at five rounds. There is no qualifying: the player's grid slot is set from the car's rank.
