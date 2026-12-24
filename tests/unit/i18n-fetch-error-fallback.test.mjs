// tFetchError(err, { fallback, namespaces }) (public/js/i18n.js): der gemeinsame
// Kern der Fehlertexte einer Aktion — bekannter Server-Code (zuerst in den
// Namensräumen der Karte, dann `error.*`, mit params), sonst der Satz der Aktion
// (`fallback`), auch bei Netzfehler. Ohne Optionen bleibt tFetchError unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
globalThis.fetch = async (url) => {
  const loc = /\/(\w+)\.json$/.exec(String(url))[1];
  const body = readFileSync(resolve(ROOT, 'public/js/i18n', `${loc}.json`), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(body) };
};
const de = JSON.parse(readFileSync(resolve(ROOT, 'public/js/i18n/de.json'), 'utf8'));
const { configureI18n, tFetchError } = await import('../../public/js/i18n.js');
await configureI18n('de');

const httpErr = (status, body) => Object.assign(new Error(`HTTP ${status}`), {
  status, code: body?.error_code || null, body,
});
const FALLBACK = 'docxExport.error.createFailed';

test('bekannter Code schlägt den Fallback, mit params', () => {
  assert.equal(tFetchError(httpErr(404, { error_code: 'NOT_FOUND' }), { fallback: FALLBACK }), de['error.NOT_FOUND']);
});

test('unbekannter Code, Netzfehler, leere Antwort → Fallback der Aktion', () => {
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(tFetchError(httpErr(400, { error_code: 'X_UNBEKANNT' }), { fallback: FALLBACK }), de[FALLBACK]);
  } finally { console.warn = warn; }
  assert.equal(tFetchError(Object.assign(new TypeError('Failed to fetch'), { status: 0 }), { fallback: FALLBACK }), de[FALLBACK]);
  assert.equal(tFetchError(httpErr(500, null), { fallback: FALLBACK }), de[FALLBACK]);
  assert.equal(tFetchError(null, { fallback: FALLBACK }), de[FALLBACK]);
});

test('Namensraum der Karte vor error.*', () => {
  assert.notEqual(de['pdfExport.error.NOT_FOUND'], de['error.NOT_FOUND']);
  assert.equal(
    tFetchError(httpErr(404, { error_code: 'NOT_FOUND' }), { namespaces: ['pdfExport.error'], fallback: FALLBACK }),
    de['pdfExport.error.NOT_FOUND'],
  );
});

test('ohne Optionen: Netzfehler bleibt common.networkError', () => {
  assert.equal(tFetchError(Object.assign(new TypeError('x'), { status: 0 })), de['common.networkError']);
});

test('jobErrorText: Fehler-Key des Jobs mit params, sonst Fallback, ohne Job unknownError', async () => {
  const { jobErrorText } = await import('../../public/js/i18n.js');
  assert.equal(jobErrorText({ error: 'error.NOT_FOUND' }), de['error.NOT_FOUND']);
  assert.equal(jobErrorText({ error: null }, FALLBACK), de[FALLBACK]);
  assert.equal(jobErrorText(null, FALLBACK), de[FALLBACK]);
  assert.equal(jobErrorText(undefined), de['common.unknownError']);
  const withParams = Object.keys(de).find(k => k.startsWith('job.error.') && /\{max\}/.test(de[k]));
  assert.ok(withParams);
  assert.match(jobErrorText({ error: withParams, errorParams: { max: 4321 } }), /4321/);
});

test('tLive: ohne Alpine wie tRaw; mit Store liest es den Store (Reaktivität)', async () => {
  const { tLive, tRaw } = await import('../../public/js/i18n.js');
  assert.equal(tLive('common.networkError'), tRaw('common.networkError'));
  const reads = [];
  globalThis.Alpine = { store: () => new Proxy({ uiLocale: 'de', unitTerm: 'abschnitt' }, {
    get(o, k) { reads.push(k); return o[k]; },
  }) };
  try {
    assert.equal(tLive('common.networkError'), de['common.networkError']);
    assert.ok(reads.includes('uiLocale'), 'liest uiLocale aus dem Store');
  } finally { delete globalThis.Alpine; }
});
