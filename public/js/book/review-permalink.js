// Geöffnete Bewertung ↔ Adresse, ein Kern für beide Bewertungs-Karten:
//   Buchbewertung    #…/bewertung/<reviewId>              (nav.bookReviewOpen)
//   Kapitelbewertung #…/kapitel/<chapterId>/<reviewId>    (nav.kapitelReviewOpen)
// Das Store-Feld `{ scope, id, fromHash? }` ist die einzige Quelle, welche
// Bewertung offen ist: Karte und Hash-Router lesen und schreiben dasselbe Feld.
// `scope` ist das Buch bzw. Kapitel, zu dem sie gehört — sie zählt nie zu einem
// anderen als dem gezeigten.
import { scrollToWhenReady } from '../utils/scroll-when-ready.js';

const nav = () => window.Alpine.store('nav');

// Zeile der offenen Bewertung ins Bild holen: sie steht unter Dashboard bzw.
// jüngstem Ergebnis.
export function scrollToOpenReview(cardSelector) {
  scrollToWhenReady(() => {
    const row = document.querySelector(`${cardSelector} .history-item--open`);
    return row?.getClientRects().length ? row : null;
  });
}

/**
 * cfg:
 *   field             Store-Feld in `nav`
 *   showFlag, card    Karten-Flag am Root, CSS-Selektor der Karte
 *   view, path(open)  Ansicht in der Adresse und die Segmente dahinter
 *   scope()           gezeigtes Buch/Kapitel
 *   rows(ctx, scope)  geladener Verlauf dazu
 *   load(ctx)         Verlauf frisch laden (ruft danach `_checkOpenReview`)
 */
export function makeReviewPermalink(cfg) {
  const current = () => String(cfg.scope() ?? '');
  const has = (ctx, open) => !!cfg.rows(ctx, open.scope)?.some(e => String(e.id) === String(open.id));
  return {
    isReviewOpen(id) {
      const open = nav()[cfg.field];
      return !!open && String(open.id) === String(id) && open.scope === current();
    },

    toggleReview(id) {
      nav()[cfg.field] = this.isReviewOpen(id) ? null : { scope: current(), id: String(id) };
    },

    // Beim Betreten eines anderen Kapitels/Buchs ist alles zugeklappt, ausser die
    // Adresse nennt genau dafür eine Bewertung.
    _closeForeignReview() {
      const open = nav()[cfg.field];
      if (open && open.scope !== current()) nav()[cfg.field] = null;
    },

    // Bewertung aus der Adresse zeigen (Karte schon offen). Fehlt sie im Verlauf,
    // erst frisch laden: sie kann in einem anderen Tab entstanden sein.
    async _followReview() {
      const open = nav()[cfg.field];
      if (!open?.fromHash || !window.__app[cfg.showFlag]) return;
      if (!has(this, open)) await cfg.load(this);
      this._revealReview();
    },

    _revealReview() {
      const open = nav()[cfg.field];
      if (open?.fromHash && has(this, open)) scrollToOpenReview(cfg.card);
    },

    // Nach jedem gelungenen Laden oder Löschen: ist die offene Bewertung weg
    // (gelöscht, fremder Link), die Adresse ersetzen statt einen Schritt anhängen,
    // sonst führte Zurück wieder auf sie.
    _checkOpenReview({ notify = true } = {}) {
      const open = nav()[cfg.field];
      if (!open || has(this, open)) return;
      nav()[cfg.field] = null;
      window.__app._hashEntryGone?.(cfg.view, cfg.path(open), { notify });
    },
  };
}
