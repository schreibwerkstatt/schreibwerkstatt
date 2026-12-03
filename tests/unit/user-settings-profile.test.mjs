// «Profil & Einstellungen»: Region folgt der UI-Sprache, solange keine gesetzt
// ist (utils/format.js); ausstehende Theme-/Sprachwahl übersteht einen
// gescheiterten PATCH (app/pending-prefs.js); Default-Buchtyp unabhängig von
// der Default-Sprache; Cmd+S je Reiter (user-settings.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(repo, p), 'utf8');

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const { configureLocaleRegion, localeTag, effectiveRegion } = await import('../../public/js/utils/format.js');
const { persistPref, pendingPrefs, flushPendingPrefs } = await import('../../public/js/app/pending-prefs.js');
const { userSettingsMethods } = await import('../../public/js/user-settings.js');

test('ohne explizite Region folgt das Locale jedem Sprachwechsel', () => {
  configureLocaleRegion('');
  assert.equal(localeTag('de'), 'de-CH');
  assert.equal(localeTag('en'), 'en-US');
  assert.equal(effectiveRegion('en'), 'US');
  configureLocaleRegion('GB');
  assert.equal(localeTag('en'), 'en-GB');
  assert.equal(effectiveRegion('de'), 'GB');
  configureLocaleRegion('');
});

test('Boot und Profil geben die ROHE Region weiter, nicht die abgeleitete', () => {
  assert.match(read('public/js/app/app-init.js'), /configureLocaleRegion\(cfg\.userSettings\?\.default_region \|\| ''\)/);
  assert.match(read('public/js/user-settings.js'), /configureLocaleRegion\(this\.userSettingsDefaultRegion \|\| ''\)/);
  assert.match(read('public/js/i18n.js'), /defaultRegion = effectiveRegion\(locale\)/);
});

test('gescheiterter PATCH bleibt ausstehend, Erfolg räumt ihn', async () => {
  mem.clear();
  const calls = [];
  let ok = false;
  globalThis.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); return { ok }; };
  assert.equal(await persistPref('a@x', 'theme', 'dark'), false);
  assert.deepEqual(pendingPrefs('a@x'), { theme: 'dark' });
  assert.deepEqual(pendingPrefs('b@x'), {}, 'anderes Konto erbt nichts');
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  assert.equal(await persistPref('a@x', 'locale', 'en'), false);
  assert.deepEqual(pendingPrefs('a@x'), { theme: 'dark', locale: 'en' });
  ok = true;
  globalThis.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); return { ok }; };
  assert.equal(await flushPendingPrefs('a@x'), true);
  assert.deepEqual(calls.at(-1), { theme: 'dark', locale: 'en' });
  assert.deepEqual(pendingPrefs('a@x'), {});
});

test('Boot: ausstehender Wert gewinnt gegen den Server und wird erneut geschickt', () => {
  const src = read('public/js/app/app-init.js');
  assert.match(src, /pending\.locale \|\| cfg\.userSettings\?\.locale/);
  assert.match(src, /pending\.theme \|\| cfg\.userSettings\?\.theme/);
  assert.match(src, /flushPendingPrefs\(email\)/);
  assert.match(read('public/js/app/app-chrome.js'), /persistPref\([^)]*'theme'/);
  assert.match(read('public/js/i18n.js'), /persistPref\([^)]*'locale'/);
});

function shellStore() {
  return {
    promptConfig: { buchtypen: {
      de: { roman: { label: 'Roman' }, kurzgeschichte: { label: 'Kurzgeschichte' } },
      en: { roman: { label: 'Novel' } },
    } },
  };
}

test('Sprachwechsel der Vorgabe behält einen gültigen Buchtyp, verwirft einen ungültigen', () => {
  globalThis.Alpine = { store: () => shellStore() };
  const card = { ...userSettingsMethods, userSettingsDefaultLanguage: 'de', userSettingsDefaultBuchtyp: 'roman', userSettingsDefaultRegion: 'CH' };
  card.onUserSettingsDefaultLanguageChange('en');
  assert.equal(card.userSettingsDefaultBuchtyp, 'roman');
  assert.equal(card.userSettingsDefaultRegion, 'US');
  card.userSettingsDefaultBuchtyp = 'kurzgeschichte';
  card.onUserSettingsDefaultLanguageChange('en');
  assert.equal(card.userSettingsDefaultBuchtyp, '');
});

test('Buchtyp-Zeile hängt nicht an der Default-Sprache', () => {
  const html = read('public/partials/user-settings-general.html');
  const row = html.slice(0, html.indexOf("profile.defaultBuchtyp"));
  const lastRow = row.slice(row.lastIndexOf('<div x-id'));
  assert.doesNotMatch(lastRow, /x-show="userSettingsDefaultLanguage"/);
});

test('Cmd+S auf «KI-Zugang» speichert den KI-Zugang, sonst «Allgemein»', async () => {
  const done = [];
  const card = {
    ...userSettingsMethods,
    userSettingsTab: 'ai', aiAccessEnabled: true, aiAccessBusy: false,
    userSettingsSaving: false, userSettingsLoading: false,
    userSettingsSaveDisabled: () => false,
    aiAccessSave: () => done.push('ai'),
    saveUserSettings: () => done.push('general'),
  };
  card.userSettingsSaveShortcut();
  card.aiAccessBusy = true;
  card.userSettingsSaveShortcut();
  card.userSettingsTab = 'general';
  card.userSettingsSaveShortcut();
  assert.deepEqual(done, ['ai', 'general']);
  assert.match(read('public/partials/user-settings.html'), /save: \(\) => userSettingsSaveShortcut\(\)/);
});
