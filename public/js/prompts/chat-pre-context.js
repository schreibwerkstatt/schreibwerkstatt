// Erst-Kontext-Bausteine der Chats: die semantisch nächsten Stellen zur aktuellen
// Frage (routes/jobs/chat/book-chat-retrieval.js#preContextPassages) als Prompt-Text.
// Geteilt von Buch-Chat (agentisch, buildBookChatPreContext), Plot-Chat und
// Ideen-Chat (Textpassagen-Block) und Abschnitts-Chat — gleiches Passagen-Tag, gleicher Status-
// Hinweis. Steht nie im gecachten System-Block: er trägt pro Frage andere Bytes.
// Werkzeugnamen nur über toolMentions (`toolNames` = angebotene Werkzeuge).

import { toolMentions } from './chat-tools/mentions.js';
import { formatAbschnitt, formatTreffer } from './book-text-format.js';

// Arten der Such-Treffer, die kein Abschnitt sind, im Tag-Attribut `art`.
const TREFFER_ART = { scene: 'szene', figure: 'figur', location: 'ort', fact: 'welt-fakt' };

/**
 * Eine Passage als Tag (Format: ./book-text-format.js): ein Abschnitts-Treffer als
 * `<abschnitt titel …>`, alles andere als `<treffer art titel …>`. Attribute:
 * Sprungziel (`entity_id`, bei Abschnitten = page_id), Kapitelpfad und eine
 * STABILE Relevanzangabe — Rang (1 = bester) und roher Cosinus. Der
 * stufenabhängige Pipeline-Score (RRF ~0.03, Rerank, Cosinus) geht bewusst nicht
 * ans Modell: als RRF-Wert sähe jeder Treffer irrelevant aus.
 * `inhalt` (nur Abschnitte): Inhaltsangabe des ganzen Abschnitts als Attribut, damit
 * sie nicht als zitierbarer Buchtext im Tag steht.
 * `ids: false` (Abschnitts-Chat, ohne Werkzeuge): nur Titel und Kapitel.
 * @param {{kind:string,entity_id:number,title?:string,chapter_path?:string,rank?:number,similarity?:number,inhalt?:string,text?:string}} p
 */
export function formatPassage(p, { ids = true } = {}) {
  const attrs = {
    ...(ids ? { entity_id: p.entity_id } : {}),
    kapitel: p.chapter_path || null,
    ...(ids && Number.isInteger(p.rank) ? { rang: p.rank } : {}),
    ...(ids && Number.isFinite(p.similarity) ? { aehnlichkeit: p.similarity } : {}),
  };
  const text = String(p.text || '').trim();
  if (p.kind === 'page') return formatAbschnitt({ title: p.title || '', text }, { ...attrs, inhalt: p.inhalt || null });
  return formatTreffer({ art: TREFFER_ART[p.kind] || p.kind, titel: p.title || '', ...attrs }, text);
}

/** Lesehilfe zur Relevanzangabe der Kopfzeilen (einmal pro Block). */
export const PASSAGE_RELEVANCE_NOTE =
  'rang = Reihenfolge der Suche (1 = bester Treffer); aehnlichkeit = Kosinus 0–1, nur relativ zwischen den Treffern zu lesen.';

/** Lesehilfe zum Attribut `inhalt`; leer, wenn keine Passage eines trägt. */
export function passageInhaltNote(passages) {
  return passages.some(p => p.kind === 'page' && p.inhalt)
    ? ['(`inhalt` = Inhaltsangabe des ganzen Abschnitts, aus dem der Ausschnitt stammt — sie sagt meist, wann und wo er spielt; such das nicht noch einmal. Kein Buchtext: nie daraus zitieren.)']
    : [];
}

/**
 * Die seit dem Indexlauf geänderten Abschnitte mit Name + page_id
 * (`status.stalePageRefs`, book-chat-retrieval.js#preContextPassages) und dem
 * Auftrag, sie gezielt zu lesen, bevor die Antwort auf «steht nicht im Buch»
 * hinausläuft. Ohne Lese-Werkzeuge '' — der klassische Pfad kann nicht nachlesen.
 * Genannt wird nur, was angeboten ist (search_passages mit page_id, get_pages).
 */
