// Story beats and deferred ceremonies open via the normal modal queue as soon
// as no dialog is up (no 3-second floating #story-badge Story Hold).
(function () {
  const app = SCENE_SRC;
  const lift = (sig) => {
    const start = app.indexOf('\n  ' + sig);
    const end = start < 0 ? -1 : app.indexOf('\n  }\n', start);
    assert.truthy(start > 0 && end > start, `found ${sig} in app.js`);
    return app.slice(start + 1, end + 4);
  };
  const SRC = ['_enqueueCeremony(kind, open, { key, hold, defer = false } = {}) {',
    '_drainCeremonies() {', '_storyHeld() {'].map(lift).join('\n');

  function mkScene() {
    const K = new Function(`return class { ${SRC} }`)();
    const s = new K();
    s.save = {};
    s.depth = 0; s.playerM = { x: 0, y: 0 }; s.startWorldM = { x: 0, y: 0 }; s.inHomeRing = () => true;
    s.busy = false;
    s._dialogOpen = () => s.busy;
    s.opened = [];
    s.story = (label) => (done) => { s.opened.push(label); s.busy = true; s._close = () => { s.busy = false; done(); }; return true; };
    return s;
  }

  test('story queue: floating #story-badge and 3s Story Hold are removed', () => {
    assert.falsy(/STORY_IDLE_MS|STORY_BADGE_CSS|_tickStoryHold|_syncStoryBadge|_noteInteraction/.test(app),
      'no 3s floating story hold badge remains in app.js');
    assert.truthy(/_syncModalGate\?\.\(\);\s*this\._drainBadgeStories\(\);/.test(app),
      'the gate tick drains ceremonies directly without a story hold');
  });

  test('story queue: stories open immediately in priority order when no dialog is up', () => {
    const s = mkScene();
    s.busy = true;
    s._enqueueCeremony('story', s.story('first sale'));
    s._enqueueCeremony('prize', s.story('trail prize'));
    s._enqueueCeremony('receipt', s.story('receipt'));
    assert.eq(s.opened.length, 0, 'waits while another dialog is open');
    s.busy = false;
    s._drainCeremonies();
    assert.eq(s.opened.join(','), 'receipt', 'receipt opens first');
    s._close();
    assert.eq(s.opened.join(','), 'receipt,trail prize', 'then prize');
    s._close();
    assert.eq(s.opened.join(','), 'receipt,trail prize,first sale', 'then story immediately with no 3s hold');
  });

  test('story queue: luxury memories open immediately when screen is clear and wait when busy or suppressed', () => {
    const s = mkScene();
    MemoryStory.enqueue(s.save, 1, 'Living like a Neighbour', 'luxury:4');
    s.showMessageModal = panel => { s.opened.push(panel); };
    s.busy = true;
    assert.falsy(MemoryStory.drain(s), 'busy dialog holds memory');
    s.busy = false;
    assert.truthy(MemoryStory.drain(s), 'clear screen opens memory immediately');
    assert.eq(s.opened[0].title, 'Living like a Neighbour');
    assert.truthy(s.opened[0].mustAcknowledge);
  });

  test('story queue: sandbox skipStory still suppresses unprompted panels', () => {
    const prev = window.__sandboxSkipStory;
    const s = mkScene();
    try {
      window.__sandboxSkipStory = true;
      assert.truthy(s._storyHeld());
      assert.truthy(MemoryStory.storyHeld(s));
      window.__sandboxSkipStory = false;
      assert.falsy(s._storyHeld());
    } finally { window.__sandboxSkipStory = prev; }
  });
})();
