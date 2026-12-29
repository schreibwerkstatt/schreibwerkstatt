// Gedächtnis-Block der Vorschlags-Chats (Plot-Chat, Ideen-Chat): frühere
// Vorschläge der Session mit ihrem Status. Die Liste baut der Server
// (routes/jobs/proposal-chat-shared.js#sessionProposalMemory); hier steht nur
// die Textform, einmal für beide Chats.

const STATE = {
  applied: 'übernommen',
  removed: 'übernommen, danach rückgängig gemacht bzw. gelöscht — steht NICHT mehr im Bestand',
  discarded: 'vom User verworfen',
  open: 'nur vorgeschlagen, vom User noch NICHT übernommen — steht nicht im Bestand',
  obsolete: 'entfällt — hängt an einem verworfenen Vorschlag; nicht erneut vorschlagen, ausser der User bittet darum',
};

/**
 * @param {Array<{type,label,state}>} list
 * @param {string} intro  Kopfzeile (was «übernommen» für diesen Chat heisst)
 * @param {(label: string) => string} [fmt]  Darstellung des Labels
 */
export function buildProposalMemoryBlock(list, intro, fmt = (l) => l) {
  if (!Array.isArray(list) || !list.length) return '';
  const lines = list.map(p => `- ${p.type}: ${fmt(p.label)} — ${STATE[p.state] || STATE.open}`);
  return `${intro}\n${lines.join('\n')}`;
}

/**
 * Verworfene Neu-Vorschläge aus früheren Gesprächen zum selben Buch
 * (proposal-chat-shared.js#earlierDiscardedProposals); beide Chats gleich.
 * @param {Array<{type,label}>} list
 */
export function buildEarlierDiscardedBlock(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return ['IN FRÜHEREN GESPRÄCHEN VERWORFEN (der User wollte das nicht; schlage es auch umformuliert nicht erneut vor, ausser er bittet darum):',
    ...list.map(p => `- ${p.type}: «${p.label}»`)].join('\n');
}
