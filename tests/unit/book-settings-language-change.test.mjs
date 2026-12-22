// Sprachwechsel im Reiter «Buch» der Bucheinstellungen
// (public/js/book/book-settings/settings.js#onBookSettingsLanguageChange):
// Region springt auf den Default der Sprache, ein Buchtyp, den es in der neuen
// Sprache gibt, bleibt stehen — sonst verlöre ein Blog beim Wechsel auf Englisch
// seinen Typ (Sync-Reiter weg, Buchtyp-Block fehlt in den Prompts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window = globalThis.window || { __app: { t: (k) => k } };
globalThis.Alpine = { store: () => ({ promptConfig: { buchtypen: {
  de: { blog: { label: 'Blog' }, nurde: { label: 'Nur DE' } },
  en: { blog: { label: 'Blog' } },
} } }) };
const { settingsMethods } = await import('../../public/js/book/book-settings/settings.js');

test('Sprachwechsel behält einen gültigen Buchtyp, verwirft einen ungültigen', () => {
  const card = { ...settingsMethods, bookSettingsLanguage: 'de', bookSettingsRegion: 'CH', bookSettingsBuchtyp: 'blog' };
  card.onBookSettingsLanguageChange('en');
  assert.equal(card.bookSettingsBuchtyp, 'blog');
  assert.equal(card.bookSettingsRegion, 'US');
  card.bookSettingsBuchtyp = 'nurde';
  card.onBookSettingsLanguageChange('en');
  assert.equal(card.bookSettingsBuchtyp, '');
  card.onBookSettingsLanguageChange('de');
  assert.equal(card.bookSettingsRegion, 'CH');
});

test('Sprach-Radio ruft den Handler, statt den Buchtyp zu leeren', () => {
  const html = readFileSync(new URL('../../public/partials/book-settings-book.html', import.meta.url), 'utf8');
  assert.match(html, /@radio-change="onBookSettingsLanguageChange\(\$event\.detail\)"/);
  assert.doesNotMatch(html, /bookSettingsBuchtyp = ''/);
});
