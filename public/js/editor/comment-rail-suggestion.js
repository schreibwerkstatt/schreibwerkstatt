// Änderungsvorschläge (Review-Modus) im geteilten Kern der zwei Kommentar-
// Leisten: Wort-Diff Stelle → Vorschlag und Übernehmen/Ablehnen/Zurücknehmen.
// Teil von comment-rail-core.js (`createCommentRail` spreadet das Bündel);
// Konsumenten damit Notebook-Leseansicht (editor/comments-rail.js) und
// Bucheditor (editor/book-editor-comments.js). Regeln: docs/share-link.md
// → „Änderungsvorschläge".

import { sendJson } from '../utils.js';
import { suggestionReasonKey } from './comment-suggestion.js';
import { acceptSuggestionsOnPage } from './comment-suggestion-bulk.js';
import { suggestionDiffParts } from '../diff/suggestion-diff.js';

// Template ruft je Render; der LCS läuft nur einmal je (Stelle, Vorschlag).
const _suggestionDiffMemo = new Map();

/** @param cfg  dieselbe Konfiguration wie createCommentRail
 *  @param h    Helfer des Kerns: reportError, lock/unlock/locked (Sperre je Thread) */
export function createSuggestionMethods(cfg, { reportError, lock, unlock, locked }) {
  const K = cfg.keys;
  return {
    // Änderungsvorschlag als Wort-Diff, gekürzt auf die geänderten Sätze
    // (diff/suggestion-diff.js) — dieselbe Darstellung wie im Share-Reader.
    // Zu langer Text: neuer Text ungemarkert als Einfügung.
    commentSuggestionParts(root) {
      const quote = root.anchor_quote || '';
      const text = root.suggestion_text || '';
      // Word-Rücklauf (docs/word-review.md): neuer Absatz bzw. Absatz löschen —
      // kein Wort-Diff, sondern der ganze Absatz als Einfügung/Löschung.
      if (root.suggestion_kind === 'insert_after' || root.suggestion_kind === 'insert_before') return [{ t: 'add', v: text, c: 'diff-add' }];
      if (root.suggestion_kind === 'delete_block') return [{ t: 'del', v: quote, c: 'diff-del' }];
      const key = `${quote}\u0000${text}`;
      let parts = _suggestionDiffMemo.get(key);
      if (!parts) {
        parts = suggestionDiffParts(quote, text) || [{ t: 'add', v: text, c: 'diff-add' }];
        if (_suggestionDiffMemo.size > 200) _suggestionDiffMemo.clear();
        _suggestionDiffMemo.set(key, parts);
      }
      return parts;
    },

    // Beschriftung des Vorschlags je Art (Ersetzen, neuer Absatz dahinter/davor, Absatz löschen).
    suggestionLabelKey(root) {
      if (root?.suggestion_kind === 'insert_after') return 'share.comments.suggestion.labelInsert';
      if (root?.suggestion_kind === 'insert_before') return 'share.comments.suggestion.labelInsertBefore';
      if (root?.suggestion_kind === 'delete_block') return 'share.comments.suggestion.labelDelete';
      if (root?.suggestion_text === '') return 'share.comments.suggestion.labelErase';
      return 'share.comments.suggestion.label';
    },

    // Änderungsvorschlag (Review-Modus) übernehmen oder ablehnen. Das Übernehmen
    // selbst (laden, einsetzen, speichern, festhalten, Sperre) liegt für einzeln
    // und gesammelt in comment-suggestion-bulk.js; hier stehen Ziel und Meldung.
    async _railDecideSuggestion(thread, decision) {
      const root = thread?.root;
      if (!root || root.suggestion_text == null || locked(this, K.savingResolve, root.id)) return;
      const app = window.__app;
      lock(this, K.savingResolve, root.id);
      try {
        if (decision === 'accept') {
          const target = cfg.suggestionTarget?.(thread, this);
          if (target?.busy) { reportError('share.comments.suggestion.busy', null); return; }
          if (!target?.pageId) { reportError(suggestionReasonKey('blockGone'), null); return; }
          const res = await acceptSuggestionsOnPage({
            pageId: target.pageId, suggestions: [root],
            afterSave: (x) => cfg.afterSuggestionApplied?.(x, this),
          });
          if (res.busy) { reportError('share.comments.suggestion.busy', null); return; }
          if (res.conflict) { reportError('share.comments.suggestion.conflict', res.error); return; }
          if (res.skipped.length) { reportError(suggestionReasonKey(res.skipped[0].reason), null); return; }
          if (res.changed.length) {
            // Leser hat den Vorschlag während des Übernehmens geändert: der
            // eingesetzte Text ist die frühere Fassung. Neu laden, der Autor
            // sieht die neue Fassung und entscheidet erneut.
            reportError('share.comments.suggestion.changed', res.error);
            this._railAfterLocalChange();
            this._railLoad();
            return;
          }
          const already = res.already.length > 0;
          if (res.statusFailed.length) {
            reportError(already ? 'share.comments.suggestion.failed' : 'share.comments.suggestion.statusFailed', res.error);
            return;
          }
          this._railAfterLocalChange();
          this._railPatchRow(root, { suggestion_state: 'accepted', resolved_at: root.resolved_at || new Date().toISOString() });
          app?.setStatus?.(app.t(already ? 'share.comments.suggestion.alreadyApplied' : 'share.comments.suggestion.applied'), false, 4000);
        } else {
          const state = decision === 'reject' ? 'rejected' : 'open';
          const res = await sendJson(`/share/api/comments/${root.id}/suggestion`, 'PATCH', { state });
          this._railAfterLocalChange();
          // Zurücknehmen/Ablehnen nach «übernommen» öffnet den Thread wieder —
          // den Zustand liefert der Server mit.
          const row = res?.comment;
          this._railPatchRow(root, row
            ? { suggestion_state: row.suggestion_state, resolved_at: row.resolved_at }
            : { suggestion_state: state });
        }
        // Planen statt sofort: nach dem Übernehmen schreibt der Bucheditor den
        // Block erst im nächsten Effekt neu — sofort aufgelöste Stellen zeigten
        // auf abgehängte Knoten und verlören ihre Markierung.
        this._railSchedule();
        app?.refreshShareCommentCounts?.();
      } catch (e) {
        reportError('share.comments.suggestion.failed', e);
      } finally {
        unlock(this, K.savingResolve, root.id);
      }
    },
  };
}
