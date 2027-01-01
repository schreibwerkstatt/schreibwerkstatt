'use strict';
const { escapeRegex } = require('./regex-escape.js');
// Maschinelle Verlaufs-Anhänge des Chats: Format und Echo-Entfernung.
//
// Der Server hängt an früheren Antworten Notizen an: die validierten Belege
// (Buch-Chat) bzw. ohne Belege die gelesenen Abschnitte (agentische Chats), die Vorschlags-/Ideen-Listen mit Status (Abschnitts-Chat). Ohne
// sie kennt das Modell bei einer Folgefrage nur die eigene Prosa — nicht die
// Stellen, auf die sich die Antwort stützte, und nicht den Status der Vorschläge.
//
// Die Notiz ist eine Notiz des Systems, KEIN Antworttext. Sie hängt am
// Assistant-Turn, das Modell liest sie als eigenen Text — und hat sie in der
// nächsten Antwort mitgeschrieben (Buch-Chat: eigener Beleg-Absatz am Fuss der
// Antwort, obwohl das System die Belege ohnehin als Liste unter der Antwort zeigt).
// Daraus folgen zwei Regeln:
//   1. Die Notiz ist als Verlaufs-Notiz markiert («nicht in der Antwort
//      wiedergeben»), damit das Modell sie nicht als Antwortformat übernimmt.
//   2. Ein Echo wird an jedem Weg entfernt, der den Antworttext benutzt: beim
//      Speichern (Job), beim Lesen (Chat-API) und im Modellverlauf.
//
// Format und Echo-Entfernung stehen zusammen hier, damit sie nicht auseinanderlaufen:
// der Strip erkennt die Notizen an ihren Markern (NOTE_MARKERS), und dieselben
// Konstanten bauen die Formate. Die Inhalte selbst (Belege, Vorschläge, Ideen)
// bleiben, wo sie hingehören: die Belege im Buch-Chat (context_info.citations), die
// Vorschläge in der Spalte `vorschlaege`, die Ideen in context_info.proposals.
//
// Die Belege des Buch-Chats stehen ausserhalb der Antwort (context_info.citations →
// Liste unter der Antwort), die Vorschläge des Abschnitts-Chats ebenfalls (Spalte
// `vorschlaege` → Liste unter der Antwort).

// Marker der maschinellen Verlaufs-Anhänge. Sie stehen am Anfang der Notiz und
// erkennen sie — auch in älteren Antworten, die noch die frühere Form tragen.
const NOTE_MARKERS = {
  citation:   '[Belege',                    // Buch-Chat: geprüfte Belege
  vorschlaege: '[Deine Änderungsvorschläge', // Abschnitts-Chat: Vorschläge mit Status
  ideen:      '[Deine Ideen-Vorschläge',      // Abschnitts-Chat: Ideen mit Status
  sources:    '[Quellen',                    // Recherche-Chat: geprüfte Quellen (URL)
  consulted:  '[Gelesene Abschnitte',        // agentische Chats: Antwort ohne Belege
  missing:    '[Nicht abgegeben',             // agentische Chats: Vorschlag nur angekündigt
  befunde:    '[Gemeldete Widersprüche',     // Abschnitts-Chat: Logik-Prüfung
};
const MARKER_LIST = Object.values(NOTE_MARKERS);

// Echo des Hinweises in einer Antwort: ein oder mehrere Blöcke am Ende, je in
// der Form, die die Formatierer unten erzeugen — einzeilig beim Buch-Chat
// («[Belege … ]» auf einer Zeile), mehrzeilig beim Abschnitts-Chat (Kopfzeile
// mit «:», nummerierte Zeilen, «]» allein auf der letzten Zeile). Der Block
// muss am Zeilenanfang stehen — ein «[Belege]» mitten im Fliesstext ist normales
// Zitat und bleibt stehen. Kein «[\s\S]*» über Zeilen: das reichte vom ersten
// «[Belege …» bis zur letzten «]» der Antwort und löschte den Text dazwischen.
const _ESC = escapeRegex;
const _NOTE_HEAD = `\\[(?:${MARKER_LIST.map(m => _ESC(m.slice(1))).join('|')}) `;
const _NOTE_BLOCK = `[ \\t]*${_NOTE_HEAD}(?:[^\\n]*\\]|[^\\n]*:(?:\\n[ \\t]*\\d+\\.[^\\n]*)*\\n[ \\t]*\\])[ \\t]*`;
const NOTE_ECHO_RE = new RegExp(`(?:^|\\n)${_NOTE_BLOCK}(?:\\s*\\n${_NOTE_BLOCK})*\\s*$`);

// Höchstzahl und Höchstlänge der Belege im Verlauf: der Verlauf soll nicht wachsen.
const HISTORY_CITATIONS_MAX = 6;
const HISTORY_CITATION_QUOTE_MAX = 160;
// Höchstlänge der Zitate im Vorschlags-/Ideen-Anhang.
const NOTE_CLIP = 160;

const { clipText } = require('./esm-bridge').textClip();
const _clip = (s, n = NOTE_CLIP) => clipText(s, n);

