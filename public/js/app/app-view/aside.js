// Teil von appViewMethods (siehe Facade app-view.js): Leisten neben Editor bzw.
// Kapitelbewertung öffnen, schliessen und beim Abschnittswechsel mitnehmen.
//
// `asideSlot` ist die zuletzt geöffnete Leiste und steht oben, `asideSecond` die zweite
// darunter (`asideTop`, app-root-getters.js). Zu zweit stehen sie, wenn das Fenster breit
// und hoch genug ist (layout-mq.js), in jeder Kombination; eine dritte löst die untere
// ab. Die Ablage ist keine Leiste: sie nimmt die freie Hälfte einer offenen, bei zweien
// die einer davon, nie die des Chats (`asideBehindAblage`), oder, ohne offene, die Spalte neben dem Notebook-Editor (window-layout.js).
// Den Zustand ändert nur aside-change.js; was in welcher Hälfte steht, wählt auch das
// Menü im Kopf (aside-areas.js). Geometrie: layout/aside-split.css.
import { recallPageView } from '../page-view-memory.js';
import { asideModule, asidePartial, CHAPTER_IDEEN } from '../aside-modules.js';
import { watchNav } from '../nav-intent.js';
import { moveLayout } from '../layout-move.js';
import { changeAsides, moveAsides } from '../aside-change.js';
import { keyboardInAside } from '../pane-focus.js';
import { asideAreaMethods } from './aside-areas.js';
import { layoutFits } from '../layout-mq.js';
import { layoutOf, asideShownIn, splitClassOf } from '../window-layout.js';
import { notePanelChoice } from '../../usage-sessions.js';
import { trackLayout } from '../../usage-layout.js';

