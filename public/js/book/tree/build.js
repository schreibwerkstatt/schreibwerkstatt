import { fetchJson } from '../../utils.js';
import { EVT } from '../../events.js';
import { buildKapitelLabels, buildKapitelNumbers } from '../../chapter-filter.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { sameData } from '../../utils/same-data.js';
import { chapterIndex, excludedByAncestor } from '../chapter-excluded.js';

// nav.tree → { len, byId } fuer _chapterExcludedByAncestor.
const chapterIndexCache = new WeakMap();

// Ab so vielen Abschnitten starten Kapitel ohne gespeicherten Klappzustand
// zugeklappt (tree/open-state.js): aufgeklappt rendert der Seitenbaum jede Zeile.
export const TREE_COLLAPSE_MIN_PAGES = 200;

// Baum-Items ohne die Felder, die _refreshChapterStats (tree/stats.js) nach dem
// Aufbau in place dazuschreibt — sie gehoeren nicht zum Serverstand.
const withoutStats = (items) => items.map(({ stats, pageTotal, ...item }) => item);

// Tree-Aufbau aus der `contentRepo.bookTree`-Antwort + Nachladen der
// Seitenbaum-Plaketten. Beides aus `loadPages` (tree/load.js) herausgeloest, das
// sonst Abbruch-Verwaltung, Seitenbaum-Modus, State-Clearing, Tree-Bau,
// Plaketten-Fetch und vier Folge-Loads in einer Funktion fuehrt.
// `this` = die Alpine-Komponente.

