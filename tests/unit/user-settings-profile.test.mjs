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

test('Angekommen, aber die Kopie für den nächsten Start ist noch alt: der Wert bleibt ausstehend', async (t) => {
  mem.clear();
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: { controller: {} } }, configurable: true });
  t.after(() => Object.defineProperty(globalThis, 'navigator', had));
  let fresh;
  globalThis.fetch = (url) => (url.startsWith('/config') ? new Promise(res => { fresh = res; }) : Promise.resolve({ ok: true }));
  const sent = persistPref('a@x', 'layout', { asideWidth: 500 });
  await new Promise(r => setTimeout(r));
  assert.deepEqual(pendingPrefs('a@x'), { layout: { asideWidth: 500 } }, 'Neuladen hier behält die Breite');
  fresh({ ok: true });
  assert.equal(await sent, true);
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

// Frisches Modul je Fall: Konto und Vorlauf sind Modulzustand.
let layoutRun = 0;
async function layoutPrefs(t) {
  mem.clear();
  const props = new Map();
  const prevDoc = globalThis.document;
  globalThis.document = { documentElement: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } } };
  t.after(() => { globalThis.document = prevDoc; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); return { ok: true }; };
  return { ...(await import(`../../public/js/app/layout-prefs.js?run=${++layoutRun}`)), props, calls };
}

test('Fensteraufteilung: das Konto gewinnt beim Start, auch über die Kopie eines anderen', async (t) => {
  const { initLayoutPrefs, layoutPref, props } = await layoutPrefs(t);
  mem.set('layout-owner', 'b@x');
  mem.set('sidebar-width', '500');
  mem.set('sidebar-hidden', '1');
  initLayoutPrefs('a@x', { asideWidth: 420, asideStackTop: 62.5 });
  assert.equal(layoutPref('sidebarWidth'), null);
  assert.equal(layoutPref('sidebarHidden'), null);
  assert.deepEqual(Object.fromEntries(props), { '--aside-w-user': '420px', '--aside-stack-top': '62.5%' });
  assert.deepEqual(pendingPrefs('a@x'), {}, 'nichts vom anderen Konto übernommen');
});

test('Fensteraufteilung: bisher nur im Browser Gespeichertes geht einmal ans Konto', async (t) => {
  const { initLayoutPrefs, layoutPref } = await layoutPrefs(t);
  mem.set('sidebar-width', '500');
  mem.set('aside-width', '700');
  assert.equal(initLayoutPrefs('a@x', undefined), false, 'alte /config-Kopie: nichts anfassen');
  assert.equal(layoutPref('sidebarWidth'), 500);
  initLayoutPrefs('a@x', { asideWidth: 420 });
  assert.equal(layoutPref('asideWidth'), 420, 'Konto gewinnt');
  assert.deepEqual(pendingPrefs('a@x'), { layout: { sidebarWidth: 500 } });
});

test('Fensteraufteilung: Verstelltes wird gesammelt geschickt und übersteht einen Fehlschlag', async (t) => {
  const { initLayoutPrefs, setLayoutPref, layoutPref, calls, props } = await layoutPrefs(t);
  setLayoutPref('asideStackTop', 40); // schneller als /config
  initLayoutPrefs('a@x', { asideStackTop: 60, sidebarWidth: 300 });
  assert.equal(layoutPref('asideStackTop'), 40);
  setLayoutPref('sidebarWidth', 310);
  setLayoutPref('sidebarWidth', 320);
  setLayoutPref('sidebarHidden', false);
  assert.equal(props.get('--sidebar-w'), '320px');
  const okFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  t.mock.timers.tick(1000);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(pendingPrefs('a@x').layout, { asideStackTop: 40, sidebarWidth: 320, sidebarHidden: null });
  // Beim nächsten Start gewinnt das Ausstehende gegen den alten Serverwert.
  initLayoutPrefs('a@x', { sidebarWidth: 300, sidebarHidden: true });
  assert.equal(layoutPref('sidebarWidth'), 320);
  assert.equal(layoutPref('sidebarHidden'), null);

  // Während des Schickens erneut verstellt: das Neue bleibt ausstehend.
  globalThis.fetch = async (...a) => { setLayoutPref('sidebarWidth', 333); return okFetch(...a); };
  await flushPendingPrefs('a@x');
  assert.deepEqual(calls, [{ layout: { asideStackTop: 40, sidebarWidth: 320, sidebarHidden: null } }]);
  assert.deepEqual(pendingPrefs('a@x'), { layout: { sidebarWidth: 333 } });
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
