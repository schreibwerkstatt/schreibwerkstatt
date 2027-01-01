'use strict';
// Nachfrage, wenn die Antwort einen Vorschlag ankündigt, der nie abgegeben wurde
// (./announced-proposals.js): EIN weiterer Call verlangt ihn nach. Ohne diese Schicht
// sucht der Autor unter der Antwort vergeblich nach einer Pendenz, die nur im Text steht.
// Für alle vier agentischen Chats; was gesammelt ist, sagt `config.collectedProposals`.

const { announcedProposal } = require('./announced-proposals');
const { extractLeakedCalls } = require('./leaked-calls');
const { _roundAssistantTurn } = require('./helpers');

// Nur nach einem regulären Abschluss: nach einem Deckel (Kosten, Kontext, Runden) folgt
// kein weiterer bezahlter Call, dort bleibt der Hinweis unter der Antwort.
const ASKABLE_STOPS = new Set(['prose', 'final_answer']);
const IDEE_TOOL_RE = /^propose_idee/;
const HANDOVER_TOOL = 'propose_recherche'; // Übergabe an den Recherche-Chat, kein Vorschlag
const NOTHING_MEANT_RE = /^\W*KEINE\W*$/i;

/** Ist die angekündigte Art abgegeben? Verknüpfungen gehören zu den Ideen. */
function isCollected(kind, proposals) {
  const list = Array.isArray(proposals) ? proposals : [];
  return kind === 'idee' ? list.some(p => /^(?:idee|link)_/.test(p?.type || '')) : list.length > 0;
}

/**
 * @param {object} deps
 *   collected() → Array     bisher gesammelte Vorschläge
 *   collectTools Set, tools Array, runTools(uses, iter), call(messages) → Ergebnis
 *   lastTurn() → { messages, result } | null   Request und Antwort des letzten Calls
 *   withinBudget(messages) → bool, instructionFor({ tools, idee }) → Text
 *   collectFromFinal?({ finalUse })            Vorschläge, die nur in final_answer reisen
 *   onStart()                                  Statuszeile
 * @returns {(antwort: string, stopReason: string) => Promise<'idee'|'any'|null>}
 *   Art des angekündigten, am Ende immer noch fehlenden Vorschlags
 */
function makeProposalFollowup({
  collected, collectTools, tools, runTools, call, lastTurn, withinBudget, instructionFor,
  collectFromFinal = null, onStart = () => {}, rounds, logger,
}) {
  return async function followup(antwort, stopReason) {
    const kind = announcedProposal(antwort);
    if (!kind || isCollected(kind, collected())) return null;
    const proposeTools = [...collectTools].filter(n => n !== HANDOVER_TOOL && tools.some(t => t?.name === n));
    const ideeTools = proposeTools.filter(n => IDEE_TOOL_RE.test(n));
    const names = kind === 'idee' ? ideeTools : proposeTools;
    // Kein passendes Werkzeug, aber ein Feld in final_answer (Recherche-Chat über SearXNG).
    const viaFinal = !names.length && !!collectFromFinal;
    const turn = lastTurn();
    if (!ASKABLE_STOPS.has(stopReason) || !turn || (!names.length && !viaFinal)) {
      logger.warn(`Antwort kündigt einen Vorschlag an (${kind}), abgegeben wurde keiner – keine Nachfrage möglich (stop=${stopReason || '-'}).`);
      return kind;
    }

    const { result: last } = turn;
    const content = Array.isArray(last.rawContentBlocks) && last.rawContentBlocks.length
      ? _roundAssistantTurn(last.rawContentBlocks, logger) : antwort;
    const messages = [...turn.messages, { role: 'assistant', content }, { role: 'user', content: [
      ...(last.toolUses || []).map(tu => ({ type: 'tool_result', tool_use_id: tu.id, content: '{"ok":true}' })),
      { type: 'text', text: instructionFor({ idee: kind === 'idee', tools: viaFinal ? [] : names }) },
    ] }];
    if (!withinBudget(messages)) {
      logger.warn(`Antwort kündigt einen Vorschlag an (${kind}), abgegeben wurde keiner – Budget erreicht, keine Nachfrage.`);
      return kind;
    }

    logger.warn(`Antwort kündigt einen Vorschlag an (${kind}), abgegeben wurde keiner – frage einmal nach.`);
    onStart();
    try {
      const result = await call(messages);
      const usable = !result.truncated && result.stopReason !== 'refusal';
      const leaked = usable ? extractLeakedCalls(result.text, tools).calls : [];
      const uses = usable ? [...(result.toolUses || []), ...leaked] : [];
      const proposals = uses.filter(tu => collectTools.has(tu.name));
      if (proposals.length) await runTools(proposals, rounds());
      const finalUse = uses.find(tu => tu.name === 'final_answer' && !tu.parseError);
      if (finalUse && collectFromFinal) collectFromFinal({ finalUse });
      if (isCollected(kind, collected())) {
        logger.info(`Nachfrage erfolgreich: ${collected().length} Vorschlag/Vorschläge.`);
        return null;
      }
      if (!uses.length && NOTHING_MEANT_RE.test(result.text || '')) {
        logger.info('Nachfrage: das Modell meinte keinen neuen Vorschlag.');
        return null;
      }
      logger.warn('Nachfrage ohne Vorschlag – Hinweis unter der Antwort.');
    } catch (e) {
      // Die Antwort steht schon; ein Fehler der Nachfrage darf sie nicht kosten.
      if (e.name === 'AbortError') throw e;
      logger.warn(`Nachfrage fehlgeschlagen: ${e.message} – Hinweis unter der Antwort.`);
    }
    return kind;
  };
}

module.exports = { makeProposalFollowup, isCollected };
