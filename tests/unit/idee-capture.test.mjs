// «Als Pendenz festhalten» (public/js/book/idee-capture.js): ein Kern für alle
// Befund-Oberflächen. Geprüft wird, was der Server bekommt (Anker, Text,
// Herkunft samt Befund-Schlüssel) und dass jede Oberfläche über den Kern geht statt
// eigenhändig POST /ideen zu schicken.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ideeCaptureBody, ideeTextFrom, textHash } from '../../public/js/book/idee-capture.js';
import { IDEE_MAX_LEN, IDEE_SOURCE_KINDS } from '../../public/js/book/ideen-shared.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('Body: Abschnitt vor Kapitel, keiner = Buch-Idee; eigener Schlüssel bleibt', () => {
  const page = ideeCaptureBody({ bookId: 1, kind: 'redundancy', ref: 'pages:4:5', text: ' Doppelt ', pageId: 4, chapterId: 9 });
  assert.deepEqual(page, { book_id: 1, content: 'Doppelt', page_id: 4, source: { kind: 'redundancy', ref: 'pages:4:5' } });
  const ch = ideeCaptureBody({ bookId: 1, kind: 'chapter_review', text: 'Schwäche', chapterId: 9 });
  assert.equal(ch.chapter_id, 9);
  assert.equal('page_id' in ch, false);
  const book = ideeCaptureBody({ bookId: 1, kind: 'book_review', text: 'Schwäche' });
  assert.equal('page_id' in book || 'chapter_id' in book, false);
});

test('Body: ohne Schlüssel Hash aus Anker und Text — stabil, je Anker verschieden', () => {
  const a = ideeCaptureBody({ bookId: 1, kind: 'chapter_review', text: 'Tempo hängt', chapterId: 9 });
  const b = ideeCaptureBody({ bookId: 1, kind: 'chapter_review', text: 'Tempo hängt', chapterId: 9 });
  const c = ideeCaptureBody({ bookId: 1, kind: 'chapter_review', text: 'Tempo hängt', chapterId: 10 });
  assert.equal(a.source.ref, b.source.ref);
  assert.notEqual(a.source.ref, c.source.ref);
  assert.equal(a.source.ref, `h:c9:${textHash('Tempo hängt')}`);
  assert.ok(a.source.ref.length <= 200);
});

test('Text: Teile zeilenweise, leere fallen weg, gedeckelt auf IDEE_MAX_LEN', () => {
  assert.equal(ideeTextFrom('A', '', null, ' B '), 'A\nB');
  const long = ideeTextFrom('x'.repeat(IDEE_MAX_LEN + 50));
  assert.equal(long.length, IDEE_MAX_LEN);
  assert.ok(long.endsWith('…'));
});

