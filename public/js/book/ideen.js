// Methoden für die Ideen-Karte (Sub-Komponente). Verwaltet User-Notizen und
// Pendenzen pro Seite ODER pro Kapitel — Scope-Switch via app.ideenScope.
// Ein Einabschnitts-Kapitel ist EIN Ort (ideen-shared.js#ideenPlace): die Karte
// zeigt dort die Ideen des Abschnitts UND des Kapitels, egal ob sie neben dem
// Editor oder neben der Kapitelbewertung offen ist, und legt neue am Abschnitt an.
// Offene Ideen werden im Seiten-Chat als Kontext eingespielt (Backend-seitig
// via getOpenIdeen: Page-Ideen + Chapter-Ideen des umliegenden Kapitels).
//
// Die Bearbeitungsstufe (`status`) ist dieselbe Achse wie im Ideen-Board; SSoT
// der Stufen ist ideen-shared.js. „Offen" heisst hier wie dort `offen` ODER
// `in_arbeit` — `verworfen` zaehlt NICHT als offen und setzt darum auch keine
// Seitenbaum-Plakette.

import { fetchJson, autosizeTextarea, mountAutosizeTextarea } from '../utils.js';
import { createIdee, patchIdee, overlayPendingIdeen } from '../repo/ideen-queue.js';
import { ideenSharedMethods } from './ideen-methods-shared.js';
import { IDEE_STATUSES, ideeStatus, isOpenIdee, ideeStatusBadgeShown, normalizeIdeeStages, IDEE_MAX_LEN, ideenPlace } from './ideen-shared.js';
import { dragIdle } from '../sortable-dnd.js';
import { compareIdeen } from './ideen-board/model.js';
import { findChapterItem } from './tree/chapter-items.js';
import { isTempId as isTempPageId, resolveTempId } from '../repo/structure-queue.js';
import { loadToken, isSelectedBook } from '../cards/book-guard.js';
import { getUserPref, setUserPref } from '../local-prefs.js';
import { afterUnsaved } from '../unsaved.js';
import { collapseSpace, openPassages } from './idee-passage.js';
import { highlightOccurrenceOnPage } from './passage-highlight.js';

// Aktive Scope-IDs aus Root lesen. Liefert { kind, id } oder null.
function _activeScope(app) {
  if (!app) return null;
  if (app.ideenScope === 'chapter') {
    return app.ideenChapterId ? { kind: 'chapter', id: app.ideenChapterId } : null;
  }
  return app.currentPage?.id ? { kind: 'page', id: app.currentPage.id } : null;
}

// Ort der Karte: { pageId, chapterId } (ideenPlace) oder null.
function _activePlace(app) {
  return ideenPlace(Alpine.store('nav').tree, _activeScope(app));
}

// Schlüssel eines Orts: der Abschnitt, wo es einen gibt, sonst das Kapitel.
function _placeKey(place) {
  return place.pageId != null ? `page:${place.pageId}` : `chapter:${place.chapterId}`;
}

// Zugeklappte Erledigt-Listen je Ort, pro Konto im localStorage. Gemerkt wird nur
// die Abweichung vom Standard (offen); die ältesten fallen über dem Deckel weg.
const DONE_CLOSED_PREF_KEY = 'ideenDoneClosed';
const DONE_CLOSED_MAX = 500;
function _readDoneClosed() {
  const v = getUserPref(Alpine.store('session').currentUser?.email, DONE_CLOSED_PREF_KEY, []);
  return Array.isArray(v) ? v : [];
}

// Wählbare Reihenfolgen der Leiste mit ihrer festen Richtung; `manual` = wie im
// Board. Pro Konto gemerkt, nicht je Ort: es ist eine Lesegewohnheit.
const IDEEN_SORTS = { manual: 'asc', created: 'desc', due: 'asc', title: 'asc' };
const SORT_PREF_KEY = 'ideenSort';
function _readIdeenSort() {
  const v = getUserPref(Alpine.store('session').currentUser?.email, SORT_PREF_KEY, 'manual');
  return Object.hasOwn(IDEEN_SORTS, v) ? v : 'manual';
}

