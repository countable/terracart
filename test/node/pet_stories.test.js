(() => {
  function method(signature) {
    const start = SCENE_SRC.indexOf('\n  ' + signature);
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    assert.truthy(start >= 0 && end > start);
    return SCENE_SRC.slice(start + 1, end + 4);
  }
  const Scene = new Function(`return class {
    ${method('_storySplashOnce(key, { art, title, body, okLabel, onDismiss } = {}) {')}
    ${method('addToInv(id, n = 1, silent = false, opts = {}) {')}
    ${method('hatchEgg() {')}
  }`)();
  function scene() {
    const s = new Scene();
    s.save = { inv: [], caught: [], released: [], selSlot: -1 };
    s.modals = [];
    s.iconSpanHTML = (id) => `<span class="icon-${id}"></span>`;
    s._dialogOpen = () => !!document.body?.classList?.contains('modal-open');
    s.showMessageModal = card => s.modals.push(card);
    return s;
  }
  function withDom(fn) {
    const oldBody = document.body;
    let busy = false;
    document.body = { classList: { contains: () => busy } };
    try { fn(value => { busy = value; }); }
    finally { document.body = oldBody; }
  }

  test('pet stories: hatching does not queue a bonded-pet story', () => {
    const s = scene();
    s.save.inv = [{ id: 'egg', count: 1 }]; s.save.eggHatchM = PetStories.EGG_METERS;
    PetStories.hatchEgg(s.save, () => 0);
    assert.falsy(s.save.petStoriesPending);
  });

  test('pet stories: busy dialogs preserve queue through reload; each species opens once with standard portrait', () => withDom(setBusy => {
    let s = scene();
    PetStories.queue(s, 'baby_cat');
    PetStories.queue(s, 'dog');
    setBusy(true);
    assert.falsy(PetStories.drain(s));
    assert.falsy(s.save.storySeen?.['pet:cat']);
    const save = JSON.parse(JSON.stringify(s.save));
    s = scene(); s.save = save;
    setBusy(false);
    assert.truthy(PetStories.drain(s));
    assert.eq(s.modals.length, 1);
    assert.eq(s.modals[0].art, 'pet_story_clearing');
    assert.truthy(s.modals[0].body.includes('assets/portraits/cat.png'), 'uses standard CharacterPortraits portrait');
    assert.eq(s.save.petStoriesPending.join(','), 'dog');
    PetStories.queue(s, 'shiny_cat');
    assert.eq(s.save.petStoriesPending.join(','), 'dog');
    assert.truthy(PetStories.drain(s));
    assert.eq(s.modals[1].art, 'pet_story_clearing');
    assert.truthy(s.modals[1].body.includes('assets/portraits/dog.png'));
    assert.falsy(PetStories.drain(s));
    assert.eq(s.modals.length, 2);
  }));

  test('pet stories: tamed creatures without a dedicated portrait fall back to iconSpanHTML', () => withDom(() => {
    const s = scene();
    PetStories.queue(s, 'goblin');
    assert.truthy(PetStories.drain(s));
    assert.eq(s.modals.length, 1);
    assert.eq(s.modals[0].art, 'pet_story_clearing');
    assert.truthy(s.modals[0].body.includes('icon-goblin'));
  }));

  test('pet stories: modal retry loop drains completed bonds', () => {
    assert.truthy(SCENE_SRC.includes('PetStories.drain(this);'));
  });
})();