test('Ein Weg: jede Befund-Oberfläche nutzt den Kern, Herkunft aus der SSoT', () => {
  // Analyse-Oberflächen: Knopf oder Leiste an der Markierung, keine eigene POST-Route.
  const surfaces = {
    'public/partials/kontinuitaet-issue.html': /x-idee-capture="kontinuitaetIdeeSpec\(issue\)"/,
    'public/partials/buchlandkarte-redundanz.html': /x-idee-capture="redundanzIdeeSpec\(pair\)"/,
    'public/partials/erzaehlprofil.html': /x-idee-capture="erzaehlprofilIdeeSpec\(l\)"/,
    'public/partials/plot-ki-runs.html': /x-idee-capture="konfliktIdeeSpec\(k\)"/,
    'public/partials/plot-abgleich.html': /x-idee-capture="abgleichIdeeSpec\(b\)"/,
    'public/partials/motiv-befunde.html': /x-idee-capture="konfliktIdeeSpec\(k\)"/,
    'public/partials/werkstatt-consistency-detail.html': /x-idee-capture="konfliktIdeeSpec\(k\)"/,
    'public/partials/buchreview.html': /x-ai-text="\{ kind: 'book_review'/,
    'public/partials/kapitelreview.html': /x-ai-text="kapitelReviewAiText\(\)"/,
  };
  for (const [file, re] of Object.entries(surfaces)) assert.match(read(file), re, file);
  const kinds = new Set();
  for (const f of ['public/js/book/kontinuitaet.js', 'public/js/book/redundanz.js', 'public/js/book/erzaehlprofil.js',
    'public/js/book/plot/konflikt-actions.js', 'public/js/book/plot/abgleich.js', 'public/js/book/motiv/consistency.js', 'public/js/figur-werkstatt/vorschlaege.js',
    'public/js/cards/kapitel-review-card.js', 'public/partials/buchreview.html']) {
    const src = read(f);
    assert.equal(/['"`]\/ideen['"`]/.test(src), false, `${f} schreibt selbst nach /ideen`);
    for (const m of src.matchAll(/kind: '([a-z_]+)'/g)) kinds.add(m[1]);
  }
  for (const k of kinds) assert.ok(IDEE_SOURCE_KINDS.includes(k), `unbekannte Herkunft ${k}`);
  assert.deepEqual([...kinds].sort(), ['book_review', 'chapter_review', 'continuity', 'draft_consistency', 'motif_consistency',
    'narrative_profile', 'plot_abgleich', 'plot_consistency', 'redundancy']);
});

test('Plot-, Motiv- und Figur-Befund: Text nennt den Gegenstand, unsicherer Beleg → Buch', async () => {
  const { konfliktActionMethods } = await import('../../public/js/book/plot/konflikt-actions.js');
  const { consistencyMethods } = await import('../../public/js/book/motiv/consistency.js');
  const { vorschlaegeMethods: werkstatt } = await import('../../public/js/figur-werkstatt/vorschlaege.js');
  const k = { beat: 'Der Schuss', problem: 'Kommt zu früh.', vorschlag: 'Später.', fundstelle: { page_id: 7 } };
  assert.deepEqual(konfliktActionMethods.konfliktIdeeSpec(k), { kind: 'plot_consistency', text: 'Der Schuss: Kommt zu früh.\nSpäter.', pageId: 7 });
  assert.equal(konfliktActionMethods.konfliktIdeeSpec({ ...k, beat: '—', fundstelle: { page_id: 7, weak: true } }).pageId, null);
  assert.equal(konfliktActionMethods.konfliktIdeeSpec({ ...k, beat: '—' }).text, 'Kommt zu früh.\nSpäter.');
  assert.deepEqual(consistencyMethods.konfliktIdeeSpec.call(consistencyMethods, { motiv: '—', problem: 'P' }), { kind: 'motif_consistency', text: 'P', pageId: null });
  const self = { selectedDraft: () => ({ name: 'Anna' }) };
  assert.deepEqual(werkstatt.konfliktIdeeSpec.call(self, { problem: 'Zu jung' }), { kind: 'draft_consistency', text: 'Anna: Zu jung' });
});

test('Chats: jeder Ideen-Schreibweg trägt die Herkunft des Chats', async () => {
  const generic = read('public/js/chat/chat-idee-proposals.js');
  assert.match(generic, /source: \{ kind: 'chat_' \+ chat, ref: `msg:\$\{msg\.id\}:\$\{idx\}` \}/);
  // Jeder Wirt nennt seine Art selbst — keine Ableitung aus Nachrichtenlisten.
  const hosts = { 'chat.js': 'page', 'book-chat.js': 'book', 'research-chat.js': 'research', 'plot-chat.js': 'plot' };
  for (const [f, k] of Object.entries(hosts)) {
    assert.match(read(`public/js/chat/${f}`), new RegExp(`\\.\\.\\.makeChatIdeeProposalMethods\\('${k}'\\)`), f);
    assert.ok(IDEE_SOURCE_KINDS.includes('chat_' + k));
  }
  const { makeChatIdeeProposalMethods, CHAT_IDEE_KINDS } = await import('../../public/js/chat/chat-idee-proposals.js');
  assert.deepEqual([...CHAT_IDEE_KINDS].sort(), Object.values(hosts).sort());
  assert.throws(() => makeChatIdeeProposalMethods('quatsch'), /unbekannter Chat/);
  // `ideen` nur für «Aus Chats» im Board; der Ideen-Chat selbst hat eigene Methoden.
  assert.doesNotMatch(read('public/js/chat/ideen-chat.js'), /makeChatIdeeProposalMethods/);
  assert.match(read('public/js/chat/ideen-chat-proposals.js'), /source: \{ kind: 'chat_ideen' \}/);
});
