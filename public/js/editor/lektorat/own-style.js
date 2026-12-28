// Über Stil entscheidet der Autor: «Alle anhaken» ohne Stil-Befunde, «Das ist mein
// Stil» am Befund und der Hinweis auf zurückgehaltene Stil-Befunde.
// Über lektoratMethods (editor/lektorat.js) gespreadet; `this` ist die Root-Komponente.

import { sendJson } from '../../utils/net.js';
import { escHtml } from '../../utils.js';
import { tFetchError } from '../../i18n.js';
import { findingKind, isHardFinding } from '../../book/page-view.js';

// Weich, aber kein Geschmack: Erzählform und Welt-Abgleich prüft das Lektorat auch
// an Stellen weiter, die zum Stil gehören.
const NOT_STYLE = new Set(['perspektivbruch', 'tempuswechsel', 'weltfakt', 'soziolekt']);
export function isOwnStyleTyp(typ) {
  return findingKind(typ) === 'soft' && !NOT_STYLE.has(typ);
}

export const lektoratOwnStyleMethods = {
  // «Alle anhaken» nimmt nur Fehler dazu: über Stil entscheidet der Autor je Stelle.
  selectAllFindings(val) {
    this.selectedFindings = this.lektoratFindings.map((f, i) => val && this.findingSelectable(f)
      && (isHardFinding(f.typ) || !!this.selectedFindings[i]));
    this._refreshLektoratPreview();
  },

  // Schreibt ins Stilprofil des Buchs, darum nur mit Edit-Recht (wie die Bucheinstellungen).
  findingCanBeOwnStyle(f) {
    return !!f?.original && isOwnStyleTyp(f.typ) && !f.meinStil && !f.umgeschrieben
      && !this.appliedOriginals.includes(f.original) && this.canEdit();
  },

  async markOwnStyle(i) {
    const f = this.lektoratFindings[i];
    const bookId = this.currentPage?.book_id || this.$store.nav.selectedBookId;
    if (!bookId || f?.stilSaving || !this.findingCanBeOwnStyle(f)) return;
    f.stilSaving = true;
    try {
      await sendJson(`/booksettings/${bookId}/stilprofil/eigenheit`, 'POST', {
        label: this.t('finding.' + f.typ), original: f.original, erklaerung: this.findingErklaerung(f),
      });
      f.meinStil = true;
      // Die Liste kann inzwischen ersetzt sein: am Befund nachschlagen, nicht am Index.
      const now = this.lektoratFindings.indexOf(f);
      if (now >= 0) this.selectedFindings[now] = false;
      this._refreshLektoratPreview();
      this.setStatus(this.t('lektorat.ownStyle.saved'), false, 5000);
    } catch (e) {
      this.setStatus(this.t('common.errorColon') + tFetchError(e), false, 8000);
    } finally {
      f.stilSaving = false;
    }
  },

  // Stil-Befunde, die der Server zurückhielt (lib/lektorat-style-guard.js): nennen
  // statt still weglassen.
  _settledStyleNotice(n) {
    return n > 0 ? `<div class="analysis-notice">${escHtml(this.tn('lektorat.settledStyle', n))}</div>` : '';
  },
};
