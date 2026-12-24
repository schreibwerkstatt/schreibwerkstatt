// Druckreife-Check: Helfer der Karte (public/js/book/druckreife.js) und der
// Vertrag zum Server (lib/druckreife.js) — jeder Kind, den der Server ausgibt,
// hat eine Sektion und Texte in beiden Locales. Doku: docs/druckreife.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  DRUCKREIFE_SECTIONS, DRUCKREIFE_KINDS, druckreifeSections, druckreifeRowText,
  druckreifeAction, druckreifeStripText, druckreifeJumpSnippet,
} from '../../public/js/book/druckreife.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const de = JSON.parse(readFileSync(ROOT + 'public/js/i18n/de.json', 'utf8'));
const en = JSON.parse(readFileSync(ROOT + 'public/js/i18n/en.json', 'utf8'));
const serverSrc = readFileSync(ROOT + 'lib/druckreife.js', 'utf8');
const serverKinds = [...new Set([
  ...[...serverSrc.matchAll(/kind: '([a-zA-Z]+)'/g)].map(m => m[1]),
  // Ternary-Form: kind: cond ? 'a' : 'b'
  ...[...serverSrc.matchAll(/kind: [^,\n]*\? '([a-zA-Z]+)' : '([a-zA-Z]+)'/g)].flatMap(m => [m[1], m[2]]),
])];

test('jeder Server-Kind gehört zu genau einer Sektion', () => {
  assert.ok(serverKinds.length >= 10, 'Parser greift');
  for (const k of serverKinds) assert.ok(DRUCKREIFE_KINDS.includes(k), `Kind ${k} fehlt in DRUCKREIFE_SECTIONS`);
  assert.equal(new Set(DRUCKREIFE_KINDS).size, DRUCKREIFE_KINDS.length, 'kein Kind doppelt');
  for (const k of DRUCKREIFE_KINDS) assert.ok(serverKinds.includes(k), `Kind ${k} liefert der Server nicht`);
});

test('jeder Text der Karte existiert in de und en', () => {
  const require = createRequire(import.meta.url);
  const { PUB_FIELDS } = require('../../lib/druckreife.js');
  const keys = [
    ...DRUCKREIFE_SECTIONS.map(s => 'druckreife.section.' + s.key),
    ...DRUCKREIFE_KINDS.filter(k => !['editStatus', 'pubMissing', 'xref'].includes(k)).map(k => 'druckreife.row.' + k),
    'druckreife.row.editStatus', 'druckreife.row.editStatusNone', 'druckreife.row.pubMissing', 'druckreife.row.xref',
    ...PUB_FIELDS.map(f => 'druckreife.pub.' + f),
    ...['chapter', 'figure', 'table', 'page'].map(k => 'druckreife.xrefTarget.' + k),
    'druckreife.severity.block', 'druckreife.severity.hint',
  ];
  const actionKeys = new Set();
  for (const kind of DRUCKREIFE_KINDS) {
    const a = druckreifeAction({ kind, pageId: null, chapterId: null });
    if (a) actionKeys.add('druckreife.action.' + a.key);
  }
  const missing = [];
  for (const k of [...keys, ...actionKeys]) {
    if (!(k in de)) missing.push('de: ' + k);
    if (!(k in en)) missing.push('en: ' + k);
  }
  assert.deepEqual(missing, []);
});

test('druckreifeSections: Reihenfolge der Sektionen, leere fallen weg, Schwere = schwerster Punkt', () => {
  const items = [
    { kind: 'idee', severity: 'hint' },
    { kind: 'pubMissing', severity: 'hint', field: 'cover' },
    { kind: 'isbnUnchecked', severity: 'hint' },
    { kind: 'todo', severity: 'block' },
  ];
  const s = druckreifeSections(items);
  assert.deepEqual(s.map(x => x.key), ['todo', 'idee', 'publication']);
  assert.deepEqual(s.map(x => x.severity), ['block', 'hint', 'hint']);
  assert.equal(s[2].rows.length, 2);
  assert.deepEqual(druckreifeSections(null), []);
});

test('druckreifeRowText: Stufe, Feld und Ziel gehen als Parameter hinein', () => {
  const t = (k, p) => (p ? `${k}|${JSON.stringify(p)}` : k);
  assert.equal(druckreifeRowText({ kind: 'editStatus', status: 'redigiert' }, t),
    'druckreife.row.editStatus|{"status":"redaktion.status.redigiert"}');
  assert.equal(druckreifeRowText({ kind: 'editStatus', status: null }, t), 'druckreife.row.editStatusNone');
  assert.equal(druckreifeRowText({ kind: 'pubMissing', field: 'isbn' }, t),
    'druckreife.row.pubMissing|{"field":"druckreife.pub.isbn"}');
  assert.equal(druckreifeRowText({ kind: 'todo' }, t), 'druckreife.row.todo');
});

test('druckreifeAction: fehlender Kontakt führt nur den Owner in sein Profil', () => {
  // Die Unterlagen tragen die Kontaktdaten des Buch-Owners (lib/book-contact.js);
  // ein Mitarbeiter kann sie in seinem Profil nicht nachtragen.
  assert.equal(druckreifeAction({ kind: 'contactMissing', pageId: null }).userSettingsTab, 'general');
  assert.equal(druckreifeAction({ kind: 'contactMissing', pageId: null, foreign: true }), null);
});

test('druckreifeAction: Zeilen mit Abschnitt springen über die Entitäts-Referenz', () => {
  assert.equal(druckreifeAction({ kind: 'comment', pageId: 5 }), null);
  assert.equal(druckreifeAction({ kind: 'idee', pageId: null, chapterId: 3 }), null);
  assert.equal(druckreifeAction({ kind: 'idee', pageId: null, chapterId: null }).toggle, 'toggleIdeenBoardCard');
  assert.equal(druckreifeAction({ kind: 'pubMissing', field: 'cover' }).settingsTab, 'publication');
  assert.equal(druckreifeAction({ kind: 'editStatusUnset' }).toggle, 'toggleBookOrganizerCard');
});

test('druckreifeJumpSnippet: nur Text, der wörtlich im Abschnitt steht', () => {
  assert.equal(druckreifeJumpSnippet({ kind: 'todo', snippet: 'Szene' }), 'Szene');
  assert.equal(druckreifeJumpSnippet({ kind: 'comment', snippet: 'Er wartete.', quoted: true }), 'Er wartete.');
  assert.equal(druckreifeJumpSnippet({ kind: 'comment', snippet: 'Zu lang?', quoted: false }), undefined);
  assert.equal(druckreifeJumpSnippet({ kind: 'idee', snippet: 'Motiv' }), undefined);
});

test('druckreifeStripText: leer ohne offene Punkte, sonst Zähltexte', () => {
  const tn = (k, n) => `${k}:${n}`;
  assert.equal(druckreifeStripText({ block: 0, hint: 0 }, tn), '');
  assert.equal(druckreifeStripText(null, tn), '');
  assert.equal(druckreifeStripText({ block: 0, hint: 4 }, tn), 'druckreife.strip.hints:4');
  assert.equal(druckreifeStripText({ block: 2, hint: 0 }, tn), 'druckreife.strip.blocks:2');
  assert.equal(druckreifeStripText({ block: 2, hint: 4 }, tn), 'druckreife.strip.blocks:2, druckreife.strip.hints:4');
});
