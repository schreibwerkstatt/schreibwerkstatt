import { CHARS_PER_TOKEN, charBadgeLabel, charsToNormseiten, dateTimeFormat, localDayDiff, relativeDay } from '../../utils.js';
import { htmlToPlainText } from '../../html-text.js';
import { EVT } from '../../events.js';
import { sameStructureTitle } from '../../structure-title.js';
import { isChapterItem } from './chapter-items.js';
import { noteOwnSprintChars } from '../../cards/sprint-store.js';

// Seiten-Status (Lektorat-Aktualität), Tooltip-Zeilen, Page-Stats-Sync nach Save
// und Kapitel-Stat-Aggregation. `this` = die Alpine-Komponente (tree-Methoden
// werden gemeinsam in den Root gespreadet).

const STALE_THRESHOLD_DAYS = 30;

// Tag-Differenz in Kalendertagen der App-Zeitzone (localDayDiff): ein Check
// <24h, der aber am Vortag stattfand, zählt als „gestern".
const _diffDays = localDayDiff;

function _fmtTime(d, locale) {
  return dateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(d);
}
function _fmtDateShort(d, locale) {
  return dateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(d);
}

// Treffer je Kapitel inkl. Unterkapitel in einer gefilterten Baum-Kopie
// (Suche/Stand-Filter, flach + depth-first mit parent_id). Gecacht auf die
// Identitaet der Kopie — beide Filter-Zweige memoisieren sie, und der Seitenbaum
// fragt pro Kapitelzeile mehrfach. Modul-WeakMap statt Komponenten-Feld: ein
// Schreibzugriff auf reaktiven State mitten im Render weckte alle Zeilen.
const hitCountCache = new WeakMap();
export function subtreeHitCounts(filtered) {
  let counts = hitCountCache.get(filtered);
  if (counts) return counts;
  counts = new Map();
  const byId = new Map();
  for (const it of filtered) if (isChapterItem(it)) byId.set(it.id, it);
  for (const it of byId.values()) {
    const n = it.pages?.length || 0;
    for (let cur = it, guard = 0; cur && guard < 64; cur = byId.get(cur.parent_id), guard++) {
      counts.set(cur.id, (counts.get(cur.id) || 0) + n);
    }
  }
  hitCountCache.set(filtered, counts);
  return counts;
}

