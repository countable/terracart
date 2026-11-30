// THE OPENING PLAYS FOR EVERY GAME, not once per device.
//
// A fresh game opens on four story slides, then the safety / "Go to my
// location" CTA, then the how-to card. Whether that has happened is remembered
// in localStorage (`terracart.introSeen`, `terracart.howtoSeen`): per-DEVICE
// storage answering a per-GAME question, so "+ New game" must replay it too.
//
// There is ONE writer of the two keys (`replayOpening`), called by every path
// that boots a game from nothing; a second copy is what drifts. index.html
// needs a DOM, so the wiring is pinned as SOURCE TEXT (as feet_anchor.test.js
// and street_lamps.test.js do).

(function () {
const html = INDEX_HTML_SRC;

const INTRO_KEY = "'terracart.introSeen'";
const HOWTO_KEY = "'terracart.howtoSeen'";
const count = (needle) => html.split(needle).length - 1;

test('opening: the two "seen" keys have exactly ONE writer that clears them', () => {
  const src = html.slice(html.indexOf('function replayOpening() {'),
                         html.indexOf('const STORY_PAN_MS'));
  assert.truthy(src.length > 0, 'index.html declares replayOpening');
  assert.truthy(src.includes(`localStorage.removeItem(${INTRO_KEY})`), 'it clears the story flag');
  assert.truthy(src.includes(`localStorage.removeItem(${HOWTO_KEY})`), 'and the how-to flag');
  // Both keys are cleared in ONE place. A second copy is how "+ New game" and
  // "Reset THIS game" came to disagree about what starting a game means.
  assert.eq(count(`removeItem(${INTRO_KEY})`), 1, 'one place clears the story flag');
  assert.eq(count(`removeItem(${HOWTO_KEY})`), 1, 'and one place clears the how-to flag');
});

test('opening: every path that boots a game from nothing replays it', () => {
  // "+ New game": createSave points the registry at an empty slot and the page
  // reloads into it — a game from nothing, so the opening is due. The call has
  // to come BEFORE the reload that boots it.
  const iNew = html.indexOf("createSave();");
  assert.gt(iNew, 0, 'index.html has a "+ New game" handler');
  const newGame = html.slice(iNew, html.indexOf('buildSavesMenu();', iNew));
  assert.truthy(/replayOpening\(\);\s*\n\s*location\.reload\(\);/.test(newGame),
    '"+ New game" replays the opening, then reloads');
  // "Reset THIS game": the same, through the same writer rather than its own
  // pair of removeItem calls.
  const iReset = html.indexOf("document.getElementById('reset-save')");
  assert.gt(iReset, 0, 'and a "Reset THIS game" handler');
  const reset = html.slice(iReset, html.indexOf('// 2) Map-tile caches.', iReset));
  assert.truthy(/replayOpening\(\);/.test(reset), 'the reset handler asks the same writer');
  assert.eq(count('replayOpening();'), 2, 'two callers — the two ways to start a game from nothing');
});

test('opening: the gate that reads the flag and the line that sets it spell the same key', () => {
  // A typo either way is invisible: the story would replay for ever, or never
  // again. Both ends are pinned against the one key name.
  assert.truthy(html.includes(`freshIntro = !localStorage.getItem(${INTRO_KEY})`),
    'the start flow plays the story when the flag is absent');
  assert.truthy(html.includes(`localStorage.setItem(${INTRO_KEY}, '1')`),
    'and the last slide is what sets it');
  assert.truthy(html.includes(`seen = !!localStorage.getItem(${HOWTO_KEY})`),
    'the how-to card reads its own flag');
  assert.truthy(html.includes(`localStorage.setItem(${HOWTO_KEY}, '1')`),
    'and sets it when the card is closed');
});

test('opening: the FULL sequence is four slides, in order, each with its own art', () => {
  // "Full" is the point of this file: the bug showed as an opening that was
  // partly there (the CTA, then the world) with the story and the how-to
  // missing, so what the sequence IS gets pinned beside the flag that plays it.
  const slides = html.slice(html.indexOf('const STORY_SLIDES = ['), html.indexOf('let __storyStarted'));
  const arts = [...new Set([...slides.matchAll(/assets\/art\/(story_\w+)\.webp/g)].map((m) => m[1]))]
    .filter(stem => !/_frame\d+$/.test(stem) && !stem.endsWith('_close'));
  assert.eq(arts.length, 4, 'four slides');
  assert.eq(arts[0], 'story_compass', 'discovery comes before the dream');
  assert.eq(arts[1], 'story_nightmare', 'the nightmare comes before waking');
  assert.eq(arts[2], 'story_wake', 'then the bed in the ruins');
  assert.eq(arts[3], 'story_wrecks', 'then the neighbourhood');
  assert.truthy(/text: 'That night you enter fitful dreams...', btn: 'wake up', nightmare: true/.test(slides),
    'the call to wake is spoken over the dream, beside its wake-up CTA');
  assert.truthy(/btn: 'Next'/.test(slides) && /btn: "Let's go"/.test(slides),
    'the last slide says where it is going, the first just turns the page');
  // Every banner is a real file with real pixels (the vm sandbox has no fs —
  // webpDims is run.js's bridge, beside the pngDims the item icons use).
  for (const stem of arts) {
    const d = webpDims('assets/art/' + stem + '.webp');
    assert.truthy(d && d.w > 0 && d.h > 0, `assets/art/${stem}.webp exists`);
  }
});

test('opening: opening frame pairs align and describe each slide once', () => {
  for (const stem of ['story_compass', 'story_nightmare', 'story_wake', 'story_wrecks']) {
    const first = webpDims(`assets/art/${stem}.webp`);
    const second = webpDims(`assets/art/${stem}_frame2.webp`);
    assert.truthy(first && second, `${stem}: both animation frames ship`);
    if (stem === 'story_compass' || stem.startsWith('story_nightmare'))
      assert.eq(first.w / first.h, 2 / 3, `${stem}: full-height portrait opening`);
    assert.eq(second.w / second.h, first.w / first.h, `${stem}: frame aspect stays aligned`);
    if (stem !== 'story_nightmare') {
      assert.eq(second.w, first.w, `${stem}: ordinary frames retain matching width`);
      assert.eq(second.h, first.h, `${stem}: ordinary frames retain matching height`);
    }
  }
  assert.eq((html.match(/class="story-frame-next"[^>]*alt="" aria-hidden="true"/g) || []).length, 3,
    'second frames do not repeat descriptions to screen readers');
  assert.truthy(html.includes('animation: story-crossfade 2.4s ease-in-out 750ms forwards;'),
    'ordinary frame pairs pause briefly and dissolve gently once, holding their final frame');
  assert.truthy(/#story \.story-frame-next \{ animation: none; \}/.test(html),
    'reduced motion leaves the first frame still');
});

test('opening: four dragon paintings move during the zoom with no late close shot', () => {
  const slides = html.slice(html.indexOf('const STORY_SLIDES = ['), html.indexOf('let __storyStarted'));
  const nightmare = slides.match(/art: '([^']*nightmare-scene[^']*)'/)?.[1] || '';
  const images = [...nightmare.matchAll(/src="([^"]+)"/g)].map(m => m[1]);
  assert.eq(images.length, 4, 'the dream has exactly four aligned frames');
  const first = webpDims(images[0]);
  for (let i = 0; i < images.length; i++) {
    assert.eq(images[i], `assets/art/story_nightmare${i ? '_frame' + (i + 1) : ''}.webp`);
    const frame = webpDims(images[i]);
    assert.truthy(frame, `frame ${i + 1} ships`);
    assert.eq(frame.w / frame.h, first.w / first.h, 'all dragon paintings share the portrait camera aspect');
    if (i > 0) assert.gte(frame.w, 1024, 'closer paintings retain detail at native resolution');
  }
  assert.eq((nightmare.match(/alt="" aria-hidden="true"/g) || []).length, 3,
    'only the first painting describes the dream to screen readers');
  assert.falsy(html.includes('nightmare-close'), 'no separate late close painting');
  const frameRule = html.match(/#story \.nightmare-frame\s*\{([^}]+)\}/)?.[1] || '';
  assert.truthy(/animation: nightmare-frame-two var\(--nightmare-pan-ms, 13\.333333s\) linear 166\.666667ms both/.test(frameRule),
    'painting transitions share the camera duration and hold their final state');
  assert.truthy(html.includes('const STORY_PAN_MS = 16000 / 1.2;'));
  assert.truthy(html.includes('transform: scale(calc(1 / 1.5));'), 'second painting compensates its measured head scale');
  for (const [n, crop] of [[3, 1.92], [4, 2.112]]) {
    const rule = html.match(new RegExp('#story \\.nightmare-frame:nth-child\\(' + n + '\\) \\{([^}]+)'))?.[1] || '';
    assert.truthy(rule.includes(`transform: scale(calc(1 / ${crop}));`), 'each painted head scale is registered to the shared camera');
  }
  assert.falsy(/@keyframes nightmare-pan[\s\S]*?translate/.test(html.split('#story .wake-camera')[0]),
    'camera stays on the crop anchor without exposing translated image edges');
  const reduced = html.slice(html.indexOf('@media (prefers-reduced-motion: reduce)', html.indexOf('@keyframes nightmare-pan')));
  assert.truthy(/#story \.nightmare-camera,[^}]*#story \.nightmare-frame:nth-child\(n\),[^}]*animation: none/.test(reduced),
    'reduced motion stops both the camera and painting transitions');
});

test('opening: an early app load waits for story dismissal before showing the mode picker', async () => {
  const gate = html.slice(html.indexOf('let freshIntro = false;'), html.indexOf('\n    }\n    // Reset THIS game:'));
  const onboarding = APP_JS_SRC.match(/(?:async )?function runPreBootOnboarding\(launch\) \{[\s\S]*?\n\}/)[0];
  const element = () => ({ style: {}, dataset: {}, append() {}, appendChild() {}, addEventListener() {}, remove() {} });
  for (const hasSafety of [true, false]) {
    const window = {}, safety = hasSafety ? element() : null, shown = [];
    const game = element(), frame = { append: el => shown.push(el.id) };
    let ready, finishStory;
    const document = {
      getElementById: id => ({ game, frame, safety })[id],
      createElement: element,
      addEventListener: (event, cb) => { if (event === 'DOMContentLoaded') ready = cb; },
    };
    new Function('window', 'document', 'localStorage', 'startStory',
      'let __storyPending = false;\n' + gate)(window, document, { getItem: () => null }, cb => { finishStory = cb; });
    const run = new Function('window', 'document', 'loadSave', 'Difficulty', 'Sandbox', 'FloorSandbox',
      onboarding + '\nreturn runPreBootOnboarding;')(window, document, () => ({}), Difficulty, undefined, undefined);
    const pending = run(() => { throw new Error('mode must be chosen first'); });
    ready();
    await Promise.resolve();
    assert.eq(shown.length, 0, 'the mode picker waits while slides are on screen');
    if (safety) assert.eq(safety.style.display, 'none');
    finishStory();
    if (safety) assert.eq(safety.style.display, 'flex');
    await pending;
    assert.eq(shown.join(), 'boot-onboarding');
  }
});
test('opening: wake up is available immediately during the zoom', () => {
  const start = html.indexOf('    const STORY_PAN_MS');
  const end = html.indexOf('    // Is one of the boot overlays', start);
  const source = html.slice(start, end);
  assert.falsy(/wake-reveal|STORY_WAKE_DELAY_MS/.test(html), 'no delayed wake button');
  for (const reduced of [false, true]) {
    const nodes = {};
    for (const id of ['story', 'story-art', 'story-text', 'story-next', 'story-skip']) nodes[id] = {
      style: { setProperty() {} }, classes: new Set(), handlers: {},
      classList: { toggle(key, on) { if (on) nodes[id].classes.add(key); else nodes[id].classes.delete(key); } },
      addEventListener(type, cb) { this.handlers[type] = cb; }, remove() { this.removed = true; },
    };
    let ready, delay, done = false, stored = false;
    const startStory = new Function('document', 'window', 'localStorage', 'setTimeout', 'clearTimeout', source + '\nreturn startStory;')(
      { getElementById: id => nodes[id] }, { matchMedia: () => ({ matches: reduced }) },
      { setItem: () => { stored = true; } }, (cb, ms) => { ready = cb; delay = ms; }, () => {});
    startStory(() => { done = true; });
    const btn = nodes['story-next'], text = nodes['story-text'];
    const click = () => btn.handlers.click({ stopPropagation() {} });
    assert.eq(btn.textContent, 'Next');
    assert.eq(text.textContent, 'You find a strange compass, engraved with dragons and stars.');
    assert.falsy(btn.disabled, 'discovery can advance immediately');
    assert.truthy(nodes.story.classes.has('story-fullscreen'), 'discovery is borderless fullscreen');
    assert.falsy(nodes.story.classes.has('compass-story'), 'discovery precedes the compass panel');
    click();
    assert.eq(btn.textContent, 'wake up');
    assert.truthy(nodes.story.classes.has('nightmare'), 'nightmare gets the opaque backdrop and camera treatment');
    assert.falsy(text.hidden, 'the dream carries the call to wake');
    assert.eq(text.textContent, 'That night you enter fitful dreams...');
    assert.falsy(btn.disabled, 'wake up can advance immediately');
    assert.eq(delay, undefined, 'no button timer');
    click();
    assert.eq(btn.textContent, 'Look around');
    assert.eq(text.textContent, 'You wake with the compass on your quilt. Where the roof should be, there’s sky.');
    assert.falsy(nodes.story.classes.has('nightmare'));
    assert.truthy(nodes.story.classes.has('compass-story'), 'awakening is inside the compass');
    assert.falsy(nodes.story.classes.has('story-fullscreen'), 'awakening leaves fullscreen');
    assert.falsy(btn.classes.has('nightmare-wake'));
    assert.falsy(text.hidden);
    assert.falsy(btn.disabled);
    click();
    assert.eq(btn.textContent, "Let's go");
    assert.truthy(nodes.story.classes.has('compass-story'), 'later opening pages remain in the compass');
    assert.falsy(done);
    click();
    assert.truthy(done && stored && nodes.story.removed);
  }
  // "Skip intro" finishes the opening from the discovery or dream,
  // with its button immediately available.
  for (const skipFromDream of [false, true]) {
    const nodes = {};
    for (const id of ['story', 'story-art', 'story-text', 'story-next', 'story-skip']) nodes[id] = {
      style: { setProperty() {} }, handlers: {}, classList: { toggle() {} },
      addEventListener(type, cb) { this.handlers[type] = cb; }, remove() { this.removed = true; },
    };
    let done = false, stored = false;
    const startStory = new Function('document', 'window', 'localStorage', 'setTimeout', 'clearTimeout', source + '\nreturn startStory;')(
      { getElementById: id => nodes[id] }, { matchMedia: () => ({ matches: false }) },
      { setItem: () => { stored = true; } }, () => {}, () => {});
    startStory(() => { done = true; });
    if (skipFromDream) nodes['story-next'].handlers.click({ stopPropagation() {} });
    nodes['story-skip'].handlers.click({ stopPropagation() {} });
    assert.truthy(done && stored && nodes.story.removed, 'skip ends the opening and marks it seen');
  }
  assert.truthy(/<\/div>\s*<\/div>\s*<button id="story-skip"[^>]*>Skip intro<\/button>\s*<\/div>/.test(html),
    'the skip link sits on the mask itself, after the story panel, not inside it');
  assert.truthy(/prefers-reduced-motion: reduce/.test(html));
});


test('opening: the story waits for the script chain so its first button answers taps', () => {
  // Opened before the ~7 MB of classic scripts parsed, the first slide's
  // button ignored taps for seconds on a phone.
  const gate = html.slice(html.indexOf('if (freshIntro && !window.__skipIntro) {'));
  assert.truthy(/document\.addEventListener\('DOMContentLoaded', \(\) => \{\s*__storyPending = false;\s*startStory\(/.test(gate),
    'the fresh-intro gate starts the story on DOMContentLoaded');
  assert.truthy(html.includes('if (__storyPending) return true;'), 'a pending story holds queued overlays');
});
})();
