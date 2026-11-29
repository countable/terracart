// THE BANK (banks and ATMs — src/macros.js BANK, scene_venues.js _presentBank):
// Unified onto the standard daily visit / service-ledger verb: pays a daily
// vault dividend scaled by recovered memories.
(function () {
  const DAY = 24 * 60 * 60 * 1000;
  const T0 = Date.UTC(2026, 9, 11, 10, 0, 0);
  function method(name) {
    const start = SCENE_SRC.indexOf('\n  ' + name + '(');
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    return new Function('return ({' + SCENE_SRC.slice(start, end + 4) + '})')()[name];
  }
  function fixture(save = {}) {
    const s = {
      save: SaveState.defaults({ inv: [], money: 0, relics: {}, discovered: {}, ...save }),
      offers: [], messages: [], flashes: [], receipts: [],
      showOfferModal(o) { this.offers.push(o); },
      showMessageModal(o) { this.messages.push(o); },
      moneyHTML: n => `<coin>${n}</coin>`, flashLoot() {}, coinIconEl() {},
      flash(t) { this.flashes.push(t); },
      flashAtPlayer(t) { this.flashes.push(t); },
      _finishInventoryChange() {},
      _macroTransaction(kind, body) { this.receipts.push({ kind, body }); },
    };
    s._presentBank = method('_presentBank');
    return s;
  }

  test('bank: banks and ATMs are the bank booth, never a chest or a coin burst', () => {
    for (const cls of ['bank', 'atm']) {
      const o = { kind: 'chest', poiClass: cls, id: cls };
      assert.eq(macroFor(o).kind, 'bank', cls);
      assert.eq(chestLook(o).texKey, 'macro_bank');
      assert.eq(macroFor({ ...o, depth: 1 }), null, 'never underground');
    }
    assert.eq(Macros.KIND_DIALOG.bank.present, '_presentBank');
  });

  test('bank: daily vault dividend scales with memories and gates on the UTC day service ledger', () => {
    const o = { id: 'bank-a' };
    const save = { money: 0, discovered: { a: 1, b: 1, c: 1, d: 1 } };
    assert.eq(Macros.bankDividend({ discovered: {} }), Macros.BANK_BASE);
    assert.eq(Macros.bankDividend(save), Macros.BANK_BASE + 4 * Macros.BANK_PER_MEMORY);
    const first = Macros.bankCollect(save, o, T0);
    assert.truthy(first.ok);
    assert.eq(first.amount, Macros.BANK_BASE + 4 * Macros.BANK_PER_MEMORY);
    assert.eq(save.money, first.amount);
    assert.truthy(Macros.serviceUsedToday(save, o.id, T0));
    const again = Macros.bankCollect(save, o, T0 + 3600e3);
    assert.falsy(again.ok);
    assert.eq(again.why, 'used');
    const tomorrow = Macros.bankCollect(save, o, T0 + DAY);
    assert.truthy(tomorrow.ok, 'available again next UTC day');
    assert.eq(save.money, first.amount * 2);
  });

  test('bank dialog: one-tap daily dividend pays coins, records receipt, then shows wait', () => {
    const s = fixture({ discovered: { a: 1, b: 1 } });
    const o = { kind: 'chest', poiClass: 'bank', id: 'bank-1' };
    s._presentBank(0, 0, o, { kind: 'trade' });
    const offer = s.offers.at(-1);
    const expected = Macros.BANK_BASE + 2 * Macros.BANK_PER_MEMORY;
    assert.includes(offer.get, `<coin>${expected}</coin>`);
    assert.eq(offer.acceptLabel, 'Collect');
    offer.onAccept();
    assert.eq(s.save.money, expected);
    assert.eq(s.receipts.at(-1).kind, 'bank');
    s._presentBank(0, 0, o, { kind: 'trade' });
    assert.truthy(/^Vault closed — \d+[smhd]$/.test(s.flashes.at(-1)), s.flashes.at(-1));
  });
})();
