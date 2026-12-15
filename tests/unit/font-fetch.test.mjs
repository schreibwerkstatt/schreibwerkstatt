// lib/font-fetch.js: Timeout, Byte-Deckel, In-flight-Dedup, i18n-Fehler,
// Whitelist-Pruefung der Profil-Rollen und das Cache-Verhalten (db/fonts):
//  - veralteter Eintrag wird SOFORT geliefert, die Erneuerung laeuft im
//    Hintergrund (stale-while-revalidate, kein Warten auf das Netz)
//  - ein Cache-Schreibfehler verwirft den erfolgreichen Download nicht
//  - nur echte TTF/OTF-Signaturen werden gecacht
//  - `signal` bricht das Warten des Aufrufers ab
// Netz wird nie beruehrt — fetchFont nimmt einen fetchImpl-Test-Hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('font-fetch');
const require = createRequire(import.meta.url);
require('../../db/migrations');
const { fetchFont, findDisallowedFont, isFontBuffer } = require('../../lib/font-fetch');
const { cacheFont, getCachedFont } = require('../../db/fonts');
const { db } = require('../../db/connection');
const { defaultConfig } = require('../../lib/pdf-export-defaults');

const CSS = "@font-face { src: url(https://fonts.gstatic.com/s/x/v1/abc.ttf) format('truetype'); }";
const TTF = Buffer.from([0, 1, 0, 0, 9, 9]);
const OLD_TTF = Buffer.from([0, 1, 0, 0, 1, 1]);
const NEW_TTF = Buffer.from([0, 1, 0, 0, 2, 2]);

function okRes(body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => buf };
}

function clearCache() { db.prepare('DELETE FROM font_cache').run(); }
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

test('laedt CSS + TTF und cached das Ergebnis', async () => {
  clearCache();
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return okRes(url.includes('googleapis') ? CSS : TTF); };
  const buf = await fetchFont('Lora', 400, 'normal', { fetchImpl });
  assert.deepEqual(buf, TTF);
  assert.equal(calls.length, 2);
  // Zweiter Aufruf kommt aus dem Cache.
  const again = await fetchFont('Lora', 400, 'normal', { fetchImpl: async () => { throw new Error('no net'); } });
  assert.deepEqual(Buffer.from(again), TTF);
});

test('parallele Aufrufe derselben Variante teilen sich EINEN Request', async () => {
  clearCache();
  let cssCalls = 0;
  const fetchImpl = async (url) => {
    if (url.includes('googleapis')) { cssCalls++; await new Promise(r => setTimeout(r, 20)); return okRes(CSS); }
    return okRes(TTF);
  };
  const results = await Promise.all([1, 2, 3, 4].map(() => fetchFont('Lato', 700, 'normal', { fetchImpl })));
  assert.equal(cssCalls, 1);
  for (const r of results) assert.deepEqual(r, TTF);
});

test('Timeout → i18n-Fehler job.error.fontUnavailable mit {family}', async () => {
  clearCache();
  // Haengender Server: resolved nie, reagiert nur auf das Abort-Signal.
  const fetchImpl = (_url, opts) => new Promise((_res, rej) => {
    opts.signal.addEventListener('abort', () => rej(opts.signal.reason), { once: true });
  });
  const t0 = Date.now();
  await assert.rejects(
    fetchFont('Roboto', 400, 'normal', { fetchImpl, timeoutMs: 30 }),
    (e) => {
      assert.equal(e.message, 'job.error.fontUnavailable');
      assert.deepEqual(e.i18nParams, { family: 'Roboto' });
      assert.equal(e.cause?.code, 'FETCH_TIMEOUT');
      return true;
    },
  );
  assert.ok(Date.now() - t0 < 2000, 'Timeout greift nicht');
});

test('HTTP-Fehler ohne Cache → i18n-Key statt "google-fonts-css 503"', async () => {
  clearCache();
  const fetchImpl = async () => ({ ok: false, status: 503, headers: new Headers() });
  await assert.rejects(fetchFont('Inter', 400, 'normal', { fetchImpl }), { message: 'job.error.fontUnavailable' });
});

test('Netzfehler mit stale Cache → stale Buffer', async () => {
  clearCache();
  cacheFont('Bitter', 400, 'normal', TTF);
  db.prepare('UPDATE font_cache SET fetched_at = 0').run();
  const buf = await fetchFont('Bitter', 400, 'normal', { fetchImpl: async () => { throw new Error('offline'); } });
  assert.deepEqual(Buffer.from(buf), TTF);
});

test('unerwarteter TTF-Host wird nicht geladen', async () => {
  clearCache();
  const fetchImpl = async (url) => okRes(url.includes('googleapis')
    ? "src: url(http://169.254.169.254/x.ttf) format('truetype');" : TTF);
  await assert.rejects(fetchFont('Nunito', 400, 'normal', { fetchImpl }), { message: 'job.error.fontUnavailable' });
});

test('nicht freigegebene Variante → job.error.fontNotAllowed', async () => {
  await assert.rejects(fetchFont('Comic Sans', 400, 'normal'), { message: 'job.error.fontNotAllowed' });
  await assert.rejects(fetchFont('Inter', 400, 'italic'), { message: 'job.error.fontNotAllowed' });
});