// Hängt die Idee an diesem Ort?
function _inPlace(idee, place) {
  if (!idee || !place) return false;
  if (place.pageId != null && idee.page_id != null && String(idee.page_id) === String(place.pageId)) return true;
  return place.chapterId != null && idee.chapter_id != null && String(idee.chapter_id) === String(place.chapterId);
}

// Ab so vielen verschiedenen Orten (Abschnitt bzw. Kapitel) mit neuen Ideen in
// einer Sitzung zeigt die Karte den Hinweis aufs Ideen-Board.
const BOARD_HINT_PLACES = 3;
export const BOARD_HINT_KEY = 'ideen.boardOverview';

export const ideenMethods = {
  // statusLabel, ideeStatus, deleteIdee — geteilt mit dem Ideen-Board.
  ...ideenSharedMethods,

  // Name des Orts für die Kopfzeile: Abschnitt bzw. Kapitel, je nach Scope.
  ideenPlaceName() {
    const app = window.__app;
    if (app.ideenScope !== 'chapter') return app.currentPage?.name || '';
    return findChapterItem(Alpine.store('nav').tree, app.ideenChapterId)?.name || '';
  },

  // ── Lifecycle ────────────────────────────────────────────────────────────
  // `silent`: stiller Abgleich (Live-Abgleich, Chat-Vorschlag, Offline-Flush) —
  // die Liste bleibt stehen, bis der neue Stand da ist; kein Skelett, ein
  // offenes Bearbeiten-Feld bleibt samt Cursor (x-for ist nach ID verschlüsselt).
  async loadIdeen({ silent = false } = {}) {
    const app = window.__app;
    const scope = _activeScope(app);
    const place = _activePlace(app);
    if (!scope || !place) { this.ideen = []; return; }
    // Abschnitts-/Kapitelwechsel während des Fetch: die Ideen des alten Scopes
    // dürfen nicht in der Karte des neuen landen (auch nicht als Plaketten-Zahl).
    const fresh = loadToken(this, '_ideenLoadSeq');
    const isCurrent = () => {
      const now = _activeScope(window.__app);
      return fresh() && now?.kind === scope.kind && String(now.id) === String(scope.id);
    };
    if (!silent) this.loading = true;
    this.doneClosedPlaces = _readDoneClosed();
    this.ideenSort = _readIdeenSort();
    try {
      // Offline angelegter Abschnitt (negative, temporäre ID): auf dem Server
      // gibt es ihn noch nicht — nur die vorgemerkten Ideen zeigen. Ist er
      // inzwischen angelegt, gilt seine echte ID (repo/structure-queue.js).
      let pageId = place.pageId;
      if (pageId != null && isTempPageId(pageId)) pageId = resolveTempId(pageId);
      const [pageRows, chapterRows] = await Promise.all([
        pageId ? fetchJson(`/ideen?page_id=${pageId}`) : [],
        place.chapterId ? fetchJson(`/ideen?chapter_id=${place.chapterId}`) : [],
      ]);
      const rows = [...(Array.isArray(pageRows) ? pageRows : []), ...(Array.isArray(chapterRows) ? chapterRows : [])];
      // Offline vorgemerkte Writes darüberlegen (repo/ideen-queue.js).
      const merged = await overlayPendingIdeen(rows, (r) => _inPlace(r, place));
      if (!isCurrent()) return;
      // Nicht unter einer gegriffenen Idee neu rendern, danach frisch holen.
      const idle = silent && dragIdle();
      if (idle) { await idle; return isCurrent() ? this.loadIdeen({ silent: true }) : undefined; }
      this.ideen = this._sortIdeen(merged);
      this.errorMessage = '';
      this._publishIdeenCount();
      await this._loadStages();
    } catch (e) {
      if (!isCurrent()) return;
      this.errorMessage = app.t('ideen.error.load');
      this.ideen = [];
    } finally {
      if (fresh.latest()) this.loading = false;
    }
  },

  // Aktive Stufen des Buches (book_settings.ideen_stages) — einmal je Buch.
  // Non-fatal: ohne Antwort bleiben alle Stufen angeboten, der Server lehnt
  // eine abgeschaltete dann mit IDEE_STATUS_INACTIVE ab.
  async _loadStages() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this._stagesBookId === bookId) return;
    try {
      const data = await fetchJson(`/ideen/stages?book_id=${bookId}`);
      if (!isSelectedBook(bookId)) return;
      this.stages = normalizeIdeeStages(data?.stages);
      this._stagesBookId = bookId;
    } catch { /* alle Stufen bleiben angeboten */ }
  },

  // Das Board hat die Stufen umgeschaltet (Event aus ideen-board/actions.js).
  _onStagesChanged(e) {
    const { bookId, stages } = e?.detail || {};
    if (!isSelectedBook(bookId)) return;
    this.stages = normalizeIdeeStages(stages);
    this._stagesBookId = String(bookId);
  },

  // Ortswechsel (Abschnitt, Kapitel, Scope): alles, was an den Ideen des alten
  // Orts hängt, fällt weg. Bleiben: ein noch nicht abgeschickter Text im
  // Anlegen-Feld (er gehört dem Tippenden, nicht dem Ort — angelegt wird, wo
  // Enter fällt), die Stufen des Buches und `busy` eines laufenden Requests
  // (dessen `finally` räumt ihn ab).
  _resetPlaceState() {
    this.ideen = [];
    this.editingId = null;
    this.editingDraft = '';
    this.movingId = null;
    this.moveTargetId = '';
    this.linkPickerIdeeId = null;
    this.linkPickerTargetId = '';
    this._releasePickerPopover?.();
    this.closeActionMenu();
    this.errorMessage = '';
    this.ideenCheckResult = '';
  },

  // Buchwechsel / Ansicht zurückgesetzt: auch Stufen, Entwurf und Sperre weg.
  resetIdeen() {
    this._resetPlaceState();
    this.stages = [...IDEE_STATUSES];
    this._stagesBookId = null;
    this.newContent = '';
    this._draftPassages = [];
    this.busy = false;
  },

  // ── Aktionsmenü (⋯-Knopf, Rechtsklick/Long-Press auf die Zeile) ──────────
  // Mechanik aus action-menu.js; Ziel = Ideen-ID. Picker, die aus dem Menü
  // öffnen (Verknüpfen, Verschieben), verankern an `actionMenuAnchor()` — dem
  // Knopf bzw. der Zeile, die stehen bleibt, wenn das Menü verschwindet.
  openMenu(ev, idee) {
    this.openActionMenu(ev, `idee:${idee.id}`, idee.id);
  },

  // Plain Methode statt Getter — siehe Hinweis bei offeneIdeen().
  menuOpenIdee() {
    if (this.actionMenuTarget == null) return null;
    return (this.ideen || []).find(i => i.id === this.actionMenuTarget) || null;
  },

  // ── CRUD ─────────────────────────────────────────────────────────────────
  async addIdee() {
    const app = window.__app;
    const content = (this.newContent || '').trim();
    if (!content) { this.errorMessage = app.t('ideen.error.contentRequired'); return; }
    if (content.length > IDEE_MAX_LEN) { this.errorMessage = app.t('ideen.error.contentTooLong'); return; }
    const place = _activePlace(app);
    const bookId = Alpine.store('nav').selectedBookId;
    // Das Feld bleibt waehrend des Speicherns fokussiert (readonly statt
    // disabled), ein zweites Enter darf also hier ankommen.
    if (!place || !bookId || this.busy) return;

    this.busy = true;
    try {
      // Am Abschnitt, wo es einen gibt — beim Einabschnitts-Kapitel auch aus
      // der Kapitelbewertung heraus (ein Ort, ein Anker).
      const body = { book_id: bookId, content };
      if (place.pageId != null) body.page_id = place.pageId;
      else                      body.chapter_id = place.chapterId;
      const passage = this._passageOfDraft(content, place.pageId);
      if (passage) body.passage = passage;
      const row = await createIdee(body);
      // Während des Speicherns kann der Abschnitt gewechselt haben (Serie per
      // Tastatur): gespeichert ist die Idee am alten Ort, in die Liste des
      // neuen gehört sie nicht — und die Plaketten zählen sonst eine zu viel.
      if (_inPlace(row, _activePlace(window.__app))) {
        this.ideen = this._sortIdeen([row, ...this.ideen]);
      } else {
        // Die Baum-Plakette des alten Orts trotzdem nachziehen.
        if (place.pageId != null) this._bumpTreeCountForTarget('page', place.pageId);
        else                      this._bumpTreeCountForTarget('chapter', place.chapterId);
      }
      this.newContent = '';
      this._draftPassages = [];
      this.errorMessage = '';
      this._publishIdeenCount();
      this._noteBoardHintPlace(bookId, place);
      this._seriesActive = true;
    } catch (e) {
      this.errorMessage = app.t('ideen.error.save');
    } finally {
      this.busy = false;
    }
  },

  // ── Textstelle (idee-passage.js) ─────────────────────────────────────────
  // Die Stelle gehört zum Zitat im Entwurf: wer es löscht oder den Abschnitt wechselt,
  // legt eine Idee ohne Stelle an. Bei mehreren Zitaten zählt das erste.
  _passageOfDraft(content, pageId) {
    const text = collapseSpace(content);
    return this._draftPassages.find(d => String(d.pageId) === String(pageId) && text.includes(d.text))?.passage || null;
  },

  ideePassageLost(idee) { return window.__app.lostIdeePassageIds.includes(idee.id); },

  // Zur Stelle im Text springen; steht sie so nicht mehr da, sagt es die Zeile.
  gotoIdeePassage(idee) {
    const app = window.__app;
    if (!idee?.passage) return;
    const onPage = app.showEditorCard && String(app.currentPage?.id) === String(idee.page_id);
    if (!onPage) return app.gotoPageById(idee.page_id, { snippet: idee.passage.quote, exact: true });
    highlightOccurrenceOnPage('', {
      passage: idee.passage,
      pageId: idee.page_id,
      onMiss: () => { if (!this.ideePassageLost(idee)) app.lostIdeePassageIds = [...app.lostIdeePassageIds, idee.id]; },
    });
  },

  // Hinweis aufs Ideen-Board: wer in einer Sitzung an mehreren Orten Ideen
  // anlegt, gliedert — und das geht im Board an einem Ort statt Abschnitt fuer
  // Abschnitt. Gezaehlt wird je Buch, ueber Seitenwechsel hinweg (resetIdeen
  // laesst die Zaehlung stehen); weggeklickt wird ueber den hints-Store.
  _noteBoardHintPlace(bookId, place) {
    const cur = this._boardHintPlaces;
    const keys = cur?.bookId === bookId ? cur.keys : [];
    const key = _placeKey(place);
    const next = keys.includes(key) ? keys : [...keys, key];
    this._boardHintPlaces = { bookId, keys: next };
    if (next.length >= BOARD_HINT_PLACES) this.boardHintDue = true;
  },

  // Nach einem Abschnittswechsel den Cursor zurueck ins Anlegen-Feld — aber nur,
  // wenn in dieser Karte schon angelegt wurde (Ideen in Serie, Abschnitt fuer
  // Abschnitt) und kein anderes Eingabefeld ihn gerade hat: wer im Editor
  // schreibt, dem nimmt die Karte nichts weg.
  _refocusAfterPlaceChange() {
    if (!this._seriesActive || !window.__app.showIdeenCard) return;
    this.$nextTick(() => {
      const ae = document.activeElement;
      if (ae && ae !== document.body && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
      this.$el?.querySelector('.ideen-input-row .ideen-input')?.focus();
    });
  },

  openBoardFromHint() {
    Alpine.store('hints').dismiss(BOARD_HINT_KEY);
    const app = window.__app;
    if (!app.showIdeenBoardCard) app.toggleIdeenBoardCard?.();
  },

  // Eine andere offene Idee wird zuerst gespeichert (unsaved.js).
  startEditIdee(idee) {
    if (!idee || this.editingId === idee.id) return;
    return afterUnsaved(() => {
      this.editingId = idee.id;
      this.editingDraft = idee.content || '';
    });
  },

  mountIdeeEditInput: mountAutosizeTextarea,
  autosizeIdeeEditInput: autosizeTextarea,

  cancelEditIdee() {
    this.editingId = null;
    this.editingDraft = '';
  },

  // Speichern und schliessen — Enter, Cmd/Ctrl+S (`$editKeys`) und Klick ausserhalb.
  // Leerer Text wird verworfen; ein laufender Request wird nicht doppelt ausgelöst.
  commitEditIdee(idee) {
    if (this.busy || this.editingId !== idee.id) return;
    if (!(this.editingDraft || '').trim()) { this.cancelEditIdee(); return; }
    return this.saveEditIdee(idee);
  },

  async saveEditIdee(idee) {
    const app = window.__app;
    const content = (this.editingDraft || '').trim();
    if (!content) { this.errorMessage = app.t('ideen.error.contentRequired'); return; }
    if (content.length > IDEE_MAX_LEN) { this.errorMessage = app.t('ideen.error.contentTooLong'); return; }
    if (content === idee.content) { this.cancelEditIdee(); return; }

    this.busy = true;
    try {
      const row = await patchIdee(idee, { content });
      this._replaceIdee(row);
      this.ideen = this._sortIdeen(this.ideen);
      this.editingId = null;
      this.editingDraft = '';
      this.errorMessage = '';
      this._publishIdeenCount();
    } catch (e) {
      this.errorMessage = app.t('ideen.error.save');
    } finally {
      this.busy = false;
    }
  },

  // Einziger Schreibpfad der Stufen-Achse auf dieser Karte — das Menue ruft ihn
  // je Ziel-Stufe auf (gleiche Bauart wie setIdeeStatus im Board).
  // Optimistisch: die Stufe steht sofort, gesperrt ist nur diese Idee
  // (`statusPendingIds`), nicht die Karte — abgehakt wird in Serie, und ein
  // Klick auf die nächste Idee darf nicht an einem laufenden Request hängen.
  // Scheitert das Speichern, kehrt die Idee zurück (sofern nichts sie seither
  // überschrieben hat).
  async setIdeeStatus(idee, status) {
    const app = window.__app;
    if (!idee || !this.statuses().includes(status) || ideeStatus(idee) === status) return;
    if (this.statusPendingIds.includes(idee.id)) return;
    const prev = (this.ideen || []).find(i => i.id === idee.id) || idee;
    this.statusPendingIds = [...this.statusPendingIds, idee.id];
    // Sort halten: offene oben, abgeschlossene unten (_sortIdeen).
    const show = (row) => {
      this._replaceIdee(row);
      this.ideen = this._sortIdeen(this.ideen);
      this._publishIdeenCount();
    };
    show({ ...prev, status });
    try {
      show(await patchIdee(prev, { status }));
      this.errorMessage = '';
    } catch (e) {
      const cur = (this.ideen || []).find(i => i.id === idee.id);
      if (cur && ideeStatus(cur) === status) show(prev);
      if (!cur) this._bumpLeftPlace(prev, isOpenIdee(prev) - isOpenIdee({ ...prev, status }));
      this.errorMessage = app.t('ideen.error.save');
    } finally {
      this.statusPendingIds = this.statusPendingIds.filter(id => id !== idee.id);
    }
  },

  // Nur die AKTIVEN Stufen des Buches stehen als Ziel im Menue; das Badge zeigt
  // weiter den echten Status, auch wenn dessen Stufe abgeschaltet ist.
  statuses() { return this.stages || IDEE_STATUSES; },
  // Auswahl im Menü: die aktiven Stufen und die aktuelle, auch wenn sie abgeschaltet ist.
  statusChoices(idee) { return IDEE_STATUSES.filter(s => s === ideeStatus(idee) || this.statuses().includes(s)); },
  isOpenIdee(idee) { return isOpenIdee(idee); },
  ideeStatusBadgeShown(idee) { return ideeStatusBadgeShown(idee); },

  // ── Move ─────────────────────────────────────────────────────────────────
  // Popover am Trigger (Picker-Popover: public/js/picker-popover.js).
  startMoveIdee(anchor, idee) {
    if (!idee) return;
    this._openPickerPopover(anchor, 'ideenMovePopover', () => this.cancelMoveIdee());
    this.movingId = idee.id;
    this.moveTargetId = '';
  },

  cancelMoveIdee() {
    this.movingId = null;
    this.moveTargetId = '';
    this._releasePickerPopover();
  },

  movingIdee() { return this._findIdee(this.movingId); },

  // Aus zentralem Picker — Idee wird aus this.movingId geholt.
  async confirmMoveCurrentIdee() {
    const idee = this.movingIdee();
    if (!idee) return;
    return this.confirmMoveIdee(idee);
  },

  // Ziel aus dem Picker: 'page:<id>' oder 'chapter:<id>' — der Umzug darf die
  // Ankerart wechseln (Kapitel → Abschnitt und umgekehrt), der Server leert
  // den alten Anker.
  confirmMoveIdee(idee) { return this.moveIdeeTo(idee, this.moveTargetId); },

  // Optimistisch: die Idee verlässt die Liste sofort, bei einem Fehler kehrt sie zurück.
  async moveIdeeTo(idee, target) {
    const app = window.__app;
    const [kind, rawId] = String(target || '').split(':');
    const targetId = Number(rawId);
    if (!targetId || (kind !== 'page' && kind !== 'chapter')) return;

    const prev = this._findIdee(idee.id) || idee;
    const anchor = { page_id: null, chapter_id: null, [`${kind}_id`]: targetId };
    // Die Idee in die Liste stellen, sofern sie an den Ort der Karte gehört: nach
    // dem Umzug innerhalb eines Einabschnitts-Kapitels, oder wenn inzwischen der
    // Zielort offen ist.
    const show = (row) => {
      const rest = this.ideen.filter(i => i.id !== idee.id);
      const here = _inPlace(row, _activePlace(app));
      if (!here && rest.length === this.ideen.length) return false;
      this.ideen = here ? this._sortIdeen([row, ...rest]) : rest;
      this._publishIdeenCount();
      return here;
    };
    const moved = { ...prev, ...anchor, sort_order: 0 };
    this.cancelMoveIdee();
    // Ziel-Plakette (Backend lehnt den Umzug einer abgeschlossenen Idee ab → +1 sicher).
    if (!show(moved)) this._bumpTreeCountForTarget(kind, targetId);
    try {
      const row = await this._queueIdeeWrite(() => patchIdee(prev, { [`${kind}_id`]: targetId }));
      show(row || moved);
      this.errorMessage = '';
    } catch (e) {
      if (!show(prev)) this._bumpLeftPlace(prev, 1);
      this._bumpLeftPlace(moved, -1);
      this.errorMessage = app.t('ideen.error.move');
    }
  },

  // Löschen: ideen-methods-shared.js#deleteIdee (geteilt mit dem Ideen-Board).
  // Nach einem Abschnittswechsel steht die Idee nicht mehr in der Liste: dann zählt
  // die Plakette ihres eigenen Orts herunter.
  _afterIdeenRemoved(rows = []) {
    this._publishIdeenCount();
    for (const r of rows) if (isOpenIdee(r)) this._bumpLeftPlace(r, -1);
  },
  _bumpLeftPlace(idee, delta) {
    if (!delta || _inPlace(idee, _activePlace(window.__app))) return;
    const kind = idee.page_id != null ? 'page' : 'chapter';
    const id = idee.page_id ?? idee.chapter_id;
    if (id != null) this._bumpTreeCountForTarget(kind, id, delta);
  },
  _ideenErrorKey(kind) { return `ideen.error.${kind}`; },

  // Schlüssel eines Orts, ohne Angabe der Ort der Karte.
  _ideenPlaceKey(place = _activePlace(window.__app)) { return place ? _placeKey(place) : null; },

  // ── Helpers ──────────────────────────────────────────────────────────────
  // Knopf-Plakette = alle offenen Ideen der Karte (beim Einabschnitts-Kapitel
  // Abschnitt + Kapitel); die Baum-Plaketten bleiben je Anker, wie der Server
  // sie zählt.
  _publishIdeenCount() {
    const app = window.__app;
    const place = _activePlace(app);
    if (!place) return;
    const open = (this.ideen || []).filter(isOpenIdee);
    if (place.pageId != null && app.currentPage?.id === place.pageId) {
      app.currentPageIdeenOpenCount = open.length;
      app.currentPageIdeenHintCount = open.filter(i => i.check_hint && String(i.page_id) === String(place.pageId)).length;
      app.currentPageIdeePassages = openPassages(open, place.pageId);
    }
    if (place.chapterId != null && app.ideenChapterId === place.chapterId) app.currentChapterIdeenOpenCount = open.length;
    if (place.pageId != null) {
      this._setTreeIdeenCount('page', place.pageId, open.filter(i => String(i.page_id) === String(place.pageId)).length);
    }
    if (place.chapterId != null) {
      this._setTreeIdeenCount('chapter', place.chapterId, open.filter(i => String(i.chapter_id) === String(place.chapterId)).length);
    }
  },

  // Patched ideenCounts/chapterIdeenCounts-Map im badges-Store für Seitenbaum-Indikator.
  // `count` null/0 entfernt den Eintrag.
  _setTreeIdeenCount(kind, id, count) {
    const badges = Alpine.store('badges');
    if (!badges || !id) return;
    const mapKey = kind === 'page' ? 'ideenCounts' : 'chapterIdeenCounts';
    const next = { ...(badges[mapKey] || {}) };
    if (count > 0) next[id] = count;
    else           delete next[id];
    badges[mapKey] = next;
  },

  _bumpTreeCountForTarget(kind, targetId, delta = 1) {
    const badges = Alpine.store('badges');
    if (!badges) return;
    const mapKey = kind === 'page' ? 'ideenCounts' : 'chapterIdeenCounts';
    const prev = (badges[mapKey] && badges[mapKey][targetId]) || 0;
    const next = { ...(badges[mapKey] || {}) };
    if (prev + delta > 0) next[targetId] = prev + delta;
    else delete next[targetId];
    badges[mapKey] = next;
  },

  _replaceIdee(row) {
    this.ideen = this.ideen.map(i => (i.id === row.id ? row : i));
  },

  // Offen zuerst, dann nach Stufe; innerhalb einer Stufe die Reihenfolge, die
  // der Autor im Ideen-Board von Hand gesetzt hat (`sort_order`, neue oben) —
  // sonst ordnete die Karte neben dem Editor dieselben Pendenzen anders als das
  // Board. Eine gewählte Sortierung (`ideenSort`) gilt über die Stufen hinweg,
  // «Neueste zuerst» soll auch eine begonnene Idee an ihren Platz stellen.
  _sortIdeen(arr) {
    const by = this.ideenSort;
    const cmp = compareIdeen(by, IDEEN_SORTS[by]);
    return [...arr].sort((a, b) => {
      const ao = isOpenIdee(a) ? 0 : 1;
      const bo = isOpenIdee(b) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      if (by !== 'manual') return cmp(a, b);
      const as = IDEE_STATUSES.indexOf(ideeStatus(a));
      const bs = IDEE_STATUSES.indexOf(ideeStatus(b));
      if (as !== bs) return as - bs;
      return cmp(a, b);
    });
  },

  ideenSortKeys() { return Object.keys(IDEEN_SORTS); },
  setIdeenSort(by) {
    this.ideenSort = by;
    this.ideen = this._sortIdeen(this.ideen);
    setUserPref(Alpine.store('session').currentUser?.email, SORT_PREF_KEY, by);
  },

  // Hinweis: Keine getter — `...ideenMethods`-Spread im Alpine.data-Factory ruft
  // getters sofort auf, mit `this === ideenMethods` (kein `ideen`-Feld) → Crash.
  // Plain Methoden funktionieren identisch im Template via `offeneIdeen()`.
  offeneIdeen() {
    return (this.ideen || []).filter(isOpenIdee);
  },
  // Abgeschlossen = erledigt ODER verworfen. Beide gehoeren unter denselben
  // Strich: erledigt ist getan, verworfen ist entschieden — offen ist keins von
  // beiden. Welches davon, sagt die Plakette an der Zeile.
  abgeschlosseneIdeen() {
    return (this.ideen || []).filter(i => !isOpenIdee(i));
  },

  // ── Erledigt-Liste auf-/zugeklappt, je Ort gemerkt (`doneOpen` der Karte) ──
  _isDoneOpen() {
    const place = _activePlace(window.__app);
    return !place || !this.doneClosedPlaces.includes(_placeKey(place));
  },
  _setDoneOpen(open) {
    const place = _activePlace(window.__app);
    if (!place || !!open === this._isDoneOpen()) return;
    const key = _placeKey(place);
    // Frisch gelesen: ein anderer Tab kann inzwischen andere Orte gemerkt haben.
    const rest = _readDoneClosed().filter(k => k !== key);
    this.doneClosedPlaces = open ? rest : [...rest, key].slice(-DONE_CLOSED_MAX);
    setUserPref(Alpine.store('session').currentUser?.email, DONE_CLOSED_PREF_KEY, this.doneClosedPlaces);
  },
};
