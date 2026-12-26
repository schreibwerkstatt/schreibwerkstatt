// Inhaltsangaben je Abschnitt in der Gliederung (docs/inhaltsangaben.md): Tooltip
// am Abschnittsnamen, auf Wunsch als Unterzeile (Schalter im Kopf der Seitenleiste,
// Wahl in localStorage). Geteilt mit Bucheditor-Gliederung und Buchorganizer —
// alle lesen `pageSummaryText(id)` aus derselben Root-Map.
//
// Laden erst bei Bedarf (erster Zeiger über einem Baum, Unterzeile an): ein
// Tagebuch trägt tausende Angaben, die niemand braucht, der nur schreibt. Die
// Angaben entstehen nachts — ein Nachladen nach FRESH_MS genügt, kein Live-Kanal.

const STORAGE_KEY = 'tree.showSummaries';
const FRESH_MS = 10 * 60 * 1000;

export const treeSummariesState = () => ({
  pageSummaries: {},           // page_id → { inhalt, stale }
  _pageSummariesBook: null,    // Buch, zu dem die Map gehört
  _pageSummariesAt: 0,
  _pageSummariesLoading: null,
  treeShowSummaries: (() => { try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; } })(),
});

export const treeSummariesMethods = {
  /** Lädt die Angaben des gewählten Buchs, wenn sie fehlen oder älter als FRESH_MS sind. */
  ensurePageSummaries() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return null;
    const fresh = this._pageSummariesBook === bookId && Date.now() - this._pageSummariesAt < FRESH_MS;
    if (fresh) return null;
    if (this._pageSummariesLoading) return this._pageSummariesLoading;
    this._pageSummariesLoading = (async () => {
      try {
        const r = await fetch('/search/summaries?book_id=' + encodeURIComponent(bookId));
        if (!r.ok) return;
        const data = await r.json();
        if (this.$store.nav.selectedBookId !== bookId) return;
        this.pageSummaries = data?.summaries || {};
        this._pageSummariesBook = bookId;
        this._pageSummariesAt = Date.now();
      } catch { /* ohne Angaben bleibt die Gliederung wie sie ist */ }
      finally { this._pageSummariesLoading = null; }
    })();
    return this._pageSummariesLoading;
  },

  /** Angabe eines Abschnitts als Anzeigetext; '' = keine (oder fremdes Buch). */
  pageSummaryText(pageId) {
    if (this._pageSummariesBook !== this.$store.nav.selectedBookId) return '';
    const s = this.pageSummaries[pageId];
    if (!s?.inhalt) return '';
    return s.stale ? this.t('tree.summaryStale', { text: s.inhalt }) : s.inhalt;
  },

  /** Gibt es im gewählten Buch überhaupt eine Angabe? (Ansichts-Schalter im Organizer) */
  hasPageSummaries() {
    return this._pageSummariesBook === this.$store.nav.selectedBookId
      && Object.values(this.pageSummaries).some(s => s?.inhalt);
  },

  /** Tooltip am Namen — entfällt, wenn die Unterzeile die Angabe schon zeigt. */
  pageSummaryTip(pageId) {
    if (this.treeShowSummaries) return null;
    return this.pageSummaryText(pageId) || null;
  },

  toggleTreeSummaries() {
    this.treeShowSummaries = !this.treeShowSummaries;
    try { localStorage.setItem(STORAGE_KEY, this.treeShowSummaries ? '1' : '0'); } catch { /* privat */ }
    if (this.treeShowSummaries) this.ensurePageSummaries();
  },
};
