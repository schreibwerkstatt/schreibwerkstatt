// Ablage-Liste: geteilter Kern der beiden Ablage-Leisten (docs/ablage.md) —
// neben dem Notebook-Editor (cards/ablage-card.js, Leisten-Slot 'ablage') und
// im Bucheditor (Panel in der Karte, cards/book-editor/stash.js). Beide
// spreaden `ablageListState()` + `ablageListMethods` und rendern das Fragment
// partials/ablage-list.html; was der Host selbst liefert:
//   ablageCanInsert(entry) → { ok, reason }   darf/kann jetzt eingefügt werden?
//   ablageInsert(entry)                        an der Cursor-Position einfügen
//
// Geladen wird beim Einblenden (`ablageShown(true)`), nach eigenem Ablegen/
// Löschen (EVT.ABLAGE_CHANGED — auch die andere Leiste im selben Tab) und bei
// Änderungen aus anderen Tabs/Geräten/von Mitautoren (Bereich `ablage` des
// Meta-Kanals, docs/live-sync.md). Der Inhalt einer Passage erscheint nur als
// Klartext (`x-text`), nie als HTML.

import { fetchJson, sendJson } from '../utils/net.js';
import { fmtDateTime } from '../utils/date.js';
import { tRaw, tErrorRaw } from '../i18n.js';
import { EVT } from '../events.js';
import { stashPreviewText, stashCharCount, STASH_MAX_HTML } from './ablage-html.js';

export const ablageListState = () => ({
  ablageEntries: [],
  ablageLoading: false,
  ablageError: '',
  ablageLoadedFor: null,
  ablageVisible: false,
  ablageBusyId: null,
  _ablageSeq: 0,
  _ablageAbort: null,
});

function _bookId() {
  return window.Alpine?.store('nav')?.selectedBookId ?? null;
}

function _decorate(e) {
  return { ...e, preview: stashPreviewText(e.html), chars: stashCharCount(e.html) };
}

/** Passage ablegen (beide Editoren). Wirft bei Fehler — der Aufrufer lässt den
 *  Text dann stehen. Meldet die neue Passage den Leisten dieses Tabs.
 *  Zu gross: Vorab-Prüfung ohne Request, derselbe Fehler wie die 413 des Servers. */
export async function postStash(bookId, { html, pageId = null }) {
  if (typeof html === 'string' && html.length > STASH_MAX_HTML) {
    const body = { error_code: 'STASH_TOO_LARGE', params: { max: STASH_MAX_HTML } };
    throw Object.assign(new Error('STASH_TOO_LARGE'), { status: 413, code: body.error_code, body });
  }
  const row = await sendJson(`/stash/${bookId}`, 'POST', { html, page_id: pageId });
  window.dispatchEvent(new CustomEvent(EVT.ABLAGE_CHANGED, { detail: { bookId } }));
  return row;
}

/** Fehler eines Ablage-Requests als Meldung: Server-Code, sonst (Netzfehler,
 *  Antwort ohne Code) der Satz der Aktion — Ablegen bzw. Löschen. */
export function stashErrorMessage(e, fallbackKey = 'ablage.error.save') {
  if (e?.body?.error_code) return tErrorRaw(e.body);
  return tRaw(fallbackKey);
}

/** Rückmeldung als Toast (`severity`: 'ok' | 'warn' | 'err'). */
export function stashToast(message, severity = 'ok') {
  window.__app?._showJobToast?.({ message, severity, jobType: 'ablage', bookId: _bookId() });
}

export const ablageListMethods = {
  // Vom Host gerufen, wenn die Leiste ein-/ausgeblendet wird.
  ablageShown(visible) {
    this.ablageVisible = !!visible;
    if (visible) this.ablageLoad();
  },

  // Einmalig im init() des Hosts: Live-Abgleich und Buchwechsel.
  _ablageListen(signal) {
    window.addEventListener(EVT.ABLAGE_CHANGED, (e) => {
      if (this.ablageVisible && Number(e.detail?.bookId) === Number(_bookId())) this.ablageLoad({ quiet: true });
      else this.ablageLoadedFor = null;
    }, { signal });
    window.addEventListener(EVT.BOOK_META_CHANGED, (e) => {
      if (!e.detail?.kinds?.includes('ablage')) return;
      if (this.ablageVisible) this.ablageLoad({ quiet: true });
      else this.ablageLoadedFor = null;
    }, { signal });
    window.addEventListener(EVT.BOOK_CHANGED, () => {
      this._ablageAbort?.abort();
      Object.assign(this, { ablageEntries: [], ablageError: '', ablageLoadedFor: null, ablageBusyId: null });
      if (this.ablageVisible) this.ablageLoad();
    }, { signal });
  },

  // `quiet`: stiller Abgleich — keine Ladeanzeige, Liste bleibt bei Fehler stehen.
  async ablageLoad({ quiet = false } = {}) {
    const bookId = _bookId();
    if (!bookId) return;
    const seq = ++this._ablageSeq;
    this._ablageAbort?.abort();
    const ctrl = new AbortController();
    this._ablageAbort = ctrl;
    if (!quiet && this.ablageLoadedFor !== bookId) this.ablageLoading = true;
    try {
      const { entries } = await fetchJson(`/stash/${bookId}`, { signal: ctrl.signal });
      if (seq !== this._ablageSeq || bookId !== _bookId()) return;
      this.ablageEntries = (entries || []).map(_decorate);
      this.ablageLoadedFor = bookId;
      this.ablageError = '';
    } catch (e) {
      if (e?.name === 'AbortError' || seq !== this._ablageSeq) return;
      if (!quiet || !this.ablageEntries.length) this.ablageError = tRaw('ablage.error.load');
    } finally {
      if (seq === this._ablageSeq) this.ablageLoading = false;
    }
  },

  ablageDate(entry) {
    return fmtDateTime(entry.created_at, window.Alpine?.store('shell')?.uiLocale || 'de') || '';
  },

  async ablageDelete(entry) {
    if (!entry || this.ablageBusyId) return;
    const app = window.__app;
    const ok = await app.appConfirm({ message: tRaw('ablage.deleteConfirm'), danger: true });
    if (!ok) return;
    const bookId = _bookId();
    this.ablageBusyId = entry.id;
    try {
      await sendJson(`/stash/${bookId}/${entry.id}`, 'DELETE');
      this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
      window.dispatchEvent(new CustomEvent(EVT.ABLAGE_CHANGED, { detail: { bookId } }));
    } catch (e) {
      // Schon anderswo gelöscht: Liste nachziehen statt Fehler.
      if (e?.status === 404) this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
      else stashToast(stashErrorMessage(e, 'ablage.error.delete'), 'err');
    } finally {
      this.ablageBusyId = null;
    }
  },

  // Einfügen-Knopf: Host prüft und fügt ein; ein Grund steht im Tooltip.
  ablageInsertTip(entry) {
    const { ok, reason } = this.ablageCanInsert(entry);
    return ok ? tRaw('ablage.insertTitle') : tRaw(reason);
  },
};
