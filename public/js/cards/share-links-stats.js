// Statistik eines Links in der Karte «Geteilte Links» (share-links-card.js):
// Lesedauer, Lesetiefe, Lesestand der Reviewer, Sterne und das aufklappbare Panel mit Kapiteln + Fazits.
// State (expandedStatsToken, statsLoading, statsReadDepth, statsFeedback) liegt
// in der Karte.

import { fetchJson } from '../utils.js';
import { tFetchError } from '../i18n.js';

export const shareStatsMethods = {
  // Durchschnittliche Lesedauer als kompakter Text: „2m 18s" / „45s" / „1h 3m".
  // Leerer String, wenn (noch) keine Dauer erfasst wurde (z. B. nur Bot-Aufrufe
  // ohne JS) — die Zeile wird dann ausgeblendet.
  formatDwell(ms) {
    if (!ms || ms <= 0) return '';
    const totalSec = Math.round(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  },

  // Gesamt-Lesetiefe als „Ø 62 % gelesen" (leer wenn nichts erfasst).
  formatScroll(pct) {
    if (pct == null || pct < 0) return '';
    return window.__app.t('share.readdepth.avg', { pct: Math.round(pct) });
  },

  // Lesestand eines Reviewers: «geprüft bis 42 % («Kapitel 3»), zuletzt bei …».
  // Leer, wenn er noch nichts gemeldet oder sein Review abgeschlossen hat.
  reviewerProgress(r) {
    if (!r || r.done) return '';
    const app = window.__app;
    const text = (key, p) => app.t(p.chapter_name ? `${key}Chapter` : key,
      { pct: p.pct, chapter: p.chapter_name || '', when: app.formatRelativeShort(p.at) });
    const parts = [];
    if (r.marker) parts.push(text('share.review.progressMark', r.marker));
    if (r.position) parts.push(text('share.review.progressPos', r.position));
    return parts.join(', ');
  },

  // Durchschnitts-Sterne als voll/leer-Reihe (Anzeige) — z. B. für avg_rating 3.6
  // → 4 volle (gerundet) für die kompakte Zeile; die genaue Zahl steht daneben.
  ratingStars(avg) {
    const n = Math.round(avg || 0);
    return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  },

  // Statistik-Panel eines Links auf-/zuklappen. Beim Öffnen Kapitel-Drop-off +
  // Fazits nachladen (on-demand, nicht im Poll — teurer JOIN/Scan).
  async toggleStats(link) {
    if (this.expandedStatsToken === link.token) {
      this._statsLoadSeq = (this._statsLoadSeq || 0) + 1;
      this.expandedStatsToken = null;
      this.statsLoading = false;
      return;
    }
    const seq = this._statsLoadSeq = (this._statsLoadSeq || 0) + 1;
    this.expandedStatsToken = link.token;
    this.statsReadDepth = [];
    this.statsFeedback = [];
    this.statsLoading = true;
    this.loadError = '';
    const current = () => seq === this._statsLoadSeq && this.expandedStatsToken === link.token;
    try {
      const [depth, fb] = await Promise.all([
        fetchJson(`/share/api/links/${encodeURIComponent(link.token)}/read-depth`),
        fetchJson(`/share/api/links/${encodeURIComponent(link.token)}/feedback`),
      ]);
      if (!current()) return;
      this.statsReadDepth = Array.isArray(depth?.chapters) ? depth.chapters : [];
      this.statsFeedback = Array.isArray(fb?.feedback) ? fb.feedback : [];
    } catch (e) {
      // Leere Zahlen saehen aus wie «noch nicht gelesen».
      if (!current()) return;
      this.expandedStatsToken = null;
      this.loadError = tFetchError(e);
    } finally {
      if (seq === this._statsLoadSeq) this.statsLoading = false;
    }
  },

  // Ein-Fazit-Sterne (voll/leer) für die Detail-Liste.
  feedbackStars(rating) {
    const n = Math.max(0, Math.min(5, rating || 0));
    return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  },
};