test('findDisallowedFont: nur unbekannte Familien fallen, fehlendes Gewicht/Kursiv nicht', () => {
  const font = defaultConfig().font;
  assert.equal(findDisallowedFont(font), null);
  // Inter hat keinen Kursivschnitt, Playfair kein 800 — beides akzeptiert
  // (Renderer faellt zurueck und meldet fontFallbacks).
  assert.equal(findDisallowedFont({ ...font, imprint: { ...font.imprint, family: 'Inter', italic: true } }), null);
  assert.equal(findDisallowedFont({ ...font, heading: { ...font.heading, weight: 800 } }), null);
  assert.deepEqual(
    findDisallowedFont({ ...font, footer: { ...font.footer, family: 'Papyrus' } }),
    { role: 'footer', family: 'Papyrus', weight: font.footer.weight },
  );
  // Die Rolle «code» wird wie die übrigen geprüft (Default JetBrains Mono steht
  // in FONT_LIST, siehe erster Assert).
  const bad = findDisallowedFont({ code: { family: 'Comic Sans', weight: 400 } });
  assert.ok(bad && bad.role === 'code', JSON.stringify(bad));
});

// ── Cache ────────────────────────────────────────────────────────────────────

test('db/fonts: Schreiben liefert frischen Eintrag mit Bytes, Miss liefert null', () => {
  clearCache();
  cacheFont('Lora', 400, 'normal', Buffer.from([0, 1, 0, 0]));
  const hit = getCachedFont('Lora', 400, 'normal');
  assert.ok(hit);
  assert.equal(hit.stale, false);
  assert.equal(hit.ttf[0], 0);
  assert.equal(hit.ttf[1], 1);
  assert.equal(getCachedFont('Nichts', 999, 'normal'), null);
});

test('veralteter Eintrag: sofort ausliefern, im Hintergrund erneuern', async () => {
  clearCache();
  cacheFont('Lora', 400, 'normal', OLD_TTF);
  db.prepare('UPDATE font_cache SET fetched_at = 0').run();
  let release;
  const gate = new Promise(r => { release = r; });
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    await gate; // Netz haengt, bis der Test es freigibt
    return okRes(url.includes('googleapis') ? CSS : NEW_TTF);
  };
  const t0 = Date.now();
  const buf = await Promise.race([
    fetchFont('Lora', 400, 'normal', { fetchImpl }),
    tick(500).then(() => 'TIMEOUT'),
  ]);
  assert.notEqual(buf, 'TIMEOUT', 'wartet auf das Netz statt den veralteten Eintrag zu liefern');
  assert.deepEqual(Buffer.from(buf), OLD_TTF);
  assert.ok(Date.now() - t0 < 400);
  // Zweiter Aufruf waehrend der Erneuerung: kein zweiter Request.
  await fetchFont('Lora', 400, 'normal', { fetchImpl });
  assert.equal(calls, 1);
  release();
  await tick();
  const fresh = getCachedFont('Lora', 400, 'normal');
  assert.equal(fresh.stale, false);
  assert.deepEqual(Buffer.from(fresh.ttf), NEW_TTF);
});

test('Cache-Schreibfehler (SQLITE_BUSY) verwirft den Download nicht', async () => {
  clearCache();
  const fetchImpl = async (url) => okRes(url.includes('googleapis') ? CSS : NEW_TTF);
  // Schreibsperre simulieren: Trigger, der jeden INSERT abweist.
  db.exec(`CREATE TEMP TRIGGER font_cache_busy BEFORE INSERT ON font_cache
           BEGIN SELECT RAISE(ABORT, 'database is locked'); END`);
  try {
    const buf = await fetchFont('Lato', 400, 'normal', { fetchImpl });
    assert.deepEqual(Buffer.from(buf), NEW_TTF);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS font_cache_busy');
  }
});

test('keine TTF/OTF-Signatur → abgelehnt und nicht gecacht', async () => {
  clearCache();
  const fetchImpl = async (url) => okRes(url.includes('googleapis') ? CSS : '<html>Fehler</html>');
  await assert.rejects(fetchFont('Inter', 400, 'normal', { fetchImpl }), { message: 'job.error.fontUnavailable' });
  assert.equal(getCachedFont('Inter', 400, 'normal'), null);
});

test('TTF-/OTF-Signaturen werden akzeptiert', () => {
  assert.equal(isFontBuffer(Buffer.from([0, 1, 0, 0, 0])), true);
  assert.equal(isFontBuffer(Buffer.from('true....')), true);
  assert.equal(isFontBuffer(Buffer.from('OTTO....')), true);
  assert.equal(isFontBuffer(Buffer.from('wOF2....')), false);
  assert.equal(isFontBuffer(Buffer.from([0, 1])), false);
});

test('signal bricht das Warten auf einen Download ab', async () => {
  clearCache();
  const fetchImpl = () => new Promise(() => {}); // haengt
  const ctrl = new AbortController();
  const p = fetchFont('Roboto', 400, 'normal', { fetchImpl, timeoutMs: 5000, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 20);
  const t0 = Date.now();
  await assert.rejects(p, { name: 'AbortError' });
  assert.ok(Date.now() - t0 < 1000);
});