function staleRefsLine(st, tools, toolNames) {
  const refs = Array.isArray(st.stalePageRefs) ? st.stalePageRefs : [];
  if (!tools || !refs.length) return '';
  const ways = toolMentions(toolNames).list(['search_passages', 'get_pages'], ' oder ');
  if (!ways) return '';
  const rest = (st.stalePages || refs.length) - refs.length;
  const names = refs.map(r => `«${r.name}» (page_id ${r.id})`).join(', ');
  return `\n(Geändert seit dem Indexlauf: ${names}${rest > 0 ? ` und ${rest} weitere` : ''}. `
    + `Betrifft die Frage etwas, das dort stehen könnte (Namen, Fakten, «kommt X vor?»), lies diese Abschnitte gezielt mit ${ways} (page_id) — gleich in der ersten Runde, zusammen mit deinen übrigen Aufrufen —, bevor du sagst, dass etwas fehlt oder unbekannt ist.)`;
}

/**
 * Hinweis zum Stand der Bedeutungssuche, damit das Modell «keine/zu wenige
 * Treffer» richtig liest. `status` (book-chat-retrieval.js#preContextStatus):
 *   disabled        — kein Embedding-Endpunkt
 *   error           — Suche ausgefallen (Backend-Fehler)
 *   indexIncomplete — Index deckt nur einen Teil des Buchs ab; `stalePages` > 0 =
 *                     so viele Abschnitte seit dem letzten Indexlauf neu/geändert,
 *                     `staleOther` > 0 = so viele Analyse-Einträge (Szenen, Figuren,
 *                     Orte, Fakten) bzw. Recherche-Einträge
 * `tools`: der Chat hat Lese-Werkzeuge (Hinweis nennt den Ausweg) — der klassische
 * Pfad hat keine; `toolNames` = die angebotenen. '' = nichts zu sagen (vollständiger Index).
 */
export function passageStatusNote(status, { tools = true, toolNames } = {}) {
  const st = status || {};
  const ways = tools ? toolMentions(toolNames).list(['search_passages', 'get_chapter_text'], ' oder ') : '';
  const fallback = ways
    ? ` Prüfe mit ${ways}.`
    : ' Urteile nur über das, was dir vorliegt, und sage dazu, dass der Text nicht vollständig durchsucht wurde.';
  if (st.disabled) return `(Keine Bedeutungssuche konfiguriert — es gibt keine vorab geholten Stellen.${tools ? ' Arbeite über die Lese-Werkzeuge.' : ''})`;
  if (st.error) return `(Die Bedeutungssuche ist für diese Frage ausgefallen — über den Buchtext sagt das NICHTS aus.${fallback})`;
  if (st.indexIncomplete) {
    const changed = [
      st.stalePages > 0 ? `${st.stalePages} Abschnitt(e)` : '',
      st.staleOther > 0 ? `${st.staleOther} ${st.stalePages > 0 ? 'weitere ' : ''}Einträge (Szenen, Figuren, Orte, Fakten oder Recherche)` : '',
    ].filter(Boolean).join(' und ');
    const why = changed
      ? `${changed} sind seit dem letzten Indexlauf neu oder geändert und fehlen hier ganz oder in neuer Fassung`
      : 'der Bedeutungs-Index dieses Buchs ist unvollständig (Indexlauf fehlt oder brach ab)';
    return `(ACHTUNG: ${why}. Was hier fehlt, kann trotzdem im Buch stehen — schliesse NIE aus fehlenden Treffern, dass etwas nicht vorkommt.${fallback})${staleRefsLine(st, tools, toolNames)}`;
  }
  return '';
}

/**
 * Erst-Kontext-Block des agentischen Buch-Chats: die semantisch nächsten Passagen
 * zur aktuellen Frage, vorab geholt über dieselbe Pipeline wie `search_similar`.
 * Steht als eigener Textblock vor der Frage in deren User-Nachricht (nicht im
 * System-Prompt — dort bräche er den Cache-Präfix).
 * `passages` = [{ kind, entity_id, title, chapter_path?, rank, similarity?, inhalt?, text }]
 * oder leer/null; `status` siehe passageStatusNote.
 *
 * Ohne Treffer bleibt der Block mit Begründung stehen — unvollständiger Index,
 * ausgefallene Suche und «wirklich nichts gefunden» sind drei verschiedene
 * Aussagen; ohne Block deutete das Modell das Fehlen als «kein Index» und
 * überspränge gleich auf die Volltext-Werkzeuge.
 */
