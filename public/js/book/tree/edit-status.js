// Bearbeitungsstand im Root-Scope (docs/bearbeitungsstand.md): laden, setzen,
// Kapitelstand ableiten. `this` = die Alpine-Root-Komponente.
//
// Der Stand lebt in `$store.badges.editStatus` (Map page_id → Eintrag mit
// status/stale/updated_by) und `$store.badges.editStatusChain` (Kette des
// Buchs) — dieselbe Map lesen Seitenbaum, Buchorganizer, Buchübersicht und
// Buchstatistik. Ein eigener Kapitel-Stand existiert nicht: er ist die
// schwaechste Stufe der Abschnitte darunter (`weakestStatus`).

import { fetchJson, sendJson } from '../../utils/net.js';
import { statusLabelKey, weakestStatus } from '../../redaktion/status.js';
import { bedenkenHinweis } from '../../redaktion/bedenken.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { findChapterItem, childChapterMap, filteredTreeCopies } from './chapter-items.js';

// Memos ausserhalb von Alpine: in den reaktiven Root geschrieben, loeste jedes
// Nachtragen (Map.set im Render) einen erneuten Render aus. Es gibt genau eine
// Root-Instanz, darum reicht Modul-State.
let _chapterMemo = null;
let _filterMemo = null;

