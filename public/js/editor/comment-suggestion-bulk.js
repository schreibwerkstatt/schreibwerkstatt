// Änderungsvorschläge eines Abschnitts übernehmen — der eine Ablauf für den
// einzelnen Entscheid (comment-rail-suggestion.js, beide Leisten) und für «Alle
// übernehmen» (Notebook-Leseansicht, Word-Rücklauf in cards/docx-review-slice.js):
// Abschnitt frisch laden, die Vorschläge nacheinander anwenden
// (comment-suggestion.js), EINMAL mit Versionsprüfung speichern, die Oberfläche
// nachziehen, danach die Entscheide festhalten — in dieser Reihenfolge, damit ein
// gescheiterter Save nie als «übernommen» dasteht. Ein Vorschlag, dessen Stelle
// nicht (mehr) eindeutig passt, bleibt offen und wird gemeldet.
// Revisions-Quelle 'review': die Revisionsliste zeigt, woher die Änderung kam.
//
// Sperre: ist der Abschnitt gerade offen, hält der Ablauf `saveApplying` am
// App-Root, bis die Ansicht den neuen Stand zeigt. Bearbeiten/Fokus sind so lange
// gesperrt (startEdit) — sonst öffnete ein Klick den Editor auf dem alten Text,
// und dessen Save nähme die Übernahme ohne Konflikt zurück.

import { sendJson, stripFocusArtefacts } from '../utils.js';
import { contentRepo } from '../repo/content.js';
import { savePage } from './shared/page-api.js';
import { applySuggestionToHtml, sortSuggestionsForApply } from './comment-suggestion.js';

// Im Text gespeichert, aber (noch) nicht als «übernommen» vermerkt: Kommentar-ID →
// { pageId, text, stamp, html, range }. html/range beschreiben die geänderte Stelle im
// letzten Stand, den dieser Nachweis abdeckt. Folgeänderungen werden nicht pauschal
// als «der alte Entscheid steht noch» gewertet, sondern auf Überlappung mit diesem
// Bereich geprüft (A→B→A mit Rücknahme geht so nicht verloren).
const unrecorded = new Map();
const MAX_UNRECORDED_PER_PAGE = 50;

const empty = () => ({ accepted: [], already: [], skipped: [], saved: null, html: null, statusFailed: [], changed: [] });

function diffStep(before, after) {
  let beforeStart = 0;
  while (beforeStart < before.length && beforeStart < after.length && before[beforeStart] === after[beforeStart]) beforeStart++;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > beforeStart && afterEnd > beforeStart && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  return { before, after, beforeStart, beforeEnd, afterStart: beforeStart, afterEnd };
}

function rangesOverlap(a, b) {
  if (a.start === a.end) return a.start > b.start && a.start < b.end;
  return a.start < b.end && b.start < a.end;
}

// Einen Eintrag durch eine weitere Änderung des Abschnitts ziehen. Überlappt die
// Änderung den Nachweisbereich (oder ist der Ausgangsstand nicht mehr derselbe),
// ist der Nachweis unbrauchbar: er wird nicht weitergereicht.
function trackEntry(entry, step) {
  if (!entry || !entry.range || entry.html !== step.before) return null;
  const changed = { start: step.beforeStart, end: step.beforeEnd };
  if (rangesOverlap(entry.range, changed)) return null;
  const delta = (step.afterEnd - step.afterStart) - (step.beforeEnd - step.beforeStart);
  const range = entry.range.start >= changed.end
    ? { start: entry.range.start + delta, end: entry.range.end + delta }
    : { ...entry.range };
  return { ...entry, html: step.after, range };
}

/**
 * @param {{ pageId: number, suggestions: Array<object>, afterSave?: Function }} p
 *   suggestions: Kommentar-Zeilen (`id, anchor_*, suggestion_text, suggestion_kind`)
 *   afterSave({ pageId, html, saved }): neuen Stand anzeigen — läuft unter der
 *     Sperre und vor dem Festhalten der Entscheide, damit die Oberfläche auch
 *     dann stimmt, wenn dieses scheitert.
 * @returns {Promise<{
 *   accepted: number[],      übernommen und festgehalten
 *   already: number[],       davon: Text stand schon da
 *   skipped: Array<{ id, reason }>,
 *   statusFailed: number[],  Text steht, Entscheid nicht festgehalten
 *   changed: number[],       davon: Leser hat den Vorschlag inzwischen geändert
 *   saved: object|null, html: string|null,
 *   conflict?: boolean, busy?: boolean, error?: Error }>}
 *   Bei `conflict`/`busy` ist nichts geschrieben.
 */
