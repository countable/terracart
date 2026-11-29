// Drive the shipping limiter and lifecycle methods without a Phaser/DOM boot.
(function () {
  const start = APP_JS_SRC.indexOf('function installFrameCadence(loop) {');
  const end = APP_JS_SRC.indexOf('\n}\n', start) + 2;
  const install = new Function(`return (${APP_JS_SRC.slice(start, end)});`)();

  const limiterAt = PHASER_SRC.indexOf('stepLimitFPS:function(');
  const timeStepSource = PHASER_SRC.slice(PHASER_SRC.lastIndexOf('initialize:function(', limiterAt),
    PHASER_SRC.indexOf('t.exports=', limiterAt));

  function vendorMethod(name, clock) {
    const marker = `${name}:function(`;
    const start = timeStepSource.indexOf(marker);
    assert.gte(start, 0, `Phaser still exports ${name}; review adapter on vendor updates`);
    const from = start + name.length + 1;
    let at = timeStepSource.indexOf('{', from), depth = 1;
    while (depth && ++at < timeStepSource.length) {
      if (timeStepSource[at] === '{') depth++;
      else if (timeStepSource[at] === '}') depth--;
    }
    return new Function('window', `return (${timeStepSource.slice(from, at + 1)});`)({ performance: clock });
  }

  function driver(limit = 30, adapted = true) {
    let time = 0;
    const calls = [], clock = { now: () => time };
    const loop = {
      hasFpsLimit: limit > 0, _limitRate: limit > 0 ? 1000 / limit : 0,
      now: 0, lastTime: 0, time: 0, startTime: 0, frame: 0, delta: 0,
      smoothStep: true, _target: 1000 / 60, _min: 200, _coolDown: 0,
      inFocus: true, deltaHistory: Array(10).fill(1000 / 60), deltaIndex: 0,
      deltaSmoothingMax: 10, panicMax: 120, actualFps: 60,
      nextFpsUpdate: 1000, framesThisSecond: 0,
      callback: (t, delta) => calls.push({ t, delta }),
    };
    for (const name of ['stepLimitFPS', 'step', 'smoothDelta', 'updateFPS', 'resetDelta', 'focus', 'pause', 'resume'])
      loop[name] = vendorMethod(name, clock);
    if (adapted) install(loop);
    return {
      loop, calls,
      advance(ms) { time += ms; (loop.hasFpsLimit ? loop.stepLimitFPS : loop.step).call(loop, time); },
      skip(ms) { time += ms; },
      now: () => time,
    };
  }

  for (const hz of [60, 90, 120, 53]) {
    test(`frame cadence: ${hz} Hz retains 30/s through clustered display jitter`, () => {
      const d = driver();
      let lastCount = 0;
      for (let i = 0; i < hz * 20; i++) {
        // Sustained faster/slower runs defeat the old +1 fps threshold slack.
        d.advance(1000 / hz + (i % 60 < 30 ? -2 : 2));
        assert.lte(d.calls.length - lastCount, 1, 'at most one game step per display frame');
        lastCount = d.calls.length;
      }
      assert.inRange(d.calls.length, Math.floor(d.now() * 30 / 1000), Math.floor(d.now() * 30 / 1000) + 1);
      const delivered = d.calls.reduce((sum, call) => sum + call.delta, 0);
      assert.lt(Math.abs(delivered - d.calls[d.calls.length - 1].t), 1e-6,
        'callback elapsed time neither loses nor double-counts the scheduling remainder');
      assert.lt(Math.abs(delivered + d.loop.delta - d.now()), 1e-6, 'pending time remains in Phaser delta');
      assert.eq(d.loop.frame, hz * 20, 'original display-frame bookkeeping still runs');
      assert.eq(d.loop.lastTime, d.now());
      assert.eq(d.loop.time, d.now());
      assert.eq(d.loop._limitRate, 1000 / 30, 'temporary gate never escapes a frame');
    });
  }

  test('frame cadence: the phase adapter stays honest on a 120 Hz display', () => {
    const d = driver(30);
    let lastCount = 0;
    for (let i = 0; i < 480; i++) {
      d.advance(1000 / 120);
      assert.lte(d.calls.length - lastCount, 1, 'at most one game step per 8.3ms display tick');
      lastCount = d.calls.length;
    }
    assert.inRange(d.calls.length, 119, 120, 'four display ticks deliver each 30 fps game step');
    const delivered = d.calls.reduce((sum, call) => sum + call.delta, 0);
    assert.lt(Math.abs(delivered + d.loop.delta - d.now()), 1e-6,
      'callbacks and pending phase preserve all 120 Hz elapsed time');

    const reset = driver(30);
    reset.advance(20);
    reset.loop.resetDelta();
    reset.advance(20);
    assert.eq(reset.calls.length, 0, 'resetDelta discarded the pre-reset scheduling debt');
    reset.advance(14);
    assert.eq(reset.calls.length, 1, 'a fresh 33.3ms interval becomes due normally');
    assert.eq(reset.calls[0].delta, 34, 'the callback receives only post-reset elapsed time');
  });

  test('frame cadence: a long stall delivers elapsed time once without catch-up bursts', () => {
    const d = driver();
    d.advance(10);
    d.advance(400);
    assert.eq(d.calls.length, 1);
    assert.eq(d.calls[0].delta, 410);
    for (let i = 0; i < 10; i++) d.advance(1);
    assert.eq(d.calls.length, 1, 'missed deadlines do not turn into rapid catch-up frames');
    d.advance(20);
    assert.eq(d.calls.length, 2);
    assert.eq(d.calls[1].delta, 30, 'the old remainder is not delivered a second time');
  });

  test('frame cadence: focus and resume discard background time and scheduling debt', () => {
    for (const action of ['focus', 'resume']) {
      const d = driver();
      d.advance(25);
      d.loop.pause();
      d.skip(60000);
      d.loop[action]();
      d.advance(10);
      assert.eq(d.calls.length, 0, `${action} cleared the pre-background scheduling phase`);
      d.advance(25);
      assert.eq(d.calls.length, 1);
      assert.eq(d.calls[0].delta, 35, `${action} does not advance the game by the background minute`);
    }
  });

  test('frame cadence: 120 Hz housekeeping keeps its 3 Hz wall-clock rate', () => {
    assert.includes(APP_JS_SRC, 'const HOUSEKEEPING_POLL_MS = 1000 / 3;',
      'one elapsed-time interval owns the modal/story backstop cadence');
    assert.includes(APP_JS_SRC,
      'this._housekeepingMs = (this._housekeepingMs || 0) + Math.max(0, dtMs);');
    assert.includes(APP_JS_SRC, 'this._housekeepingMs %= HOUSEKEEPING_POLL_MS;',
      'long frames keep phase but cannot trigger catch-up bursts');
    assert.falsy(APP_JS_SRC.includes('_modalGateTick'),
      'the old step-count throttle would run four times as often at 120 Hz');
    assert.includes(APP_JS_SRC, 'WorldGen.noteSliceFrameTargetMs?.(1000 / displayFps);',
      'Phaser display cadence reaches the tile-slice controller');
  });

  test('frame cadence: a story pause steps at 10/s and the cap returns after it', () => {
    const d = driver();
    for (let i = 0; i < 60; i++) d.advance(1000 / 60);
    const before = d.calls.length;
    assert.inRange(before, 29, 31);
    // Set from inside a step, as the scene does: the gate must not restore the old interval.
    d.loop.callback = (t, delta) => { d.calls.push({ t, delta }); d.loop.setStepFps(10); };
    d.advance(1000 / 60); d.advance(1000 / 60);
    assert.eq(d.loop._limitRate, 100, 'the slower interval survives the step that set it');
    d.loop.callback = (t, delta) => d.calls.push({ t, delta });
    const slowFrom = d.calls.length, t0 = d.now();
    for (let i = 0; i < 120; i++) d.advance(1000 / 60);
    assert.inRange(d.calls.length - slowFrom, 19, 21, 'two seconds at 10 steps/s');
    const delivered = d.calls.slice(slowFrom).reduce((sum, call) => sum + call.delta, 0);
    assert.lt(Math.abs(delivered + d.loop.delta - (d.now() - t0)), 20, 'elapsed time is delivered, not dropped');
    d.loop.setStepFps(240);
    assert.eq(d.loop._limitRate, 1000 / 30, 'a rate past the cap cannot raise the cadence');
    d.loop.setStepFps(10); d.loop.setStepFps(0);
    const fastFrom = d.calls.length;
    for (let i = 0; i < 60; i++) d.advance(1000 / 60);
    assert.inRange(d.calls.length - fastFrom, 29, 31, 'the cap returns');
    assert.includes(APP_JS_SRC, 'setStepFps?.(this._storyPause ? STORY_PAUSE_FPS : 0)');
    const uncapped = driver(0, false); install(uncapped.loop);
    assert.eq(uncapped.loop.setStepFps, undefined, '?fps=0 stays uncapped through a story');
  });

  test('frame cadence: ?fps=0 keeps every 120 Hz display frame', () => {
    const d = driver(0, false), original = d.loop.stepLimitFPS, reset = d.loop.resetDelta;
    install(d.loop);
    assert.eq(d.loop.stepLimitFPS, original);
    assert.eq(d.loop.resetDelta, reset);
    assert.eq(d.loop.smoothStep, true);
    for (let i = 0; i < 120; i++) d.advance(1000 / 120);
    assert.eq(d.calls.length, 120, 'the sanctioned 120 fps path does not install a limiter');
    assert.lt(Math.abs(d.calls[d.calls.length - 1].t - 1000), 1e-6,
      'the uncapped path reaches one honest second without skipping a callback');
    assert.lt(Math.abs(d.loop.time - 1000), 1e-6, 'Phaser time keeps the display clock');
  });
})();