export const asideMethods = {
  ...asideAreaMethods,

  // Aufteilung für Templates (window-layout.js).
  asideShown(slot) { return asideShownIn(this, slot); },
  asideSplitClass(view, open = null) { return splitClassOf(this, view, open); },
  asideStackClass(view) { return layoutOf(this).stacked === view ? 'aside-split-stack' : 'display-contents'; },

  // Wem die Ideen-Karte gilt: dem Abschnitt, mit `chapterId` dem Kapitel. Bleibt nach
  // dem Schliessen stehen, damit die Karte nicht umzieht, während sie ausblendet.
  _setIdeenScope(chapterId = null) {
    this.ideenScope = chapterId ? 'chapter' : 'page';
    this.ideenChapterId = chapterId;
  },

  // Leiste öffnen, sobald ihr Partial da ist. false = nicht ladbar, oder der User
  // hat inzwischen eine andere Leiste oder Ansicht gewählt.
  // `action` belegt die Plätze anders als «zuletzt geöffnet oben».
  // Laden mehrere zugleich, überholt ein Öffnen das andere nicht: sie stehen danach wie
  // nacheinander geöffnet, gleich welches Partial zuerst kam.
  async _openAside(slot, { action = { type: 'open', slot }, chapterId = null } = {}) {
    const seq = this._asideSeq;
    const nr = this._asideOpenNr = (this._asideOpenNr || 0) + 1;
    this._asideOpenSlot = slot;
    const still = watchNav(this);
    if (!(await this._ensurePartial(asidePartial(slot)))) return false;
    if (seq !== this._asideSeq || !still()) return false;
    if (nr !== this._asideOpenNr) action = this._besideNewerAside(slot, action);
    if (!action) return false;
    notePanelChoice(slot);
    moveLayout(() => {
      if (slot === 'ideen' || slot === CHAPTER_IDEEN.slot) this._setIdeenScope(chapterId);
      changeAsides(this, action);
      this._asideSeq = seq; // die übrigen noch ladenden gelten weiter
    });
    if (slot === 'chat') this.logAuditEvent?.('chatOpened', { book: this.$store.nav.selectedBookId, page: this.currentPage?.id });
    return true;
  },

  // Inzwischen wurde eine andere Leiste gewählt: diese kommt darunter, wenn zwei Platz
  // haben. null = sie tritt zurück.
  _besideNewerAside(slot, action) {
    const newer = this._asideOpenSlot;
    if (action.type !== 'open' || slot === newer || !layoutFits('asidePairFits')) return null;
    if (this.asideSlot !== newer) return action; // lädt noch und kommt selbst nach oben
    return this.ablagePanelOpen ? null : { type: 'place', halves: [newer, slot] };
  },

  // Knopf, Kürzel und Palette: Leiste auf, zu, oder hinter der Ablage hervor.
  // false = ging nicht auf.
  async toggleAside(slot) {
    if (this._asideFromBehindAblage(slot)) return;
    if (this.asideShown(slot)) return this.closeAside(slot);
    if (slot === CHAPTER_IDEEN.slot) return this.toggleChapterIdeenCard(this.kapitelReviewChapterId);
    if (!this.currentPage && !asideModule(slot).anyPage) return false;
    return this._openAside(slot);
  },

  // Leiste hinter der Ablage hervorholen: die Ablage schliesst, die Leiste kommt als
  // zuletzt geöffnete nach oben. false = steht nicht dahinter.
  _asideFromBehindAblage(slot) {
    if (this.asideBehindAblage !== slot) return false;
    notePanelChoice(slot);
    moveAsides(this, { type: 'front', slot });
    this.focusPageAside(slot);
    return true;
  },

  // Schliessen-× der Leisten neben dem Editor: ein Weg für alle, kein Toggle
  // (DESIGN.md «Karten»). Nur diese, eine zweite bleibt stehen.
  closeAside(slot) {
    const inside = keyboardInAside();
    moveAsides(this, { type: 'close', slot });
    if (inside) this._focusMainPane();
  },

  // Die ganze Spalte der Ansicht zu, samt Ablage darin (Palette).
  closeAsideColumn() {
    if (!layoutOf(this).side) return;
    moveAsides(this, { type: 'clearColumn' });
    trackLayout('column-close');
    this._focusMainPane();
  },

  // Was die Palette für die Spalte der Ansicht anbietet (feature-registry.js).
  asideOperations() {
    const { side, beside } = layoutOf(this);
    const column = !!side;
    return { zoom: column ? !!beside : this.canOpenPageAside('ideen'), swap: this.canSwapAsides(), column };
  },

  // Welche Leisten beim Wechsel auf den Abschnitt `p` stehen (`selectPage`), vor
  // dem Abräumen zu rufen. Ideen, Kontinuität und Chat gehen mit und zeigen den
  // neuen Abschnitt: wer Abschnitt für Abschnitt arbeitet, öffnete sie sonst
  // jedes Mal neu. «Abschnitt daneben» gehört zu keinem Abschnitt: es bleibt. Die Referenz schliesst, sie trägt Zustand des verlassenen.
  //   show   was stehen soll; `keep` davon schon jetzt offen
  //   views  Stände für offerAsideRestore
  //   zoom   «kurz gross» geht nur mit, solange jetzt eine Spalte steht
  _asidePlan(p, restoreView) {
    const allowed = (slot) => slot && (slot !== 'chat' || this.canReview());
    const open = [this.asideSlot, this.asideSecond].filter(slot => allowed(slot) && asideModule(slot).follows);
    // Der gemerkte Stand geht vor, auch ein gemerktes «zu».
    const memo = restoreView ? recallPageView(p.id) : null;
    const known = memo ? [memo, memo.second].filter(v => allowed(v?.slot)) : [];
    const show = memo && !open.includes('peek')
      ? known.map(v => v.slot).slice(0, layoutFits('asidePairFits') ? 2 : 1) : open;
    const keep = show.filter(slot => open.includes(slot));
    const views = [];
    for (const slot of show) {
      const view = known.find(v => v.slot === slot);
      // Der mitgehende Chat holt sich das Gespräch des neuen Abschnitts, auch
      // wenn kein Einblenden ihn darauf bringt.
      if (slot === 'chat') views.push(view || { slot, detail: { follow: true } });
      else if (view && !keep.includes(slot)) views.push(view);
    }
    return { memo, show, keep, views, zoom: !!this.asideZoom && !!this.editorColumnOpen };
  },

  // Plan von `_asidePlan` umsetzen; `slots` = `plan.keep` oder `plan.show`.
  _followAsides(plan, slots) { changeAsides(this, { type: 'follow', slots, zoom: plan.zoom }); },

  _onLayoutMq(field) {
    if (field === 'asidePairFits' && !layoutFits(field)) changeAsides(this, { type: 'shrink' });
    if (field === 'narrowLayout') this.closeStaleDrawer();
  },
};
