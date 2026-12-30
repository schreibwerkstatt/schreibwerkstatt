// Zähl-Texte (i18n.js): `tn(key, n)` / `pluralKey(key, n)` wählen `<key>One` bei
// Einzahl nach Intl.PluralRules der UI-Sprache, sonst `<key>`; `{n}` kommt
// locale-formatiert. Drift-Guard: jeder Literal-Key an `tn`/`pluralKey` hat
// beide Formen in beiden Locales — sonst stünde bei n = 1 der rohe Key im UI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_DIR, rel, walk } from './_helpers/scan.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const LOCALES = {
  de: JSON.parse(readFileSync(join(ROOT, 'public/js/i18n/de.json'), 'utf8')),
  en: JSON.parse(readFileSync(join(ROOT, 'public/js/i18n/en.json'), 'utf8')),
};

globalThis.fetch = async (url) => {
  const loc = /\/(\w+)\.json$/.exec(String(url))[1];
  return { ok: true, json: async () => LOCALES[loc] };
};
const { configureI18n, tnRaw, pluralKey } = await import('../../public/js/i18n.js');

test('pluralKey: Einzahl nur bei genau eins (auch negativ), null ist Mehrzahl', async () => {
  for (const loc of ['de', 'en']) {
    await configureI18n(loc);
    assert.equal(pluralKey('x', 1), 'xOne');
    assert.equal(pluralKey('x', -1), 'xOne');
    assert.equal(pluralKey('x', 0), 'x');
    assert.equal(pluralKey('x', 2), 'x');
    assert.equal(pluralKey('x', 1.5), 'x');
  }
});

test('tnRaw: Variante nach Anzahl, {n} locale-formatiert, weitere Platzhalter bleiben', async () => {
  await configureI18n('de');
  assert.equal(tnRaw('sidebar.pagesCount', 1), LOCALES.de['sidebar.pagesCountOne']);
  assert.equal(tnRaw('sidebar.pagesCount', 1200), LOCALES.de['sidebar.pagesCount'].replace('{n}', new Intl.NumberFormat('de-CH').format(1200)));
  await configureI18n('en');
  assert.equal(tnRaw('sidebar.pagesCount', 1200), LOCALES.en['sidebar.pagesCount'].replace('{n}', new Intl.NumberFormat('en-US').format(1200)));
  assert.equal(tnRaw('mystats.bookGoals.pace', 3, { chars: 'X' }).includes('X'), true);
});

test('jeder Literal-Key an tn/pluralKey hat <key> und <key>One in de und en', () => {
  const re = /\b(?:tn|tnRaw|pluralKey)\(\s*'([\w.]+)'/g;
  const missing = [];
  let seen = 0;
  for (const file of walk(PUBLIC_DIR, { ext: /\.(js|html)$/, skipDirs: ['vendor', 'i18n'] })) {
    for (const [, key] of readFileSync(file, 'utf8').matchAll(re)) {
      seen++;
      for (const [loc, msgs] of Object.entries(LOCALES)) {
        for (const k of [key, key + 'One']) if (!(k in msgs)) missing.push(`${loc}: ${k} (${rel(file)})`);
      }
    }
  }
  assert.ok(seen > 10, 'Scanner findet keine Aufrufe mehr');
  assert.deepEqual(missing, []);
});

// Server-Toast-Warnungen (`result.toastWarnings`, app-jobs-core.js#_maybeShowJobToast):
// ein Eintrag mit `n` läuft im Frontend über tn() — beide Formen Pflicht.
test('jeder Server-toastWarnings-Key mit `n` hat <key> und <key>One in de und en', () => {
  const re = /\{\s*key:\s*'([\w.]+)',\s*n:/g;
  const missing = [];
  let seen = 0;
  for (const dir of ['routes', 'lib']) {
    for (const file of walk(join(ROOT, dir), { ext: /\.js$/ })) {
      for (const [, key] of readFileSync(file, 'utf8').matchAll(re)) {
        seen++;
        for (const [loc, msgs] of Object.entries(LOCALES)) {
          for (const k of [key, key + 'One']) if (!(k in msgs)) missing.push(`${loc}: ${k} (${rel(file)})`);
        }
      }
    }
  }
  assert.ok(seen >= 5, 'Scanner findet keine toastWarnings mehr');
  assert.deepEqual(missing, []);
});

// Gegenrichtung: ein Key MIT `<key>One` wird nur über tn/pluralKey gelesen. Ein
// `t('key', { n })` daneben — auch über einen modul-lokalen Helfer wie
// `_t = (k, p) => window.__app.t(k, p)` — griffe die Einzahl nie und zeigte «1 Tage».
// Ausnahme nur, wo `<key>One` ein eigener Text ist und keine Einzahl-Form.
const ONE_IS_OWN_KEY = new Set([
  'blogMeta.image.pick', // pickOne = «Bild {index} als Beitragsbild», kein Zähl-Text
]);
test('ein Key mit <key>One läuft nie über t()/_t()/tRaw()', () => {
  const re = /(?<![\w.])(?:\$app\.|this\.|app\.|window\.__app\??\.)?(?:t|_t|tRaw)\(\s*'([\w.]+)'/g;
  const wrong = [];
  for (const file of walk(PUBLIC_DIR, { ext: /\.(js|html)$/, skipDirs: ['vendor', 'i18n'] })) {
    for (const [, key] of readFileSync(file, 'utf8').matchAll(re)) {
      if (ONE_IS_OWN_KEY.has(key)) continue;
      if (`${key}One` in LOCALES.de) wrong.push(`${key} (${rel(file)})`);
    }
  }
  assert.deepEqual(wrong, []);
});

// Zähl-Texte erkennen: `{n}` am Anfang vor einem Substantiv («{n} Figuren …») oder
// eine Klammer-Mehrzahl neben `{n}` («Figur(en)», «character(s)»). Solche Texte
// brauchen `<key>One` — und damit tn() (Test oben). Geprüft wird je Namensraum,
// der bereits bereinigt ist; ein weiterer kommt dazu, sobald er sauber ist.
const COUNT_TEXT_STRICT = ['figuren.', 'overview.editStatusFinalOpen', 'kapitelReview.dash.scenes', 'kapitelReview.dash.pageFindings'];
const looksLikeCount = (s) => typeof s === 'string' && s.includes('{n}')
  && (/^\{n\} (?!(?:von|of)\b)\p{L}/u.test(s) || /\p{L}\((?:e|en|n|s|r|er|es)\)/u.test(s));
test('Zähl-Texte bereinigter Namensräume haben <key>One in de und en', () => {
  const missing = [];
  for (const [key, de] of Object.entries(LOCALES.de)) {
    if (key.endsWith('One') || !COUNT_TEXT_STRICT.some(p => key.startsWith(p))) continue;
    if (!looksLikeCount(de) && !looksLikeCount(LOCALES.en[key])) continue;
    for (const [loc, msgs] of Object.entries(LOCALES)) if (!(`${key}One` in msgs)) missing.push(`${loc}: ${key}One`);
  }
  assert.deepEqual(missing, []);
});
