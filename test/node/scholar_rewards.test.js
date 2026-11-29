// Book Club (Scholar): unified onto standard stall shop selling tomes unlocked
// every SCHOLAR_BOOKS_PER_PRIZE Books read.
(function () {
  function method(name) {
    const start = SCENE_SRC.indexOf('\n  ' + name + '(');
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    return new Function('return ({' + SCENE_SRC.slice(start, end + 4) + '})')()[name];
  }

  test('scholar shop: unlocks tomes every 3 Books read and delegates to _presentStallOffer', () => {
    const shelf = Macros.scholarShelf();
    assert.eq(shelf.length, 9, 'all 9 tomes remain on the Book Club shelf');
    assert.eq(Macros.scholarStock({ booksRead: 0 }).length, 0);
    assert.eq(Macros.scholarStock({ booksRead: 2 }).length, 0);
    assert.eq(Macros.scholarStock({ booksRead: 3 }).join(), shelf[0]);
    assert.eq(Macros.scholarStock({ booksRead: 6 }).join(), shelf.slice(0, 2).join());
    assert.eq(Macros.scholarStock({ booksRead: 100 }).length, shelf.length);

    const _presentScholar = method('_presentScholar');
    const messages = [], stalls = [];
    const scene = {
      save: { booksRead: 1, inv: [], money: 200 },
      showMessageModal(m) { messages.push(m); },
      _presentStallOffer(sx, sy, opts) { stalls.push(opts); },
    };
    _presentScholar.call(scene, 0, 0, { id: 'school-1' }, { kind: 'shop', art: 'booth_scholar_intro' });
    assert.eq(messages.length, 1, 'before 3 Books, shows progress message');
    assert.includes(messages[0].body, '2 more Books');
    assert.eq(stalls.length, 0);

    scene.save.booksRead = 6;
    _presentScholar.call(scene, 0, 0, { id: 'school-1' }, { kind: 'shop', art: 'booth_scholar_intro' });
    assert.eq(stalls.length, 1, 'with tomes unlocked, opens standard stall counter');
    assert.eq(stalls[0].items.join(), shelf.slice(0, 2).join());
    assert.eq(Macros.scholarLoaned(scene.save, shelf[0]), 0, 'no loan ledger');
  });
})();
