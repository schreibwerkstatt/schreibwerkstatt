// Karten-Verzeichnis: FEATURES und EXCLUSIVE_CARDS (public/js/cards/feature-registry.js)
// sind die einzige Liste. Show-Flags (app-state.js#cardsState), Adressen (Hash-Router)
// und die Tracking-Allowlist (routes/usage.js) leiten sich daraus ab; hier steht, was die
// Registry dafür mitbringen muss, und dass die Ableitung wirkt.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(repo, p), 'utf8');

// ── FEATURES + EXCLUSIVE_CARDS importieren (ESM) ────────────────────────────
const { FEATURES, EXCLUSIVE_CARDS, CARD_ONLY_USAGE } = await import(
  path.join('file://', repo, 'public/js/cards/feature-registry.js')
);

// Flags am echten State-Objekt, nicht am Quelltext.
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { initialLektoratState } = await import(path.join('file://', repo, 'public/js/app/app-state.js'));
const CARDS_STATE_FLAGS = new Set(Object.keys(initialLektoratState()).filter(k => /^show[A-Z]\w*Card$/.test(k)));

// ── Hash-Router-watchers + apply-View-Cases parsen ──────────────────────────
function parseHashRouterFlags() {
  // Der Router ist eine Facade ueber app-hash-router/ (build/apply/setup).
  // Facade + alle Submodule zusammen lesen, damit der Test eine spaetere
  // Umverteilung INNERHALB des Routers ueberlebt und nur dann rot wird, wenn
  // das watchers-Array wirklich verschwindet.
  const dir = 'public/js/app/app-hash-router';
  const src = [
    read('public/js/app/app-hash-router.js'),
    ...fs.readdirSync(path.join(repo, dir))
      .filter(f => f.endsWith('.js'))
      .map(f => read(path.join(dir, f))),
  ].join('\n');
  // watchers-Array in _setupHashRouting.
  const m = src.match(/const\s+watchers\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(m, 'watchers-Array im Hash-Router gefunden');
  const flags = [];
  for (const lineMatch of m[1].matchAll(/['"](show[A-Z]\w+)['"]/g)) {
    flags.push(lineMatch[1]);
  }
  // Karten-Flags kommen per Spread aus dem Register (SSoT) statt als Liste.
  if (/\.\.\.EXCLUSIVE_CARDS\.map\(\s*c\s*=>\s*c\.flag\s*\)/.test(m[1])) {
    for (const c of EXCLUSIVE_CARDS) flags.push(c.flag);
  }
  return new Set(flags);
}

const HASH_WATCHED_FLAGS = parseHashRouterFlags();

// EXCLUSIVE_CARDS ist ein Superset von FEATURES — enthält zusätzlich Karten
// ohne Palette-Eintrag (z.B. kapitelReview via Seitenbaum, userSettings via Avatar).
// Nicht-exklusive Karten + Sentinels werden hier whitelisted.
const NON_EXCLUSIVE_WHITELIST = new Set([
  // Side-Slot-Karten, kein Exklusivitäts-Verhalten:
  'showBookCard',        // Seitenbaum-Buch-Auswahl (immer sichtbar)
  'showEditorCard',      // Editor — gegen-exklusiv via _closeOtherMainCards/selectPage, kein Eintrag
  // Seiten-Chat/-Ideen/Referenz sind kein cardsState-Feld: abgeleitet aus
  // `asideSlot` (app-root-getters.js), darum hier nicht gelistet.
]);

// ──────────────────────────────────────────────────────────────────────────
// Adresse: jede Karte ist verlinkbar, und jede Adresse meint genau eine Karte
// ──────────────────────────────────────────────────────────────────────────

test('Jede Hauptkarte hat genau eine Adresse (hash, topHash oder admin.slug)', () => {
  // Volltextsuche: `#search` oder `#book/<id>/suche`, je nach Suchbereich (app-hash-router/build.js).
  const falsch = EXCLUSIVE_CARDS.filter(c => c.key !== 'search'
    && [c.hash, c.topHash, c.admin?.slug].filter(Boolean).length !== 1).map(c => c.key);
  assert.deepEqual(falsch, [], 'Karte ohne Adresse: kein Link, kein Zurück, Neuladen landet auf der Übersicht');
  for (const feld of [c => c.hash, c => c.topHash, c => c.admin?.slug]) {
    const namen = EXCLUSIVE_CARDS.map(feld).filter(Boolean);
    assert.equal(new Set(namen).size, namen.length, 'Adresse doppelt vergeben: ' + namen.filter((n, i) => namen.indexOf(n) !== i));
  }
});

// ──────────────────────────────────────────────────────────────────────────
// FEATURES ↔ EXCLUSIVE_CARDS (via flag)
// ──────────────────────────────────────────────────────────────────────────

test('Jeder FEATURE (toggle) hat einen EXCLUSIVE_CARDS-Eintrag', () => {
  const exFlags = new Set(EXCLUSIVE_CARDS.map(e => e.flag));
  const toggles = FEATURES.filter(f => f.kind === 'toggle');
  const missing = toggles.filter(f => !exFlags.has(f.flag)).map(f => `${f.key} (${f.flag})`);
  assert.deepEqual(missing, [],
    `FEATURE-Flags fehlen in EXCLUSIVE_CARDS — Exklusivität bricht: ${JSON.stringify(missing)}`);
});

test('EXCLUSIVE_CARDS sind eindeutig (kein Doppel-Eintrag)', () => {
  const seenFlags = new Set();
  const seenKeys = new Set();
  for (const e of EXCLUSIVE_CARDS) {
    assert.ok(!seenFlags.has(e.flag), `EXCLUSIVE_CARDS doppelt: flag=${e.flag}`);
    assert.ok(!seenKeys.has(e.key),   `EXCLUSIVE_CARDS doppelt: key=${e.key}`);
    seenFlags.add(e.flag);
    seenKeys.add(e.key);
  }
});

// ──────────────────────────────────────────────────────────────────────────
// EXCLUSIVE_CARDS.flag ↔ cardsState-Felder (existieren als State)
// ──────────────────────────────────────────────────────────────────────────

test('Jedes EXCLUSIVE_CARDS.flag existiert in cardsState() (app-state.js)', () => {
  const missing = EXCLUSIVE_CARDS.filter(e => !CARDS_STATE_FLAGS.has(e.flag)).map(e => e.flag);
  assert.deepEqual(missing, [],
    `EXCLUSIVE_CARDS-Flags ohne State-Feld: ${JSON.stringify(missing)} — ` +
    `_closeOtherMainCards wirft beim Setzen`);
});

// ──────────────────────────────────────────────────────────────────────────
// cardsState-Flags ↔ EXCLUSIVE_CARDS / Whitelist
// ──────────────────────────────────────────────────────────────────────────

test('Jedes cardsState-Flag ist exklusiv oder explizit whitelisted', () => {
  const exFlags = new Set(EXCLUSIVE_CARDS.map(e => e.flag));
  const orphans = [...CARDS_STATE_FLAGS].filter(
    f => !exFlags.has(f) && !NON_EXCLUSIVE_WHITELIST.has(f),
  );
  assert.deepEqual(orphans, [],
    `cardsState-Flags ohne EXCLUSIVE_CARDS-Eintrag und nicht in Whitelist: ${JSON.stringify(orphans)}. ` +
    `Entweder Eintrag ergänzen oder als Slot-/Sentinel-Flag in NON_EXCLUSIVE_WHITELIST aufnehmen.`);
});

// ──────────────────────────────────────────────────────────────────────────
// Hash-Router-watchers ↔ FEATURES.flag
// ──────────────────────────────────────────────────────────────────────────

test('Jeder FEATURE-Flag (toggle) wird im Hash-Router beobachtet (Deep-Link/Permalink)', () => {
  const toggles = FEATURES.filter(f => f.kind === 'toggle');
  const missing = toggles.filter(f => !HASH_WATCHED_FLAGS.has(f.flag))
    .map(f => `${f.key} (${f.flag})`);
  assert.deepEqual(missing, [],
    `FEATURE-Flags fehlen im Hash-Router-watchers-Array: ${JSON.stringify(missing)} — ` +
    `Permalink stoppt, Browser-Back funktioniert nicht für diese Karte`);
});

test('Hash-Router-watchers haben keinen toten Flag (alle existieren im State)', () => {
  const orphans = [...HASH_WATCHED_FLAGS].filter(f => !CARDS_STATE_FLAGS.has(f));
  // Watchers können auch Nicht-Card-Flags beobachten (selectedBookId, currentPage usw.)
  // Wir prüfen NUR `show*Card`-Flags, da nur die in cardsState leben.
  const cardFlagOrphans = orphans.filter(f => /^show[A-Z]/.test(f));
  assert.deepEqual(cardFlagOrphans, [],
    `Hash-Router beobachtet Card-Flags, die nicht in cardsState existieren: ${JSON.stringify(cardFlagOrphans)}`);
});

// ──────────────────────────────────────────────────────────────────────────
// FEATURE.toggle-Methoden müssen existieren (app-view.js)
// ──────────────────────────────────────────────────────────────────────────

test('Jede FEATURE.toggle-Methode existiert (bespoke in app-view.js/kapitel-review.js oder generiert aus EXCLUSIVE_CARDS)', () => {
  // Hauptkarten-Toggles werden aus EXCLUSIVE_CARDS generiert (siehe
  // appViewMethods in app-view.js). Spezial-Toggles bleiben handgeschrieben.
  const appViewSrc = read('public/js/app/app-view.js');
  const kapitelReviewSrc = read('public/js/book/kapitel-review.js');
  const generatedToggles = new Set(
    EXCLUSIVE_CARDS.filter(e => !e.bespoke && e.toggle).map(e => e.toggle)
  );
  const toggles = FEATURES.filter(f => f.kind === 'toggle');
  const missing = toggles.filter(f => {
    if (generatedToggles.has(f.toggle)) return false;
    const re = new RegExp(`\\b${f.toggle}\\s*\\(\\)\\s*\\{`, 'm');
    return !re.test(appViewSrc) && !re.test(kapitelReviewSrc);
  }).map(f => f.toggle);
  assert.deepEqual(missing, [],
    `FEATURE.toggle-Methoden fehlen (nicht in app-view.js, nicht in kapitel-review.js, nicht in EXCLUSIVE_CARDS-Generator): ${JSON.stringify(missing)}`);
});

// ──────────────────────────────────────────────────────────────────────────
// DEFAULT_RECENT_KEYS sind gültige FEATURE-Keys
// ──────────────────────────────────────────────────────────────────────────

test('DEFAULT_RECENT_KEYS verweisen auf existierende FEATURES', async () => {
  const { DEFAULT_RECENT_KEYS } = await import(
    path.join('file://', repo, 'public/js/cards/feature-registry.js')
  );
  const featureKeys = new Set(FEATURES.map(f => f.key));
  const invalid = DEFAULT_RECENT_KEYS.filter(k => !featureKeys.has(k));
  assert.deepEqual(invalid, [],
    `DEFAULT_RECENT_KEYS verweisen auf nicht existierende Features: ${JSON.stringify(invalid)}`);
});

// ──────────────────────────────────────────────────────────────────────────
// Nutzungsmessung
// ──────────────────────────────────────────────────────────────────────────

test('/usage/track kennt jede Karte aus der Registry', () => {
  const src = read('routes/usage.js');
  assert.match(src, /ALLOWED_KEYS = new Set\(FEATURES\.filter\(f => f\.kind === 'toggle'\)/);
  assert.match(src, /CARD_ONLY_KEYS = new Set\(CARD_ONLY_USAGE\.map\(/);
  const server = createRequire(import.meta.url)('../../lib/esm-bridge.js').featureRegistry();
  assert.equal(server.EXCLUSIVE_CARDS, EXCLUSIVE_CARDS, 'Server liest dieselbe Registry');
});

test('Jede Karte aus CARD_ONLY_USAGE hat ein Label fuer die Admin-Auswertung', () => {
  const missing = CARD_ONLY_USAGE.filter(c => !c.labelKey).map(c => c.key);
  assert.deepEqual(missing, [], 'usageLabel in EXCLUSIVE_CARDS ergaenzen');
});
