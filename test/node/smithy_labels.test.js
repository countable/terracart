// THE SMITHY SAYS WHICH SIDE IS THE PRICE, AND "FORGE" IS AN ACTION.
//
// The modal's category is SMITHY (FORGE is the tab and button action), and
// both smithy offers caption the price "You give", which showOfferModal
// renders in place of the "for" row so the paying side is explicit.
//
// app.js needs Phaser, so this is pinned as source text (the MODAL_KINDS row
// and showOfferModal itself in modal_shell.js).

(function () {
const app = SCENE_SRC;

test('smithy: the modal category is Smithy, so Forge names only the action', () => {
  const m = SCENE_SRC.match(/\n  forge:\s*\{ icon: '🔨', label: '([^']+)'[,\s}]/);
  assert.truthy(m, 'MODAL_KINDS.forge row');
  assert.eq(m[1], 'Smithy', 'category label');
  // The key stays `forge` — every call site and tools/modal_audit.js pin it.
  // Neither offer carries a flavour title: the chip and the tab say it. Both
  // present through the one recipe counter (scene_shops.js
  // _presentRecipeOffer), whose default kind is the smithy's.
  const counter = app.match(/\n  _presentRecipeOffer\([^\n]*\) \{[\s\S]*?\n  \}/)?.[0];
  assert.truthy(counter && /kind: 'forge',\n      costLabel: 'You give',\n      \.\.\.modal,/.test(counter),
    'the recipe counter keys forge');
  assert.truthy(/this\._presentRecipeOffer\(sx, sy, \{\n      recipe: recipeFor\(target\),\n      cancelLabel: 'Leave',\n      get: Rewards\.tapHTML\(\{ kind: 'item', id: target \}, smithyPreviewHTML\(/.test(app), 'the smelt offer rides it, untitled');
  assert.truthy(/this\._presentRecipeOffer\(sx, sy, \{\n      recipe,\n      cancelLabel: 'Later',\n      get: Rewards\.tapHTML\(offer, smithyPreviewHTML\(iconHtml, name\)\),/.test(app), 'the forge offer rides it, untitled');
  assert.falsy(/title: 'Forge/.test(app), 'no forge offer carries a title');
});

test('smithy: showOfferModal renders getLabel / costLabel captions, costLabel replacing the "for" row', () => {
  assert.truthy(/showOfferModal\(\{[^}]*forLabel = 'for', getLabel, costLabel,[^}]*\}\)/.test(SCENE_SRC),
    'the params exist');
  assert.truthy(/if \(getLabel\) box\.appendChild\(mkCaption\(getLabel\)\);\n    const getCss/.test(SCENE_SRC),
    'the receive caption sits directly above the get line');
  // (Priced choice cards — the wreck's build pick — skip the caption first:
  // their one cost line is the caption; see showOfferModal's `priced`.)
  assert.truthy(/if \(hasCost\) \{\n      if \(priced\) \{\n[^}]*\} else if \(costLabel\) \{\n        box\.appendChild\(mkCaption\(costLabel\)\);\n      \} else if \(forLabel\) \{\n        SceneModals\._el\('div', \{ css: 'opacity:\.85;margin:6px 0 4px', text: forLabel, parent: box \}\);/.test(SCENE_SRC),
    'the give caption stands in for the "for" row, never beside it');
});

// The received item is a big picture over its name (smithyPreviewHTML), so a
// "You receive" caption over it was clutter; the price keeps its caption.
test('smithy: both the Forge and the Smelt offer caption the price', () => {
  // The caption is the recipe counter's (one `costLabel: 'You give'`), so
  // every recipe offer carries it — the smelt and the forge both ride it.
  const shops = ENERGY_WRITE_SOURCES['scene_shops.js'];
  assert.eq((shops.match(/costLabel: 'You give',/g) || []).length, 1, 'captioned once, in the counter');
  assert.truthy(/acceptLabel: 'Smelt',/.test(shops) && /acceptLabel: 'Forge',/.test(shops), 'both offers are recipe offers');
  assert.eq((shops.match(/this\._presentRecipeOffer\(/g) || []).length, 3, 'forge, smelt and brewing use the shared recipe presenter');
});
})();
