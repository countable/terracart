// Pirates are rich hostile encounters (battle cries + coin-stealing blows),
// without an unsolicited mid-walk toll/parley modal.
(function (root) {
  'use strict';
  const HIT_COINS = 5;
  const SPEECH_MS = 8000;
  const LINES = ['Arr!', 'Shiver me timbers!'];

  function say(scene, c) {
    if ((!isPirate(c) && c?.kind !== 'pirate_mercenary') || !scene.flashAtWorld) return false;
    const now = Date.now();
    if (now < (c._pirateSpeechAt || 0)) return false;
    const line = c._pirateSpeechLine || 0;
    scene.flashAtWorld(LINES[line % LINES.length], c.x, c.y);
    c._pirateSpeechLine = line + 1;
    c._pirateSpeechAt = now + SPEECH_MS;
    return true;
  }

  function isPirate(c) { return !!c && !!Combat.monster(c.kind)?.pirate; }
  function isCollector(c) { return !!c?.debtCollector; }
  function onHit(scene, c) {
    if (!isPirate(c) || Combat.isPacified(c) || Combat.isCharmed(c) || !(scene.save.money > 0)) return 0;
    // Use the purse's normal loss/feedback path without a thief's daily satiation.
    return typeof scene._losePlayerCoins === 'function' ? scene._losePlayerCoins(HIT_COINS) : 0;
  }
  function sync() {}
  function present() { return false; }
  function tick() {}

  root.Pirates = { HIT_COINS, SPEECH_MS, LINES, isPirate, isCollector, say, onHit, sync, present, tick };
})(typeof window !== 'undefined' ? window : globalThis);
