// Teil von bookEditorCard (Facade cards/book-editor-card.js): Durchlesen
// Kapitel für Kapitel. Zwei Dinge, eine Zeile über dem Stream:
//   - Umfang: ganzes Buch oder ein Kapitel samt Unterkapiteln (`scopeChapterId`).
//   - Fortschritt: wie viele Abschnitte im Umfang mindestens auf der Zielstufe
//     stehen (`reviewGoal`), dazu am Ende jedes Abschnitts der Knopf, der die
//     Stufe setzt und zum nächsten offenen Abschnitt springt.
// Kein eigener Lese-Stand: gespeichert wird der Bearbeitungsstand
// (docs/bearbeitungsstand.md), den Seitenbaum und Übersicht auch zeigen.
//
// Der Umfang blendet nur ZEILEN aus. `blocks` und das DOM bleiben vollständig:
// Save-Queue, Merge, Strukturvergleich und Suchen/Ersetzen gelten weiter für das
// ganze Buch. Wer zu einer Stelle ausserhalb springt (Suche, Kommentar), ruft
// zuerst `_revealInScope` — der Umfang wechselt dann auf deren Kapitel.
//
// Methoden in den Card-Scope gespreadet (gemeinsames `this`).

import { getFilters, setFilters } from '../../local-prefs.js';
import { statusRank } from '../../redaktion/status.js';
import { scrollParent } from '../../utils/scroll-parent.js';

// Umfang «Abschnitte ohne Kapitel» (Vorspann vor dem ersten Kapitel).
export const SCOPE_SOLO = 'solo';
const PREFS_SCOPE = 'bookEditorReview';

// In sessionState der Karte: alles gehört zum geladenen Buch.
//   reviewScopeChosen  selbst gewählter Umfang; `scopeChapterId` weicht davon ab,
//                      solange ein Sprung (Suche, Kommentar) woanders hinführte
//   reviewRoundAt      Beginn der laufenden Runde, '' = keine
export function reviewState() {
  return { scopeChapterId: '', reviewScopeChosen: '', reviewGoal: '', reviewRoundAt: '', reviewBusyId: null };
}

// Abschnitte und Kapitel im Umfang; null = ganzes Buch (auch bei einem Kapitel,
// das es nicht mehr gibt — sonst bliebe der Stream leer). `nodes` aus
// outline.js#buildOutlineNodes. Pure.
export function scopeMembers(nodes, scope) {
  if (!scope) return null;
  const pages = new Set();
  const chapters = new Set();
  for (const n of nodes) {
    const inside = scope === SCOPE_SOLO
      ? n.kind === 'solos'
      : n.kind === 'chapter' && [n.chapterId, ...n.ancestors].some((id) => String(id) === String(scope));
    if (!inside) continue;
    if (n.kind === 'chapter') chapters.add(n.chapterId);
    for (const p of n.pages) pages.add(p.pageId);
  }
  return pages.size ? { pages, chapters } : null;
}

// Umfang, in dem ein Abschnitt steht: sein oberstes Kapitel. Pure.
export function scopeOfPage(nodes, pageId) {
  const n = nodes.find((x) => x.pages.some((p) => p.pageId === pageId));
  if (!n) return '';
  return n.kind === 'solos' ? SCOPE_SOLO : String(n.ancestors[0] ?? n.chapterId);
}

// Ab welcher Stufe gilt ein Abschnitt ohne eigene Wahl als gelesen? Redaktionell
// «gegengelesen», sonst die vorletzte Stufe: «final» ist ein Entscheid über den
// Text, nicht über das Lesen. Pure.
export function defaultReviewGoal(chain) {
  return chain.includes('gegengelesen') ? 'gegengelesen' : (chain[chain.length - 2] || '');
}

// Steht der Abschnitt auf der Zielstufe (oder weiter), und ist der Text seither
// unverändert? `stale` rechnet der Server nur beim Laden; was hier im Stream
// gespeichert wurde, zeigt erst der Stempel des Blocks. In einer Runde (`since`)
// zählt nur, was nach ihrem Beginn markiert wurde. Pure.
export function isReviewed(entry, block, goal, since = '') {
  if (!goal || !entry?.status || entry.stale || block.dirty) return false;
  if (statusRank(entry.status) < statusRank(goal)) return false;
  if (since && !(Date.parse(entry.updated_at || '') > Date.parse(since))) return false;
  const at = Date.parse(entry.content_updated_at || '');
  const now = Date.parse(block.originalUpdatedAt || '');
  return !(now > at);
}

// Jüngstes Setzen einer Stufe im Buch = Beginn einer neuen Runde. Bewusst nicht
// die Uhr des Geräts: verglichen wird gegen Server-Zeiten. Pure.
export function latestStatusAt(entries) {
  return Object.values(entries || {}).reduce((max, e) => (Date.parse(e?.updated_at || '') > (Date.parse(max) || 0) ? e.updated_at : max), '');
}

