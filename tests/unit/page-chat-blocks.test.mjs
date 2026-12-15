// Abschnitts-Chat: welcher Baustein in welchem System-Block steht
// (public/js/prompts/chat.js#buildChatSystemPrompt).
//
// Block 1 ist der Prompt-Cache-Präfix aller Abschnitts-Chats eines Kapitels: er trägt nur
// buch- und kapitel-stabile Bausteine und muss für jeden Abschnitt des Kapitels byte-gleich
// sein — steht darin etwas Abschnitts-Spezifisches, schreibt jeder Abschnittswechsel ihn
// neu. Abschnittsbezogenes (Stellung, Nachträge, Ideen nach Lage, frühere Szenen) gehört
// in Block 2. Inhalt und Kappung der Bausteine prüfen page-chat-titles/-figuren/-kontext.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildChatSystemPrompt } = await import('../../public/js/prompts.js');

const titles = [
  { id: 1, name: "I'd stand alone in a room", chapter: 'Teil 1' },
  { id: 2, name: 'I would not delete WhatsApps', chapter: 'Teil 1' },
  { id: 3, name: 'I would smash that car', chapter: 'Teil 2' },
];
const ev = { datum: '2024-12-01', ereignis: 'Ereignis 1', kapitel: ['Kapitel 1'], figuren: ['Lilli'], imKapitel: false };
const ensemble = [
  { id: 'f1', name: 'Adrian', beschreibung: 'Bruder.', szenen: [{ titel: 'Am See', kommentar: 'tragend' }], beziehungen: [{ mit: 'f2', typ: 'geschwister' }] },
  { id: 'f2', name: 'Lea', beschreibung: 'Erzählerin.', schauplätze: [{ name: 'Küche' }] },
];

// [Fall, Abschnittstext, opts, Block-1-Muster, Block-2-Muster, nie in Block 1]
const PLACEMENT = [
  ['Abschnittstitel des Buchs / Stellung des Abschnitts', 'Inhalt.',
    { bookTitles: titles, currentPageId: 1 },
    [/ABSCHNITTSTITEL DES BUCHS/],
    [/Stellung in der Titelliste: Nr\. 1 von 3/],
    [/Stellung in der Titelliste/]],
  ['Figuren-Nachtrag des Abschnitts', 'Sarah kam.',
    { abschnittFiguren: [{ name: 'Sarah', kurzname: 'Sarah', typ: 'nebenfigur', kapitel: ['Kapitel 2'] }] },
    [],
    [/WEITERE FIGUREN, DIE DIESER ABSCHNITT NENNT[\s\S]*"name":"Sarah","typ":"nebenfigur","kapitel":\["Kapitel 2"\]/],
    [/WEITERE FIGUREN/]],
  ['Zeitstrahl + Kontinuität (Kapitel) / Ideen im übrigen Buch (Lage)', 'Text',
    {
      zeitstrahl: [ev],
      kontinuitaet: [{ schwere: 'mittel', beschreibung: 'Wochentag passt nicht' }],
      buchIdeen: [{ content: 'Sarah im Möbelhaus', ort: 'Kapitel 6', lage: 'frueher', abstand: 1, index: 1 }],
      kontextMaxChars: { zeitstrahl: 5000, kontinuitaet: 5000, ideen: 5000 },
    },
    [/ZEITSTRAHL DES BUCHS[\s\S]*KONTINUITÄTS-BEFUNDE/],
    [/OFFENE IDEEN IM ÜBRIGEN BUCH[\s\S]*Sarah im Möbelhaus/],
    [/Sarah im Möbelhaus/]],
  ['Frühere Szenen mit Figuren des Abschnitts', 'Text',
    {
      szenen: [{ titel: 'Sarah im Möbelhaus', ort: 'Kapitel 6', figuren: ['Lilli', 'Sarah'], abstand: 3, index: 7 }],
      kontextMaxChars: { szenen: 5000 },
    },
    [],
    [/FRÜHERE SZENEN MIT FIGUREN DIESES ABSCHNITTS/],
    [/FRÜHERE SZENEN/]],
];

test('Platzierung: kapitel-stabile Bausteine in Block 1, abschnittsbezogene in Block 2', () => {
  for (const [fall, text, opts, inB1, inB2, notB1] of PLACEMENT) {
    const [b1, b2] = buildChatSystemPrompt('A', text, [], null, null, null, null, null, opts);
    for (const re of inB1) assert.match(b1.text, re, `${fall}: Block 1`);
    for (const re of inB2) assert.match(b2.text, re, `${fall}: Block 2`);
    for (const re of notB1) assert.doesNotMatch(b1.text, re, `${fall}: nie in Block 1`);
  }
  // Der Titel-Block selbst ist buchweit — er steht nicht zusätzlich in Block 2.
  const [, b2] = buildChatSystemPrompt('A', 'Inhalt.', [], null, null, null, null, null, { bookTitles: titles, currentPageId: 1 });
  assert.doesNotMatch(b2.text, /ABSCHNITTSTITEL DES BUCHS/);
});

// [Fall, Figuren, opts je Abschnitt (gleiche Basis, anderer Abschnitt)]
const STABLE = [
  ['Titelliste, andere Stellung', [], { bookTitles: titles }, (id) => ({ currentPageId: id })],
  ['Figurenmodus ohne_listen', ensemble, { figurenModus: 'ohne_listen' }, () => ({})],
];

test('Block 1 byte-gleich für zwei Abschnitte desselben Kapitels, Block 2 nicht', () => {
  for (const [fall, figuren, base, perPage] of STABLE) {
    const a = buildChatSystemPrompt('Seite A', 'Text A.', figuren, null, null, null, [], null, { ...base, ...perPage(1) });
    const b = buildChatSystemPrompt('Seite B', 'Text B.', figuren, null, null, null, [], null, { ...base, ...perPage(2) });
    assert.equal(a[0].text, b[0].text, `${fall}: Block 1`);
    assert.notEqual(a[1].text, b[1].text, `${fall}: Block 2`);
  }
});