export const treeBuildMethods = {
  // contentRepo.bookTree liefert Kapitel nested (subchapters[]) + topPages fuer
  // Seiten ohne Kapitel. Daraus entstehen hier drei Dinge:
  //   1. `nav.pages` — flache Seitenliste, Solo-Seiten zuerst, mit `priority`
  //      (Sort-Alias auf `position`) und aufgeloestem `chapterName`.
  //   2. `nav.tree`  — FLACH + depth-annotiert (Ordnungs-Invariante siehe
  //      tree/load.js). Solo-Seiten werden als Pseudo-Kapitel gewrappt.
  //   3. die drei Sortier-Indexe (`_chapterOrderMap`/`_pageOrderMap`/
  //      `_pageIdOrderMap`), die Filter- und Listen-Sortierungen ausserhalb des
  //      Seitenbaums benutzen (app/app-ui.js#_chapterIdx/_pageIdx/_pageIdIdx).
  // Kein Fetch, kein await — reiner Aufbau aus der bereits geholten Antwort.
  _buildTreeFromResponse(tree, bookId) {
    const flatChapters = []; // [{ id, name, position, excluded, _depth, _parent_id, pages }]
    const walkChapters = (chapters, depth, parentId) => {
      for (const c of chapters) {
        flatChapters.push({
          id: c.id,
          name: c.name,
          position: c.position,
          excluded: !!c.excluded,
          pages: c.pages || [],
          _depth: depth,
          _parent_id: parentId,
        });
        walkChapters(c.subchapters || [], depth + 1, c.id);
      }
    };
    walkChapters(tree.chapters, 1, null);

    const chMap = Object.fromEntries(flatChapters.map(c => [c.id, c.name]));
    const childCountMap = new Map();
    for (const c of flatChapters) {
      if (c._parent_id) childCountMap.set(c._parent_id, (childCountMap.get(c._parent_id) || 0) + 1);
    }

    const decoratePage = (p) => ({
      ...p,
      priority: p.position, // legacy alias fuer UI-Sortierung + drag/drop
      chapterName: p.chapter_id ? (chMap[p.chapter_id] || this.t('tree.chapterFallback')) : null,
    });

    // Seiten ohne Kapitel immer zuerst — danach Kapitel in Tree-Reihenfolge.
    // Je Kapitel einmal dekoriert und am Kapitel gemerkt: Baum-Items und
    // nav.pages teilen dieselben Objekte, ohne pro Kapitel alle Seiten zu filtern.
    for (const c of flatChapters) c.pages = c.pages.map(decoratePage);
    const pages = [
      ...tree.topPages.map(decoratePage),
      ...flatChapters.flatMap(c => c.pages),
    ];

    const openState = this._loadTreeOpenState(bookId);
    const defaultOpen = pages.length < TREE_COLLAPSE_MIN_PAGES;
    const items = [
      ...pages.filter(p => !p.chapter_id).map(p => ({
        type: 'chapter',
        id: 'solo-' + p.id,
        name: p.name,
        priority: p.priority,
        depth: 1,
        parent_id: null,
        open: true,
        solo: true,
        pages: [p],
      })),
      ...flatChapters.map(c => ({
        type: 'chapter',
        id: c.id,
        name: c.name,
        priority: c.position,
        depth: c._depth,
        parent_id: c._parent_id,
        excluded: c.excluded,
        open: Object.prototype.hasOwnProperty.call(openState, c.id) ? !!openState[c.id] : defaultOpen,
        solo: false,
        hasChildren: (childCountMap.get(c.id) || 0) > 0,
        pages: c.pages,
      })),
    ];

    // Strukturstand, auf dem dieser Baum beruht (book/tree/catchup.js). Fehlt das
    // Feld (aelterer Server), bleibt er unbekannt — dann wird nicht verglichen.
    this._treeStructureAt = tree.order_updated_at;
    this._structureOwnWrite = false;
    // Cursor der Drift-Probe: der jüngste Stempel DIESER Antwort. Eigene Saves
    // heben danach einzelne Stempel, nicht den Cursor — eine fremde Änderung
    // dazwischen fiele sonst durch.
    this._treeCursor = pages.reduce((max, p) => ((p.updated_at || '') > max ? p.updated_at : max), '') || null;
    this._treeCursorBook = String(bookId);

    // Reload desselben Buchs ohne Aenderung (Tab-Rueckkehr, Nachzug): Baum,
    // Abschnitte und Sortier-Indexe behalten ihre Identitaet. An ihnen haengen
    // Kapitel-Labels, Filter und die Praesenz-Matrix der Figurenkarte; neu
    // zugewiesen rechnete jede offene Karte alle Zeilen neu. Verglichen wird mit
    // dem stehenden Baum, nicht mit der letzten Antwort — lokal Abweichendes
    // (offline Vorgemerktes) wird also ersetzt.
    const nav = this.$store.nav;
    if (String(this._treeBookId ?? '') === String(bookId)
        && sameData(nav.pages, pages) && sameData(withoutStats(nav.tree), items)) return;
    nav.pages = pages;
    nav.tree = items;
    this._rebuildTreeOrderMaps();
    this._refreshChapterStats();
  },

  // Nach jeder In-Place-Aenderung an nav.tree/nav.pages, die deren Identitaet
  // stehen laesst. Ein Zaehler fuer alle Baum-Memos (Suche in tree/search.js,
  // Stand-Filter und Kapitelstand in tree/edit-status.js): sonst muesste jeder
  // Schreibpfad wissen, welche Memos es gibt — und vergaesse einen.
  _bumpTreeRev() {
    this._treeRev = (this._treeRev || 0) + 1;
  },

  // Zeigt der Seitenbaum Kopien statt des Baums (Suche oder Stand-Filter)? Dann
  // sind alle Treffer-Kapitel offen, Auf-/Zuklappen wirkt nicht, und die
  // Ein-Abschnitt-Regel misst am ganzen Bestand statt an den Treffern.
  _treeIsFiltered() {
    return !!this.pageSearch || this._editFilterActive();
  },

  // Sortier-Indexe aus dem aktuellen `nav.tree`/`nav.pages` neu aufbauen.
  // Eigene Methode, weil auch Pfade, die den Baum punktuell aendern
  // (_removePageFromTree), die Maps konsistent halten muessen — ein
  // uebriggebliebener Eintrag zeigt sonst auf eine tote Position.
  //
  // Beide Namens-Indexe behalten das ERSTE Vorkommen eines Namens: die
  // Konsumenten kennen nur Namen (KI-Ausgaben wie Figuren-Kapitellisten), und
  // gleichnamige Kapitel („Szene 1" in mehreren Teilen) sollen dort einsortieren,
  // wo der Name im Buch zuerst auftaucht — nicht beim letzten Treffer.
  _rebuildTreeOrderMaps() {
    const chapterMap = new Map();
    const chapterIdMap = new Map();
    let chIdx = 0;
    for (const item of this.$store.nav.tree) {
      if (item.type !== 'chapter' || item.solo) continue;
      if (!chapterMap.has(item.name)) chapterMap.set(item.name, chIdx);
      chapterIdMap.set(item.id, chIdx);
      chIdx++;
    }
    const nameMap = new Map();
    const idMap = new Map();
    const pages = this.$store.nav.pages;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (!nameMap.has(p.name)) nameMap.set(p.name, i);
      idMap.set(p.id, i);
    }
    this._chapterOrderMap = chapterMap;
    this._chapterIdOrderMap = chapterIdMap;
    // Anzeigename je Kapitel-ID für die Filter-Optionen (app-ui.js#_kapitelOptionen).
    this._chapterLabelMap = buildKapitelLabels(this.$store.nav.tree);
    // Kapitelnummer je ID (chapter-filter.js#buildKapitelNumbers) — Auswertungs-
    // Labels stellen sie vor den Namen (app-ui.js#_kapitelLabel). Neu gebaut
    // zusammen mit _chapterLabelMap, darum reicht dieses als Memo-Abhängigkeit.
    this._chapterNumberMap = buildKapitelNumbers(this.$store.nav.tree);
    this._pageOrderMap = nameMap;
    this._pageIdOrderMap = idMap;
    // Jeder Pfad, der den Baum in place aendert, baut die Indexe neu (auch der
    // Buchorganizer, book-organizer/mirror.js) — hier zaehlt darum auch die
    // Baum-Revision mit, ohne dass jeder Pfad sie kennen muss.
    this._bumpTreeRev?.();
  },

  // Der Ausschluss kaskadiert serverseitig (lib/load-contents.js#_excludedChapterIds):
  // ein Sub-Kapitel unter einem ausgeschlossenen Parent fehlt in Export und
  // Analyse, auch wenn sein eigenes Flag aus ist. Der Seitenbaum graut es deshalb
  // mit — als eigene Abfrage statt eines Felds am Item, weil Toggle-Pfade
  // (setChapterExcluded, Buchorganizer) nur das Flag des Kapitels selbst setzen.
  _chapterExcludedByAncestor(item) {
    if (!item?.parent_id) return false;
    // Pro Kapitelzeile und Render gerufen — ID-Index statt linearer Suche,
    // gecacht auf Identitaet + Laenge von nav.tree (Einfuegen/Entfernen
    // aendert eins von beiden; `excluded` selbst wird unten frisch gelesen).
    // Modul-WeakMap statt Komponenten-Feld: ein Schreibzugriff auf reaktiven
    // State mitten im Render weckte die Effekte aller anderen Zeilen.
    const tree = this.$store.nav.tree;
    let idx = chapterIndexCache.get(tree);
    if (!idx || idx.len !== tree.length) {
      idx = { len: tree.length, byId: chapterIndex(tree) };
      chapterIndexCache.set(tree, idx);
    }
    return excludedByAncestor(item, idx.byId);
  },

  // Gecachte Seiten-Stats, Lektorats-Alter, Bearbeitungsstand und die
  // Plaketten-Zaehler.
  //
  // Bewusst zwölf getrennte Endpunkte statt eines gebuendelten: sie haben vier
  // verschiedene Zugriffsmodelle — Ideen sind buch- UND user-skopiert und
  // verlangen `editor`, Recherche ist buchweit geteilt ohne User-Filter, die
  // Share-Zaehler haengen an `share_links.owner_email` ganz ohne Buch-Guard,
  // die Plot-Zaehler an Buch + User. Ein Sammel-Endpunkt muesste alle vier
  // nachbauen, und ein Fehler darin gaebe fremde Daten heraus. Die zwölf laufen
  // parallel, kosten also eine Roundtrip-Latenz, nicht zwölf.
  //
  // Jeder Endpunkt faellt einzeln auf `null` («unbekannt») zurueck: ein
  // einzelner Fehlschlag darf weder den Baum noch die uebrigen Plaketten kosten,
  // und die eigene Plakette behaelt ihren bisherigen Stand (wie app-view/
  // badges.js#_refreshBadgeMaps). Fremdes bleibt dabei nicht stehen: `loadPages`
  // leert alle Maps beim Buchwechsel vor diesem Load.
  // Wirft nie. Zugewiesen wird erst in `_applySidebarBadges`, nach dem Baum-Aufbau:
  // die Umfang-Werte gleichen gegen `nav.pages` ab.
  _fetchSidebarBadges(bookId, signal) {
    return Promise.all([
      fetchJson('/history/page-stats/' + bookId, { signal }).catch(() => null),
      fetchJson('/history/page-ages/' + bookId, { signal }).catch(() => null),
      fetchJson('/ideen/counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/ideen/counts?book_id=' + bookId + '&kind=chapter', { signal }).catch(() => null),
      fetchJson('/research/page-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/research/chapter-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/share/api/page-comment-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/share/api/page-link-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/plot/page-beat-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/plot/chapter-beat-counts?book_id=' + bookId, { signal }).catch(() => null),
      fetchJson('/redaktion/' + bookId, { signal }).catch(() => null),
      fetchJson('/stash/' + bookId + '/count', { signal }).catch(() => null),
    ]);
  },

  _applySidebarBadges(bookId, reads, signal) {
    const [
      statsCache, ageMap,
      ideenMap, chapterIdeenMap,
      rechercheMap, chapterRechercheMap,
      shareCommentMap, shareLinkMap,
      plotBeatMap, chapterPlotBeatMap,
      pageStatusRes, ablage,
    ] = reads;
    // Da kein Endpunkt mehr wirft, landet auch ein Abbruch (Buchwechsel) hier —
    // und darf nicht ueber das neue Buch schreiben.
    if (signal?.aborted || !isSelectedBook(bookId)) return;

    // Fehlschlag: bisherigen Stand behalten (null = unbekannt, der Tipp
    // «Abschnitt lektorieren» in editor-body-view.html bleibt dann weg).
    if (ageMap) this.pageLastChecked = ageMap;
    const badges = this.$store.badges;
    const maps = {
      ideenCounts: ideenMap, chapterIdeenCounts: chapterIdeenMap,
      rechercheCounts: rechercheMap, chapterRechercheCounts: chapterRechercheMap,
      shareCommentCounts: shareCommentMap, shareLinkCounts: shareLinkMap,
      plotBeatCounts: plotBeatMap, chapterPlotBeatCounts: chapterPlotBeatMap,
      ablage,
    };
    for (const [key, map] of Object.entries(maps)) if (map) badges[key] = map;
    if (pageStatusRes) this._applyPageStatus(pageStatusRes);

    // Editor-Badge der offenen Seite mit frischer Map abgleichen (Race: Seite
    // kann vor dem Counts-Fetch via restoreLastPage geöffnet worden sein).
    if (this.currentPage?.id) {
      this.currentPageRechercheCount = badges.rechercheCounts[this.currentPage.id] || 0;
      this.currentPageShareLinkCount = badges.shareLinkCounts[this.currentPage.id] || 0;
      this.currentPagePlotBeatCount = badges.plotBeatCounts[this.currentPage.id] || 0;
    }

    // Cache-Hits in einem Rutsch zuweisen (statt Index-Assign in der Loop):
    // der `tokTotals`-Memo (app/app-root-getters.js) haengt an der Identitaet
    // von `tokEsts` — eine Schleife voller In-Place-Schreibzugriffe liesse
    // die Seitenbaum-Σ-Zeile auf dem Vorzustand stehen.
    const initialTokEsts = {};
    for (const p of this.$store.nav.pages) {
      const c = statsCache?.[p.id];
      if (c && c.updated_at === p.updated_at) {
        initialTokEsts[p.id] = { tok: c.tok, words: c.words, chars: c.chars };
      }
    }
    if (Object.keys(initialTokEsts).length) this.tokEsts = initialTokEsts;
  },

  // Entfernt eine Seite aus dem Root-Tree + Seitenliste (z.B. Remote-Delete
  // aus dem Collab-Feed). Kein Server-Call. Feuert EVT.PAGE_REMOVED, damit
  // Karten mit eigener Edit-Repräsentation des Baums (Buchorganizer-
  // workTree/soloPages) ihren Snapshot nachziehen — `pages:loaded` feuert hier
  // nicht, weil kein Reload stattfindet.
  _removePageFromTree(pageId) {
    const id = Number(pageId);
    if (!Number.isFinite(id)) return;
    const nav = this.$store.nav;
    let removed = false;
    const pi = nav.pages.findIndex(p => p.id === id);
    if (pi >= 0) { nav.pages.splice(pi, 1); removed = true; }
    for (let i = nav.tree.length - 1; i >= 0; i--) {
      const it = nav.tree[i];
      if (it.type !== 'chapter') continue;
      if (it.solo && it.pages?.[0]?.id === id) {
        nav.tree.splice(i, 1);
        removed = true;
      } else {
        const j = it.pages.findIndex(p => p.id === id);
        if (j >= 0) { it.pages.splice(j, 1); removed = true; }
      }
    }
    if (!removed) return;
    // Alle drei Sortier-Indexe neu bauen, nicht nur den ID-Index: `_pageOrderMap`
    // keyt auf den SEITENNAMEN und zeigte sonst weiter auf die tote Position
    // (app/app-ui.js#_pageIdx). Ausserdem verschieben sich durch das Entfernen
    // die Positionen aller nachfolgenden Seiten. Zaehlt zugleich die Baum-
    // Revision hoch: die Memos (Suche, Stand-Filter, Kapitelstand) keyen auf die
    // Identitaet von nav.tree, die die splices oben stehen lassen — ohne Bump
    // zeigte ein aktiver Filter die geloeschte Seite weiter.
    this._rebuildTreeOrderMaps();
    this._refreshChapterStats();
    // Neue Array-Identitaet fuer nav.pages: der Tagebuch-Kalender cacht
    // identity-gated (diary-calendar.js, `cache.pagesRef`), der splice oben
    // laesst die Identitaet stehen — ohne das zeigte er die geloeschte Seite
    // weiter an, egal von wo geloescht wurde.
    nav.pages = [...nav.pages];
    window.dispatchEvent(new CustomEvent(EVT.PAGE_REMOVED, { detail: { pageId: id } }));
  },

};