export const bookEditorReviewMethods = {
  // ── Umfang ──────────────────────────────────────────────────────────────
  _scopeMembers() {
    const nodes = this.outlineNodes;
    return this._memo('scopeMembers', [nodes, this.scopeChapterId], () => scopeMembers(nodes, this.scopeChapterId));
  },

  pageInScope(pageId) {
    const m = this._scopeMembers();
    return !m || m.pages.has(pageId);
  },

  // Zeile im Stream. Ein Abschnitt mit offenem Konflikt, Fehler oder «anderswo
  // gelöscht» bleibt immer stehen: sein Banner ist der einzige Weg zur Lösung.
  rowShown(block) {
    const m = this._scopeMembers();
    if (!m) return true;
    if (block.kind === 'chapter') return m.chapters.has(block.chapterId);
    return m.pages.has(block.pageId) || !!(block.conflict || block.deleted || block.saveError);
  },

  // Erste Zeile im Umfang: ohne den grossen Abstand vor dem Titel.
  rowIsFirst(block) {
    const m = this._scopeMembers();
    if (!m) return false;
    return this._memo('scopeFirstRow', [this.blocks, m], () => {
      const b = this.blocks.find((x) => (x.kind === 'chapter' ? m.chapters.has(x.chapterId) : m.pages.has(x.pageId)));
      return b ? (b.kind === 'chapter' ? 'c-' + b.chapterId : 'p-' + b.pageId) : '';
    }) === (block.kind === 'chapter' ? 'c-' + block.chapterId : 'p-' + block.pageId);
  },

  outlineNodeShown(node) {
    if (node.ancestors.some((id) => this.collapsedChapters[id])) return false;
    const m = this._scopeMembers();
    if (!m) return true;
    return node.kind === 'chapter' ? m.chapters.has(node.chapterId) : node.pages.some((p) => m.pages.has(p.pageId));
  },

  // Optionen der Kapitelwahl; «Ganzes Buch» ist das Leer-Label der Combobox.
  scopeOptions() {
    const t = (k) => window.__app?.t?.(k) || '';
    return this.outlineNodes.filter((n) => n.count > 0).map((n) => (n.kind === 'solos'
      ? { value: SCOPE_SOLO, label: t('bookEditor.scope.solo') }
      : { value: String(n.chapterId), label: ' '.repeat(n.depth) + n.name }));
  },

  // Auswahl in der Leiste: merken und oben im Kapitel beginnen.
  chooseScope(value) {
    const next = String(value || '');
    if (next !== this.scopeChapterId) this._applyScope(next);
    this.reviewScopeChosen = next;
    this._saveReviewPrefs();
    this.$nextTick(() => {
      const first = this.blocks.find((b) => b.kind === 'page' && this.pageInScope(b.pageId));
      this.visiblePageId = first?.pageId ?? null;
      // Im Vollbild scrollt die Karte selbst, sonst das Fenster.
      const box = scrollParent(this.$root.querySelector('.book-editor-stream'));
      if (box) box.scrollTop = 0;
      else window.__app?._scrollToCardEl?.(this.$root);
    });
  },

  _applyScope(next) {
    // Ein ausgeblendeter Abschnitt darf nicht aktiv bleiben (speichert ihn auch).
    this._deactivateBlock();
    this.scopeChapterId = next;
    this._scheduleCommentRecompute();
    this.$nextTick(() => {
      // Titel-Köpfe messen ihre Höhe nur sichtbar.
      for (const el of this.$root.querySelectorAll('.book-editor-head__field')) {
        if (el.getClientRects().length) this.headAutosize(el);
      }
    });
  },

  // Sprungziel ausserhalb des Umfangs: auf sein Kapitel wechseln, ohne die Wahl
  // des Users zu überschreiben (nicht gespeichert). true = gewechselt.
  _revealInScope(pageId) {
    if (this.pageInScope(pageId)) return false;
    this._applyScope(scopeOfPage(this.outlineNodes, pageId));
    return true;
  },

  // ── Gemerkte Wahl je User und Buch ──────────────────────────────────────
  _saveReviewPrefs() {
    setFilters(Alpine.store('session')?.currentUser?.email, this._loadedBookId, PREFS_SCOPE,
      { scope: this.reviewScopeChosen, goal: this.reviewGoal, round: this.reviewRoundAt });
  },

  // Nach dem Laden (`restore`: anderes Buch als vorher) — ein inzwischen
  // gelöschtes Kapitel fällt auf das ganze Buch zurück.
  _restoreReviewPrefs(restore) {
    if (restore) {
      const p = getFilters(Alpine.store('session')?.currentUser?.email, this._loadedBookId, PREFS_SCOPE) || {};
      this.scopeChapterId = typeof p.scope === 'string' ? p.scope : '';
      this.reviewScopeChosen = this.scopeChapterId;
      this.reviewGoal = typeof p.goal === 'string' ? p.goal : '';
      this.reviewRoundAt = typeof p.round === 'string' ? p.round : '';
    }
    if (!scopeMembers(this.outlineNodes, this.scopeChapterId)) this.scopeChapterId = '';
    if (!scopeMembers(this.outlineNodes, this.reviewScopeChosen)) this.reviewScopeChosen = '';
  },

  // ── Fortschritt ─────────────────────────────────────────────────────────
  reviewAvailable() {
    return (Alpine.store('badges').editStatusChain || []).length > 0;
  },

  currentReviewGoal() {
    const chain = Alpine.store('badges').editStatusChain || [];
    return chain.includes(this.reviewGoal) ? this.reviewGoal : defaultReviewGoal(chain);
  },

  setReviewGoal(status) {
    this.reviewGoal = status;
    this._saveReviewPrefs();
  },

  isBlockReviewed(block) {
    return isReviewed(Alpine.store('badges').editStatus[String(block.pageId)], block, this.currentReviewGoal(), this.reviewRoundAt);
  },

  // Stufe, die «markieren und weiter» setzt. Nie zurückstufen: ein «final», das
  // seither bearbeitet wurde oder in einer neuen Runde drankommt, bleibt final.
  reviewMarkStatus(block) {
    const goal = this.currentReviewGoal();
    const cur = Alpine.store('badges').editStatus[String(block.pageId)]?.status;
    return statusRank(cur) > statusRank(goal) ? cur : goal;
  },

  // ── Runden ──────────────────────────────────────────────────────────────
  // Eine neue Runde öffnet alle Abschnitte des Buchs wieder, ohne eine Stufe
  // anzufassen: gezählt wird ab dann nur neu Markiertes.
  reviewCanStartRound() {
    const at = latestStatusAt(Alpine.store('badges').editStatus);
    return this._canEdit() && !!at && at !== this.reviewRoundAt;
  },

  async startReviewRound() {
    const app = window.__app;
    if (!app || !this.reviewCanStartRound()) return;
    const bookId = this._loadedBookId;
    this.reviewRoundAt = latestStatusAt(Alpine.store('badges').editStatus);
    this._saveReviewPrefs();
    // Die Fassung hält den Server-Stand fest: erst sichern. Bleibt etwas
    // ungespeichert (meldet saveAllDirty), fehlte es darin → nicht anbieten.
    if (this.dirtyCount) await this.saveAllDirty();
    if (this.dirtyCount || this._loadedBookId !== bookId) return;
    await app.offerSnapshot(app.t('bookEditor.review.roundSnapshot'), app.t('bookEditor.review.roundSnapshotLabel'));
  },

  endReviewRound() {
    this.reviewRoundAt = '';
    this._saveReviewPrefs();
  },

  reviewProgressLabel() {
    const app = window.__app;
    return app.t(this.reviewRoundAt ? 'bookEditor.review.progressRound' : 'bookEditor.review.progress',
      { status: app.editStatusLabel(this.currentReviewGoal()), ...this.reviewProgress() });
  },

  _reviewPages() {
    return this.blocks.filter((b) => b.kind === 'page' && !b.deleted && this.pageInScope(b.pageId));
  },

  reviewProgress() {
    const pages = this._reviewPages();
    return { done: pages.filter((b) => this.isBlockReviewed(b)).length, total: pages.length };
  },

  // Nächster offener Abschnitt im Umfang: hinter `block`, sonst von vorn.
  _nextOpenBlock(block) {
    const pages = this._reviewPages();
    const i = pages.indexOf(block);
    return [...pages.slice(i + 1), ...pages.slice(0, Math.max(i, 0))].find((b) => !this.isBlockReviewed(b)) || null;
  },

  gotoNextOpen(block) {
    const next = this._nextOpenBlock(block);
    if (next) { this.scrollToBlock(next.pageId); return; }
    const app = window.__app;
    app?.setStatus?.(app.t(this.reviewRoundAt ? 'bookEditor.review.allDoneRound' : 'bookEditor.review.allDone', { status: app.editStatusLabel(this.currentReviewGoal()) }), false, 5000);
  },

  // Abschnitt gelesen: erst den Text sichern, dann die Stufe setzen, dann weiter.
  // Die Reihenfolge ist Pflicht — der Server stempelt die Stufe auf den
  // Textstand, und ein Save danach machte sie sofort zu «seither bearbeitet».
  async markReviewed(block) {
    const app = window.__app;
    if (!app || this.reviewBusyId != null || !this._canEdit() || block.deleted) return;
    const bookId = this._loadedBookId;
    this.reviewBusyId = block.pageId;
    try {
      if (!await this._flushForReview(block)) {
        app.setStatus(app.t('bookEditor.review.notSaved'), true, 6000);
        return;
      }
      await app.setPageEditStatus(block.pageId, this.reviewMarkStatus(block));
    } finally {
      this.reviewBusyId = null;
    }
    // Buch gewechselt oder Setzen gescheitert (meldet setPageEditStatus selbst).
    if (this._loadedBookId !== bookId || !this.isBlockReviewed(block)) return;
    this.gotoNextOpen(block);
  },

  // true = der Server hat den Stand des Blocks.
  async _flushForReview(block) {
    if (this.activePageId === block.pageId) this._deactivateBlock();
    while (block.saving && block._saveDone) await block._saveDone;
    if (block.dirty) {
      this._enqueueSave(block.pageId);
      if (this._queueRun) await this._queueRun;
    }
    return !block.dirty && !block.saving && !block.conflict && !block.deleted;
  },
};
