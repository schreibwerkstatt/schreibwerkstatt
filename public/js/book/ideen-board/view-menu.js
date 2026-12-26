// Ansichts-Menü der Ideen-Board-Filterleiste (view-menu.html, Vertrag in
// public/js/view-menu.js): nur, was ICH sehe — Erledigte/Verworfene einblenden,
// pro Buch im localStorage. Welche Stufen das Buch verwendet, steht in den
// Bucheinstellungen (book-settings/ideen-stages.js), der persönliche
// Auto-Erledigt-Check in «Profil & Einstellungen» (user-settings.js).

import { ideeStatus } from '../ideen-shared.js';

export const ideenBoardViewMenu = {
  viewMenuSpec() {
    const t = (k, p) => window.__app.t(k, p);
    const count = (st) => this.ideen.filter(i => ideeStatus(i) === st).length;
    const items = [];
    const done = count('erledigt');
    if (this.showErledigt || done > 0) {
      items.push({ kind: 'toggle', key: 'showErledigt', on: this.showErledigt, label: t('ideenBoard.showErledigt', { n: done }),
        toggle: () => { this.showErledigt = !this.showErledigt; } });
    }
    const dropped = count('verworfen');
    if (this.statuses().includes('verworfen') && (this.showVerworfen || dropped > 0)) {
      items.push({ kind: 'toggle', key: 'showVerworfen', on: this.showVerworfen, label: t('ideenBoard.showVerworfen', { n: dropped }),
        toggle: () => { this.showVerworfen = !this.showVerworfen; } });
    }
    return { tip: t('ideenBoard.view.tip'), items };
  },
};
