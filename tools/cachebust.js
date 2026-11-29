// Cache-bust derivation — each script/stylesheet `?v=` is a hash of that file's
// bytes, and sw.js's SHELL_VERSION is a hash of the whole resulting list.
//
// Why: a hand-bumped `?v=` left combat.js at a stale URL, so returning
// players' HTTP cache served old combat.js bytes to a refetched app.js that
// called Combat.playerDowned ("not a function", invisible on a cold cache).
// Bumping SHELL_VERSION does not reach it: the HTTP cache under the service
// worker still matches the identical URL.
//
// A hand-typed counter cannot be right by construction: it records what
// somebody remembered, not what changed, and a merge that resolves index.html
// picks one side's number for a file whose content is now BOTH sides'. So the
// number is derived instead — the `roadOverlayWidthM` discipline pointed at
// the tags. What ships and what the URL claims are one value read twice:
//
//   node tools/cachebust.js            # check: names every stale tag, exits 1
//   node tools/cachebust.js --write    # rewrite game/review HTML + sw.js
//
// The check is wired into tools/shell_audit.js, so `node test/node/run.js`
// fails on drift rather than shipping it. A merge cannot collide two numbers,
// because the hash follows the merged content.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const INDEX = 'index.html';
const REVIEW = 'tools/map-review.html';
const SW = 'sw.js';

// Eight hex characters of sha256. Long enough that two of this repo's modules
// colliding is not a thing that happens, short enough to read in a URL bar.
const HASH_LEN = 8;

const readFile = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The bytes, not the text — a file is stale if a single byte of it moved.
function hashOf(rel) {
  return crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, rel)))
    .digest('hex')
    .slice(0, HASH_LEN);
}

// A URL index.html loads from our own origin. A CDN URL isn't ours to version
// (and isn't ours to cache — sw.js filters the same way).
function isOwn(url) {
  return !/^[a-z]+:\/\//i.test(url) && !url.startsWith('//');
}

// The versioned URL for one script or stylesheet path: `src/combat.js` → `src/combat.js?v=<hash>`.
// Anything that is not a same-origin .js/.css we can read is handed back untouched,
// so a future non-script <script src> can't be mangled into a 404.
function versioned(url, directory = '.') {
  const file = url.split('?')[0];
  if (!isOwn(url) || !/\.(js|css)$/.test(file)) return url;
  const rel = path.join(directory, file);
  if (!fs.existsSync(path.join(ROOT, rel))) return url;
  return `${file}?v=${hashOf(rel)}`;
}

