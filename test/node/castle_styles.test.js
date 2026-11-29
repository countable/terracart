(function () {
  test('castle materials: restoration preserves identity and restores light across every material', () => {
    const luma = c => ((c >> 16) * 0.299 + ((c >> 8) & 255) * 0.587 + (c & 255) * 0.114);
    for (const id of CastleStyles.ids) {
      const lit = CastleStyles.get(id), old = CastleStyles.get(id, false);
      assert.eq(lit.id, old.id);
      assert.eq(lit.towerFrame, old.towerFrame);
      assert.gt(luma(lit.floor), luma(old.floor) * 1.06, `${id}: floor still signals condition`);
      assert.gt(luma(old.floor), luma(old.stone.BODY) + 20, `${id}: floor contrasts with masonry`);
      for (const [a, b] of [...Object.keys(lit.stone).map(k => [lit.stone[k], old.stone[k]]), ...Object.keys(lit.wood).map(k => [lit.wood[k], old.wood[k]])]) {
        assert.gt(luma(a), luma(b) * 1.12, `${id}: condition stays visible`);
        assert.gte(luma(b), luma(a) * 0.78, `${id}: unclaimed stone remains readable`);
      }
    }
  });
  test('castle materials: stable identity selects four families, with an unguarded bastion', () => {
    const found = new Set();
    for (let i = 0; i < 50; i++) {
      const key = `castle_${i}`;
      const first = CastleStyles.get(key);
      assert.eq(first, CastleStyles.get(key), 'material descriptor is reused');
      assert.eq(first.id, CastleStyles.variantFor(key), 'tower and wall choose identical family');
      found.add(first.id);
    }
    assert.eq(found.size, 4);
    for (const id of ['bastion', 'ruin', 'archive']) assert.eq(CastleStyles.get(id).guards, false);
    assert.eq(CastleStyles.get('citadel').guards, true);
    assert.eq(CastleStyles.get('citadel').questType, null);
    assert.eq(CastleStyles.get('bastion').questType, 'kill');
    assert.eq(CastleStyles.get('ruin').questType, 'hunt');
    assert.eq(CastleStyles.get('archive').questType, 'deliver');
    assert.eq(CastleStyles.get('citadel').name, 'Citadel');
    assert.eq(CastleStyles.ids.includes('mended'), false);
  });
})();


test('castle materials: Archive quest variety preserves the four existing style assignments', () => {
  const jobs = new Set();
  assert.eq(CastleStyles.ids.length, 4);
  for (let i = 0; i < 200; i++) {
    const key = 'castle_' + i;
    let hash = 0x811c9dc5;
    for (const ch of key) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193);
    const expected = ['citadel', 'ruin', 'bastion', 'archive'][(hash >>> 0) % 4];
    assert.eq(CastleStyles.variantFor(key), expected, 'historical castle hash is unchanged');
    const verb = CastleStyles.questTypeFor(key, expected);
    assert.eq(verb, CastleStyles.questTypeFor(key, expected), 'stable on reload');
    if (expected === 'archive') jobs.add(verb);
    else assert.eq(verb, CastleStyles.get(expected).questType);
  }
  assert.eq([...jobs].sort().join(), 'deliver,luxury', 'real generated Archives reach both jobs');
});
