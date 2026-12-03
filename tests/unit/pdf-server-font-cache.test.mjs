// lib/font-fetch.js — Cache-Verhalten des Google-Fonts-Loaders:
//  - veralteter Eintrag wird SOFORT geliefert, die Erneuerung laeuft im
//    Hintergrund (stale-while-revalidate, kein Warten auf das Netz)
//  - ein Cache-Schreibfehler verwirft den erfolgreichen Download nicht
//  - nur echte TTF/OTF-Signaturen werden gecacht
//  - `signal` bricht das Warten des Aufrufers ab
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('pdf-server-font-cache');
const require = createRequire(import.meta.url);
require('../../db/migrations');
const fontFetch = require('../../lib/font-fetch');
const { cacheFont, getCachedFont } = require('../../db/fonts');
const { db } = require('../../db/connection');

const CSS = "@font-face { src: url(https://fonts.gstatic.com/s/x/v1/abc.ttf) format('truetype'); }";
const OLD_TTF = Buffer.from([0, 1, 0, 0, 1, 1]);
const NEW_TTF = Buffer.from([0, 1, 0, 0, 2, 2]);

function okRes(body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => buf };
}
function clearCache() { db.prepare('DELETE FROM font_cache').run(); }
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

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
    fontFetch.fetchFont('Lora', 400, 'normal', { fetchImpl }),
    tick(500).then(() => 'TIMEOUT'),
  ]);
  assert.notEqual(buf, 'TIMEOUT', 'wartet auf das Netz statt den veralteten Eintrag zu liefern');
  assert.deepEqual(Buffer.from(buf), OLD_TTF);
  assert.ok(Date.now() - t0 < 400);
  // Zweiter Aufruf waehrend der Erneuerung: kein zweiter Request.
  await fontFetch.fetchFont('Lora', 400, 'normal', { fetchImpl });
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
    const buf = await fontFetch.fetchFont('Lato', 400, 'normal', { fetchImpl });
    assert.deepEqual(Buffer.from(buf), NEW_TTF);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS font_cache_busy');
  }
});

test('keine TTF/OTF-Signatur → abgelehnt und nicht gecacht', async () => {
  clearCache();
  const fetchImpl = async (url) => okRes(url.includes('googleapis') ? CSS : '<html>Fehler</html>');
  await assert.rejects(fontFetch.fetchFont('Inter', 400, 'normal', { fetchImpl }), { message: 'job.error.fontUnavailable' });
  assert.equal(getCachedFont('Inter', 400, 'normal'), null);
});

test('TTF-/OTF-Signaturen werden akzeptiert', () => {
  assert.equal(fontFetch.isFontBuffer(Buffer.from([0, 1, 0, 0, 0])), true);
  assert.equal(fontFetch.isFontBuffer(Buffer.from('true....')), true);
  assert.equal(fontFetch.isFontBuffer(Buffer.from('OTTO....')), true);
  assert.equal(fontFetch.isFontBuffer(Buffer.from('wOF2....')), false);
  assert.equal(fontFetch.isFontBuffer(Buffer.from([0, 1])), false);
});

test('signal bricht das Warten auf einen Download ab', async () => {
  clearCache();
  const fetchImpl = () => new Promise(() => {}); // haengt
  const ctrl = new AbortController();
  const p = fontFetch.fetchFont('Roboto', 400, 'normal', { fetchImpl, timeoutMs: 5000, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 20);
  const t0 = Date.now();
  await assert.rejects(p, { name: 'AbortError' });
  assert.ok(Date.now() - t0 < 1000);
});
