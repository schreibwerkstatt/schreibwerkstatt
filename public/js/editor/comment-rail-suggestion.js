// Änderungsvorschläge (Review-Modus) im geteilten Kern der zwei Kommentar-
// Leisten: Wort-Diff Stelle → Vorschlag und Übernehmen/Ablehnen/Zurücknehmen.
// Teil von comment-rail-core.js (`createCommentRail` spreadet das Bündel);
// Konsumenten damit Notebook-Leseansicht (editor/comments-rail.js) und
// Bucheditor (editor/book-editor-comments.js). Regeln: docs/share-link.md
// → „Änderungsvorschläge".

import { sendJson, stripFocusArtefacts } from '../utils.js';
import { contentRepo } from '../repo/content.js';
import { savePage } from './shared/page-api.js';
import { applySuggestionToHtml, suggestionReasonKey } from './comment-suggestion.js';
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
      return 'share.comments.suggestion.label';
    },

    // Änderungsvorschlag (Review-Modus) übernehmen oder ablehnen. Übernehmen:
    // Abschnitt frisch laden, Stelle im verankerten Block ersetzen (genau ein
    // Treffer, comment-suggestion.js), mit Versionsprüfung speichern, dann den
    // Entscheid festhalten — in dieser Reihenfolge, damit ein gescheiterter Save
    // nie als «übernommen» dasteht. Revisions-Quelle 'review': die Revisions-
    // liste zeigt, dass die Änderung aus dem Review kam.
    async _railDecideSuggestion(thread, decision) {
      const root = thread?.root;
      if (!root || root.suggestion_text == null || locked(this, K.savingResolve, root.id)) return;
      const app = window.__app;
      lock(this, K.savingResolve, root.id);
      // Der Ersatztext, den dieser Entscheid einsetzt: der Server prüft ihn
      // beim Festhalten (expected_text) — hat der Leser seinen Vorschlag
      // inzwischen bearbeitet, steht «übernommen» nicht an einem anderen Text.
      const replacement = root.suggestion_text;
      try {
        if (decision === 'accept') {
          const target = cfg.suggestionTarget?.(thread, this);
          if (target?.busy) { reportError('share.comments.suggestion.busy', null); return; }
          if (!target?.pageId) { reportError(suggestionReasonKey('blockGone'), null); return; }
          const page = await contentRepo.loadPage(target.pageId, { fresh: true });
          const res = applySuggestionToHtml(stripFocusArtefacts(page.html || ''), {
            bid: root.anchor_bid, quote: root.anchor_quote, replacement, kind: root.suggestion_kind,
          });
          const already = res.reason === 'alreadyApplied';
          if (res.reason && !already) { reportError(suggestionReasonKey(res.reason), null); return; }
          if (!already) {
            let saved;
            try {
              saved = await savePage(target.pageId, {
                html: res.html, pageName: page.name || target.pageName, source: 'review',
                expectedUpdatedAt: page.updated_at || null,
              });
            } catch (e) {
              reportError(e?.status === 409 ? 'share.comments.suggestion.conflict' : 'share.comments.suggestion.failed', e);
              return;
            }
            app?._syncPageStatsAfterSave?.({ id: target.pageId, updated_at: saved?.updated_at || null }, res.html);
            // Der Abschnitt ist gespeichert — die Oberfläche zieht nach, auch wenn
            // der Status-PATCH gleich scheitert (sonst zeigte sie den alten Text).
            await cfg.afterSuggestionApplied?.({ pageId: target.pageId, html: res.html, saved }, this);
          }
          try {
            await sendJson(`/share/api/comments/${root.id}/suggestion`, 'PATCH', { state: 'accepted', expected_text: replacement });
          } catch (e) {
            if (e?.status === 409) {
              // Leser hat den Vorschlag während des Übernehmens geändert: der
              // eingesetzte Text ist die frühere Fassung. Neu laden, der Autor
              // sieht die neue Fassung und entscheidet erneut.
              reportError('share.comments.suggestion.changed', e);
              this._railAfterLocalChange();
              this._railLoad();
              return;
            }
            // Text steht, Status nicht: ein erneutes «Übernehmen» erkennt den
            // übernommenen Text (alreadyApplied) und setzt nur den Status.
            reportError(already ? 'share.comments.suggestion.failed' : 'share.comments.suggestion.statusFailed', e);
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
