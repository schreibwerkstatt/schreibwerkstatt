// Zustand des Auflösungs-Modals einer Block-Kollision — geteilt von
// Notebook-Editor (mit Focus, edit/conflict.js + conflict-resolve.js) und
// Bucheditor (cards/book-editor/conflict.js). Beide zeigen dieselbe Vorlage
// partials/conflict-blocks.html über die Host-Schnittstelle `conflictUi*`;
// was je Host verschieden ist (Öffnen, Übernehmen, Abbrechen), bleibt dort.
//
// Der State `cr` ist das `conflictResolution`-Objekt des Hosts:
// `{ conflicts, decisions, author, remoteUpdatedAt, … }`. Eine Entscheidung je
// Block (`bid`) ist 'local' | 'remote' | 'both'; ohne Eintrag gilt 'local'
// (gleiche Regel wie block-merge.js#buildResolvedHtml).

import { conflictDiffView } from './conflict-diff.js';
import { conflictText } from './conflict-text.js';

/**
 * Konflikte fürs Modal und ihre Startentscheidungen.
 *
 * @param {Array<object>} rawConflicts  Konflikte aus dem Block-Merge-Plan
 * @param {object|null} prevDecisions  Entscheidungen eines offenen Modals
 *   derselben Seite (Folge-Konflikt) — sie bleiben stehen, sonst 'local'.
 * @returns {{ conflicts: Array<object>, decisions: Record<string, string> }}
 */
export function conflictResolutionState(rawConflicts, prevDecisions = null) {
  // `view` je Konflikt: Klartext + Wort-Diff für die Vorschau; übernommen wird
  // das rohe Block-HTML.
  const conflicts = rawConflicts.map((c) => ({ ...c, view: conflictDiffView(c) }));
  const decisions = {};
  for (const c of conflicts) decisions[c.bid] = prevDecisions?.[c.bid] || 'local';
  return { conflicts, decisions };
}

// Text des Modals, der den Urheber der anderen Version nennt (Name bzw.
// eigenes Gerät) — `variant` aus CONFLICT_KEYS (`resolve*`).
export function conflictResolutionText(app, cr, variant) {
  if (!app || !cr) return '';
  const time = cr.remoteUpdatedAt ? app.formatDate(cr.remoteUpdatedAt) : '';
  return conflictText(app.t.bind(app), cr.author, variant, { time });
}

export function conflictChoice(cr, bid) {
  return cr?.decisions[bid] || 'local';
}

export function pickConflict(cr, bid, side) {
  if (cr) cr.decisions[bid] = side;
}

export function pickAllConflicts(cr, side) {
  if (!cr) return;
  for (const c of cr.conflicts) cr.decisions[c.bid] = side;
}
