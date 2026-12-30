// Verlassener Abschnitt mit Entwurf (app/app-outbox.js): er wird gleich gesendet,
// nicht erst beim nächsten Fokuswechsel, und die Ansicht zeigt danach den neuen Stand.
//
// DIE INVARIANTEN:
//   1. Beim Verlassen (Editor zu, Karte, anderer Abschnitt) stösst die Outbox an.
//   2. `settleDrafts` wartet einen laufenden Durchgang ab und sendet dann, was
//      seither dazukam — Exporte rufen es, bevor der Server das Buch liest.
//   3. Ist der gesendete Abschnitt in der Leseansicht offen, wird er nachgeladen.
//   4. Beim Start läuft ein Durchgang, sobald das Konto feststeht: vorher sind
//      die Entwürfe herrenlos und werden nicht gesehen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';

globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};
const ls = new Map();
globalThis.localStorage = {
  get length() { return ls.size; }, key(i) { return [...ls.keys()][i] ?? null; },
  getItem(k) { return ls.has(k) ? ls.get(k) : null; }, setItem(k, v) { ls.set(k, String(v)); },
  removeItem(k) { ls.delete(k); }, clear() { ls.clear(); },
};
globalThis.window = { dispatchEvent: () => true, addEventListener: () => {} };
globalThis.document = Object.assign(parseHTML('<!doctype html><html><body></body></html>').document, { visibilityState: 'visible' });
globalThis.Alpine = { store: () => ({ selectedBookId: 7 }) };

const { writeDraft, listDraftPageIds } = await import('../../public/js/editor/draft-storage.js');
const { appOutboxMethods } = await import('../../public/js/app/app-outbox.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

const saved = [];
let gate = null;
contentRepo.savePage = async (id) => { saved.push(id); if (gate) await gate; return { id, updated_at: 'T1' }; };

function box(extra = {}) {
  const watchers = [];
  return Object.assign(Object.create(appOutboxMethods), {
    editMode: false, currentPage: null, conflictResolution: null, refetched: 0, watchers,
    $store: { nav: { pages: [], tree: [] }, session: { pendingSyncCount: 0 } },
    $watch(get, cb) { watchers.push(cb); },
    t: (k) => k, setStatus() {}, _refreshRescueCount() {},
    async _refetchCurrentPage() { this.refetched++; },
    ...extra,
  });
}
test.beforeEach(() => { ls.clear(); saved.length = 0; gate = null; });
const tick = () => new Promise((r) => setTimeout(r, 20));

test('Abschnitt mit Entwurf verlassen: er wird sofort gesendet', async () => {
  const c = box();
  c._installOutbox(new AbortController().signal);
  await tick();
  writeDraft(1, '<p>neu</p>', '<p>alt</p>', 'T0');
  for (const cb of c.watchers) cb(null, 1);
  await tick();
  assert.deepEqual(saved, [1]);
  assert.deepEqual(listDraftPageIds(), []);
});

test('settleDrafts während eines Durchgangs: wartet ihn ab und sendet den Rest', async () => {
  const c = box();
  writeDraft(1, '<p>a</p>', '<p>alt</p>', 'T0');
  let open; gate = new Promise((r) => { open = r; });
  const first = c._flushOutbox();
  await tick();
  writeDraft(2, '<p>b</p>', '<p>alt</p>', 'T0');
  const settled = c.settleDrafts();
  open(); gate = null;
  await settled; await first;
  assert.deepEqual(saved, [1, 2]);
  assert.deepEqual(listDraftPageIds(), []);
});

test('gesendeter Abschnitt steht in der Leseansicht: sie lädt nach', async () => {
  const c = box({ currentPage: { id: 1 } });
  writeDraft(1, '<p>a</p>', '<p>alt</p>', 'T0');
  await c._flushOutbox();
  assert.equal(c.refetched, 1);
  writeDraft(2, '<p>a</p>', '<p>alt</p>', 'T0');
  await c._flushOutbox();
  assert.equal(c.refetched, 1, 'ein anderer Abschnitt lädt nichts nach');
});

test('Start: Durchgang erst nach der Konto-Setzung', () => {
  const src = readFileSync(new URL('../../public/js/app/app-init.js', import.meta.url), 'utf8');
  const owner = src.indexOf('await whenStructureQueueReady()');
  assert.ok(owner > 0);
  // … und erst nach Baum und Adresse: das Nachsenden lädt den Baum neu und überholte
  // sonst das erste Laden samt dem Ziel des Deep-Links.
  const routed = src.indexOf('this._setupHashRouting()');
  assert.ok(routed > owner);
  assert.equal(src.indexOf('this.settleDrafts()') > routed, true);
});

test('Autosave des verlassenen Abschnitts läuft noch: die Outbox sendet erst danach', async () => {
  const { savePage } = await import('../../public/js/editor/shared/page-api.js');
  const c = box();
  let done;
  gate = new Promise((r) => { done = r; });
  const autosave = savePage(1, { html: '<p>eins</p>', source: 'main', expectedUpdatedAt: 'T0' });
  writeDraft(1, '<p>eins zwei</p>', '<p>alt</p>', 'T0');
  const run = c.settleDrafts();
  await tick();
  assert.deepEqual(saved, [1], 'nur der Autosave ist unterwegs');
  gate = null; done();
  await autosave; await run;
  assert.deepEqual(saved, [1, 1]);
  assert.deepEqual(listDraftPageIds(), []);
});

test('Nach dem Autosave: erst räumt der Editor seinen Entwurf, dann liest ihn die Outbox', async () => {
  const { savePage } = await import('../../public/js/editor/shared/page-api.js');
  const { clearDraft } = await import('../../public/js/editor/draft-storage.js');
  const c = box();
  let done;
  gate = new Promise((r) => { done = r; });
  // Wie quickSave: nach der Antwort folgen noch einige Schritte bis zum Räumen.
  const autosave = (async () => {
    await savePage(1, { html: '<p>eins</p>', source: 'main', expectedUpdatedAt: 'T0' });
    for (let i = 0; i < 10; i++) await null;
    clearDraft(1);
  })();
  writeDraft(1, '<p>eins</p>', '<p>alt</p>', 'T0');
  const run = c.settleDrafts();
  await tick();
  gate = null; done();
  await autosave; await run;
  assert.deepEqual(saved, [1], 'derselbe Text geht nicht zweimal hinaus');
});

test('Hängender Save: sein Abschnitt kommt später dran, die übrigen gehen hinaus', async (t) => {
  const { savePage } = await import('../../public/js/editor/shared/page-api.js');
  const c = box();
  let done;
  gate = new Promise((r) => { done = r; });
  const hung = savePage(1, { html: '<p>eins</p>', source: 'main', expectedUpdatedAt: 'T0' });
  gate = null;
  writeDraft(1, '<p>eins zwei</p>', '<p>alt</p>', 'T0');
  writeDraft(2, '<p>b</p>', '<p>alt</p>', 'T0');
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...a) => real(fn, Math.min(ms || 0, 20), ...a));
  await Promise.race([c._flushOutbox(), new Promise((r) => real(r, 500))]);
  assert.deepEqual(saved, [1, 2]);
  assert.deepEqual(listDraftPageIds(), [1], 'der Entwurf bleibt liegen');
  done(); await hung;
});
