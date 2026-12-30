// Erzählprofil-Prompts + Schemas: der Single-Pass fordert ein kapitel-Array mit den
// erwarteten Feldern, der Multi-Pass ein Einzelobjekt; die POV-/Tempus-Enums sind
// deckungsgleich mit den book_settings-Keys (narrative-labels.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  buildErzaehlprofilSinglePassPrompt,
  buildErzaehlprofilChapterPrompt,
  SCHEMA_ERZAEHLPROFIL,
  SCHEMA_ERZAEHLPROFIL_CHAPTER,
} = await import('../../public/js/prompts.js');

test('Single-Pass-Prompt: kapitel-Array + alle Profil-Felder + POV-Legende', () => {
  const p = buildErzaehlprofilSinglePassPrompt('Mein Buch', null);
  assert.ok(p.includes('Mein Buch'));
  for (const feld of ['perspektive', 'erzaehlzeit', 'erzaehler_figur']) {
    assert.ok(p.includes(`"${feld}"`), `Feld ${feld} fehlt`);
  }
  // Bewertungen (Spannung, Konfidenz) schwanken von Lauf zu Lauf und werden nicht abgefragt.
  assert.doesNotMatch(p, /intensit|spannung|konfidenz|zusammenfassung/i);
  // POV-Keys als Enum-Alternative im Prompt.
  assert.ok(p.includes('er_sie_auktorial'));
  // Buchtext-Format: routes/jobs/shared/book-text-format.js (<kapitel pfad>-Tags).
  assert.ok(p.includes('pfad» des <kapitel>-Tags'), 'Kapitelname-aus-Tag-Instruktion');
  // Buchtext im System-Prompt (null-Fall).
  assert.ok(p.includes('System-Prompt'));
});

test('Chapter-Prompt: EIN Objekt, Kapitelname im Prompt', () => {
  const p = buildErzaehlprofilChapterPrompt('Mein Buch', 'Kapitel 3', 'Text hier.');
  assert.ok(p.includes('Kapitel 3'));
  assert.ok(p.includes('Text hier.'));
  assert.ok(p.includes('genau EIN Objekt'));
});

test('Schemas: Single-Pass hat kapitel-Array, Chapter-Schema die Item-Felder', () => {
  assert.deepEqual(Object.keys(SCHEMA_ERZAEHLPROFIL.properties), ['kapitel']);
  assert.equal(SCHEMA_ERZAEHLPROFIL.properties.kapitel.type, 'array');
  const item = SCHEMA_ERZAEHLPROFIL.properties.kapitel.items;
  assert.ok(item.properties.kapitel, 'Single-Pass-Item trägt den Kapitelnamen');
  assert.ok(!SCHEMA_ERZAEHLPROFIL_CHAPTER.properties.kapitel, 'Chapter-Schema OHNE kapitel-Feld');
  // POV-Enum deckungsgleich mit book_settings-Keys.
  assert.deepEqual(
    SCHEMA_ERZAEHLPROFIL_CHAPTER.properties.perspektive.enum,
    ['ich', 'du', 'er_sie_personal', 'er_sie_auktorial', 'wir', 'gemischt'],
  );
  assert.deepEqual(
    SCHEMA_ERZAEHLPROFIL_CHAPTER.properties.erzaehlzeit.enum,
    ['praeteritum', 'praesens', 'gemischt'],
  );
  // Motive sind Sache der Motiv-Werkstatt: weder Schema noch Prompt fragen danach.
  assert.ok(!('themen' in SCHEMA_ERZAEHLPROFIL_CHAPTER.properties));
  assert.ok(!('themen' in item.properties));
  assert.doesNotMatch(buildErzaehlprofilChapterPrompt('B', 'K', 'T'), /themen|motiv/i);
  assert.deepEqual(Object.keys(SCHEMA_ERZAEHLPROFIL_CHAPTER.properties), ['perspektive', 'erzaehlzeit', 'erzaehler_figur']);
});

test('Single-Pass-Prompt: Kapitel-Liste mit ID + Pfad, Antwort verlangt kapitel_id', () => {
  const p = buildErzaehlprofilSinglePassPrompt('Mein Buch', null,
    [{ id: 11, pfad: 'Teil I › Prolog' }, { id: 22, pfad: 'Teil II › Prolog' }]);
  assert.ok(p.includes('"kapitel_id"'), 'kapitel_id im Antwortformat');
  assert.ok(p.includes('11') && p.includes('Teil I › Prolog'));
  assert.ok(p.includes('22') && p.includes('Teil II › Prolog'));
  const item = SCHEMA_ERZAEHLPROFIL.properties.kapitel.items;
  assert.ok(item.properties.kapitel_id, 'Single-Pass-Item trägt die Kapitel-ID');
  assert.ok(!SCHEMA_ERZAEHLPROFIL_CHAPTER.properties.kapitel_id, 'Chapter-Schema OHNE kapitel_id (Kapitel ist bekannt)');
});
