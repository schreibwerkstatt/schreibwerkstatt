// Teil von appViewMethods (siehe Facade app-view.js): wer in der Leiste neben
// Editor bzw. Kapitelbewertung steht.
//
// `asideSlot` ist die zuletzt geöffnete Leiste und steht oben, `asideSecond` die zweite
// darunter (`asideTop`, app-root-getters.js). Zu zweit stehen sie, wenn das Fenster breit
// und hoch genug ist (layout-mq.js), in jeder Kombination; eine dritte löst die untere
// ab. Die Ablage ist keine Leiste: sie nimmt die freie Hälfte einer offenen, bei zweien
// die einer davon, nie die des Chats (`asideBehindAblage`), oder, ohne offene, die Spalte neben dem Notebook-Editor (window-layout.js).
// Was in welcher Hälfte steht, wählt auch das Menü am Titel (aside-areas.js).
// Geometrie: layout/aside-split.css.
import { recallPageView } from '../page-view-memory.js';
import { asideModule, asidePartial } from '../aside-modules.js';
import { watchNav } from '../nav-intent.js';
import { moveLayout } from '../layout-move.js';
import { keyboardInAside } from '../pane-focus.js';
import { asideAreaMethods } from './aside-areas.js';
import { layoutFits } from '../layout-mq.js';
import { layoutOf } from '../window-layout.js';
import { notePanelChoice } from '../../usage-sessions.js';

export const asideMethods = {
  ...asideAreaMethods,

  // Ganze Aufteilung für Templates (window-layout.js).
  layoutNow() { return layoutOf(this); },

  // Leiste, die unter einer neu gewählten `slot` stehen bleibt: die bisher obere.
  _asideBeside(slot) {
    const open = [this.asideSlot, this.asideSecond].filter(Boolean);
    if (!slot || open.includes(slot) || !layoutFits('asidePairFits') || !this.showEditorCard) return null;
    // Kapitel-Ideen stehen neben der Kapitelbewertung, nicht hier.
    const here = (s) => s !== 'ideen' || this.ideenScope === 'page';
    return (here(slot) && open.find(s => here(s) && s !== this.asideBehindAblage)) || null;
  },

  // Was übrig bleibt, wenn `slot` schliesst.
  _asideLeft(slot) {
    return [this.asideSlot, this.asideSecond].find(s => s && s !== slot) || null;
  },

  // Leiste belegen ('chat' | 'ideen' | 'reference' | 'kontinuitaet' | 'peek' |
  // null). Ein schon offener Platz gilt danach allein, `second` bestimmt den
  // unteren selbst.
  _setAside(slot, second = this._asideBeside(slot)) {
    const opened = slot && slot !== this.asideSlot && slot !== this.asideSecond;
    this._asideSeq = (this._asideSeq || 0) + 1;
    const wasOpen = this.editorColumnOpen;
    if (slot) this.asideRecent = [...new Set([slot, this.asideSlot, ...this.asideRecent])].filter(Boolean).slice(0, 3);
    this.asideSlot = slot;
    this.asideSecond = second;
    if (opened) this.ablageOnTop = false;
    // Die neu gewählte Leiste stünde sonst unsichtbar hinter der Ablage.
    if (slot && slot === this.asideBehindAblage) this.ablagePanelOpen = false;
    // «Kurz gross» gilt, solange die Spalte steht, auch mit der Ablage allein darin.
    if (!wasOpen || !this.editorColumnOpen) this.asideZoom = false;
  },

  // Leiste öffnen, sobald ihr Partial da ist. false = nicht ladbar, oder der User
  // hat inzwischen eine andere Leiste oder Ansicht gewählt.
  // `place` belegt die Plätze anders als `_setAside(slot)`.
  async _openAside(slot, prepare = null, place = null) {
    const nr = this._asideSeq = (this._asideSeq || 0) + 1;
    const still = watchNav(this);
    if (!(await this._ensurePartial(asidePartial(slot)))) return false;
    if (nr !== this._asideSeq || !still()) return false;
    notePanelChoice(slot);
    moveLayout(() => { prepare?.(); if (place) place(); else this._setAside(slot); });
    if (slot === 'chat') this.logAuditEvent?.('chatOpened', { book: this.$store.nav.selectedBookId, page: this.currentPage?.id });
    return true;
  },

  // Knopf, Kürzel und Palette: Leiste auf, zu, oder hinter der Ablage hervor.
  // false = ging nicht auf.
  async toggleAside(slot) {
    if (this._asideFromBehindAblage(slot)) return;
    const pageIdeen = slot === 'ideen';
    if ([this.asideSlot, this.asideSecond].includes(slot) && (!pageIdeen || this.ideenScope === 'page')) return this.closeAside(slot);
    if (!this.currentPage && !asideModule(slot).anyPage) return false;
    return this._openAside(slot, pageIdeen ? () => { this.ideenScope = 'page'; this.ideenChapterId = null; } : null);
  },

  // Leiste hinter der Ablage hervorholen: die Ablage schliesst, die Leiste kommt als
  // zuletzt geöffnete nach oben. false = steht nicht dahinter.
  _asideFromBehindAblage(slot) {
    if (this.asideBehindAblage !== slot) return false;
    const other = this._asideLeft(slot);
    notePanelChoice(slot);
    moveLayout(() => { this.ablagePanelOpen = false; this._placeAsides([slot, other]); });
    this.focusPageAside(slot);
    return true;
  },

  // Schliessen-× der Leisten neben dem Editor: ein Weg für alle, kein Toggle
  // (DESIGN.md «Karten»). `slot`: nur diese, eine zweite bleibt stehen.
  closeAside(slot = null) {
    const inside = keyboardInAside();
    moveLayout(() => this._setAside(slot ? this._asideLeft(slot) : null));
    if (inside) this._focusMainPane();
  },

  // Welche Leisten beim Wechsel auf den Abschnitt `p` stehen (`selectPage`), vor
  // dem Abräumen zu rufen. Ideen, Kontinuität und Chat gehen mit und zeigen den
  // neuen Abschnitt: wer Abschnitt für Abschnitt arbeitet, öffnete sie sonst
  // jedes Mal neu. «Abschnitt daneben» gehört zu keinem Abschnitt: es bleibt. Die Referenz schliesst, sie trägt Zustand des verlassenen.
  //   show   was stehen soll; `keep` davon schon jetzt offen
  //   views  Stände für offerAsideRestore
  _asidePlan(p, restoreView) {
    // Ohne Spalte ist «kurz gross» zu Ende; der gemerkte Stand unten geht an `_setAside` vorbei auf.
    if (!this.editorColumnOpen) this.asideZoom = false;
    const allowed = (slot) => slot && (slot !== 'chat' || this.canReview());
    const stays = (slot) => asideModule(slot).follows && (slot !== 'ideen' || this.ideenScope === 'page');
    const open = [this.asideSlot, this.asideSecond].filter(slot => allowed(slot) && stays(slot));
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
    return { memo, show, keep, views };
  },

  _placeAsides(slots) {
    this.asideSlot = slots[0] || null;
    this.asideSecond = slots[1] || null;
  },

  // Fenster unter der Mindestgrösse: die obere Leiste bleibt, aber nie eine, die gerade
  // hinter der Ablage steht: sonst tauschte die sichtbare gegen die verdeckte.
  _onLayoutMq(field) {
    if (field === 'asidePairFits' && !layoutFits(field) && this.asideSecond) this._setAside(this._asideLeft(this.asideBehindAblage));
    if (field === 'narrowLayout') this.closeStaleDrawer();
  },
};
