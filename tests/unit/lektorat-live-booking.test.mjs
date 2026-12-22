// Buchen und Ausbuchen der Übernahmen im Notebook-Edit-Modus
// (public/js/editor/lektorat-live.js#_flushLektoratLiveApplied): ob ein Save
// eine Übernahme trägt, entscheidet für den beobachteten Abschnitt ihr
// Positions-Anker im gespeicherten Text — nicht eine Suche im ganzen Text, die
// dieselbe Korrektur an anderer Stelle fände («dass» steht fast überall).
// Scheitert die Buchung für einen verlassenen Abschnitt, wartet sie weiter.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = {
  dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
  matchMedia() { return { matches: false, addEventListener() {} }; }, location: {}, innerHeight: 800,
};
globalThis.document = window.document;
globalThis.document.getSelection = () => null;
globalThis.NodeFilter ??= window.NodeFilter || { SHOW_TEXT: 4 };
globalThis.Alpine = { store: () => ({}) };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const { lektoratLiveMethods } = await import('../../public/js/editor/lektorat-live.js');

// Server: gebuchte Listen je Lauf; `fail` lässt den nächsten PATCH scheitern.
function makeServer() {
  const s = { lists: new Map(), patches: [], fail: 0 };
  globalThis.fetch = async (url, opts = {}) => {
    const id = Number(String(url).split('/')[3]);
    const cur = s.lists.get(id) || { applied: [], selected: [] };
    if (String(url).endsWith('/details')) {
      return { ok: true, json: async () => ({ applied_errors_json: cur.applied, selected_errors_json: cur.selected }) };
    }
    if (s.fail > 0) { s.fail--; return { ok: false, status: 500 }; }
    const body = JSON.parse(opts.body);
    s.patches.push({ id, body });
    s.lists.set(id, { applied: body.applied_errors_json, selected: body.selected_errors_json });
    return { ok: true };
  };
  return s;
}

const F = { typ: 'grammatik', original: 'das er kommt', korrektur: 'dass er kommt', erklaerung: '' };
const BEFORE = '<p>Ich weiss, dass er kommt.</p><p>Sie meint, das er kommt.</p>';

function makeApp(el, pageId) {
  const f = { ...F };
  return {
    ...lektoratLiveMethods,
    editMode: true, checkDone: true, focusActive: false,
    lektoratFindings: [f], selectedFindings: [true], appliedOriginals: [],
    lastCheckId: pageId, currentPage: { id: pageId }, saveApplying: null, pageHistory: [],
    originalHtml: BEFORE, statusLog: [],
    $store: { nav: { selectedBookId: null } },
    _getEditEl: () => el,
    findingSelectable: () => true,
    t: (k) => k, tn: (k) => k,
    setStatus(m) { this.statusLog.push(m); },
    _skipSummary: () => '',
    _setFindingPresence() {},
    _placeCaretAfterCorrection() {},
    refreshPageAges() {},
    // Übernahme im Live-DOM: der zweite Absatz bekommt die Korrektur.
    _applyLektoratInEditor(list) {
      el.children[1].textContent = 'Sie meint, dass er kommt.';
      return { applied: list, skipped: [] };
    },
  };
}

// Je Test eigener Abschnitt + Lauf (= pageId): der Modul-Zustand bleibt zwischen Tests stehen.
async function setup(pageId) {
  const el = document.createElement('div');
  el.innerHTML = BEFORE;
  document.body.replaceChildren(el);
  const server = makeServer();
  const app = makeApp(el, pageId);
  app._syncLektoratLive();
  await app.applyLektoratLive([0]);
  assert.deepEqual(app.appliedOriginals, ['das er kommt'], 'Übernahme im Editor');
  return { el, app, server };
}

const appliedOf = (server, id) => (server.lists.get(id)?.applied || []).map(e => e.original);

test('Strg+Z einer gebuchten Übernahme wird ausgebucht, obwohl die Korrektur anderswo steht', async () => {
  const { el, app, server } = await setup(10);
  await app._flushLektoratLiveApplied(el.innerHTML);
  assert.deepEqual(appliedOf(server, 10), ['das er kommt'], 'gebucht nach dem Save');

  el.children[1].textContent = 'Sie meint, das er kommt.'; // Strg+Z
  app._relocateLektoratLive();
  assert.deepEqual(app.appliedOriginals, [], 'Befund wieder offen');

  await app._flushLektoratLiveApplied(el.innerHTML); // Save mit dem zurückgenommenen Stand
  assert.deepEqual(appliedOf(server, 10), [], 'ausgebucht');
});

test('Übernahme während eines laufenden Saves wird erst mit dem Save gebucht, der sie trägt', async () => {
  const { el, app, server } = await setup(20);
  // Der Save lief schon vor der Übernahme: er trägt den alten Text, in dem
  // «dass er kommt» nur im ersten Absatz steht.
  await app._flushLektoratLiveApplied(BEFORE);
  assert.equal(server.patches.length, 0, 'nicht zu früh gebucht');

  await app._flushLektoratLiveApplied(el.innerHTML);
  assert.deepEqual(appliedOf(server, 20), ['das er kommt'], 'mit dem nächsten Save gebucht');
});

test('gescheiterte Buchung eines verlassenen Abschnitts wartet auf den nächsten Save', async () => {
  const { el, app, server } = await setup(30);
  const saved = el.innerHTML;
  // Abschnittswechsel: die offene Seite und ihr Zustand sind jetzt andere.
  app.currentPage = { id: 31 };
  app.appliedOriginals = [];
  server.fail = 1;
  await app._flushLektoratLiveApplied(saved, 30);
  assert.equal(server.patches.length, 0, 'PATCH gescheitert');

  await app._flushLektoratLiveApplied(saved, 30);
  assert.deepEqual(appliedOf(server, 30), ['das er kommt'], 'beim nächsten Save nachgeholt');
});

// Multimenge: dieselbe Stelle ist aus einem früheren Save schon einmal gebucht
// (gleichlautender Befund an anderer Stelle). Strg+Z der neuen Übernahme bucht
// nur deren Eintrag aus, der frühere bleibt.
test('Strg+Z bucht nur die eigene Übernahme aus, nicht die gleichlautende frühere', async () => {
  const { el, app, server } = await setup(40);
  const early = { ...F, at: '2026-12-22T09:00:00.000Z' };
  server.lists.set(40, { applied: [early], selected: [early] });
  await app._flushLektoratLiveApplied(el.innerHTML);
  assert.deepEqual(appliedOf(server, 40), ['das er kommt', 'das er kommt'], 'zweite Annahme gebucht');

  el.children[1].textContent = 'Sie meint, das er kommt.'; // Strg+Z
  app._relocateLektoratLive();
  await app._flushLektoratLiveApplied(el.innerHTML);
  assert.deepEqual(server.lists.get(40).applied, [early], 'nur die eigene ausgebucht');
  assert.deepEqual(server.lists.get(40).selected, [early]);
});
