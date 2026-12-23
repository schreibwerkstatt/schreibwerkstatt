// tErrorRaw/tFetchError (public/js/i18n.js): fehlt einem Fehlercode ein
// Parameter, den sein Text als Platzhalter trägt, darf `{field}`/`{allowed}`
// nicht wörtlich im Fehlertext stehen. Codes, deren Server-Stellen Parameter
// nur teilweise mitsenden, haben Text-Varianten; gewählt wird die erste,
// deren Platzhalter die Parameter vollständig füllen.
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

const { configureI18n, tErrorRaw, tFetchError } = await import('../../public/js/i18n.js');

const NO_PLACEHOLDER = /\{\w+\}/;
const cases = [
  ['INVALID_VALUE', { field: 'textsorte', allowed: 'a, b' }, ['textsorte', 'a, b']],
  ['INVALID_VALUE', { field: 'textsorte' }, ['textsorte']],
  ['INVALID_VALUE', undefined, []],
  ['INVALID_VALUE', {}, []],
  ['IMAGE_INVALID', { reason: 'zu gross' }, ['zu gross']],
  ['IMAGE_INVALID', undefined, []],
  ['ACCOUNT_DELETE_FAILED', undefined, []],
  ['AI_PROVIDER_NOT_CONFIGURED', undefined, []],
];

for (const loc of ['de', 'en']) {
  test(`${loc}: fehlende Parameter erscheinen nie als {platzhalter}`, async () => {
    await configureI18n(loc);
    for (const [code, params, expectIn] of cases) {
      const msg = tErrorRaw({ error_code: code, params });
      assert.doesNotMatch(msg, NO_PLACEHOLDER, `${code} ${JSON.stringify(params)} → ${msg}`);
      assert.ok(!msg.startsWith('error.'), `${code}: Key statt Text (${msg})`);
      for (const s of expectIn) assert.ok(msg.includes(s), `${code}: «${s}» fehlt in ${msg}`);
    }
  });

  test(`${loc}: nur Code ohne Body (tFetchError) nimmt die parameterlose Variante`, async () => {
    await configureI18n(loc);
    const msg = tFetchError(Object.assign(new Error('HTTP 400'), { status: 400, code: 'INVALID_VALUE' }));
    assert.doesNotMatch(msg, NO_PLACEHOLDER);
  });
}

test('INVALID_VALUE mit allowed nennt die erlaubten Werte, ohne allowed nicht «Erlaubt:»', async () => {
  await configureI18n('de');
  assert.match(tErrorRaw({ error_code: 'INVALID_VALUE', params: { field: 'x', allowed: 'a, b' } }), /Erlaubt: a, b/);
  assert.doesNotMatch(tErrorRaw({ error_code: 'INVALID_VALUE', params: { field: 'x' } }), /Erlaubt/);
});
