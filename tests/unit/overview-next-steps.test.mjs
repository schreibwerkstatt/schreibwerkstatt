// Übersicht «Nächste Schritte» (public/js/book-overview/next-steps.js#computeNextSteps):
// Auswahl aus den Buchdaten, Priorität, Deckel und Wegklicken je Buch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeNextSteps, nextStepsMethods, NEXT_STEPS_MAX } from '../../public/js/book-overview/next-steps.js';

const open = () => true;
const ideen = (n) => Array.from({ length: n }, (_, i) => ({ status: 'offen', chapter_id: 10 + i }));
const base = {
  bookId: 7, tree: [], ideen: [], figurenCount: 3, figurenForbidden: false,
  chars: 50000, buchtyp: 'roman', pageCount: 4, bookChatSessions: 2, isFinished: false,
};

test('nichts zu tun → leer', () => {
  assert.deepEqual(computeNextSteps(base, open), []);
});

test('leeres Kapitel: erstes ohne Abschnitte, nicht solo/ausgeschlossen/mit Unterkapiteln', () => {
  const tree = [
    { type: 'chapter', id: 'solo-1', solo: true, pages: [] },
    { type: 'chapter', id: 1, name: 'Eins', pages: [{ id: 5 }] },
    { type: 'chapter', id: 2, name: 'Teil', hasChildren: true, pages: [] },
    { type: 'chapter', id: 3, name: 'Raus', excluded: true, pages: [] },
    { type: 'chapter', id: 4, name: 'Charlotte', pages: [] },
  ];
  const out = computeNextSteps({ ...base, tree }, open);
  assert.deepEqual(out, [{ kind: 'emptyChapter', key: 'overview.emptyChapter.7.4', params: { id: 4, name: 'Charlotte' } }]);
  assert.deepEqual(computeNextSteps({ ...base, tree, isFinished: true }, open), [], 'abgeschlossenes Buch: kein Schreibfront-Schritt');
});

test('Ideen-Check ab fünf offenen Ideen mit Ort; ohne Ort und erledigte zählen nicht', () => {
  assert.equal(computeNextSteps({ ...base, ideen: ideen(4) }, open).length, 0);
  const mixed = [...ideen(4), { status: 'erledigt', page_id: 1 }, { status: 'offen' }];
  assert.equal(computeNextSteps({ ...base, ideen: mixed }, open).length, 0);
  assert.deepEqual(computeNextSteps({ ...base, ideen: ideen(5) }, open)[0].params, { n: 5 });
});

test('Ideen-Check: Buch mit Ideen-Chat-Gespräch bekommt ihn nicht mehr angeboten', () => {
  assert.equal(computeNextSteps({ ...base, ideen: ideen(5), ideenChatUsed: true }, open).length, 0);
});

test('Figuren: nach einer Komplettanalyse ohne Figuren kein Vorschlag mehr', () => {
  assert.equal(computeNextSteps({ ...base, figurenCount: 0, analysisAt: '2026-05-30T09:40:00.000Z' }, open).length, 0);
});

test('Figuren: nur ohne Figuren, mit genug Text, erzählendes Buch, Recht vorhanden', () => {
  const d = { ...base, figurenCount: 0 };
  assert.equal(computeNextSteps(d, open)[0].kind, 'figuren');
  assert.equal(computeNextSteps({ ...d, chars: 1000 }, open).length, 0);
  assert.equal(computeNextSteps({ ...d, buchtyp: 'sachbuch' }, open).length, 0);
  assert.equal(computeNextSteps({ ...d, figurenForbidden: true }, open).length, 0);
});

test('Buch-Chat: nie genutzt und genug Abschnitte; unbekannt (null) zählt nicht als nie', () => {
  const d = { ...base, bookChatSessions: 0, pageCount: 8 };
  assert.equal(computeNextSteps(d, open)[0].kind, 'bookChat');
  assert.equal(computeNextSteps({ ...d, bookChatSessions: null }, open).length, 0);
  assert.equal(computeNextSteps({ ...d, pageCount: 7 }, open).length, 0);
});

test('weggeklickt (Key je Buch) und Deckel', () => {
  const all = {
    ...base, tree: [{ type: 'chapter', id: 4, name: 'X', pages: [] }], ideen: ideen(6),
    figurenCount: 0, bookChatSessions: 0, pageCount: 20,
  };
  const out = computeNextSteps(all, open);
  assert.equal(out.length, NEXT_STEPS_MAX);
  assert.deepEqual(out.map(s => s.kind), ['emptyChapter', 'ideenCheck', 'figuren']);
  const rest = computeNextSteps(all, k => k !== 'overview.emptyChapter.7.4');
  assert.deepEqual(rest.map(s => s.kind), ['ideenCheck', 'figuren', 'bookChat']);
});