/**
 * Verlaufs-Hinweis zu den gültigen Belegen einer früheren Antwort (Buch-Chat).
 * @param {Array<{n?:number, page_id?:number|null, page_name?:string|null, quote?:string, valid?:boolean}>} citations
 * @returns {string} leer, wenn keine gültigen Belege vorhanden sind
 */
function formatCitationNote(citations) {
  const cites = (Array.isArray(citations) ? citations : []).filter(c => c && c.valid && c.quote);
  if (!cites.length) return '';
  const lines = cites.slice(0, HISTORY_CITATIONS_MAX).map((c) => {
    const q = String(c.quote);
    const quote = q.length > HISTORY_CITATION_QUOTE_MAX ? q.slice(0, HISTORY_CITATION_QUOTE_MAX) + '…' : q;
    const where = c.page_id ? `Abschnitt «${c.page_name || '?'}» (page_id ${c.page_id})` : 'Abschnitt unbekannt';
    return `(${c.n}) ${where}: «${quote}»`;
  });
  return `${NOTE_MARKERS.citation} der vorigen Antwort (Verlauf — nicht in der Antwort wiedergeben): ${lines.join(' ')}]`;
}

/**
 * Frühere Vorschläge einer Antwort mit ihrem Status (Abschnitts-Chat). Ohne diesen
 * Anhang sieht das Modell nur seinen Antworttext: es schlägt übernommene Stellen
 * erneut vor (die es so nicht mehr gibt) und weiss nicht, was der Autor verworfen hat.
 * @param {Array<{original?:string, ersatz?:string, applied?:boolean, status?:string, match?:string}>} vorschlaege
 * @returns {string} leer, wenn keine Vorschläge vorhanden sind
 */
function formatProposalNote(vorschlaege, { workedIn = null } = {}) {
  if (!Array.isArray(vorschlaege) || vorschlaege.length === 0) return '';
  const lines = vorschlaege.map((v, i) => {
    const status = v?.applied ? 'übernommen'
      : v?.status === 'discarded' ? 'verworfen'
      : workedIn?.(v) ? 'vom Autor in eigenen Worten eingearbeitet'
      : v?.match === 'not_found' ? 'offen, Stelle nicht im Text gefunden'
      : 'offen';
    return `${i + 1}. [${status}] «${_clip(v?.original)}» → «${_clip(v?.ersatz)}»`;
  });
  return [`${NOTE_MARKERS.vorschlaege} in dieser Antwort, Status beim Autor (Verlauf — nicht in der Antwort wiedergeben):`, ...lines, ']'].join('\n');
}

/**
 * Frühere Ideen-Vorschläge einer Antwort mit ihrem Status (Abschnitts-Chat) — sonst
 * schlägt das Modell verworfene erneut vor. Neue Ideen (idee_create) und
 * Änderungen an bestehenden (idee_update: Stufe/Text). Erfasste stehen zusätzlich als OFFENE
 * IDEEN im Prompt, solange sie offen sind.
 * @param {Array<{type?:string, fields?:{content?:string}, applied_at?:string, status?:string}>} proposals
 * @returns {string} leer, wenn keine Ideen vorhanden sind
 */
function formatIdeenNote(proposals) {
  const list = Array.isArray(proposals) ? proposals.filter(p => (p?.type === 'idee_create' || p?.type === 'idee_update')
    // Widerspruch ohne Behebung (page-logik-befunde.js): erst erfasst eine Idee.
    && (!p.aus_befund || p.applied_at)) : [];
  if (list.length === 0) return '';
  const lines = list.map((p, i) => {
    if (p.type === 'idee_update') {
      const status = p.applied_at ? 'übernommen' : p.status === 'discarded' ? 'verworfen' : 'nur vorgeschlagen, nicht übernommen';
      const f = p.fields || {};
      const change = [
        f.status ? `Stufe → ${f.status}` : '',
        f.content ? `Text → ${_clip(f.content)}` : '',
      ].filter(Boolean).join(', ');
      return `${i + 1}. [${status}] Änderung an Idee #${p.idee_id}: ${change}`;
    }
    const status = p.applied_at ? 'als Idee erfasst' : p.status === 'discarded' ? 'verworfen' : 'nur vorgeschlagen, NICHT als Idee erfasst';
    return `${i + 1}. [${status}] ${_clip(p.fields?.content)}`;
  });
  return [`${NOTE_MARKERS.ideen} in dieser Antwort, Status beim Autor (Verlauf — nicht in der Antwort wiedergeben):`, ...lines, ']'].join('\n');
}

/**
 * Widersprüche einer früheren Logik-Prüfung (Abschnitts-Chat, context_info.logik_befunde).
 * Sie stehen als Liste unter der Antwort, nicht in ihr — ohne die Notiz geht «was meinst
 * du mit Widerspruch 2?» ins Leere, und die nächste Prüfung meldet alles erneut.
 * @param {Array<{n?:number, erklaerung?:string, zitat?:string, page_id?:number, page_name?:string|null, zitat_dort?:string}>} befunde
 * @returns {string} leer, wenn keine Befunde vorhanden sind
 */
