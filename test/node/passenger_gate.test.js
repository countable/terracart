// SAFETY (owner, Sep 2026): the PASSENGER GATE, the safety card and the
// heads-up buzz.
//   · util.js GPS SPEED feeds the passenger gate (speedGateStep); carried eggs
//     incubate off Trail metres (pet_stories.js), which itself stops advancing
//     while the passenger gate is tripped.
//   · a ride's pace, sustained, trips the gate: no street restores (so no
//     trail metres), no taps (so no pickups), and nothing hostile notices the
//     player — the gate is a third reason ORed into isUnnoticed.
//   · a full-screen, bold, tap-to-continue safety card at launch, a short one
//     on resume and at dusk; each says to use the stick, never the street.
(function () {

// A straight northward track at `mps`, one fix a second from t0.
const LAT0 = 49.88, LON0 = -119.49;
const M_PER_DEG = 6371000 * Math.PI / 180;
function track(mps, seconds, t0 = 1e12, opts = {}) {
  const out = [];
  for (let i = 0; i <= seconds; i++) {
    out.push({ lat: LAT0 + (mps * i) / M_PER_DEG, lon: LON0, accuracy: opts.accuracy ?? 8,
      timestamp: t0 + i * 1000, speed: opts.speed });
  }
  return out;
}
function feed(fixes, state = null) {
  let s = state;
  const trace = [];
  for (const f of fixes) { s = speedGateStep(s, f, f.timestamp); trace.push(s.tooFast); }
  return { s, trace };
}

test('passenger gate: a walk and a run never trip it', () => {
  assert.falsy(feed(track(1.4, 120)).s.tooFast, 'a walk');
  assert.falsy(feed(track(4.0, 120)).s.tooFast, 'a brisk run');
  assert.eq(GPS_MAX_WALK_MPS, 4.5, 'the ceiling: about 16 km/h');
});

test('passenger gate: a ride trips it only when SUSTAINED', () => {
  const brief = feed(track(10, Math.floor(SPEED_GATE_TRIP_MS / 1000) - 2));
  assert.falsy(brief.s.tooFast, 'a few fast seconds (a GPS jump, a sprint) do not');
  const ride = feed(track(10, 30));
  assert.truthy(ride.s.tooFast, 'a ride does');
  const first = ride.trace.indexOf(true);
  assert.inRange(first, SPEED_GATE_TRIP_MS / 1000, SPEED_GATE_TRIP_MS / 1000 + 2, `tripped after the trip window (${first}s)`);
});

test('passenger gate: the device\'s own speed is read when it reports one', () => {
  // Standing still by position, but the phone says 12 m/s: a ride.
  assert.truthy(feed(track(0, 20, 1e12, { speed: 12 })).s.tooFast, 'coords.speed trips it');
  // Moving fast by position, but the phone says 1.2 m/s: trust the phone.
  assert.falsy(feed(track(10, 20, 1e12, { speed: 1.2 })).s.tooFast, 'and clears it');
});

test('passenger gate: on foot again only after SPEED_GATE_CLEAR_MS of walking', () => {
  const ride = feed(track(10, 20));
  assert.truthy(ride.s.tooFast);
  const t0 = ride.s.last.timestamp + 1000;
  const lat0 = ride.s.last.lat;
  const walk = [];
  for (let i = 0; i <= 40; i++) walk.push({ lat: lat0 + (1.4 * (i + 1)) / M_PER_DEG, lon: LON0, accuracy: 8, timestamp: t0 + i * 1000 });
  const after = feed(walk, ride.s);
  const cleared = after.trace.indexOf(false);
  assert.gte(cleared, SPEED_GATE_CLEAR_MS / 1000 - 1, `not before the clear window (${cleared}s)`);
  assert.falsy(after.s.tooFast, 'and then it clears');
});

test('passenger gate: an unreliable fix neither trips nor clears it', () => {
  const blurry = feed(track(10, 30, 1e12, { accuracy: GPS_MAX_ACCURACY_M + 20 }));
  assert.falsy(blurry.s.tooFast, 'a blurry track proves nothing');
  const ride = feed(track(10, 20));
  const junk = { lat: NaN, lon: 0, accuracy: 5, timestamp: ride.s.last.timestamp + 1000 };
  assert.truthy(speedGateStep(ride.s, junk, junk.timestamp).tooFast, 'a junk fix does not clear it');
  const late = ride.s.last.timestamp + SPEED_GATE_STALE_MS + 5000;
  assert.falsy(speedGateStep(ride.s, null, late).tooFast, 'but a phone silent past SPEED_GATE_STALE_MS does');
});

test('GPS speed: one lane — egg incubation reads Trail metres instead of a separate GPS tracker', () => {
  assert.eq(ALL_SRC['egg_hatch.js'], undefined, 'egg_hatch.js retired');
  const src = ALL_SRC['pet_stories.js'];
  assert.truthy(/Trail\.restoredMetres/.test(src) && /save\.trail\.metres/.test(src),
    'egg incubation derives walked distance from Trail metres');
  assert.falsy(/function distance\(|MAX_ACCURACY = |MAX_GAP_MS = /.test(src), 'no private GPS speed copy left');
  assert.inRange(gpsDistanceM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }), 111100, 111300, 'a degree of latitude');
});

test('passenger gate: the scene wiring — every fix steps it, and three things read it', () => {
  const geo = SCENE_SRC;
  assert.truthy(/const \{ latitude, longitude \} = pos\.coords;\s*this\._trackSpeedGate\(pos\);/.test(geo), 'every physical fix');
  assert.falsy(/this\._trackEggHatch\(/.test(geo), 'no separate _trackEggHatch fix tracker');
  assert.truthy(/speed: pos\.coords\.speed,/.test(geo), 'with the device\'s own speed');
  assert.truthy(/if \(!was && this\._speedGate\.tooFast\) this\._showPassengerCard\?\.\(\);/.test(geo), 'the card, once per ride');
  const app = SCENE_SRC;
  assert.truthy(/return this\.isShadowActive\(\) \|\| moss \|\| Combat\.playerDowned\(this\.save\.energy\) \|\| this\.isTooFast\(\);/.test(app),
    'nothing hunts a passenger — ORed into isUnnoticed');
  assert.truthy(/if \(!surface \|\| this\._driftingHome \|\| this\.isTooFast\?\.\(\)\) \{ this\._resetStreetSight\(\); return; \}/.test(app),
    'no street restores, so no trail metres');
  assert.truthy(/handleWorldTap\(sx, sy\) \{\s*if \(this\.isTooFast\?\.\(\)\) \{ this\.flash\('Too fast — on foot only\.', sx, sy\); return; \}/.test(app),
    'no taps, so no pickups');
  assert.lte([...'Too fast — on foot only.'].length, MAP_MSG_MAX, 'the refusal fits a map line');
  assert.truthy(/title: 'Too fast — are you a passenger\?'/.test(app), 'the card asks');
});

test('safety card: full-screen, bold, explicit OK — resume and dusk', () => {
  const app = SCENE_SRC;
  const body = app.slice(app.indexOf('  _showSafetyCard(which) {'));
  const card = body.slice(0, body.indexOf('\n  }\n'));
  assert.truthy(/makeModalShell\('safety-card'/.test(card) && /zIndex: 400/.test(card),
    'the shared shell covers the visible game box above other modals');
  assert.truthy(/art: 'safety_phone'/.test(card), 'both reminders use the safety painting');
  assert.truthy(/setAttribute\('role', 'alertdialog'\)/.test(card), 'safety remains an alert dialog');
  assert.truthy(/font-weight:900/.test(card) && /font-weight:700/.test(card), 'bold');
  assert.truthy(/mkBtn\('OK'/.test(card) && /ok.addEventListener\('click'/.test(card), 'dismissed by OK');
  assert.truthy(/this\._safetyOnResume\?\.\(Date\.now\(\) - this\._hiddenAt\)/.test(SCENE_GEO_SRC), 'on resume');
  assert.truthy(/this\._showSafetyCard\('dusk'\)/.test(app), 'and at dusk');
  assert.truthy(/this\._tickTraps\(dt\);\s*this\._tickSafetyReminders\(\);/.test(app), 'the dusk check ticks');
  // Every reminder says it: the stick, never the street.
  const cards = /const SAFETY_CARDS = (\{[\s\S]*?\n\});/.exec(app)?.[1];
  assert.truthy(cards, 'the card copy is one table');
  const table = new Function(`return ${cards};`)();
  assert.eq(Object.keys(table).sort().join(','), 'dusk,resume', 'the reminders only: the opening message is the loading screen');
  for (const [k, c] of Object.entries(table)) {
    assert.truthy(c.lines.some((l) => /stick/i.test(l) && /(never|not).*street|street.*(never|not)/i.test(l)), `${k}: use the stick, never the street`);
  }
});

// THE OPENING SAFETY MESSAGE IS THE LOADING SCREEN (owner, Sep 2026): the
// player reads it while the wagon packs, and the Go to my location tap is its
// acknowledgement — a card over the freshly loaded map got tapped away unread.
test('launch safety: the STAY SAFE message is the loading screen, acknowledged by the location CTA', () => {
  const html = INDEX_HTML_SRC;
  const box = /<div id="bootload"[\s\S]*?<div class="bar">/.exec(html)?.[0];
  assert.truthy(box, 'the boot overlay box');
  const safety = /<div id="safety" class="game-modal"[\s\S]*?<\/button>/.exec(box)?.[0];
  assert.truthy(safety, 'the message and its CTA are one #safety block (removed together once answered)');
  assert.truthy(/STAY SAFE/.test(safety), 'headed STAY SAFE');
  const lines = [...safety.matchAll(/<div class="warn-line">([\s\S]*?)<\/div>/g)].map((m) => m[1].replace(/<[^>]*>/g, ''));
  assert.truthy(lines.length >= 3, `the full message, not a one-liner (${lines.length})`);
  assert.truthy(lines.some((l) => /stick/i.test(l) && /(never|not).*street|street.*(never|not)/i.test(l)), 'use the stick, never the street');
  assert.truthy(lines.some((l) => /driving|cycling/i.test(l)), 'not while driving');
  assert.truthy(lines.some((l) => /private|prohibited/i.test(l)), 'keep out of private and prohibited places');
  // Only the game's own risks: no general heat advice.
  assert.falsy(lines.some((l) => /water|hot day/i.test(l)), 'no heat and water line');
  assert.truthy(/<button id="safety-dismiss">Go to my location<\/button>\s*$/.test(safety), 'the CTA closes the message');
  // The heading keeps the warning colour; emphasis belongs to key instructions.
  assert.truthy(/#safety \.warn-title \{[^}]*font: 900[^}]*#ff8c3b/.test(html), 'a bold orange heading');
  // The warning sign is its own span, drawn well over the heading's size:
  // left inline, the monospace fallback's ⚠ is a third of the lettering.
  assert.truthy(/<span class="warn-sign" aria-hidden="true">⚠<\/span>STAY SAFE/.test(safety), 'the sign is its own span before the words');
  const signPx = Number(/#safety \.warn-sign \{[^}]*font-size: (\d+)px/.exec(html)?.[1]);
  const titlePx = Number(/#safety \.warn-title \{[^}]*font: 900 (\d+)px/.exec(html)?.[1]);
  assert.truthy(signPx >= titlePx * 1.6, `the sign (${signPx}px) is well over the heading (${titlePx}px)`);
  // And no second opening card once the map is up.
  assert.falsy(/_showSafetyCard\('launch'\)/.test(SCENE_SRC), 'no launch card after the map loads');
  // The loading view holds for the answer, however ready the game is.
  assert.truthy(/if \(document\.getElementById\('safety'\)\) \{ held = true; return; \}/.test(html), 'the overlay waits on the CTA');
});

test('tips: real-world safety stays direct', () => {
  const tip = re => PLAY_TIPS.find(t => re.test(t));
  assert.truthy(tip(/game pauses.*travel/i), 'travelling pauses play');
  assert.truthy(tip(/safely on foot/i), 'only play safely on foot');
  assert.truthy(tip(/pavement.*busy road/i), 'stay beside the road');
  assert.truthy(tip(/Never enter the road/i), 'never enter traffic to collect');
  assert.truthy(tip(/carry water/i), 'water in heat');
  assert.falsy(PLAY_TIPS.some(t => /bike rack|lends you a bike/i.test(t)), 'the courier offers magic, not a bike');
});

})();

test('safety card: resume and dusk keep their own copy, painted shell and OK dismissal', () => {
  const start = SCENE_SRC.indexOf('  _showSafetyCard(which) {');
  const method = SCENE_SRC.slice(start, SCENE_SRC.indexOf('\n  }\n', start) + 4);
  const cards = /const SAFETY_CARDS = (\{[\s\S]*?\n\});/.exec(SCENE_SRC)[1];
  const element = () => ({ style: {}, attrs: {}, children: [], handlers: {},
    appendChild(c) { this.children.push(c); },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, cb) { this.handlers[k] = cb; },
    remove() { this.removed = true; },
  });
  const doc = { getElementById: () => ({}), createElement: element };
  const K = new Function('document', 'window', `const SAFETY_CARDS = ${cards}; return class { ${method} };`)(doc, {});
  for (const which of ['resume', 'dusk']) {
    const s = new K(), wrap = element(), box = element();
    let options, mounted = false;
    s.makeModalShell = (id, opts) => {
      assert.eq(id, 'safety-card'); options = opts;
      return { wrap, box, mount: () => { mounted = true; },
        mkBtn: label => Object.assign(element(), { textContent: label }) };
    };
    s._showSafetyCard(which);
    assert.truthy(mounted);
    assert.eq(options.art, 'safety_phone');
    assert.eq(options.zIndex, 400);
    assert.eq(wrap.attrs.role, 'alertdialog');
    assert.eq(wrap.attrs['aria-modal'], 'true');
    const copy = box.children.map(c => c.textContent).join('\n');
    assert.truthy(copy.includes(which === 'resume' ? 'Welcome back.' : 'Stay on lit pavements'));
    assert.truthy(copy.includes('Out of reach? Use the stick — never the street.'));
    assert.truthy(copy.includes('OK'));
    assert.eq(wrap.handlers.pointerup, undefined);
    assert.eq(wrap.handlers.click, undefined);
    box.children.find(c => c.textContent === 'OK').handlers.click({ stopPropagation() {} });
    assert.truthy(wrap.removed);
  }
});