test('leeres Kapitel: Unterkapitel eines ausgeschlossenen Oberkapitels zählt nicht', () => {
  const tree = [
    { type: 'chapter', id: 1, name: 'Teil', excluded: true, hasChildren: true, pages: [] },
    { type: 'chapter', id: 2, name: 'Innen', parent_id: 1, pages: [] },
    { type: 'chapter', id: 3, name: 'Draussen', pages: [] },
  ];
  const isExcluded = (id) => id === 1 || id === 2;
  const out = computeNextSteps({ ...base, tree, isExcluded }, open);
  assert.deepEqual(out[0].params, { id: 3, name: 'Draussen' });
});

test('Analyse veraltet: ab drei nach dem Lauf geänderten Abschnitten, Key je Lauf', () => {
  const at = '2026-05-30T09:40:00.000Z';
  const pages = (n, m) => [
    ...Array.from({ length: n }, (_, i) => ({ id: i, updated_at: '2026-07-01T00:00:00.000Z' })),
    ...Array.from({ length: m }, (_, i) => ({ id: 100 + i, updated_at: '2026-05-01T00:00:00.000Z' })),
  ];
  assert.deepEqual(computeNextSteps({ ...base, analysisAt: at, pages: pages(2, 5) }, open), []);
  const out = computeNextSteps({ ...base, analysisAt: at, pages: pages(3, 5) }, open);
  assert.deepEqual(out, [{ kind: 'analysisStale', key: `overview.analysisStale.7.${at}`, params: { n: 3, total: 8 } }]);
  assert.deepEqual(computeNextSteps({ ...base, pages: pages(5, 0) }, open), [], 'ohne Lauf kein Hinweis');
});

test('Figuren: kein Schritt, wenn die Figuren nur nicht geladen werden konnten', () => {
  const d = { ...base, figurenCount: 0, figurenFailed: true };
  assert.deepEqual(computeNextSteps(d, open), []);
});

test('Fällige Einreichungen zuerst; weggeklickt bis zum nächsten fälligen Termin', () => {
  const d = { ...base, bookChatSessions: 0, pageCount: 20, submissions: { due: 2, latest: '2026-12-20' } };
  assert.deepEqual(computeNextSteps(d, open)[0], { kind: 'submissionsDue', key: 'overview.submissionsDue.7.2026-12-20', params: { n: 2 } });
  assert.equal(computeNextSteps({ ...d, submissions: { due: 0, latest: null } }, open)[0].kind, 'bookChat');
  assert.equal(computeNextSteps({ ...d, submissions: null }, open)[0].kind, 'bookChat');
});

test('leeres Kapitel: weggeklickt gilt für dieses Kapitel, das nächste wird wieder angeboten', () => {
  const tree = [
    { type: 'chapter', id: 4, name: 'Charlotte', pages: [] },
    { type: 'chapter', id: 5, name: 'David', pages: [] },
  ];
  const out = computeNextSteps({ ...base, tree }, k => k !== 'overview.emptyChapter.7.4');
  assert.deepEqual(out.map(s => s.params.id), [5]);
});

test('leeres Kapitel in einem Buch ohne Abschnitte: Abschnitt anlegen statt Buch-Chat', () => {
  const tree = [{ type: 'chapter', id: 4, name: 'Charlotte', pages: [] }];
  assert.equal(computeNextSteps({ ...base, tree, pageCount: 0 }, open)[0].kind, 'firstSection');
});

test('Analyse veraltet: Abschnitte ausgeschlossener Kapitel zählen nicht', () => {
  const at = '2026-05-30T09:40:00.000Z';
  const page = (id, chapter_id) => ({ id, chapter_id, updated_at: '2026-07-01T00:00:00.000Z' });
  const pages = [page(1, 1), page(2, 1), page(3, 1), page(4, 2), page(5, 2)];
  const isExcluded = (id) => id === 1;
  assert.deepEqual(computeNextSteps({ ...base, analysisAt: at, pages, isExcluded }, open), []);
  const out = computeNextSteps({ ...base, analysisAt: at, pages: [...pages, page(6, 2)], isExcluded }, open);
  assert.deepEqual(out[0].params, { n: 3, total: 3 });
});