// index.html with every script URL rewritten to its content hash. Covers the
// plain <script src> tags, the high-priority script preloads, and app.js, which
// the boot gate injects from APP_SRC rather than a tag. One versioner keeps a
// preload and the later request on the same cache key.
function expectedIndex(html = readFile(INDEX), directory = '.') {
  const versionedHtml = html
    .replace(/(<script[^>]+src=["'])([^"']+)(["'])/g,
      (_, a, url, b) => a + versioned(url, directory) + b)
    .replace(/(<link(?=[^>]*\brel=["']preload["'])(?=[^>]*\bas=["']script["'])[^>]+\bhref=["'])([^"']+)(["'][^>]*>)/g,
      (_, a, url, b) => a + versioned(url, directory) + b)
    .replace(/(<link(?=[^>]*\brel=["']stylesheet["'])[^>]+\bhref=["'])([^"']+)(["'][^>]*>)/g,
      (_, a, url, b) => a + versioned(url, directory) + b)
    .replace(/(APP_SRC\s*=\s*['"])([^'"]+)(['"])/,
      (_, a, url, b) => a + versioned(url, directory) + b)
    .replace(/(SANDBOX_SRCS\s*=\s*\[)([\s\S]*?)(\])/,
      (_, a, body, b) => a + body.replace(/(['"])([^'"]+)(['"])/g,
        (__, q1, url, q2) => q1 + versioned(url, directory) + q2) + b);
  // Only resource URLs/media participate in SHELL_VERSION, never this inline
  // value itself. Passing the URLs explicitly avoids recursive derivation.
  return versionedHtml.replace(/(window\.__shellVersion\s*=\s*')[^']*(')/,
    (_, a, b) => a + expectedShellVersion(shellUrls(versionedHtml)) + b);
}

function documentVersion(html = readFile(INDEX)) {
  return (html.match(/window\.__shellVersion\s*=\s*'([^']*)'/) || [])[1];
}
function documentVersionProblem(html, want) {
  const has = documentVersion(html);
  return has === want ? null : `index.html __shellVersion ${has} → ${want}`;
}

// Every same-origin script URL the expected index.html asks for, in order.
function scriptUrls(html = expectedIndex()) {
  const urls = [];
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) urls.push(m[1]);
  const app = html.match(/APP_SRC\s*=\s*['"]([^'"]+)['"]/);
  if (app) urls.push(app[1]);
  return urls.filter(isOwn);
}

// Stylesheets participate in the same shell generation and immutable cache.
// Keep execution order isolated in scriptUrls for boot/harness consumers.
function stylesheetUrls(html = expectedIndex()) {
  return [...html.matchAll(/<link(?=[^>]*\brel=["']stylesheet["'])[^>]+\bhref=["']([^"']+)["'][^>]*>/g)]
    .map(match => match[1]).filter(isOwn);
}
function shellUrls(html = expectedIndex()) {
  return [...scriptUrls(html), ...stylesheetUrls(html)];
}

// Script preloads are fetch hints rather than execution requests, so they stay
// out of the worker's ordered shell list. They still use the same version rule:
// a stale hint downloads bytes the later script URL cannot reuse.
function scriptPreloadUrls(html = expectedIndex()) {
  const urls = [];
  for (const m of html.matchAll(/<link(?=[^>]*\brel=["']preload["'])(?=[^>]*\bas=["']script["'])[^>]+\bhref=["']([^"']+)["'][^>]*>/g)) {
    if (isOwn(m[1])) urls.push(m[1]);
  }
  return urls;
}

// All shipped media, including DOM-only icons and deferred story art. Embed
// hashes in the worker so media changes also trigger its browser update check.
function assetHashes() {
  const out = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(png|webp|jpe?g|gif|svg|ico|mp3|ogg|wav|woff2?)$/i.test(rel)) out[rel] = hashOf(rel);
    }
  }
  walk('assets');
  return out;
}
function assetManifestHash() {
  return crypto.createHash('sha256').update(JSON.stringify(assetHashes())).digest('hex').slice(0, HASH_LEN);
}

// SHELL_VERSION is derived from that list, so it moves whenever any module's
// hash, stylesheet hash or media bytes move. Unchanged resources retain their individual
// content-addressed cache keys across these shell generations.
function expectedShellVersion(urls = shellUrls()) {
  const h = crypto.createHash('sha256').update(urls.join('\n') + '\n' + assetManifestHash()).digest('hex').slice(0, HASH_LEN);
  return `shell-${h}`;
}

function expectedSw(sw = readFile(SW), version = expectedShellVersion()) {
  return sw.replace(/(const SHELL_VERSION = ')[^']*(')/, `$1${version}$2`)
    .replace(/\/\* ASSET_HASHES_START \*\/[\s\S]*?\/\* ASSET_HASHES_END \*\//,
      '/* ASSET_HASHES_START */\nconst ASSET_HASHES = ' + JSON.stringify(assetHashes(), null, 2) + ';\n/* ASSET_HASHES_END */');
}

// Every tag whose ?v= disagrees with the file it points at, as { url, want }.
// The empty array is the whole pass condition.
// Read with matchAll rather than a replace callback: replace hands the FULL
// match in first, so a (a, url, b) callback silently hashes the `<script src="`
// prefix instead of the URL and reports everything clean.
function staleTags() {
  const out = [];
  for (const page of [INDEX, REVIEW]) {
    const html = readFile(page);
    const urls = new Set([...shellUrls(html), ...scriptPreloadUrls(html)]);
    for (const url of urls) {
      const want = versioned(url, path.dirname(page));
      if (want !== url) out.push({ page, url, want });
    }
  }
  return out;
}

function check() {
  const problems = [];
  for (const { page, url, want } of staleTags()) {
    problems.push(`${page}: ${url} → ${want}`);
  }
  const sw = readFile(SW);
  if (!sw.includes('/* ASSET_HASHES_START */') || !sw.includes('/* ASSET_HASHES_END */')) {
    problems.push('sw.js is missing generated asset hash markers');
  }
  if (sw !== expectedSw(sw)) problems.push('sw.js asset manifest/version needs refresh');
  const want = expectedShellVersion();
  const documentProblem = documentVersionProblem(readFile(INDEX), want);
  if (documentProblem) problems.push(documentProblem);
  const has = (sw.match(/const SHELL_VERSION = '([^']*)'/) || [])[1];
  if (has !== want) problems.push(`sw.js SHELL_VERSION ${has} → ${want}`);
  return problems;
}

// A merge that conflicts on a ?v= tag or on SHELL_VERSION leaves both sides
// inside git's markers, and hashing the tags on each side rewrites them both
// while the markers stay — an index.html that renders '<<<<<<< HEAD' as text
// and an sw.js that is a syntax error. It shipped that way once (Sep 2026:
// the tests passed, since nothing looked). The markers are the merge's to
// resolve (keep either side; the hash follows the merged bytes), so --write
// refuses to touch a file that still carries them, and the audit fails on it.
const CONFLICT_MARKER = /^(<<<<<<< |=======$|>>>>>>> )/m;
function conflictMarkers() {
  return [INDEX, REVIEW, SW].filter((f) => CONFLICT_MARKER.test(readFile(f)));
}

function write() {
  const marked = conflictMarkers();
  if (marked.length) {
    throw new Error(`merge conflict markers in ${marked.join(', ')} — resolve them (keep either side) `
      + 'and run node tools/cachebust.js --write again');
  }
  const html = expectedIndex();
  const changedHtml = html !== readFile(INDEX);
  if (changedHtml) fs.writeFileSync(path.join(ROOT, INDEX), html);
  // Review modules used unversioned URLs, so an already-active game worker
  // could pair current HTML with cached controls from before its last edit.
  // Hash their relative URLs too; this bypasses even an older worker's cache.
  const review = expectedIndex(readFile(REVIEW), path.dirname(REVIEW));
  const changedReview = review !== readFile(REVIEW);
  if (changedReview) fs.writeFileSync(path.join(ROOT, REVIEW), review);
  const sw = expectedSw(readFile(SW), expectedShellVersion(shellUrls(html)));
  const changedSw = sw !== readFile(SW);
  if (changedSw) fs.writeFileSync(path.join(ROOT, SW), sw);
  return { changedHtml, changedReview, changedSw };
}

// ── Audit ──────────────────────────────────────────────────────────────────
// Node scope (fs + crypto), so these are CHECKS wired into test/node/run.js
// the way the sprite and shell audits are — the *.test.js sandbox has no
// require(). The first check IS the enforcement; the rest pin the derivation
// under it, because that check can only be as good as the function it asks:
// a `versioned()` that quietly skipped files would leave the audit passing
// over exactly the drift it exists to catch.
const CHECKS = [
  {
    name: 'cache-bust: no merge conflict marker survives in versioned HTML or sw.js',
    run() {
      const marked = conflictMarkers();
      if (marked.length) throw new Error(`conflict markers left in ${marked.join(', ')}`);
      if (!CONFLICT_MARKER.test('a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> x\n')) {
        throw new Error('the marker test does not see a marker');
      }
      if (CONFLICT_MARKER.test('a === b\n  // ======= a rule of equals signs\n')) {
        throw new Error('the marker test fires on ordinary text');
      }
    },
  },
  {
    name: 'cache-bust: every ?v= matches the bytes of the file it points at',
    run() {
      const problems = check();
      if (problems.length) {
        throw new Error(`${problems.length} stale cache-bust(s) — the old URL still serves the `
          + `old file to anyone who has it: ${problems.join(', ')}. `
          + 'fix: node tools/cachebust.js --write');
      }
    },
  },
  {
    name: 'cache-bust: every same-origin script carries a version',
    run() {
      const urls = scriptUrls();
      if (urls.length < 20) throw new Error(`found ${urls.length} scripts — the scanner is broken`);
      const bare = urls.filter((u) => !/\?v=[0-9a-f]+$/.test(u));
      if (bare.length) {
        throw new Error(`unversioned script(s): ${bare.join(', ')} — an unversioned URL never invalidates`);
      }
    },
  },
  {
    name: 'cache-bust: map review scripts resolve relative to the tool and carry current content hashes',
    run() {
      const urls = scriptUrls(readFile(REVIEW));
      for (const file of ['game-loader.js', 'map-review-gameplay-layer.js', '../src/gameplay_tiers.js']) {
        const url = urls.find(u => u.split('?')[0] === file);
        if (!url || url !== versioned(file, 'tools')) throw new Error(`stale review dependency: ${file}`);
      }
      if (urls.some(url => !/\?v=[0-9a-f]{8}$/.test(url))) throw new Error('unversioned review script');
      const relative = expectedIndex('<script src="../src/gameplay_tiers.js"></script>', 'tools');
      if (!relative.includes(`../src/gameplay_tiers.js?v=${hashOf('src/gameplay_tiers.js')}`)) {
        throw new Error('parent-relative classifier does not share the game content hash');
      }
    },
  },
  {
    name: 'cache-bust: boot script preloads share the executed scripts content versions',
    run() {
      const urls = scriptPreloadUrls(readFile(INDEX));
      for (const file of ['vendor/phaser.js', 'src/app.js']) {
        const url = urls.find((u) => u.split('?')[0] === file);
        if (!url) throw new Error(`${file} has no boot preload`);
        if (versioned(url) !== url) throw new Error(`${url} does not match ${versioned(url)}`);
      }
    },
  },
  {
    // The whole point of the derivation: the number follows the CONTENT. A
    // counter records what somebody remembered instead, which is what drifted.
    // On a scratch file, never a real module — a suite that rewrites src/ can
    // leave a half-restored source behind if it dies mid-check.
    name: 'cache-bust: a changed byte changes the version, and the same bytes hash the same',
    run() {
      const rel = 'tools/.cachebust_probe.js';
      const abs = path.join(ROOT, rel);
      try {
        fs.writeFileSync(abs, '// probe\n');
        const was = versioned(rel);
        if (!/\?v=[0-9a-f]+$/.test(was)) throw new Error(`probe got no version: ${was}`);
        if (versioned(rel) !== was) throw new Error('two reads of one unchanged file disagreed');
        fs.writeFileSync(abs, '// probe changed\n');
        if (versioned(rel) === was) throw new Error(`${rel} kept ${was} after its bytes changed`);
        fs.writeFileSync(abs, '// probe\n');
        if (versioned(rel) !== was) throw new Error('restoring the bytes did not restore the version');
      } finally {
        fs.rmSync(abs, { force: true });
      }
    },
  },
  {
    name: 'cache-bust: stylesheet-only edits change URLs and the shell without changing script order',
    run() {
      const rel = 'tools/.cachebust_probe.css';
      const abs = path.join(ROOT, rel);
      const html = `<script src="src/util.js"></script><link href='${rel}?v=old' rel='stylesheet'>`
        + '<link rel="stylesheet" href="https://cdn.example.com/theme.css">';
      try {
        fs.writeFileSync(abs, 'body { color: silver; }');
        const first = expectedIndex(html);
        const firstStyles = stylesheetUrls(first);
        if (firstStyles.length !== 1 || firstStyles[0] !== versioned(rel)) throw new Error('stylesheet scanner missed local CSS or included CDN');
        if (!first.includes('https://cdn.example.com/theme.css')) throw new Error('CDN stylesheet was rewritten');
        const shell = expectedShellVersion(shellUrls(first));
        fs.writeFileSync(abs, 'body { color: gold; }');
        const second = expectedIndex(html);
        if (stylesheetUrls(second)[0] === firstStyles[0]) throw new Error('CSS kept its old content URL');
        if (expectedShellVersion(shellUrls(second)) === shell) throw new Error('CSS-only edit did not invalidate worker');
        if (scriptUrls(first).join() !== scriptUrls(second).join()) throw new Error('CSS changed script execution order');
        if (expectedIndex(second) !== second) throw new Error('stylesheet versioning is not idempotent');
      } finally { fs.rmSync(abs, { force: true }); }
    },
  },
  {
    name: 'cache-bust: changed media changes the worker generation without script edits',
    run() {
      const rel = 'assets/.cachebust_probe.png';
      const abs = path.join(ROOT, rel);
      try {
        fs.writeFileSync(abs, 'media bytes one');
        const first = expectedShellVersion(['script.js?v=12345678']);
        const hash = assetHashes()[rel];
        if (!hash) throw new Error('media missing from asset hash map');
        fs.writeFileSync(abs, 'media bytes two');
        if (assetHashes()[rel] === hash) throw new Error('changed media retained its hash');
        if (expectedShellVersion(['script.js?v=12345678']) === first) throw new Error('media change did not update worker');
      } finally { fs.rmSync(abs, { force: true }); }
    },
  },
  {
    // Not ours to version, and not ours to cache — sw.js filters the same way.
    name: 'cache-bust: a CDN url is left alone',
    run() {
      for (const u of ['https://cdn.example.com/x.js', '//cdn.example.com/x.js']) {
        if (versioned(u) !== u) throw new Error(`${u} was rewritten`);
      }
    },
  },
  {
    name: 'cache-bust: source, data-table and stylesheet edits advance the exposed shell version',
    run() {
      const files = ['tools/.cachebust_source_probe.js', 'tools/.cachebust_data_probe.js', 'tools/.cachebust_style_probe.css'];
      const html = "<script>window.__shellVersion = 'stale';</script>"
        + files.slice(0, 2).map(file => `<script src="${file}"></script>`).join('')
        + `<link rel="stylesheet" href="${files[2]}">`;
      try {
        for (const file of files) fs.writeFileSync(path.join(ROOT, file), '/* first */');
        const first = expectedIndex(html), initialVersion = documentVersion(first);
        if (initialVersion !== expectedShellVersion(shellUrls(first))) throw new Error('document and worker derivations disagree');
        if (expectedIndex(first) !== first) throw new Error('exposed version derivation is not idempotent');
        for (const file of files) {
          fs.writeFileSync(path.join(ROOT, file), '/* changed */');
          if (documentVersion(expectedIndex(html)) === initialVersion) throw new Error(`${file} did not advance exposed shell version`);
          fs.writeFileSync(path.join(ROOT, file), '/* first */');
          if (documentVersion(expectedIndex(html)) !== initialVersion) throw new Error(`${file} restore changed the generation`);
        }
      } finally { for (const file of files) fs.rmSync(path.join(ROOT, file), { force: true }); }
    },
  },
  {
    name: 'cache-bust: document version drift is rejected and generated cache loads before worldgen',
    run() {
      const html = expectedIndex(), want = expectedShellVersion(shellUrls(html));
      if (documentVersionProblem(html, want)) throw new Error('derived document was rejected');
      const missing = html.replace(/window\.__shellVersion\s*=\s*'[^']*';?/, '');
      if (!documentVersionProblem(missing, want)) throw new Error('missing document version passed the audit');
      const stale = html.replace(/(window\.__shellVersion\s*=\s*')[^']*(')/, '$1shell-stale$2');
      if (!documentVersionProblem(stale, want)) throw new Error('stale document version passed the audit');
      if (expectedIndex(stale) !== html) throw new Error('document version drift did not repair');
      const urls = scriptUrls(html).map(url => url.split('?')[0]);
      const worldgen = urls.indexOf('src/worldgen.js');
      if (urls[worldgen - 1] !== 'src/generated_tile_cache.js') throw new Error('generated cache must load immediately before worldgen');
      if (html.indexOf('window.__shellVersion') > html.indexOf('<script src="src/')) throw new Error('version was exposed after game modules');
    },
  },
  {
    name: 'cache-bust: tools inherit the fetched document version before loading game modules',
    async run() {
      const vm = require('vm'), html = expectedIndex(), want = documentVersion(html), loaded = [];
      if (!/^shell-[0-9a-f]{8}$/.test(want)) throw new Error('test document has no valid shell generation');
      const context = { window: {}, fetch: async () => ({ text: async () => html }),
        document: { createElement: () => ({}), head: { appendChild(script) {
          if (context.window.__shellVersion !== want) throw new Error('tool module loaded before its document generation');
          loaded.push(script.src); script.onload();
        } } } };
      vm.runInNewContext(readFile('tools/game-loader.js'), context);
      await context.window.loadGame();
      if (context.window.__shellVersion !== want) throw new Error('tool did not inherit the fetched game document version');
      const before = loaded.findIndex(url => url.split('?')[0] === '../src/generated_tile_cache.js');
      if (before < 0 || !loaded[before + 1]?.startsWith('../src/worldgen.js')) throw new Error('tool changed cache/worldgen module order');
    },
  },
  {
    // SHELL_VERSION is the worker's cache key, derived from the script list so
    // it moves when any module does. Two branches both hand-bumping it to
    // shell-v182 for different content is the collision derivation retires.
    name: 'cache-bust: SHELL_VERSION is derived from scripts and stylesheets',
    run() {
      const has = (readFile(SW).match(/const SHELL_VERSION = '([^']*)'/) || [])[1];
      if (has !== expectedShellVersion()) {
        throw new Error(`sw.js SHELL_VERSION ${has} does not match the resources index.html loads`);
      }
      if (expectedShellVersion(['a.js?v=1']) === expectedShellVersion(['a.js?v=2'])) {
        throw new Error('a changed module left SHELL_VERSION where it was');
      }
    },
  },
];

module.exports = {
  CHECKS, check, write, staleTags, conflictMarkers, expectedShellVersion, scriptUrls, scriptPreloadUrls, stylesheetUrls, shellUrls, expectedIndex,
  versioned, HASH_LEN, assetHashes, assetManifestHash,
};

if (require.main === module) {
  if (process.argv.includes('--write')) {
    const before = check();
    const { changedHtml, changedReview, changedSw } = write();
    if (!changedHtml && !changedReview && !changedSw) console.log('cache-bust: already up to date');
    else {
      for (const p of before) console.log(`  ${p}`);
      console.log(`cache-bust: rewrote ${[changedHtml && INDEX, changedReview && REVIEW, changedSw && SW].filter(Boolean).join(' + ')}`);
    }
  } else {
    const problems = check();
    if (!problems.length) {
      console.log(`cache-bust: ${scriptUrls().length} scripts and ${stylesheetUrls().length} stylesheets, every ?v= matches its file`);
    } else {
      console.log('cache-bust: STALE — a changed module still serving its old URL:');
      for (const p of problems) console.log(`  ${p}`);
      console.log('\nfix: node tools/cachebust.js --write');
      process.exit(1);
    }
  }
}
