// Traeger fuer `loadPages` (book/tree/load.js) ohne Alpine: die echten Baum-
// Methoden (Laden, Aufbau, Nachzug, Stats) plus Attrappen fuer alles, was
// ausserhalb des Seitenbaums liegt (Figuren, Bewertungen, Jobs, Status-Zeile).
import { treeLoadMethods } from '../../../public/js/book/tree/load.js';
import { treeBuildMethods } from '../../../public/js/book/tree/build.js';
import { treeCatchUpMethods } from '../../../public/js/book/tree/catchup.js';

export function serverTree(pages) {
  return {
    chapters: [{ id: 10, name: 'K10', position: 1, pages: pages.map(p => ({ chapter_id: 10, position: 1, name: 'S' + p.id, ...p })) }],
    topPages: [],
  };
}

export function makeLoadCtx({ bookId = '3', treeBookId = null, pages = [], tokEsts = {} } = {}) {
  const calls = [];
  const ctx = {
    ...treeLoadMethods,
    ...treeBuildMethods,
    ...treeCatchUpMethods,
    calls,
    $store: {
      nav: { selectedBookId: bookId, books: [], tree: [], pages },
      badges: {},
      catalogUi: {},
      session: { currentUser: { email: 'dev@local' } },
    },
    _treeBookId: treeBookId,
    _tokenEstGen: 0,
    tokEsts,
    pageLastChecked: {},
    t: (k) => k,
    setStatus() {},
    currentBuchtyp: () => null,
    isTagebuch: () => false,
    _loadDiaryAnniversaryOpen: () => false,
    _loadTreeOpenState: () => ({}),
    _refreshChapterStats() {},
    _applyPageStatus() {},
    _overlayPendingStructure() { calls.push('overlay'); },
    async loadBookReviewHistory() {},
    async loadFiguren() {},
    async loadLastKomplettRun() {},
    checkPendingJobs() {},
    loadTokenEstimates() { calls.push('tokenEstimates'); },
    _checkTreeDrift() {},
  };
  const build = ctx._buildTreeFromResponse;
  ctx._buildTreeFromResponse = function (...args) { calls.push('build'); return build.apply(this, args); };
  // Buch-Guard (cards/book-guard.js#isSelectedBook) liest Alpine.store('nav').
  globalThis.window = {
    ...(globalThis.window || {}),
    Alpine: { store: (k) => (k === 'nav' ? ctx.$store.nav : undefined) },
    dispatchEvent: () => true,
  };
  return ctx;
}

// Alle Endpunkte der Seitenbaum-Plaketten liefern `body` (Default: leer).
export function stubFetch(body = {}) {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
  return () => { globalThis.fetch = prev; };
}
