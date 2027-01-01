// Teil von appViewMethods (siehe Facade app-view.js): wer in der Leiste neben
// Editor bzw. Kapitelbewertung steht.
//
// `asideSlot` ist die zuletzt gewählte Leiste, `asideSecond` die zweite darunter
// bzw. darüber. Zu zweit stehen nur der Abschnitts-Chat und die Ideen, und nur, wenn
// das Fenster breit und hoch genug ist (`ASIDE_PAIR_MQ`); jede andere Kombination
// löst sich ab. Die Ablage ist keine Leiste: sie nimmt die freie Hälfte einer offenen
// oder, ohne offene, die Spalte neben dem Notebook-Editor
// (ablage/ablage-panel.js#ablageDock). Geometrie: layout/aside-split.css.
import { asidePartial, recallPageView } from '../page-view-memory.js';
import { watchNav } from '../nav-intent.js';
import { moveLayout } from '../layout-move.js';

// Breite: ab hier steht die Leiste neben dem Text (aside-split.css). Höhe: darunter
// bliebe jeder Hälfte weniger als Kopf, zwei Einträge und Eingabefeld.
export const ASIDE_PAIR_MQ = '(min-width: 1280px) and (min-height: 720px)';
const PARTNER = { chat: 'ideen', ideen: 'chat' };

const mqOf = (q) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q) : null);
const pairMQ = mqOf(ASIDE_PAIR_MQ);

export const asideMethods = {
  // Passen zwei Leisten übereinander neben den Abschnitt?
  _asidePairFits() {
    return !!pairMQ?.matches && !!this.showEditorCard && this.ideenScope === 'page';
  },

  // Leiste, die neben einer neu gewählten `slot` stehen bleibt.
  _asideBeside(slot) {
    const open = [this.asideSlot, this.asideSecond].filter(Boolean);
    if (!slot || open.includes(slot) || !this._asidePairFits()) return null;
    return open.includes(PARTNER[slot]) ? PARTNER[slot] : null;
  },

  // Was übrig bleibt, wenn `slot` schliesst.
  _asideLeft(slot) {
    return [this.asideSlot, this.asideSecond].find(s => s && s !== slot) || null;
  },

  // Leiste belegen ('chat' | 'ideen' | 'reference' | 'kontinuitaet' | 'peek' |
  // null). Ein schon offener Platz gilt danach allein. Hier auch, was
  // beim Verlassen des Seiten-Chats passiert: er verbirgt die Lektorat-Befunde,
  // solange er offen ist (Snapshot in chat-card.js#onShow), und gibt sie beim
  // Gehen zurück — egal, welche Leiste ihn ablöst.
  _setAside(slot) {
    const second = this._asideBeside(slot);
    const leavesChat = second !== 'chat'
      && ((this.asideSlot === 'chat' && slot !== 'chat') || (this.asideSecond === 'chat' && slot !== 'chat'));
    if (leavesChat && this._checkDoneBeforeChat && this.lektoratFindings?.length > 0) {
      this.checkDone = true;
      this._checkDoneBeforeChat = false;
    }
    this._asideSeq = (this._asideSeq || 0) + 1;
    // «Kurz gross» gilt, solange eine Leiste offen ist, auch beim Wechsel zwischen zweien.
    if (!slot || !this.asideSlot) this.asideZoom = false;
    if (slot) this.asideRecent = [...new Set([slot, this.asideSlot, ...this.asideRecent])].filter(Boolean).slice(0, 3);
    this.asideSlot = slot;
    this.asideSecond = second;
  },

  // Leiste öffnen, sobald ihr Partial da ist. false = nicht ladbar, oder der User
  // hat inzwischen eine andere Leiste oder Ansicht gewählt.
  async _openAside(slot, prepare = null) {
    const nr = this._asideSeq = (this._asideSeq || 0) + 1;
    const still = watchNav(this);
    if (!(await this._ensurePartial(asidePartial(slot)))) return false;
    if (nr !== this._asideSeq || !still()) return false;
    moveLayout(() => { prepare?.(); this._setAside(slot); });
    return true;
  },

  // Schliessen-× der Leisten neben dem Editor: ein Weg für alle, kein Toggle
  // (DESIGN.md «Karten»). `slot`: nur diese, eine zweite bleibt stehen.
  closeAside(slot = null) {
    moveLayout(() => this._setAside(slot ? this._asideLeft(slot) : null));
  },

  // Welche Leisten beim Wechsel auf den Abschnitt `p` stehen (`selectPage`), vor
  // dem Abräumen zu rufen. Ideen, Kontinuität und Chat gehen mit und zeigen den
  // neuen Abschnitt: wer Abschnitt für Abschnitt arbeitet, öffnete sie sonst
  // jedes Mal neu. «Abschnitt daneben» gehört zu keinem Abschnitt: es bleibt. Die Referenz schliesst, sie trägt Zustand des verlassenen.
  //   show   was stehen soll; `keep` davon schon jetzt offen
  //   views  Stände für offerAsideRestore
  _asidePlan(p, restoreView) {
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

  // Fenster unter der Mindestgrösse: die zuletzt gewählte Leiste bleibt.
  _initAsidePair() {
    const sync = () => { if (this.$store) this.$store.shell.asidePairFits = !!pairMQ?.matches; };
    sync();
    pairMQ?.addEventListener('change', () => {
      sync();
      if (!pairMQ.matches && this.asideSecond) this._setAside(this.asideSlot);
    }, { signal: this._abortCtrl?.signal });
  },
};
