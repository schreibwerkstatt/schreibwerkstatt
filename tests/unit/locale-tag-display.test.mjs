// Zahlen-/Datums-Anzeige im Frontend nimmt ihr Locale-Tag aus `localeTag()`
// (public/js/utils/format.js) bzw. den gecachten Fabriken `numberFormat()`/
// `dateTimeFormat()` — nie aus einer hartcodierten Sprache→Region-Zuordnung
// wie `uiLocale === 'en' ? 'en-US' : 'de-CH'`. Sonst übergeht die Anzeige die
// Regions-Einstellung des Users (Profil → Region), die nur `localeTag` kennt.
//
// Erlaubt bleiben technische Formate mit festem Tag (`en-CA` für ISO-Tage,
// `en-US` für das Zerlegen in formatToParts in utils/date.js) — sie sind keine
// Anzeige.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const JS = join(ROOT, 'public', 'js');

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'vendor' || e === 'i18n') continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (e.endsWith('.js')) out.push(full);
  }
  return out;
}

// Ternär zwischen zwei Regions-Tags, egal in welcher Reihenfolge.
const REGION_TERNARY = /\?\s*'[a-z]{2}-[A-Z]{2}'\s*:\s*'[a-z]{2}-[A-Z]{2}'/;

test('Anzeige-Locale nie als hartcodierte Sprache→Region-Zuordnung', () => {
  const hits = [];
  for (const file of walk(JS)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (REGION_TERNARY.test(line)) hits.push(`${relative(ROOT, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], `localeTag()/numberFormat() statt fester Regions-Tags:\n${hits.join('\n')}`);
});