export function buildBookChatPreContext(passages, status = null, { toolNames } = {}) {
  const list = Array.isArray(passages) ? passages : [];
  const m = toolMentions(toolNames);
  const head = ['=== ERST-KONTEXT: SEMANTISCH NÄCHSTE STELLEN ZUR AKTUELLEN FRAGE ==='];
  const note = passageStatusNote(status, { toolNames });
  if (!list.length) {
    head.push(note || '(Keine Treffer bei vollständigem Index — die Frage ist vermutlich nicht textbezogen, oder das Buch sagt es mit anderen Worten. Weiter auf Stufe 2 der Kosten-Leiter.)');
    return head.join('\n');
  }
  const into = m.list(['get_pages', 'quote_passage'], '/');
  head.push(
    '(Automatisch vorab geholt über die Bedeutungssuche; nach Relevanz sortiert, Ausschnitte können unvollständig sein.',
    'Beantworten diese Stellen die Frage, antworte direkt via `final_answer` — kein weiteres Werkzeug. Sonst arbeite von hier aus weiter:',
    ...(into ? [`\`entity_id\` eines \`<abschnitt>\`-Treffers geht als page_id in ${into}.`] : []),
    'Wörtlich zitieren darfst du nur aus `<abschnitt>`-Treffern, zeichengenau; die übrigen sind Zusammenfassungen, kein Buchtext.',
    `${PASSAGE_RELEVANCE_NOTE})`,
  );
  head.push(...passageInhaltNote(list));
  if (note) head.push(note);
  for (const p of list) head.push(formatPassage(p), '');
  return head.join('\n');
}

/**
 * Textpassagen-Block des Plot- und Ideen-Chats (beide Pfade). `classic` = ohne
 * Lese-Werkzeuge; `intro`/`emptyClassic` sind die chat-eigenen Sätze (z.B. Ideen-Chat:
 * «für einen Erledigt-Check lies den Abschnitt selbst»).
 * @returns {string[]} Zeilen für den ungecachten Block
 */
export function buildPassageBlockLines(passages, { classic, status = null, intro = '', emptyClassic = '', toolNames } = {}) {
  const list = Array.isArray(passages) ? passages : [];
  const lines = ['=== TEXTPASSAGEN (semantisch nächste Stellen zur Frage) ==='];
  const note = passageStatusNote(status, { tools: !classic, toolNames });
  if (list.length) {
    if (!classic && intro) lines.push(intro);
    lines.push(classic || !toolMentions(toolNames).has('get_pages')
      ? `(${PASSAGE_RELEVANCE_NOTE})`
      : `(\`entity_id\` eines \`<abschnitt>\`-Treffers = page_id für \`get_pages\`. ${PASSAGE_RELEVANCE_NOTE})`);
    lines.push(...passageInhaltNote(list));
    if (note) lines.push(note);
    for (const p of list) lines.push(formatPassage(p));
  } else {
    lines.push(note || (classic ? emptyClassic : '(keine Treffer zur Frage — nutze bei Bedarf die Lese-Werkzeuge)'));
  }
  return lines;
}

/**
 * Erzählweise des Buchs (Perspektive, Tempus) als eine Zeile für den stabilen
 * System-Block der agentischen Chats — buch-stabil, darum gecacht. Steht im Prompt,
 * damit keine Stil- oder Formulierungsfrage eine Werkzeug-Runde für die
 * Einstellungen kostet. '' wenn nichts gesetzt ist.
 * @param {{ erzaehlperspektive?: string|null, erzaehlzeit?: string|null }} labels  routes/jobs/narrative-labels.js
 */
export function buildErzaehlweiseLine(labels) {
  const parts = [];
  if (labels?.erzaehlperspektive) parts.push(`Perspektive ${labels.erzaehlperspektive}`);
  if (labels?.erzaehlzeit) parts.push(`Erzählzeit ${labels.erzaehlzeit}`);
  return parts.length ? `Erzählweise: ${parts.join(', ')}.` : '';
}
