// Teil von appViewMethods (siehe Facade app-view.js): wer in der Leiste neben
// Editor bzw. Kapitelbewertung steht.
//
// `asideSlot` ist die zuletzt geöffnete Leiste und steht oben, `asideSecond` die zweite
// darunter (`asideTop`, app-root-getters.js). Zu zweit stehen sie, wenn das Fenster breit
// und hoch genug ist (`ASIDE_PAIR_MQ`), in jeder Kombination; eine dritte löst die untere
// ab. Die Ablage ist keine Leiste: sie nimmt die freie Hälfte einer offenen, bei zweien
// die einer davon, nie die des Chats (`asideBehindAblage`), oder, ohne offene, die Spalte neben dem Notebook-Editor (ablage/ablage-panel.js#ablageDock).
// Was in welcher Hälfte steht, wählt auch das Menü am Titel (aside-areas.js).
// Geometrie: layout/aside-split.css.
import { asidePartial, recallPageView } from '../page-view-memory.js';
import { watchNav } from '../nav-intent.js';
import { moveLayout } from '../layout-move.js';
import { keyboardInAside } from '../pane-focus.js';
import { asideAreaMethods } from './aside-areas.js';

// Breite: ab hier steht die Leiste neben dem Text (aside-split.css). Höhe: darunter
// bliebe jeder Hälfte weniger als Kopf, zwei Einträge und Eingabefeld.
export const ASIDE_PAIR_MQ = '(min-width: 1280px) and (min-height: 720px)';
// Ablage allein neben dem Notebook-Editor: dafür reicht weniger Breite, weil der
// Seitenbaum solange zur Schublade wird (`.aside-split--solo`, gleiche Schwelle).
export const ABLAGE_COLUMN_MQ = '(min-width: 1080px) and (min-height: 720px)';

const mqOf = (q) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q) : null);
const pairMQ = mqOf(ASIDE_PAIR_MQ);
const ablageMQ = mqOf(ABLAGE_COLUMN_MQ);

export const asideMethods = {
  ...asideAreaMethods,

  // Leiste, die unter einer neu gewählten `slot` stehen bleibt: die bisher obere.
  _asideBeside(slot) {
    const open = [this.asideSlot, this.asideSecond].filter(Boolean);
    if (!slot || open.includes(slot) || !pairMQ?.matches || !this.showEditorCard) return null;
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
  // unteren selbst. Hier auch, was beim Verlassen des Seiten-Chats passiert: er
  // verbirgt die Lektorat-Befunde, solange er offen ist (Snapshot in
  // chat-card.js#onShow), und gibt sie beim Gehen zurück — egal, was ihn ablöst.
  _setAside(slot, second = this._asideBeside(slot)) {
    const opened = slot && slot !== this.asideSlot && slot !== this.asideSecond;
    const leavesChat = second !== 'chat'
      && ((this.asideSlot === 'chat' && slot !== 'chat') || (this.asideSecond === 'chat' && slot !== 'chat'));
    if (leavesChat && this._checkDoneBeforeChat && this.lektoratFindings?.length > 0) {
      this.checkDone = true;
      this._checkDoneBeforeChat = false;
    }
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
    moveLayout(() => { prepare?.(); if (place) place(); else this._setAside(slot); });
    if (slot === 'chat') this.logAuditEvent?.('chatOpened', { book: this.$store.nav.selectedBookId, page: this.currentPage?.id });
    return true;
  },

  // Leiste hinter der Ablage hervorholen: die Ablage schliesst, die Leiste kommt als
  // zuletzt geöffnete nach oben. false = steht nicht dahinter.
  _asideFromBehindAblage(slot) {
    if (this.asideBehindAblage !== slot) return false;
    const other = this._asideLeft(slot);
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
    const stays = (slot) => ['kontinuitaet', 'peek', 'chat'].includes(slot) || (slot === 'ideen' && this.ideenScope === 'page');
    const open = [this.asideSlot, this.asideSecond].filter(slot => allowed(slot) && stays(slot));
    // Der gemerkte Stand geht vor, auch ein gemerktes «zu».
    const memo = restoreView ? recallPageView(p.id) : null;
    const known = memo ? [memo, memo.second].filter(v => allowed(v?.slot)) : [];
    const show = memo && !open.includes('peek')
      ? known.map(v => v.slot).slice(0, pairMQ?.matches ? 2 : 1) : open;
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
  _initAsidePair() {
    const sync = () => {
      if (!this.$store) return;
      this.$store.shell.asidePairFits = !!pairMQ?.matches;
      this.$store.shell.ablageColumnFits = !!ablageMQ?.matches;
    };
    sync();
    ablageMQ?.addEventListener('change', sync, { signal: this._abortCtrl?.signal });
    pairMQ?.addEventListener('change', () => {
      sync();
      if (!pairMQ.matches && this.asideSecond) this._setAside(this._asideLeft(this.asideBehindAblage));
    }, { signal: this._abortCtrl?.signal });
  },
};
