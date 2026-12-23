// Lesbarkeit je Absatz (Notebook-Editor) vs. Abschnittswert in page_stats:
// beide rechnen über public/js/shared/readability.js. Ein Abschnitt aus genau
// einem Absatz muss im Editor denselben LIX/Flesch zeigen, den der Server-Sync
// in page_stats schreibt — sonst widerspricht der Rand-Streifen der Heatmap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  textReadability, readabilityLevel, READABILITY_MIN_WORDS, READABILITY_LIX_THRESHOLDS,
} from '../../public/js/shared/readability.js';
import { htmlToPlainText } from '../../public/js/html-text.js';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const require = createRequire(import.meta.url);
const { pageTextForms, computePageStyle } = require('../../lib/page-style-index.js');

// Server-Pfad genau wie der Sync: HTML → Textformen → Stil-Index (page_stats-Felder).
function serverPageValues(html, language) {
  const idx = computePageStyle(pageTextForms(html), { language, extraStopwords: new Set() });
  return { lix: idx.lix, flesch: idx.flesch_de };
}

// Editor-Pfad: Text eines Absatz-Blocks (Inline-Markup wie im Editor) → Helfer.
function paragraphValues(innerHtml, language) {
  const r = textReadability(htmlToPlainText(innerHtml), language);
  return { lix: r.lix, flesch: r.flesch };
}

const CASES = [
  ['de', 'Der Hund lief <b>schnell</b> über die Wiese. Dann kam er zurück, z.&nbsp;B. am 3. Mai, und bellte! «Komm!», rief sie. Die Verwaltungs&shy;angestellten diskutierten <em>ausführlich</em> über Zuständigkeitsregelungen.'],
  ['de', 'Dr. Meier geht\'s gut … oder nicht? Niemand wusste es, und die Unterhaltung über die Gemeindeverwaltungsreform zog sich bis tief in die Nacht hinein'],
  ['de', '„Wann kommst du?“, fragte sie. Er schwieg. Draussen regnete es seit Stunden ununterbrochen auf das Wellblechdach der Werkstatt.'],
  ['en', "The dog couldn't run. It was <i>eaten</i> by the wolf, wasn't it? Extraordinarily complicated administrative procedures were implemented."],
  ['en', 'Short words help. Long, winding sentences with numerous subordinate clauses and considerable vocabulary make comprehension substantially harder for most readers'],
];

for (const [lang, inner] of CASES) {
  test(`Ein-Absatz-Abschnitt (${lang}): Absatzwert == page_stats-Abschnittswert — ${inner.slice(0, 30)}…`, () => {
    const server = serverPageValues(`<p data-bid="0123456789abcdef">${inner}</p>`, lang);
    const para = paragraphValues(inner, lang);
    assert.notEqual(server.lix, null);
    assert.deepEqual(para, server);
  });
}

test('Leerer bzw. wortloser Absatz: kein Wert, keine Ampel', () => {
  const r = textReadability('— … —', 'de');
  assert.equal(r.lix, null);
  assert.equal(r.flesch, null);
  assert.equal(readabilityLevel(r, 'de'), null);
});

test(`Ampel: unter ${READABILITY_MIN_WORDS} Wörtern keine Stufe, auch bei extremem LIX`, () => {
  assert.equal(readabilityLevel({ words: READABILITY_MIN_WORDS - 1, lix: 90 }, 'de'), null);
  assert.equal(readabilityLevel({ words: READABILITY_MIN_WORDS, lix: 90 }, 'de'), 'bad');
});

test('Ampel: Schwellen je Sprache, unbekannte Sprache misst deutsch', () => {
  const de = READABILITY_LIX_THRESHOLDS.de;
  const en = READABILITY_LIX_THRESHOLDS.en;
  const w = READABILITY_MIN_WORDS;
  assert.equal(readabilityLevel({ words: w, lix: de.warn }, 'de'), 'ok');
  assert.equal(readabilityLevel({ words: w, lix: de.warn + 0.1 }, 'de'), 'warn');
  assert.equal(readabilityLevel({ words: w, lix: de.bad + 0.1 }, 'de'), 'bad');
  assert.equal(readabilityLevel({ words: w, lix: en.warn + 0.1 }, 'en'), 'warn');
  assert.equal(readabilityLevel({ words: w, lix: de.warn + 0.1 }, 'fr'), 'warn');
  assert.ok(en.warn < de.warn && en.bad < de.bad, 'Englisch liegt bei gleichem Anspruch tiefer');
});