export const treeStatsMethods = {
  pageStatus(page) {
    const rec = this.pageLastChecked?.[page.id];
    if (!rec) return 'none';
    const checkedAt = new Date(rec.at);
    const updatedMs = page.updated_at ? new Date(page.updated_at).getTime() : 0;
    if (updatedMs > checkedAt.getTime()) return 'warn';
    if (_diffDays(checkedAt) >= STALE_THRESHOLD_DAYS) return 'warn';
    if (rec.pending) return 'pending';
    return 'ok';
  },

  // Erwartete Keys: `${prefix}Rel` ({rel, time}) und `${prefix}On` ({date, time}).
  // `rel` kommt aus Intl.RelativeTimeFormat (heute / gestern / vor N Tagen).
  _fmtRelativeLine(d, prefix) {
    const diff = Math.max(0, _diffDays(d));
    const time = _fmtTime(d, this.$store.shell.uiLocale);
    if (diff < 7) return this.t(`${prefix}Rel`, { rel: relativeDay(diff, this.$store.shell.uiLocale), time });
    return this.t(`${prefix}On`, { date: _fmtDateShort(d, this.$store.shell.uiLocale), time });
  },

  // Erste Zeile: der Bearbeitungsstand (docs/bearbeitungsstand.md), falls
  // gesetzt — danach die Lektorats-Aktualitaet, die der Punkt selbst anzeigt.
  pageStatusTooltip(page) {
    const stand = this.editStatusTipLine(this.pageEditStatus(page.id));
    const conflict = this.editStatusFinalOpenLine(page.id);
    const lines = this._lektoratTooltipLines(page);
    return [stand, conflict, ...lines].filter(Boolean);
  },

  _lektoratTooltipLines(page) {
    const rec = this.pageLastChecked?.[page.id];
    const updatedAt = page.updated_at ? new Date(page.updated_at) : null;
    const pageLine = updatedAt ? this._fmtRelativeLine(updatedAt, 'sidebar.status.pageUpdated') : '';
    if (!rec) {
      const lines = [this.t('sidebar.status.noLektorat')];
      if (pageLine) lines.push(pageLine);
      return lines;
    }
    const checkedAt = new Date(rec.at);
    const lektLine = this._fmtRelativeLine(checkedAt, 'sidebar.status.lektorat');
    const editedSince = updatedAt && updatedAt.getTime() > checkedAt.getTime();
    const lines = [];
    if (editedSince) lines.push(this.t('sidebar.status.editedSince'));
    else if (rec.pending) lines.push(this.t('sidebar.status.pending'));
    lines.push(lektLine);
    const myEmail = this.$store.session.currentUser?.email || null;
    if (rec.by && myEmail && rec.by !== myEmail) {
      lines.push(this.t('sidebar.status.lektoratBy', { user: rec.by }));
    }
    if (pageLine) lines.push(pageLine);
    return lines;
  },

  markPageChecked(pageId, { pending = false } = {}) {
    if (pageId == null) return;
    this.pageLastChecked = {
      ...this.pageLastChecked,
      [pageId]: {
        at: new Date().toISOString(),
        pending: !!pending,
        by: this.$store.session.currentUser?.email || null,
      },
    };
  },

  // Nach einem Page-Save tokEsts neu berechnen, damit der Baum den
  // "leer"-Badge sofort verliert und die Zeichenzahl stimmt. Persistiert
  // den frischen Stat-Eintrag auch in der History-DB.
  //
  // WICHTIG: Char/Word-Count via lib/html-text.js / public/js/html-text.js
  // (SSoT). Servers- und Frontend-Pendant dekodieren HTML-Entities, strippen
  // Tags zu Single-Space, collapse \s+, trim — sonst zaehlt trailing NBSP aus
  // dem Editor (`&#160;`) als 6 Zeichen mit und treibt Heute-Ring/7-Tage-Bars
  // gegen den Cron-Snapshot.
  //
  // Nur Seiten-HTML zählt — Seitennamen sind kein Teil des Umfangs (analog
  // routes/sync.js#computeStats). tok = chars / CHARS_PER_TOKEN.
  _syncPageStatsAfterSave(page, html) {
    if (!page?.id) return;
    // Buch des ABSCHNITTS, nicht das gewaehlte: ein Save kann erst nach einem
    // Buchwechsel ankommen. Server-Abschnitte tragen `book_id`; Aufrufer, die
    // nur `{ id, updated_at }` reichen, speichern einen Abschnitt des Baums.
    // Ein Schaetzwert in `tokEsts` belegt das ebenso (die Map wird beim
    // Buchwechsel geleert). Unbekannt → nichts schreiben statt unter fremder
    // Buch-ID.
    const selected = this.$store?.nav?.selectedBookId ?? null;
    const inTree = !!this.tokEsts?.[page.id]
      || (this.$store?.nav?.pages || []).some(p => String(p.id) === String(page.id));
    const bookId = page.book_id ?? (inTree ? selected : null);
    const ownBook = bookId != null && String(bookId) === String(selected);
    // Stempel im Baum nachfuehren: das Zusammenfuehren schickt ihn als
    // Vorbedingung und hielte den eigenen Save sonst fuer einen fremden.
    if (page.updated_at) {
      const entry = (this.$store?.nav?.pages || []).find(p => String(p.id) === String(page.id));
      if (entry && !(entry.updated_at > page.updated_at)) entry.updated_at = page.updated_at;
    }
    // Gespeicherte Seite kann Abbildungen hinzugefuegt oder entfernt haben — die
    // Anker im Index sind jetzt andere, also darf der Ziel-Picker seine
    // gecachte Liste nicht behalten. Bewusst UNGATED (nicht „nur wenn <figure>
    // im neuen HTML steht"): beim Entfernen der letzten Abbildung enthaelt das
    // neue HTML gerade keine mehr, die Zielliste hat sich aber trotzdem
    // geaendert. Der Cache spart einen Fetch pro Picker-Oeffnung, nicht pro Save.
    // Dieser Hook laeuft aus allen drei Editoren — ein Signal deckt alle ab.
    window.dispatchEvent(new CustomEvent(EVT.XREFS_CHANGED, {
      detail: { bookId: bookId ?? selected },
    }));
    const normalized = htmlToPlainText(String(html || ''));
    const words = normalized === '' ? 0 : normalized.split(/\s+/).length;
    const stat = {
      tok: Math.round(normalized.length / CHARS_PER_TOKEN),
      words,
      chars: normalized.length,
    };
    // Schreibsprint im Header: nur eigene Saves zählen. Delta gegen den zuletzt
    // bekannten Stand des Abschnitts; ohne bekannten Stand (Buch lädt noch)
    // nicht raten — sonst zählte der ganze Abschnitt als neu geschrieben.
    // Plaketten und Sprint gehoeren dem gewaehlten Buch — ein Abschnitt aus
    // einem anderen hat dort nichts zu suchen.
    if (ownBook) {
      const prev = this.tokEsts?.[page.id];
      if (prev && Number.isFinite(Number(prev.chars))) {
        noteOwnSprintChars(selected, stat.chars - Number(prev.chars));
      }
      this.tokEsts = { ...this.tokEsts, [page.id]: stat };
    }
    // Offline angelegt (temporäre ID, repo/structure-queue.js): der Server kennt
    // den Abschnitt noch nicht.
    if (bookId == null || Number(page.id) < 0) return;
    fetch('/history/page-stats/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{
        page_id: page.id,
        book_id: parseInt(bookId),
        tok: stat.tok,
        words: stat.words,
        chars: stat.chars,
        updated_at: page.updated_at || null,
      }]),
    }).catch(() => {});
  },

  // Seitenzahl fuer das Kapitelkopf-Tag — immer ueber den ganzen Unterbaum.
  // Bei aktiver Suche oder Stand-Filter die Treffer im Unterbaum (die Kopien in
  // `filteredTree` tragen gefilterte `pages`), sonst der ganze Bestand.
  _chapterPageCount(item) {
    if (!item) return 0;
    if (!this._treeIsFiltered()) return item.pageTotal ?? item.pages.length;
    return subtreeHitCounts(this.filteredTree || []).get(item.id) ?? item.pages.length;
  },

  // Template-Zugang zur Namensregel (Seitenbaum: Untertitel nur bei abweichendem
  // Abschnittsnamen).
  sameStructureTitle(a, b) { return sameStructureTitle(a, b); },

  // Schreibt das Buch Kapitel aus je genau einem Abschnitt? Massgeblich sind
  // die Blatt-Kapitel mit Text; ein Buch ohne solche hat noch keine Form und
  // zaehlt nicht. Konsument: tree/load.js#createChapter (erster Abschnitt
  // entsteht dann mit dem Kapitel).
  bookHasNoText() {
    // Buch ohne Text — keine Abschnitte, oder für jeden Abschnitt ist der Zähler
    // bekannt und alle stehen auf 0. Eine Komplettanalyse hätte nichts zu lesen.
    // Unbekannte Zähler (Stats laden noch) gelten nicht als leer, sonst flackerte
    // der Knopf bei jedem Buchwechsel. Konsumenten: Header-Knopf, alleAktualisieren.
    if (!this.$store.nav.selectedBookId || this.treeLoading) return false;
    const pages = this.$store.nav.pages || [];
    if (!pages.length) return true;
    const ts = this.tokEsts || {};
    return pages.every(p => ts[p.id]) && this.tokTotals.chars === 0;
  },

  _bookUsesSingleSectionChapters() {
    const leaves = (this.$store.nav.tree || []).filter(i =>
      isChapterItem(i) && !i.hasChildren && i.pages?.length > 0);
    return leaves.length > 0 && leaves.every(i => i.pages.length === 1);
  },

  // Kapitel aus genau einem Abschnitt ohne Unterkapitel: der Seitenbaum zeigt es
  // als EINE Zeile (Kapitelname, Klick oeffnet den Abschnitt) statt Kapitelkopf
  // + gleichlautender Abschnittszeile darunter. Bei aktiver Suche oder
  // Stand-Filter tragen die Kopien gefilterte `pages` — dort zaehlt der ganze
  // Bestand (`pageTotal`), sonst verschmoelze ein Mehr-Abschnitt-Kapitel mit
  // seinem einzigen Treffer, und das Kontextmenue der Zeile wirkte (Umbenennen,
  // Teilen, Export) auf das Kapitel statt auf den Abschnitt.
  _isSingleSectionChapter(item) {
    if (!item || !isChapterItem(item) || item.hasChildren) return false;
    if (item.pages?.length !== 1) return false;
    return !this._treeIsFiltered() || (item.pageTotal ?? 1) === 1;
  },

  // Setzt `item.stats` für jedes Kapitel der aktuellen Tree-Struktur.
  // Aufruf: nach Tree-Build (loadPages) und nach jeder tokEsts-Reassignment
  // (loadTokenEstimates / _syncPageStatsAfterSave). Mutiert direkt die
  // Kapitel-Items — Alpine-Reaktivität trägt das Update an den Seitenbaum.
  _refreshChapterStats() {
    const ts = this.tokEsts || {};
    const items = (this.$store.nav.tree || []).filter(it => it.type === 'chapter');
    const childMap = new Map();
    for (const it of items) {
      if (it.solo || !it.parent_id) continue;
      const arr = childMap.get(it.parent_id) || [];
      arr.push(it);
      childMap.set(it.parent_id, arr);
    }
    const cache = new Map();
    const subtree = (item) => {
      if (cache.has(item.id)) return cache.get(item.id);
      let words = 0, chars = 0, tok = 0, count = 0, pageTotal = item.pages.length;
      for (const p of item.pages) {
        const e = ts[p.id];
        if (e) { words += e.words; chars += e.chars; tok += e.tok; count++; }
      }
      for (const child of (childMap.get(item.id) || [])) {
        const s = subtree(child);
        words += s.words; chars += s.chars; tok += s.tok; count += s.count;
        pageTotal += s.pageTotal;
      }
      const res = { words, chars, tok, count, pageTotal };
      cache.set(item.id, res);
      return res;
    };
    const unit = this.t('bookstats.unit.z');
    let changed = false;
    for (const item of items) {
      const { words, chars, tok, count, pageTotal } = subtree(item);
      // Seitenzahl-Tag am Kapitelkopf zaehlt wie die Umfang-Plakette den ganzen
      // Subtree — sonst zeigte ein Teil mit drei Unterkapiteln „0 Seiten" neben
      // einer Zeichenzahl, die alle drei umfasst.
      if (item.pageTotal !== pageTotal) { item.pageTotal = pageTotal; changed = true; }
      const badge = count ? charBadgeLabel(chars, unit) : null;
      // Nur bei geaendertem Wert schreiben: jeder Save und jedes nachgeladene
      // Stats-Paket laeuft hier durch, und ein neues Objekt je Kapitel liesse
      // alle Kapitel-Plaketten des Seitenbaums neu rendern.
      const prev = item.stats;
      const same = count
        ? (prev && prev.words === words && prev.chars === chars && prev.tok === tok
           && prev.count === count && prev.badge === badge)
        : prev == null;
      if (same) continue;
      item.stats = count
        ? { words, chars, tok, count, normseiten: charsToNormseiten(chars), badge }
        : null;
      changed = true;
    }
    // Such-/Filter-Kopien tragen `stats`/`pageTotal` vom Kopierzeitpunkt —
    // nur nach einer echten Aenderung neu kopieren (Memos in tree/search.js,
    // tree/edit-status.js).
    if (changed) this._bumpTreeRev();
  },
};
