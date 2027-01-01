// Gruppen-Ansicht «Nach Kapitel gruppieren» einer Katalog-Karte (Figuren,
// Schauplätze, Musik): Liste, Zwischenköpfe und Ansichts-Menü. Ordnen:
// chapter-groups.js, Kopf: partials/chapter-group-head.html.
//
// In Alpine.data spreaden; braucht `memoMethods` (card-memo.js). Einträge tragen
// `id` und `kapitel: [{ chapter_id, name }]`.
import { chapterRef, groupByChapter, ungrouped, groupByChapterItem } from '../chapter-groups.js';
import { isSearching } from '../search-rank.js';

/** Grundansicht in `Alpine.store('catalogUi')[scope]`, pro Buch gemerkt (FILTER_SCOPES). */
export const CHAPTER_VIEW_DEFAULTS = Object.freeze({ groupByChapter: false });

/** `scope`: Feld im Store catalogUi. `listOf(card)`: gefilterte, sortierte Liste.
 *  `queryOf()`: Suchtext der Karte (die Liste steht dann nach Treffergüte).
 *  `offered(card)`: ob die Karte die Gruppierung gerade anbietet. */
export function chapterGroupViewMethods(scope, listOf, queryOf, offered = () => true) {
  const view = () => Alpine.store('catalogUi')[scope];
  return {
    kapitelGruppiert() { return !!view().groupByChapter; },
    _kapitelAnsicht() {
      const root = window.__app;
      const list = listOf(this);
      const grouped = this.kapitelGruppiert();
      const ranked = isSearching(queryOf());
      return this._memo('kapitelAnsicht', [list, grouped, ranked, root._chapterLabelMap, root._chapterIdOrderMap], () => (grouped
        ? groupByChapter(list, x => chapterRef((x.kapitel || []).map(k => k.chapter_id), {
          labelOf: id => root._kapitelLabel(id), idxOf: id => root._chapterIdIdx(id),
        }), undefined, { ranked })
        : ungrouped(list)));
    },
    kapitelListe() { return this._kapitelAnsicht().list; },
    // Kapitelkopf über dem ersten Eintrag der Gruppe, als Liste für das x-for (0 oder 1).
    kapitelKoepfeVor(id) {
      const kopf = this._kapitelAnsicht().heads.get(id);
      return kopf ? [kopf] : [];
    },
    // Ansichts-Menü der Filterleiste (view-menu.html).
    viewMenuSpec() {
      const t = (k, p) => window.__app.t(k, p);
      return { tip: t('chapterGroups.tip'), items: !offered(this) ? [] : [groupByChapterItem({
        base: CHAPTER_VIEW_DEFAULTS.groupByChapter, on: this.kapitelGruppiert(),
        toggle: () => { view().groupByChapter = !view().groupByChapter; },
      }, t)] };
    },
  };
}
