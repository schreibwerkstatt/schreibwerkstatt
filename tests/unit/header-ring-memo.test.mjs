// Heute-Ring im Kopf (app-view/bookscope.js): die Vorlage ruft die Ring-Methoden
// rund 25-mal je Durchlauf. Jeder Aufruf summierte alle Abschnitte des Buchs —
// bei 2600 Abschnitten hielt das nach jedem Speichern die Oberfläche an.
//
// DIE INVARIANTEN:
//   1. Gleicher Stand ⇒ jede Kennzahl summiert das Buch höchstens einmal.
//   2. Neuer Stand (Speichern, Abschnitt dazu/weg, Verlauf, Tagesziel, Buch)
//      ⇒ frischer Wert.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

globalThis.window = globalThis;
globalThis.Alpine = { raw: (x) => x, store: () => ({}) };
const { bookscopeMethods } = await import('../../public/js/app/app-view/bookscope.js');
const { localIsoDate, isoAddDays } = await import('../../public/js/utils.js');

const N = 50;
const yesterday = () => isoAddDays(localIsoDate(), -1);
function root({ chars = 100 } = {}) {
  const pages = Array.from({ length: N }, (_, i) => ({ id: i + 1 }));
  const counter = { reads: 0 };
  const est = (over = {}) => new Proxy(
    { ...Object.fromEntries(pages.map((p) => [p.id, { chars, words: 1, tok: 1 }])), ...over },
    { get(t, k) { counter.reads++; return t[k]; } },
  );
  const r = Object.create(null);
  Object.defineProperties(r, Object.getOwnPropertyDescriptors(bookscopeMethods));
  r.tokEsts = est();
  r.$store = {
    nav: { selectedBookId: 1, pages },
    shell: { uiLocale: 'de' },
    progress: {
      dailyProgressBookId: 1, dailyProgressFailed: [], dailyProgressDailyGoalChars: 1000,
      dailyProgressStats: [{ recorded_at: yesterday(), chars: N * 100 }],
    },
  };
  return { r, est, counter };
}

test('gleicher Stand: viele Aufrufe summieren das Buch höchstens einmal je Kennzahl', () => {
  const { r, counter } = root();
  for (let i = 0; i < 20; i++) { r.headerTodayRing(); r.headerRingDetail(); r.headerWeekBars(); r.headerStreak(); }
  assert.ok(counter.reads <= 4 * N, `${counter.reads} Lesezugriffe statt höchstens ${4 * N}`);
});

test('Speichern (tokEsts neu zugewiesen) zeigt sofort den neuen Stand', () => {
  const { r, est } = root();
  assert.equal(r.headerTodayRing().chars, 0);
  r.tokEsts = est({ 1: { chars: 350, words: 1, tok: 1 } });
  assert.equal(r.headerTodayRing().chars, 250);
  assert.equal(r.headerRingDetail().chars, 250);
  assert.equal(r.headerWeekBars().at(-1).isToday, true);
});

test('Abschnitt aus nav.pages entfernt (splice) zählt nicht mehr mit', () => {
  const { r, est } = root();
  r.tokEsts = est({ 1: { chars: 350, words: 1, tok: 1 } });
  assert.equal(r.headerTodayRing().chars, 250);
  r.$store.nav.pages.splice(1, 1);
  assert.equal(r.headerTodayRing().chars, 150);
});

test('neuer Verlauf, neues Tagesziel und Buchwechsel rechnen neu', () => {
  const { r, est } = root();
  r.tokEsts = est({ 1: { chars: 600, words: 1, tok: 1 } });
  assert.equal(r.headerTodayRing().pct, 50);
  r.$store.progress.dailyProgressDailyGoalChars = 2000;
  assert.equal(r.headerTodayRing().pct, 25);
  r.$store.progress.dailyProgressStats = [{ recorded_at: yesterday(), chars: N * 100 + 400 }];
  assert.equal(r.headerTodayRing().chars, 100);
  r.$store.progress.dailyProgressStats = [];
  r.$store.progress.dailyProgressBookId = 2;
  assert.equal(r.headerTodayRing().chars, 0);
  r.$store.progress.dailyProgressBookId = 1;
  assert.equal(r.headerTodayRing().chars, N * 100 + 500);
});
