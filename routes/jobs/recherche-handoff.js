'use strict';
// Übergabe an den Recherche-Chat (Werkzeug `propose_recherche`, Definition:
// public/js/prompts/chat-recherche.js). Geteilt von Buch-, Plot- und Ideen-Chat: der
// Aufruf sammelt in ctx.recherche, sobald das Modell ihn gibt, und übersteht so auch
// einen Prosa-Abschluss ohne final_answer. Die Karte zeigt daraus den Knopf «Im
// Recherche-Chat fragen» (Fragment chat-research-hint.html).

const { err } = require('./proposal-chat-shared');

const RECHERCHE_TOOL = 'propose_recherche';
const RECHERCHE_FRAGE_MAX = 1000;

/** Die Frage geht als Text an den Recherche-Chat — gedeckelt, nicht umformuliert. Ein
 *  zweiter Aufruf ersetzt den ersten (eine Übergabe je Antwort). */
function proposeRecherche(input, ctx) {
  const frage = typeof input?.frage === 'string' ? input.frage.trim().slice(0, RECHERCHE_FRAGE_MAX) : '';
  if (!frage) return err('`frage` fehlt.', 'missing');
  ctx.recherche = { frage };
  return { ok: true };
}

/** Felder für context_info ({} ohne Übergabe). */
function rechercheContextInfo(ctx) {
  return ctx?.recherche ? { recherche_hinweis: true, recherche_frage: ctx.recherche.frage } : {};
}

module.exports = { RECHERCHE_TOOL, RECHERCHE_FRAGE_MAX, proposeRecherche, rechercheContextInfo };
