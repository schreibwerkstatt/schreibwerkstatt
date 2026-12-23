'use strict';

// Rückweg zum Buch in Ablehnungen und Grenz-Antworten («Frag mich lieber nach
// {hook}»): die meistgenannten benannten Figuren. Kein Ortsname («erzähle dir
// gern von Speisesaal» passt grammatisch selten), keine Rollenfigur mit
// Klammerzusatz («Herr Koch (Primarlehrer)»). Geteilt von ./refusals.js und
// ./boundaries.js.

const HOOK_MAX = 8;

// Benannte Figuren (core-facts/naming.js), mit der Namensform für Fragen.
function namedFigures(ctx) {
  const { figRows = [], eligibleFigIds } = ctx;
  return figRows
    .filter(f => f.name && (!eligibleFigIds || eligibleFigIds.has(f.fig_id)) && ctx.figNameInfo?.get(f.fig_id)?.proper !== false)
    .map(f => ({ ...f, name: ctx.figNameInfo?.get(f.fig_id)?.name || f.name }));
}

function storyHooks(ctx, figs = namedFigures(ctx)) {
  const mentions = ctx.figMentions || new Map();
  return [...figs].filter(f => !/[()]/.test(f.name))
    .sort((a, b) => (mentions.get(b.fig_id) || 0) - (mentions.get(a.fig_id) || 0))
    .slice(0, HOOK_MAX).map(f => f.name);
}

module.exports = { namedFigures, storyHooks };