export const treeEditStatusMethods = {
  async refreshPageStatus(bookId = this.$store.nav.selectedBookId, signal) {
    if (!bookId) return;
    let r;
    try {
      r = await fetchJson('/redaktion/' + bookId, { signal });
    } catch { return; }
    if (!isSelectedBook(bookId)) return;
    this._applyPageStatus(r);
  },

  _applyPageStatus(r) {
    const badges = this.$store.badges;
    badges.editStatus = r?.pages || {};
    badges.editStatusChain = r?.stufen || [];
  },

  // Eigener Save: `stale` rechnet sonst nur der Server beim Laden, und Seitenbaum,
  // Filter und Abschnittskoepfe zeigten die Stufe bis dahin als aktuell. Gleiche
  // Regel wie dort: geaenderter Text ueberholt den Stand, ein reines Umbenennen
  // (`textChanged: false`) nimmt den Anker mit.
  noteEditStatusSaved(pageId, updatedAt, { textChanged = true } = {}) {
    const key = String(pageId);
    const entry = this.$store?.badges?.editStatus?.[key];
    if (!entry?.status || entry.stale || !entry.content_updated_at) return;
    if (!(Date.parse(updatedAt || '') > Date.parse(entry.content_updated_at))) return;
    this.$store.badges.editStatus = {
      ...this.$store.badges.editStatus,
      [key]: textChanged ? { ...entry, stale: true } : { ...entry, content_updated_at: updatedAt },
    };
  },

  pageEditStatus(pageId) {
    return this.$store.badges.editStatus[String(pageId)] || null;
  },

  editStatusLabel(status) {
    return status ? this.t(statusLabelKey(status)) : this.t('redaktion.status.none');
  },

  // CSS-Modifier der Seitenbaum-Zeile: Position in der Kette (0–3), damit eine
  // Skala beide Ketten traegt; `stale` als eigener Modifier. Nie leer — der Wert
  // ist ein Klassen-Schluessel im :class-Objekt, und ein leerer Token wirft.
  editStatusClass(entry) {
    if (!entry?.status) return 'edit-status--none';
    const rank = (this.$store.badges.editStatusChain || []).indexOf(entry.status);
    if (rank < 0) return 'edit-status--none';
    return 'edit-status--' + rank + (entry.stale ? ' edit-status--stale' : '');
  },

  // Plakette (Notebook-Kopf, Kapitelbewertung, Bucheditor): Farbe je Rang wie im
  // Buchorganizer (badge--redaktion-<stufe>), gestrichelter Rahmen bei `stale`.
  editStatusBadgeClass(entry) {
    if (!entry?.status) return 'badge--edit-none';
    return 'badge--redaktion-' + entry.status + (entry.stale ? ' badge--edit-stale' : '');
  },

  // Tooltip-Zeile im Status-Popover des Seitenbaums.
  editStatusTipLine(entry) {
    if (!entry?.status) return '';
    const label = this.editStatusLabel(entry.status);
    return entry.stale
      ? this.t('editStatus.tipStale', { status: label })
      : this.t('editStatus.tip', { status: label });
  },

  // Wie viele der Abschnitte stehen auf der Fertig-Stufe und sind seither
  // unveraendert? Spiegel von db/redaktion.js#doneUnchangedPageIds fuer die
  // Rueckfrage des Serien-Lektorats.
  doneUnchangedCount(pageIds) {
    const chain = this.$store.badges.editStatusChain || [];
    const done = chain[chain.length - 1];
    if (!done) return 0;
    const map = this.$store.badges.editStatus;
    return (pageIds || []).filter(id => {
      const e = map[String(id)];
      return e?.status === done && !e.stale;
    }).length;
  },

  // Tooltip-Zeile «final, aber n offene Pendenzen» — der Widerspruch, den
  // Baum, Board und Übersicht sichtbar machen (docs/bearbeitungsstand.md).
  editStatusFinalOpenLine(pageId) {
    const chain = this.$store.badges.editStatusChain || [];
    const n = this.$store.badges.ideenCounts[pageId] || 0;
    if (!n || !chain.length || this.pageEditStatus(pageId)?.status !== chain[chain.length - 1]) return '';
    return this.tn('editStatus.finalOpenTip', n);
  },

  // Wirkt der Stand-Filter? Nur mit bekannter Kette: ohne sie (der
  // /redaktion-Fetch ist gescheitert, etwa offline) gibt es keine letzte Stufe,
  // gegen die gefiltert werden koennte — und der Filter-Knopf ist ausgeblendet,
  // ein wirkender Filter liesse sich also nicht mehr abschalten.
  _editFilterActive() {
    return !!this.treeEditFilter && (this.$store.badges.editStatusChain || []).length > 0;
  },

  // Stand-Filter des Seitenbaums: behaelt Abschnitte, die nicht auf der letzten
  // Stufe stehen oder seither bearbeitet wurden, samt ihrer Vorfahren-Kapitel;
  // alles aufgeklappt (Kopien, wie der Such-Zweig in app.js#filteredTree).
  // Memo auf Quelle + Map + Kette + Baum-Revision: der Getter laeuft bei jedem
  // Render, und In-Place-Aenderungen (neuer Abschnitt, Umbenennen) lassen die
  // Quelle identisch (tree/build.js#_bumpTreeRev).
  _editFilterTree(source) {
    const map = this.$store.badges.editStatus;
    const chain = this.$store.badges.editStatusChain || [];
    const rev = this._treeRev;
    const done = chain[chain.length - 1];
    if (!done) return source;
    const memo = _filterMemo;
    if (memo && memo.source === source && memo.map === map && memo.chain === chain && memo.rev === rev) return memo.val;
    const keep = (p) => { const e = map[String(p.id)]; return !(e?.status === done && !e?.stale); };
    const matched = new Map();
    for (const item of source) {
      const pages = (item.pages || []).filter(keep);
      if (pages.length) matched.set(item.id, pages);
    }
    const val = filteredTreeCopies(source, matched);
    _filterMemo = { source, map, chain, rev, val };
    return val;
  },

  // Seiten-IDs eines Kapitels inkl. Unterkapitel, aus der Seitenbaum-Struktur.
  // `children` (Kapitel-ID → Unterkapitel) darf der Aufrufer mitgeben, der
  // mehrere Kapitel fragt — sonst wird die Map hier einmal gebaut.
  _chapterSubtreePageIds(item, children = null) {
    const kids = children || childChapterMap(this.$store.nav.tree || []);
    const ids = [];
    const walk = (it) => {
      for (const p of it.pages || []) ids.push(p.id);
      for (const child of kids.get(it.id) || []) walk(child);
    };
    walk(item);
    return ids;
  },

  // Kapitelstand = schwaechste Stufe darunter. Memo auf die Identitaet von Map
  // und Baum plus Baum-Revision: der Seitenbaum-Render fragt jedes Kapitel bei
  // jedem Durchlauf, und ein neuer oder geloeschter Abschnitt aendert den Stand,
  // ohne die Baum-Identitaet zu wechseln.
  //
  // Gerechnet wird IMMER am echten Baum-Item und seinem ganzen Unterbaum, nie
  // am uebergebenen Objekt: bei Suche oder Stand-Filter reicht der Seitenbaum
  // Kopien mit gefilterten (oft leeren) `pages` herein. Daran gemessen stimmte
  // der Stand nicht — und das Memo je Kapitel-ID hielte den falschen Wert fest,
  // auch nachdem der Filter wieder weg ist.
  chapterEditStatus(item) {
    if (!item || item.type !== 'chapter') return null;
    const map = this.$store.badges.editStatus;
    const tree = this.$store.nav.tree;
    const rev = this._treeRev;
    if (!_chapterMemo || _chapterMemo.map !== map || _chapterMemo.tree !== tree || _chapterMemo.rev !== rev) {
      const items = new Map();
      for (const it of tree || []) if (it.type === 'chapter') items.set(it.id, it);
      _chapterMemo = { map, tree, rev, byId: new Map(), items, children: childChapterMap(tree || []) };
    }
    const byId = _chapterMemo.byId;
    if (!byId.has(item.id)) {
      const real = _chapterMemo.items.get(item.id);
      if (!real) return null;
      const ids = this._chapterSubtreePageIds(real, _chapterMemo.children);
      byId.set(item.id, weakestStatus(ids.map(id => map[String(id)] || null)));
    }
    return byId.get(item.id);
  },

  async setPageEditStatus(pageId, status) {
    if (!this.canEdit() || pageId == null) return;
    const key = String(pageId);
    const bookId = this.$store.nav.selectedBookId;
    const before = this._bookDone();
    let bedenken = null;
    try {
      const r = await sendJson(`/redaktion/page/${pageId}`, 'PUT', { status: status || null });
      if (!isSelectedBook(bookId)) return;
      const next = { ...this.$store.badges.editStatus };
      if (r.entry) next[key] = r.entry; else delete next[key];
      this.$store.badges.editStatus = next;
      bedenken = r.bedenken;
    } catch {
      this.setStatus(this.t('redaktion.saveFailed'));
      return;
    }
    await this.reportReleaseBedenken(bedenken);
    await this.offerSnapshotIfBookDone(before);
  },

  // Alle Abschnitte eines Kapitels (inkl. Unterkapitel) auf eine Stufe. Rueckfrage,
  // sobald dabei abweichende Einzelstaende ueberschrieben wuerden.
  async setChapterEditStatus(chapterId, status) {
    if (!this.canEdit() || chapterId == null) return;
    // ID-Typ egal: Aufrufer reichen Zahlen (Baum) oder Strings (Karten-State).
    const item = findChapterItem(this.$store.nav.tree, chapterId);
    const ids = item ? this._chapterSubtreePageIds(item) : [];
    const map = this.$store.badges.editStatus;
    const differing = ids.filter(id => (map[String(id)]?.status || null) !== (status || null)
      && map[String(id)]?.status).length;
    if (differing > 0 && !await this.appConfirm({
      message: this.t('editStatus.confirmChapter', { n: differing, status: this.editStatusLabel(status) }),
      confirmLabel: this.t('editStatus.confirmChapterOk'),
    })) return;
    const bookId = this.$store.nav.selectedBookId;
    const before = this._bookDone();
    let bedenken = null;
    try {
      const r = await sendJson(`/redaktion/chapter/${chapterId}`, 'PUT', { status: status || null });
      if (!isSelectedBook(bookId)) return;
      const next = { ...this.$store.badges.editStatus };
      for (const [key, entry] of Object.entries(r.entries || {})) {
        if (entry) next[key] = entry; else delete next[key];
      }
      this.$store.badges.editStatus = next;
      bedenken = r.bedenken;
    } catch {
      this.setStatus(this.t('redaktion.saveFailed'));
      return;
    }
    await this.reportReleaseBedenken(bedenken, { chapter: true });
    await this.offerSnapshotIfBookDone(before);
  },

  // Beim Freigeben meldet der Server, was dagegen spricht (Form verfehlt, belegter
  // O-Ton ohne Autorisierung; lib/freigabe-bedenken.js). Hinweis, kein Gate: die
  // Stufe ist bereits gesetzt. Der Knopf fuehrt in die Uebersicht der
  // Struktur-Karte. Auch vom Buchorganizer aufgerufen (window.__app).
  async reportReleaseBedenken(bedenken, { chapter = false } = {}) {
    const message = bedenkenHinweis(bedenken, { chapter }, (k, p) => this.t(k, p));
    if (!message) return;
    if (!await this.appConfirm({
      message,
      confirmLabel: this.t('freigabe.bedenken.open'),
      cancelLabel: this.t('freigabe.bedenken.dismiss'),
    })) return;
    // Offen: Re-Klick laedt neu (onReclick 'refresh'); zu: oeffnen laedt.
    this.toggleStrukturCard();
  },

  // Steht jeder Abschnitt des Buchs auf der letzten Stufe der Kette, mit seither
  // unveraendertem Text? Ein ueberarbeitetes Buch wird so erneut fertig.
  _bookDone() {
    const chain = this.$store.badges.editStatusChain || [];
    const done = chain[chain.length - 1];
    const map = this.$store.badges.editStatus;
    const pages = this.$store.nav.pages || [];
    return !!done && pages.length > 0 && pages.every(p => {
      const e = map[String(p.id)];
      return e?.status === done && !e.stale;
    });
  },

  // Wird durch die letzte Aenderung das ganze Buch fertig, bietet die App an,
  // den Stand als Fassung festzuhalten (docs/fassungen.md). Nur beim Uebergang,
  // nicht bei jedem Setzen, und nicht je Kapitel. Auch vom Buchorganizer
  // aufgerufen (window.__app).
  async offerSnapshotIfBookDone(before) {
    if (before || !this._bookDone()) return;
    const name = this.selectedBookName;
    const status = this.editStatusLabel((this.$store.badges.editStatusChain || []).at(-1));
    await this.offerSnapshot(
      this.t('editStatus.snapshotOfferBook', { name, status }),
      this.t('editStatus.snapshotLabelBook', { name, status }),
    );
  },

  // Rueckfrage «als Fassung speichern?» und Speichern. Auch vom Bucheditor beim
  // Beginn einer Durchlese-Runde (cards/book-editor/review.js).
  async offerSnapshot(message, label) {
    const bookId = this.$store.nav.selectedBookId;
    if (!await this.appConfirm({ message, confirmLabel: this.t('editStatus.snapshotOfferOk') })) return;
    try {
      await sendJson(`/snapshots/${bookId}`, 'POST', { label });
      this.setStatus(this.t('editStatus.snapshotSaved'), false, 4000);
    } catch {
      this.setStatus(this.t('editStatus.snapshotFailed'), false, 6000);
    }
  },
};
