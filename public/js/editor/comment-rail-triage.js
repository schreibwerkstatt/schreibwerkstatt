// Abarbeiten der Leser-Kommentare in den zwei Owner-Leisten: Filter (Status,
// Vorschläge, Reviewer), Sprung zum nächsten offenen, lange Beiträge kürzen.
// Teil von comment-rail-core.js (`createCommentRail` spreadet das Bündel).

import { trackFilterUse } from '../filter-usage.js';
import { compareText } from '../i18n.js';

// Offener Änderungsvorschlag (Zeilen ohne Zustand zählen als offen).
export const isOpenSuggestion = (root) => root.suggestion_text != null
  && (!root.suggestion_state || root.suggestion_state === 'open');

/** Prädikat des gesetzten Filters, oder null = nichts gefiltert. */
export function triageFilter(ctx, K) {
  const status = K.filterStatus ? (ctx[K.filterStatus] || 'all') : 'all';
  const reviewer = K.filterReviewer ? (ctx[K.filterReviewer] || '') : '';
  if (status === 'all' && !reviewer) return null;
  return ({ root }) => {
    if (status === 'open' && root.resolved_at) return false;
    if (status === 'resolved' && !root.resolved_at) return false;
    if (status === 'suggestions' && !isOpenSuggestion(root)) return false;
    return !reviewer || (root.reader_name || '') === reviewer;
  };
}

// Ab hier wird ein Beitrag gekürzt (CSS: 6 Zeilen, .comment-rail__body--clamped).
const LONG_CHARS = 320;
const LONG_LINES = 6;

export function createTriageMethods(cfg) {
  const K = cfg.keys;
  return {
    // Reihenfolge der sichtbaren Threads: verankerte im Text, dann allgemeine.
    _railOpenThreads() {
      return [...(this[K.threads] || []), ...((K.generalThreads && this[K.generalThreads]) || [])]
        .filter(t => !t.root.resolved_at);
    },
    _railOpenCount() { return this._railOpenThreads().length; },

    // Nächster (dir 1) bzw. vorheriger (dir -1) offener Thread, am Ende rundum.
    // Ist die Auswahl selbst nicht (mehr) offen, geht es von ihrem Platz weiter.
    _railStep(dir) {
      const open = this._railOpenThreads();
      if (!open.length) return;
      const all = [...(this[K.threads] || []), ...((K.generalThreads && this[K.generalThreads]) || [])];
      const at = all.findIndex(t => t.root.id === this[K.selectedRootId]);
      const isOpen = (t) => !t.root.resolved_at;
      let next = null;
      if (at < 0) next = dir > 0 ? open[0] : open[open.length - 1];
      for (let i = 1; !next && i <= all.length; i++) {
        const t = all[(at + dir * i + all.length * 2) % all.length];
        if (isOpen(t)) next = t;
      }
      if (!next || next.root.id === this[K.selectedRootId]) return;
      this._railGoTo(next);
    },

    // Thread wählen und ihn (Textstelle und Karte) ins Bild holen.
    _railGoTo(thread) {
      const id = thread.root.id;
      this._railSelect(id);
      const hasRange = !thread.changed && !thread.gone && (this[K.threads] || []).some(t => t.root.id === id);
      cfg.revealThread?.(id, this, hasRange);
    },

    _railHasSuggestions() {
      return (this[K.filterStatus] === 'suggestions')
        || (this[K.comments] || []).some(c => !c.parent_id && isOpenSuggestion(c));
    },

    // Distinct Reviewer-Namen (Root-Kommentare von Lesern) der geladenen
    // Kommentare — speist die Reviewer-Combobox. Owner-Antworten
    // (is_author) und Replies zählen nicht.
    _railReviewerNames() {
      const set = new Set();
      for (const c of (this[K.comments] || [])) {
        if (!c.is_author && !c.author_email && !c.parent_id && c.reader_name) set.add(c.reader_name);
      }
      return [...set].sort(compareText);
    },

    // Filter setzen + neu auflösen. status: 'all'|'open'|'suggestions'|'resolved',
    // reviewer: Name oder '' (alle). Eine Auswahl, die der Filter ausblendet,
    // schliesst das Recompute.
    _railSetFilter({ status, reviewer } = {}) {
      if (K.filterStatus && status !== undefined && status !== this[K.filterStatus]) trackFilterUse('comments', 'status', status === 'all');
      if (K.filterReviewer && reviewer !== undefined && reviewer !== this[K.filterReviewer]) trackFilterUse('comments', 'reviewer', !reviewer);
      if (K.filterStatus && status !== undefined) this[K.filterStatus] = status;
      if (K.filterReviewer && reviewer !== undefined) this[K.filterReviewer] = reviewer;
      this._railRecompute();
    },

    // Filter auf «alle» zurück (ohne Recompute — der Aufrufer löst ohnehin neu
    // auf, z. B. beim Seitenwechsel).
    _railResetFilter() {
      if (K.filterStatus) this[K.filterStatus] = 'all';
      if (K.filterReviewer) this[K.filterReviewer] = '';
    },

    commentBodyLong(c) {
      const body = c?.body || '';
      return body.length > LONG_CHARS || body.split('\n').length > LONG_LINES;
    },
    toggleCommentBody(id) {
      this.commentExpanded = { ...this.commentExpanded, [id]: !this.commentExpanded?.[id] };
      cfg.afterRecompute?.(this);
    },
  };
}