test('Tagebuch: kein Figuren-Schritt', () => {
  assert.deepEqual(computeNextSteps({ ...base, figurenCount: 0, buchtyp: 'tagebuch' }, open), []);
});

// ── Methoden der Karte ──────────────────────────────────────────────────────
function mount({ app = {}, state = {} } = {}) {
  const dismissed = [];
  const stores = {
    hints: { loaded: true, dismissed: {}, usedChats: {}, isOpen: () => true, chatUsed: () => false, dismiss: (k) => dismissed.push(k) },
    nav: { selectedBookId: 7, tree: [{ type: 'chapter', id: 4, name: 'X', pages: [] }], pages: [{ id: 1 }] },
    jobs: {},
  };
  globalThis.Alpine = { store: (n) => stores[n] };
  globalThis.window = { __app: { _treeBookId: 7, t: (k) => k, ...app } };
  const ctx = {
    overviewBookId: 7, overviewIdeen: [], overviewFiguren: [], overviewForbidden: [], overviewLoadErrors: [],
    overviewBuchtyp: 'roman', overviewBookChatSessions: 2, overviewIsFinished: false, overviewSubmissions: null,
    overviewShowsOtherBook: () => false, overviewLatest: () => ({ chars: 50000 }),
    _chapterRollup: () => ({ isExcluded: () => false }), _memo: (_k, _d, fn) => fn(),
    ...nextStepsMethods, ...state,
  };
  return { ctx, dismissed };
}

test('Baum des vorigen Buchs: keine Vorschläge', () => {
  const { ctx } = mount({ app: { _treeBookId: 3 } });
  assert.deepEqual(ctx.overviewNextSteps(), []);
  assert.ok(mount().ctx.overviewNextSteps().length, 'Vorbedingung');
});

test('ganzes Bündel ausgefallen: kein Figuren-Schritt', () => {
  const kinds = (errors) => mount({ state: { overviewLoadErrors: errors } }).ctx.overviewNextSteps().map(s => s.kind);
  assert.ok(kinds([]).includes('figuren'), 'Vorbedingung');
  assert.ok(!kinds(['overview']).includes('figuren'));
});

test('Komplettanalyse öffnen klickt den Hinweis nicht weg (der Dialog kann abgebrochen werden)', async () => {
  let opened = 0;
  const { ctx, dismissed } = mount({ app: { alleAktualisieren() { opened++; } } });
  await ctx.runOverviewNextStep({ kind: 'analysisStale', key: 'k', params: {} });
  assert.equal(opened, 1);
  assert.deepEqual(dismissed, []);
});

test('Schritt gilt erst als erledigt, wenn seine Karte wirklich aufging', async () => {
  const blocked = mount({ app: { showIdeenBoardCard: false, async toggleIdeenBoardCard() {} } });
  await blocked.ctx.runOverviewNextStep({ kind: 'ideenCheck', key: 'k', params: {} });
  assert.deepEqual(blocked.dismissed, []);
  const ok = mount({ app: { showIdeenBoardCard: false, async toggleIdeenBoardCard() { this.showIdeenBoardCard = true; } } });
  await ok.ctx.runOverviewNextStep({ kind: 'ideenCheck', key: 'k', params: {} });
  assert.deepEqual(ok.dismissed, ['k']);
});

test('Tagebuch: ein leeres Kapitel ist keine Schreibfront (Einträge legt der Kalender an)', () => {
  const tree = [{ type: 'chapter', id: 4, name: '2027', pages: [] }];
  for (const pageCount of [0, 4]) {
    assert.deepEqual(computeNextSteps({ ...base, tree, pageCount, buchtyp: 'tagebuch' }, open), []);
  }
});

test('Offene Leser-Kommentare: vor den eigenen Baustellen, weggeklickt bis sich die Zahl ändert', () => {
  const out = computeNextSteps({ ...base, readerComments: 3, ideen: ideen(5) }, open);
  assert.deepEqual(out[0], { kind: 'readerComments', key: 'overview.readerComments.7.3', params: { n: 3 } });
  const closed = (key) => key !== 'overview.readerComments.7.3';
  assert.notEqual(computeNextSteps({ ...base, readerComments: 3 }, closed)[0]?.kind, 'readerComments');
  assert.equal(computeNextSteps({ ...base, readerComments: 4 }, closed)[0].kind, 'readerComments');
  assert.deepEqual(computeNextSteps({ ...base, readerComments: 0 }, open), []);
});