export async function acceptSuggestionsOnPage(p) {
  const app = window.__app;
  if (!app?.currentPage || String(app.currentPage.id) !== String(p.pageId)) return applyAll(p);
  // Der offene Abschnitt wird gerade bearbeitet oder von einem anderen Weg
  // gespeichert (Lektorat, Chat, zweiter Vorschlag).
  if (app.editMode || app.saveApplying != null) return { ...empty(), busy: true };
  app.saveApplying = 5;
  try {
    return await applyAll(p);
  } finally {
    app.saveApplying = null;
  }
}

async function applyAll({ pageId, suggestions, afterSave }) {
  // Kopie vor dem ersten await: der Text, den dieser Entscheid einsetzt. Der
  // Server prüft ihn beim Festhalten (expected_text).
  const list = sortSuggestionsForApply(suggestions).map(s => ({ ...s }));
  const page = await contentRepo.loadPage(pageId, { fresh: true });
  const prior = [...unrecorded.entries()]
    .filter(([, u]) => u.pageId === String(pageId))
    .map(([id, u]) => ({ id, u: { ...u, range: u.range ? { ...u.range } : null } }));
  let html = stripFocusArtefacts(page.html || '');
  const out = empty();
  const done = [];
  let tracked = prior;
  const shifts = []; // { bid, start, delta }: Verschiebung durch frühere Vorschläge im selben Block
  let changed = false;
  for (const s of list) {
    if (unrecorded.get(s.id)?.text === s.suggestion_text && unrecorded.get(s.id).stamp === (page.updated_at || null)) { out.already.push(s.id); done.push(s); continue; }
    const moved = (n) => (Number.isInteger(n)
      ? n + shifts.reduce((sum, x) => sum + (x.bid === s.anchor_bid && x.start <= s.anchor_start ? x.delta : 0), 0)
      : null);
    const res = applySuggestionToHtml(html, {
      bid: s.anchor_bid, quote: s.anchor_quote, start: moved(s.anchor_start), end: moved(s.anchor_end),
      replacement: s.suggestion_text, kind: s.suggestion_kind || 'replace',
    });
    if (res.reason === 'alreadyApplied') { out.already.push(s.id); done.push(s); continue; }
    if (res.reason) { out.skipped.push({ id: s.id, reason: res.reason }); continue; }
    const step = diffStep(html, res.html);
    html = res.html;
    changed = true;
    done.push(s);
    const nextTracked = [];
    for (const item of tracked) {
      const u = trackEntry(item.u, step);
      if (u) nextTracked.push({ id: item.id, u });
    }
    const base = { pageId: String(pageId), text: s.suggestion_text, html: step.after, range: { start: step.afterStart, end: step.afterEnd } };
    for (let i = nextTracked.length - 1; i >= 0; i--) if (nextTracked[i].id === s.id) nextTracked.splice(i, 1);
    nextTracked.push({ id: s.id, u: base });
    tracked = nextTracked.slice(-MAX_UNRECORDED_PER_PAGE);
    if (res.delta && Number.isInteger(s.anchor_start)) shifts.push({ bid: s.anchor_bid, start: s.anchor_start, delta: res.delta });
  }
  if (changed) {
    try {
      out.saved = await savePage(pageId, {
        html, source: 'review', expectedUpdatedAt: page.updated_at || null,
      });
    } catch (e) {
      if (e?.status === 409) return { ...empty(), skipped: out.skipped, conflict: true, error: e };
      throw e;
    }
    const stamp = out.saved?.updated_at || null;
    // Stand des Servers: eingefügte Absätze haben dort ihre data-bid schon.
    out.html = typeof out.saved?.html === 'string' ? out.saved.html : html;
    const normalization = diffStep(html, out.html);
    const survivors = [];
    for (const item of tracked) {
      const next = trackEntry(item.u, normalization);
      if (next) survivors.push({ id: item.id, u: { ...next, stamp } });
    }
    for (const [id, u] of unrecorded) if (u.pageId === String(pageId)) unrecorded.delete(id);
    for (const { id, u } of survivors) unrecorded.set(id, u);
    window.__app?._syncPageStatsAfterSave?.({ id: pageId, updated_at: out.saved?.updated_at || null }, out.html);
    await afterSave?.({ pageId, html: out.html, saved: out.saved });
  }
  // Scheitert ein Entscheid, bleibt der Vorschlag offen; ein erneutes
  // «Übernehmen» setzt nur den Status, solange der unrecorded-Nachweis steht.
  // Ohne diesen Nachweis entscheidet allein der aktuelle Text (`alreadyApplied`).
  for (const s of done) {
    try {
      await sendJson(`/share/api/comments/${s.id}/suggestion`, 'PATCH', { state: 'accepted', expected_text: s.suggestion_text });
      out.accepted.push(s.id);
      unrecorded.delete(s.id);
    } catch (e) {
      out.statusFailed.push(s.id);
      if (e?.status === 409) out.changed.push(s.id);
      out.error = e;
    }
  }
  return out;
}
