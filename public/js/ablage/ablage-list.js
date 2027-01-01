// Ablage-Liste: geteilter Kern der beiden Ablage-Leisten (docs/ablage.md) —
// neben dem Notebook-Editor (cards/ablage-card.js, Leisten-Slot 'ablage') und
// im Bucheditor (Panel in der Karte, cards/book-editor/stash.js). Beide
// spreaden `ablageListState()` + `ablageListMethods` und rendern das Fragment
// partials/ablage-list.html; was der Host selbst liefert:
//   ablageCanInsert(entry) → { ok, reason }   darf/kann jetzt eingefügt werden?
//   ablageInsert(entry)                        an der Cursor-Position einfügen
//
// Die Liste trägt nur Anriss und Kennzahlen (GET /stash/:book_id); das HTML
// einer Passage holt `ablageHtml` erst beim Einfügen. Geladen wird beim
// Einblenden (`ablageShown`), nach eigenem Ablegen/Ändern/Löschen
// (EVT.ABLAGE_CHANGED — auch die andere Leiste im selben Tab), bei Änderungen
// aus anderen Tabs/Geräten/von Mitautoren (Bereich `ablage` des Meta-Kanals,
// docs/live-sync.md) und bei einer neuen Suche. Der Inhalt einer Passage
// erscheint nur als Klartext (`x-text`), nie als HTML.

import { fetchJson, sendJson } from '../utils/net.js';
import { fmtDateTime } from '../utils/date.js';
import { tRaw, tnRaw, tErrorRaw } from '../i18n.js';
import { EVT } from '../events.js';
import { selectedBookId as _bookId, loadToken } from '../cards/book-guard.js';
import { STASH_MAX_HTML, STASH_NOTE_MAX, STASH_PREVIEW_CHARS, stashBodyText } from './ablage-text.js';
import { afterUnsaved } from '../unsaved.js';
import { isRowBodyClick } from '../row-click.js';

// Wartezeit nach dem letzten Tastendruck im Suchfeld.
const SEARCH_DEBOUNCE_MS = 250;

export const ablageListState = () => ({
  ablageEntries: [],
  ablageLoading: false,
  ablageError: '',
  ablageLoadedFor: null,
  ablageVisible: false,
  ablageBusyId: null,
  ablageQuery: '',
  ablageNotInserted: false, // Filter «Nicht eingefügt»
  ablageOpen: {},          // aufgeklappte Passagen («Ganzen Text anzeigen»), id → true
  ablageTexts: {},         // ganzer Klartext gekürzter Passagen, id → Text
  ablageNoteId: null,
  ablageNoteDraft: '',
  ablageNoteBusy: false,
  ablageNoteMax: STASH_NOTE_MAX,
  _ablageSeq: 0,
  _ablageAbort: null,
  _ablageQueryTimer: null,
});

const _locale = () => window.Alpine?.store('shell')?.uiLocale || 'de';

function _changed(bookId) {
  window.dispatchEvent(new CustomEvent(EVT.ABLAGE_CHANGED, { detail: { bookId } }));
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
  _changed(bookId);
  return row;
}

/** Fehler eines Ablage-Requests als Meldung: Server-Code, sonst (Netzfehler,
 *  Antwort ohne Code) der Satz der Aktion — Ablegen, Löschen, Laden, Notiz. */
export function stashErrorMessage(e, fallbackKey = 'ablage.error.save') {
  if (e?.body?.error_code) return tErrorRaw(e.body);
  return tRaw(fallbackKey);
}

/** Passage ablegen und das Ergebnis melden. Rückgabe: true = liegt in der Ablage. */
export async function stashPassage(html, { pageId = null } = {}) {
  if (!html) {
    stashToast(tRaw('ablage.addNothing'), 'warn');
    return false;
  }
  try {
    await postStash(_bookId(), { html, pageId });
    stashToast(tRaw('ablage.added'), 'ok');
    return true;
  } catch (e) {
    stashToast(stashErrorMessage(e), 'err');
    return false;
  }
}