function formatBefundeNote(befunde) {
  const list = (Array.isArray(befunde) ? befunde : []).filter(b => b && b.erklaerung);
  if (!list.length) return '';
  const lines = list.map((b, i) => `${b.n ?? i + 1}. ${_clip(b.erklaerung, 300).replace(/\s+/g, ' ')} — hier «${_clip(b.zitat).replace(/\s+/g, ' ')}», in «${_clip(b.page_name || '?', 80)}» (page_id ${b.page_id}) «${_clip(b.zitat_dort).replace(/\s+/g, ' ')}»`);
  return [`${NOTE_MARKERS.befunde} in dieser Antwort, Stand damals (Verlauf — nicht in der Antwort wiedergeben):`, ...lines, ']'].join('\n');
}

/**
 * Vorschlag nur angekündigt, nie abgegeben (context_info.missing_proposal) — sonst hält
 * das Modell seine eigene Ankündigung im Verlauf für wahr.
 */
function formatMissingNote(kind) {
  if (!kind) return '';
  return `${NOTE_MARKERS.missing} (Verlauf — nicht in der Antwort wiedergeben): ${kind === 'idee' ? 'die angekündigte Idee' : 'der angekündigte Vorschlag'} dieser Antwort existiert nicht.]`;
}

// Höchstzahl der gelesenen Abschnitte im Verlauf (Antwort ohne Belege).
const HISTORY_CONSULTED_MAX = 8;

/**
 * Abschnitte, die die Werkzeuge einer früheren Antwort gelesen oder gefunden haben
 * (context_info.tool_calls[].view: Treffer + Betreff, nur `k: 'page'`, nur
 * erfolgreiche Aufrufe) — für Antworten OHNE Belege (Prosa-Abschluss). Ohne die
 * Notiz kennt eine Folgefrage («leg dazu Ideen an») nur die Abschnittsnamen aus der
 * Prosa und sucht die page_ids neu. Die Treffer-Liste der Ansicht ist schon auf die
 * ersten Treffer je Suche gedeckelt (agentic-chat/tool-view.js).
 * @param {Array<{ok?:boolean, view?:{subject?:Array, hits?:Array}}>} toolCalls
 * @returns {string} leer, wenn kein Abschnitt vorkommt
 */
function formatConsultedNote(toolCalls) {
  const seen = new Map();
  for (const c of Array.isArray(toolCalls) ? toolCalls : []) {
    if (!c || c.ok === false || !c.view) continue;
    for (const r of [...(c.view.subject || []), ...(c.view.hits || [])]) {
      if (r?.t !== 'ref' || r.k !== 'page' || r.id == null) continue;
      const id = String(r.id);
      if (!seen.has(id)) seen.set(id, _clip(r.v || '?', 80));
    }
  }
  if (!seen.size) return '';
  const list = [...seen].slice(0, HISTORY_CONSULTED_MAX).map(([id, name]) => `«${name}» (page_id ${id})`);
  return `${NOTE_MARKERS.consulted} der vorigen Antwort (Verlauf — nicht in der Antwort wiedergeben): ${list.join(', ')}]`;
}

// Höchstzahl der Quellen im Verlauf (Recherche-Chat).
const HISTORY_SOURCES_MAX = 8;

/**
 * Geprüfte Quellen einer früheren Recherche-Antwort (context_info.answer_sources).
 * Ohne sie kennt das Modell bei «lies die zweite Quelle genauer» nur seine Prosa
 * — die Belegnummern darin zeigen im neuen Lauf auf andere Treffer.
 * @param {Array<{url?:string, title?:string}>} sources
 * @returns {string} leer, wenn keine Quellen vorhanden sind
 */
function formatSourceNote(sources) {
  const list = (Array.isArray(sources) ? sources : []).filter(s => s && typeof s.url === 'string' && s.url);
  if (!list.length) return '';
  const lines = list.slice(0, HISTORY_SOURCES_MAX).map((s, i) => {
    const title = _clip(s.title || '', 100);
    return `(${i + 1}) ${title ? `${title} — ` : ''}${_clip(s.url, 300)}`;
  });
  return `${NOTE_MARKERS.sources} der vorigen Antwort (Verlauf — nicht in der Antwort wiedergeben; diese URLs sind lesbar): ${lines.join(' ')}]`;
}

/**
 * Echo eines Verlaufs-Anhangs aus einem Antworttext entfernen (steht am Ende der
 * Antwort). Ein reiner Text ohne Echo bleibt unverändert.
 * @param {string} text
 * @returns {string} der bereinigte Text
 */
function stripHistoryNote(text) {
  if (typeof text !== 'string') return text;
  if (!MARKER_LIST.some(m => text.includes(m))) return text;
  return text.replace(NOTE_ECHO_RE, '').trimEnd();
}

module.exports = {
  formatCitationNote, formatProposalNote, formatIdeenNote, formatSourceNote, formatConsultedNote, formatBefundeNote, formatMissingNote, stripHistoryNote,
  NOTE_MARKERS, HISTORY_CITATIONS_MAX, HISTORY_CITATION_QUOTE_MAX, HISTORY_SOURCES_MAX, HISTORY_CONSULTED_MAX,
};