/** Rückmeldung als Toast (`severity`: 'ok' | 'warn' | 'err'). `action`: Knopf
 *  `{ label, run }` darin. */
export function stashToast(message, severity = 'ok', action = null) {
  window.__app?._showJobToast?.({ message, severity, jobType: 'ablage', bookId: _bookId(), action });
}

export const ablageListMethods = {
  // Vom Host gerufen (x-effect auf die Sichtbarkeit). Geladen wird nur beim
  // Wechsel auf sichtbar und ausserhalb des Effekts: liest der Effekt den
  // Lade-Zustand mit, löst jeder Ladevorgang ihn erneut aus (Doppel-Request).
  ablageShown(visible) {
    const was = this.ablageVisible;
    this.ablageVisible = !!visible;
    if (visible && !was) queueMicrotask(() => this.ablageLoad());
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
      clearTimeout(this._ablageQueryTimer);
      Object.assign(this, {
        ablageEntries: [], ablageError: '', ablageLoadedFor: null, ablageBusyId: null,
        ablageQuery: '', ablageNotInserted: false, ablageOpen: {}, ablageTexts: {}, ablageNoteId: null, ablageNoteDraft: '',
      });
      if (this.ablageVisible) this.ablageLoad();
    }, { signal });
  },

  // `quiet`: stiller Abgleich — keine Ladeanzeige, Liste bleibt bei Fehler stehen.
  // `showError`: Fehler trotzdem melden (Suche: die alte Liste passt nicht zur Eingabe).
  async ablageLoad({ quiet = false, showError = !quiet } = {}) {
    const bookId = _bookId();
    if (!bookId) return;
    const isCurrent = loadToken(this, '_ablageSeq', bookId);
    this._ablageAbort?.abort();
    const ctrl = new AbortController();
    this._ablageAbort = ctrl;
    if (!quiet && this.ablageLoadedFor !== bookId) this.ablageLoading = true;
    const q = this.ablageQuery.trim();
    try {
      const url = `/stash/${bookId}` + (q ? `?q=${encodeURIComponent(q)}` : '');
      const { entries } = await fetchJson(url, { signal: ctrl.signal });
      if (!isCurrent()) return;
      this.ablageEntries = entries || [];
      this.ablageLoadedFor = bookId;
      this.ablageError = '';
    } catch (e) {
      if (e?.name === 'AbortError' || !isCurrent.latest()) return;
      if (showError || !this.ablageEntries.length) this.ablageError = tRaw('ablage.error.load');
    } finally {
      if (isCurrent.latest()) this.ablageLoading = false;
    }
  },

  // Suchfeld (@input): neu laden, sobald der User eine Pause macht.
  ablageQueryChanged() {
    clearTimeout(this._ablageQueryTimer);
    this._ablageQueryTimer = setTimeout(() => this.ablageSearch(), SEARCH_DEBOUNCE_MS);
  },

  ablageClearQuery() {
    this.ablageQuery = '';
    clearTimeout(this._ablageQueryTimer);
    this.ablageSearch();
  },

  ablageSearch() {
    return this.ablageLoad({ quiet: true, showError: true });
  },

  // Was die Liste zeigt: die geladenen Einträge, auf Wunsch ohne schon Eingefügtes.
  ablageShownEntries() {
    return this.ablageNotInserted ? this.ablageEntries.filter((x) => !x.inserted_at) : this.ablageEntries;
  },

  ablageInsertedEntries() {
    return this.ablageEntries.filter((x) => x.inserted_at);
  },

  // Der Filter lässt nichts übrig; bei aktiver Suche gilt das nur für die Treffer.
  ablageAllInsertedKey() {
    return this.ablageQuery.trim() ? 'ablage.allInsertedHits' : 'ablage.allInserted';
  },

  // ── Ganzer Text (DESIGN.md «Gekappter Lesetext») ───────────────────────────
  // Der Server hat den Anriss gekürzt: den Rest holt erst das Aufklappen.
  ablageCut(entry) {
    return entry.chars > STASH_PREVIEW_CHARS;
  },
  ablageText(entry) {
    return (this.ablageOpen[entry.id] && this.ablageTexts[entry.id]) || entry.preview;
  },
  async ablageToggleText(entry) {
    const { id } = entry;
    const open = !this.ablageOpen[id];
    if (open && this.ablageCut(entry) && !this.ablageTexts[id]) {
      const html = await this.ablageHtml(entry, 'ablage.error.text');
      if (html == null) return;
      this.ablageTexts = { ...this.ablageTexts, [id]: stashBodyText(html) };
    }
    this.ablageOpen = { ...this.ablageOpen, [id]: open };
  },
  // Klick auf den gekappten Anriss klappt ihn auf; zu geht er nur über den Knopf,
  // im offenen Text wird gelesen und markiert.
  ablagePreviewClick(entry, event, foldable) {
    if (foldable && !this.ablageOpen[entry.id] && isRowBodyClick(event)) this.ablageToggleText(entry);
  },

  // Kopf von Aktionsmenü und Buchauswahl: woran man die Passage erkennt.
  ablageSubject(entry) {
    return entry?.preview || entry?.captions || tRaw('ablage.previewStructure');
  },

  // Zeile unter der Herkunft: Tag und Umfang (Länge nur mit Text, dazu Bilder,
  // Tabellen, Diagramme); die Uhrzeit steht im Tooltip.
  ablageMeta(entry) {
    const when = fmtDateTime(entry.created_at, _locale(), { dateStyle: 'medium' }) || '';
    const counts = [['chars', entry.chars], ['images', entry.image_count], ['tables', entry.table_count], ['diagrams', entry.diagram_count]];
    return [when, ...counts.filter(([, n]) => n).map(([k, n]) => tnRaw(`ablage.${k}`, n))].filter(Boolean).join(', ');
  },
  ablageDate(entry) {
    return fmtDateTime(entry.created_at, _locale()) || '';
  },

  ablageInsertedLabel(entry) {
    if (!entry?.inserted_at) return '';
    const when = fmtDateTime(entry.inserted_at, _locale()) || '';
    return tRaw('ablage.insertedAt', { when });
  },

  /** HTML der Passage fürs Einfügen und Kopieren (die Liste trägt keins). Liegt die Passage
   *  nicht mehr in der Ablage, fällt sie aus der Liste; Fehler als Toast, Rückgabe null. */
  async ablageHtml(entry, errorKey = 'ablage.error.fetch') {
    if (typeof entry?.html === 'string') return entry.html;
    const bookId = _bookId();
    try {
      const row = await fetchJson(`/stash/${bookId}/${entry.id}`);
      return typeof row?.html === 'string' ? row.html : null;
    } catch (e) {
      if (e?.status === 404) this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
      stashToast(stashErrorMessage(e, errorKey), 'err');
      return null;
    }
  },

  // Nach erfolgreichem Einfügen: Vermerk «eingefügt am …». Scheitert er, bleibt
  // der Text trotzdem eingefügt — nur der Vermerk fehlt, darum kein Toast.
  async ablageMarkInserted(entry) {
    const bookId = _bookId();
    try {
      const row = await sendJson(`/stash/${bookId}/${entry.id}`, 'PATCH', { inserted: true });
      this.ablageEntries = this.ablageEntries.map((x) => (x.id === row.id ? row : x));
      _changed(bookId);
    } catch { /* Vermerk ist Komfort */ }
  },

  async ablageDelete(entry) {
    if (!entry || this.ablageBusyId) return;
    const app = window.__app;
    const bookId = _bookId();
    const ok = await app.appConfirm({ message: tRaw('ablage.deleteConfirm'), danger: true });
    if (ok && await this._ablageRemove(entry, { bookId })) this._ablageOfferUndo([entry.id], bookId);
  },

  // «Eingefügte löschen»: genau die Einträge, die die Rückfrage gezählt hat.
  async ablageDeleteInserted() {
    const ids = this.ablageInsertedEntries().map((x) => x.id);
    if (!ids.length || this.ablageBusyId) return;
    const bookId = _bookId();
    if (!await window.__app.appConfirm({ message: tnRaw('ablage.deleteInsertedConfirm', ids.length), danger: true })) return;
    this.ablageBusyId = 'all';
    try {
      const { ids: gone } = await sendJson(`/stash/${bookId}/delete`, 'POST', { ids });
      this.ablageEntries = this.ablageEntries.filter((x) => !ids.includes(x.id));
      _changed(bookId);
      if (gone.length) this._ablageOfferUndo(gone, bookId);
    } catch (e) {
      stashToast(stashErrorMessage(e, 'ablage.error.deleteInserted'), 'err');
    } finally {
      this.ablageBusyId = null;
    }
  },

  _ablageOfferUndo(ids, bookId) {
    stashToast(tnRaw('ablage.deleted', ids.length), 'ok', { label: tRaw('common.undo'), run: () => this._ablageRestore(ids, bookId) });
  },

  async _ablageRestore(ids, bookId) {
    try {
      await sendJson(`/stash/${bookId}/restore`, 'POST', { ids });
      _changed(bookId);
      stashToast(tnRaw('ablage.restored', ids.length), 'ok');
    } catch (e) {
      stashToast(stashErrorMessage(e, 'ablage.error.restore'), 'err');
    }
  },

  // Eintrag löschen, Fehler als Toast. `toPageId`: Abschnitt, in den die Passage
  // eben eingefügt wurde — der Server übergibt ihm ihre Bilder.
  async _ablageRemove(entry, { toPageId = null, bookId = _bookId() } = {}) {
    this.ablageBusyId = entry.id;
    try {
      await sendJson(`/stash/${bookId}/${entry.id}` + (toPageId ? `?to_page=${toPageId}` : ''), 'DELETE');
      this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
      _changed(bookId);
      return true;
    } catch (e) {
      // Schon anderswo gelöscht: Liste nachziehen statt Fehler.
      if (e?.status === 404) {
        this.ablageEntries = this.ablageEntries.filter((x) => x.id !== entry.id);
        return true;
      }
      stashToast(stashErrorMessage(e, 'ablage.error.delete'), 'err');
      return false;
    } finally {
      this.ablageBusyId = null;
    }
  },

  // ── Notiz (Inline-Edit, public/CLAUDE.md «Edit-Formulare») ─────────────────
  ablageStartNote(entry) {
    if (!entry || this.ablageNoteId === entry.id) return;
    // Eine andere offene Notiz wird zuerst gespeichert; scheitert das, bleibt sie offen.
    return afterUnsaved(() => {
      this.ablageNoteId = entry.id;
      this.ablageNoteDraft = entry.note || '';
    });
  },

  ablageCancelNote() {
    this.ablageNoteId = null;
    this.ablageNoteDraft = '';
  },

  // Speichern und schliessen; unveränderte Notiz schliesst ohne Request.
  async ablageCommitNote() {
    const id = this.ablageNoteId;
    if (id == null || this.ablageNoteBusy) return;
    const entry = this.ablageEntries.find((x) => x.id === id);
    const note = this.ablageNoteDraft.trim();
    if (!entry || note === (entry.note || '')) { this.ablageCancelNote(); return; }
    const bookId = _bookId();
    this.ablageNoteBusy = true;
    try {
      const row = await sendJson(`/stash/${bookId}/${id}`, 'PATCH', { note: note || null });
      this.ablageEntries = this.ablageEntries.map((x) => (x.id === row.id ? row : x));
      if (this.ablageNoteId === id) this.ablageCancelNote();
      _changed(bookId);
    } catch (e) {
      if (e?.status === 404) {
        this.ablageEntries = this.ablageEntries.filter((x) => x.id !== id);
        this.ablageCancelNote();
      }
      stashToast(stashErrorMessage(e, 'ablage.error.note'), 'err');
    } finally {
      this.ablageNoteBusy = false;
    }
  },

  // Einfügen-Knopf: Host prüft und fügt ein; ein Grund steht im Tooltip.
  ablageInsertTip(entry) {
    const { ok, reason } = this.ablageCanInsert(entry);
    return ok ? tRaw('ablage.insertTitle') : tRaw(reason);
  },
};
