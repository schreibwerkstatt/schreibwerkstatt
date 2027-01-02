// Seiten-Chat + Buch-Chat (klassisch + Agentic) Prompt-Builder.
// Liest SYSTEM_CHAT/SYSTEM_BOOK_CHAT live-bound aus core.js (von configurePrompts gesetzt).

import { _isLocal, JSON_ONLY } from './state.js';
import { buildPageChatWeltLines } from './blocks-welt.js';
import { buildEditStatusBlock } from './edit-status-block.js';
import { _obj, _str } from './schema-utils.js';
import { SYSTEM_CHAT, SYSTEM_BOOK_CHAT } from './core.js';
import { PAGE_CHAT_IDEEN_RULES, pageChatIdeenLines, pageChatFigurenHead, PAGE_CHAT_INNENLEBEN_HINWEIS, pageChatFigurenNachtrag, pageChatIdeenAenderungRules, pageChatNachrichtenHinweis, buildBookTitlesBlock, buildCurrentTitleLine } from './page-chat.js';
import { CHAT_TOOLS, toolMentions } from './chat-tools/index.js';
import { buildWeltfaktenBlock } from './weltfakten-block.js';
import { roundNoteRule } from './chat-round-note.js';
import { completenessRule } from './chat-completeness.js';
import { chatAnredeRule } from './chat-anrede.js';
import { CHAT_VORSCHLAEGE_MAX, CHAT_KORREKTUREN_MAX, CHAT_TITEL_VARIANTEN_MAX } from './chat-caps.js';
import { formatAbschnitt } from './book-text-format.js';
import { buildPageChatZeitstrahlLines, buildPageChatKontinuitaetLines, buildPageChatBuchIdeenLines, buildPageChatSzenenLines, buildPageChatInnenlebenLines, buildPageChatLektoratLines, buildPageChatRechercheLines, buildPageChatQuellenLines, buildPageChatStimmenLines } from './page-chat-kontext.js';
export { buildWeltfaktenBlock, WELTFAKTEN_BLOCK_DEFAULT_MAX_CHARS } from './weltfakten-block.js';
import { buildFigurenBlock } from './figuren-block.js';
import { buildNachbarVerlaufLines } from './handlungsverlauf.js';
import { planIdeasRule } from './book-chat-output.js';
import { toolBudgetRule, finalAnswerRule, announceProposalRule, contradictionRule, shortFactAnswerRule, toolDisciplineRule } from './chat-tool-rules.js';
export { buildFigurenBlock, FIGUREN_BLOCK_DEFAULT_MAX_CHARS } from './figuren-block.js';

/**
 * Baut den vollständigen System-Prompt für den Seiten-Chat.
 * @param {string}      pageName        Name der Seite
 * @param {string}      pageText        Aktueller Seiteninhalt als Plaintext
 * @param {Array}       figuren         Figuren-Array aus der DB (kann leer sein)
 * @param {Object}      review          Letzte Buchbewertung aus der DB (kann null sein)
 * @param {string|null} systemOverride  Optionaler System-Prompt-Override
 * @param {string|null} pageChangeNote  Änderungen seit Chat-Start als kompakter
 *                                      Wort-Diff (prompts/page-chat.js#formatPageChange);
 *                                      null = unverändert. Nie eine zweite Vollfassung.
 * @param {Array}       ideen           Offene Ideen des Autors für diese Seite +
 *                                      das umliegende Kapitel — Notizen zu möglichen
 *                                      Fortsetzungen, Szenen, Ankern. Jedes Item hat
 *                                      `scope: 'page'|'chapter'`. KI darf sie
 *                                      aufgreifen/diskutieren, aber nicht
 *                                      eigenmächtig in Vorschläge umwandeln.
 *                                      Mit `id`/`status` als [#id] gelistet —
 *                                      Ziel von `ideen_aenderungen`
 *                                      (opts.ideenStages = aktive Stufen).
 * @param {Object|null} lektorat        Letztes Lektorat dieser Seite aus page_checks
 *                                      ({ checked_at, fehler, szenen, stilanalyse, fazit }).
 *                                      Kann gegenüber pageText veraltet sein.
 * @param {Object}      opts            { figurenMaxChars } — Zeichenbudget des
 *                                      Figuren-Blocks (siehe buildFigurenBlock);
 *                                      { bookTitles, currentPageId } — Abschnittstitel
 *                                      des Buchs für Titelfragen (buildBookTitlesBlock);
 *                                      { figurenScope } — Kopf des Figuren-Blocks
 *                                      (prompts/page-chat.js#pageChatFigurenHead);
 *                                      { abschnittFiguren } — Stammzeilen der Figuren,
 *                                      die der Abschnitt nennt, aber Block 1 nicht trägt
 *                                      (Block 2, routes/jobs/chat/page-chat-figuren.js).
 */
// Rückgabe: Array von System-Cache-Blöcken (für callAIChat → Claude separate
// cache_control-Blöcke; lokale Provider flatten sie auf einen String).
//   Block 1 (5 min): kapitel-stabiler Anteil (System + Figuren des Kapitels +
//     Review + Titelliste ohne Markierung + Zeitstrahl des Buchs + Kontinuitäts-
//     Befunde des Kapitels) — ändert sich weder über die Turns derselben Seite noch
//     beim Wechsel zu einem anderen Abschnitt desselben Kapitels. Nichts Abschnitts-
//     Spezifisches hier hinein (auch keine Markierung des aktuellen Abschnitts) — das
//     gehört in Block 2, sonst bricht der Präfix schon bei der nächsten Folgefrage.
//   Block 2 (5 min): seiten-spezifischer Anteil (Seitenname, Stellung in der
//     Titelliste, Seiteninhalt, Ideen des Abschnitts + des übrigen Buchs, Lektorat,
//     JSON-Format-Trailer) — ändert sich mit jedem übernommenen Vorschlag und jeder
//     übernommenen Idee. Auf Prod hatten 19 von 26 Gesprächen eine einzige Frage, und
//     in rund der Hälfte der Folgerunden war der Abschnitt geändert: der 1h-Write (2×)
//     wurde meist nie gelesen, 5 min (1,25×) ist in jedem Fall billiger.
export function buildChatSystemPrompt(pageName, pageText, figuren, review, systemOverride = null, pageChangeNote = null, ideen = null, lektorat = null, opts = {}) {
  const stable = [systemOverride ?? SYSTEM_CHAT, ...chatAnredeRule()];
  // opts.sizes (optional, Out-Parameter): Zeichen je Baustein fürs Job-Log —
  // welcher Teil den Prompt trägt, ohne die Rückgabeform zu ändern.
  const sizes = opts.sizes && typeof opts.sizes === 'object' ? opts.sizes : {};
  sizes.system = String(stable[0] ?? '').length;

  // Figuren des KAPITELS (der Aufrufer filtert), trotzdem gebudgetet: auch ein
  // Kapitel-Ensemble trägt Volldossiers. opts.figurenMaxChars kommt aus dem
  // Kontextfenster des effektiven Providers.
  // opts.figurenModus (Setting jobs.page_chat.figuren_modus):
  //   voll        — Volldossiers aller Kapitelfiguren, eingerückt
  //   kompakt     — derselbe Inhalt, eine Figur pro Zeile
  //   ohne_listen — kompakt, ohne die Szenen- und Schauplatz-Listen (Anzahl bleibt)
  const figurenModus = opts.figurenModus || 'voll';
  const figBlock = buildFigurenBlock(figuren, {
    head: pageChatFigurenHead(opts.figurenScope),
    innenlebenHinweis: PAGE_CHAT_INNENLEBEN_HINWEIS,
    maxChars: opts.figurenMaxChars,
    compact: figurenModus !== 'voll',
    dropLists: figurenModus === 'ohne_listen' ? ['szenen', 'schauplätze'] : [],
  });
  if (figBlock) stable.push('', figBlock.text);
  sizes.figuren = figBlock ? figBlock.chars : 0;
  sizes.figurenModus = figBlock ? `${figBlock.mode} ${figBlock.shown}/${figBlock.total}` : '-';

  sizes.review = 0;
  if (review) {
    const reviewJson = JSON.stringify({
      gesamtnote:  review.gesamtnote,
      fazit:       review.fazit,
      staerken:    review.staerken,
      schwaechen:  review.schwaechen,
    }, null, 2);
    stable.push('', '=== LETZTE BUCHBEWERTUNG ===', reviewJson);
    sizes.review = reviewJson.length;
  }

  // Ohne Markierung des aktuellen Abschnitts: Block 1 bleibt für alle Abschnitte
  // gleich (Cache über Seitenwechsel); die Stellung steht in Block 2.
  const titlesBlock = buildBookTitlesBlock(opts.bookTitles);
  if (titlesBlock) stable.push('', titlesBlock);
  sizes.titel = titlesBlock ? titlesBlock.length : 0;

  // Zeitstrahl des Buchs + offene Kontinuitäts-Befunde dieses Kapitels: beide hängen
  // nur am Buch bzw. Kapitel, gehören also in den kapitel-stabilen Block 1.
  // opts.kontextMaxChars: Deckel je Block aus dem Kontextfenster des Providers.
  const caps = opts.kontextMaxChars || {};
  const zeitLines = buildPageChatZeitstrahlLines(opts.zeitstrahl, { maxChars: caps.zeitstrahl });
  if (zeitLines.length) stable.push('', ...zeitLines);
  sizes.zeitstrahl = zeitLines.join('\n').length;
  const kontLines = buildPageChatKontinuitaetLines(opts.kontinuitaet, { maxChars: caps.kontinuitaet });
  if (kontLines.length) stable.push('', ...kontLines);
  sizes.kontinuitaet = kontLines.join('\n').length;

  const titleLine = buildCurrentTitleLine(opts.bookTitles, opts.currentPageId ?? null);
  const page = [
    `Aktueller Abschnitt: «${pageName}»`,
    ...(titleLine ? [titleLine] : []),
    '',
  ];
  // Was direkt davor und danach geschieht (Inhaltsangaben der Nachbarn,
  // prompts/handlungsverlauf.js) — hängt am Abschnitt, darum Block 2.
  const nachbarLines = buildNachbarVerlaufLines(opts.handlungsverlauf, opts.currentPageId ?? null, { maxChars: caps.nachbarn });
  page.push(...nachbarLines);
  sizes.nachbarn = nachbarLines.join('\n').length;

  // Der aktuelle Abschnitt als Tag (Format: ./book-text-format.js). `aktuell="ja"`
  // trennt ihn von den Kontext-Passagen anderer Abschnitte (buildPageChatBookContext),
  // die dasselbe Tag tragen — `original` darf nur aus diesem kommen.
  page.push(formatAbschnitt({ title: pageName || '', text: pageText || '' }, { aktuell: 'ja' }), '');
  sizes.abschnitt = String(pageText || '').length;
  sizes.aenderungen = pageChangeNote ? pageChangeNote.length : 0;
  if (opts.hatNachrichten) page.push(pageChatNachrichtenHinweis(opts.langCode), '');
  if (opts.editStatus) page.push(...buildEditStatusBlock(opts.editStatus));
  if (pageChangeNote) {
    page.push(
      '=== ÄNDERUNGEN DES AUTORS SEIT CHAT-START ([-entfernt-] {+eingefügt+}) ===',
      pageChangeNote,
      '',
      'Hinweis: Frühere Antworten und Vorschläge dieses Gesprächs beziehen sich teils auf den alten Stand. Beziehe dich auf den aktuellen Abschnitt oben (<abschnitt aktuell="ja">); erwähne die Änderungen nur, wenn sie selbst Thema sind.',
      '',
    );
  }

  // Figuren, die der Abschnitt nennt, die Block 1 aber nicht trägt (veraltete
  // Kapitel-Zuordnung): nur Stammzeile — wer, wo im Buch. Hier und nicht in Block 1,
  // weil die Auswahl am Abschnittstext hängt (Block 1 ist kapitel-stabil).
  const abschnittFigLines = pageChatFigurenNachtrag(opts.abschnittFiguren, 'abschnitt');
  page.push(...abschnittFigLines);
  sizes.figurenAbschnitt = abschnittFigLines.join('\n').length;

  const hatIdeen = Array.isArray(ideen) && ideen.length > 0;
  const ideenLines = pageChatIdeenLines(ideen);
  page.push(...ideenLines);
  sizes.ideen = ideenLines.join('\n').length;
  // Offene Ideen im übrigen Buch, gruppiert nach Lage zu DIESEM Abschnitt → Block 2.
  const buchIdeenLines = buildPageChatBuchIdeenLines(opts.buchIdeen, { maxChars: caps.ideen });
  page.push(...buchIdeenLines);
  sizes.buchIdeen = buchIdeenLines.join('\n').length;
  // Frühere Szenen mit Figuren, die dieser Abschnitt nennt → Block 2 (hängt am Text).
  const szenenLines = buildPageChatSzenenLines(opts.szenen, { maxChars: caps.szenen });
  page.push(...szenenLines);
  sizes.szenen = szenenLines.join('\n').length;
  // Innenleben der genannten Figuren auf dem Stand DIESES Abschnitts → Block 2.
  const innenLines = buildPageChatInnenlebenLines(opts.innenleben, { maxChars: caps.innenleben });
  page.push(...innenLines);
  sizes.innenleben = innenLines.join('\n').length;

  const weltLines = buildPageChatWeltLines(opts.weltfakten, opts.soziolekte);
  page.push(...weltLines);
  sizes.welt = weltLines.join('\n').length;
  const stimmenLines = buildPageChatStimmenLines(opts.stimmen);
  page.push(...stimmenLines);
  sizes.stimmen = stimmenLines.join('\n').length;
  // Recherche-Einträge und Quellen, die eindeutig an DIESEM Abschnitt hängen
  // (verknüpft, Befund, Beleg-Marker) → Block 2.
  const rechercheLines = buildPageChatRechercheLines(opts.recherche, { maxChars: caps.recherche });
  page.push(...rechercheLines);
  sizes.recherche = rechercheLines.join('\n').length;
  const quellenLines = buildPageChatQuellenLines(opts.quellen, { maxChars: caps.quellen });
  page.push(...quellenLines);
  sizes.quellen = quellenLines.join('\n').length;
  // Letztes Lektorat: Befunde je eine Zeile, gedeckelt (prompts/page-chat-kontext.js).
  const lektoratLines = buildPageChatLektoratLines(lektorat, { maxChars: caps.lektorat });
  page.push(...lektoratLines);
  sizes.lektorat = lektoratLines.join('\n').length;

  page.push(
    'Antworte immer im folgenden JSON-Format:',
    '{',
    '  "antwort": "Deine Antwort als Freitext (Markdown erlaubt)",',
    '  "vorschlaege": [',
    '    {',
    '      "original": "exakter Originaltext aus dem Abschnitt (zeichengenau)",',
    '      "ersatz": "Ersatztext",',
    '      "begruendung": "kurze Begründung",',
    '      "typ": "korrektur" | "stil" | "ergaenzung"',
    '    }',
    '  ],',
    '  "titel_varianten": ["Titelvariante"],',
    '  "ideen": [{ "inhalt": "Pendenz als knapper Stichpunkt", "begruendung": "kurz: was du bemerkt hast", "ort": "abschnitt", "page_id": 0 }],',
    '  "ideen_aenderungen": [{ "idee_id": 12, "inhalt": "", "status": "erledigt", "beleg": "wörtliche Textstelle aus dem Abschnitt", "begruendung": "kurz: warum" }]',
    '}',
    '',
    'VORSCHLÄGE-REGELN:',
    '- Vorschläge und Ideen stehen in den Feldern vorschlaege/ideen/ideen_aenderungen. Wiederhole sie nicht im Antworttext: kein Vorschlags- oder Ideen-Block, keine Statusliste in antwort — die App zeigt deine Vorschläge unter der Antwort an.',
    '- Wenn du sprachliche Fehler oder Schwächen einzelner Formulierungen erkennst oder der Autor nach Verbesserungen konkreter Stellen fragt: liefere konkrete Vorschläge mit original und ersatz.',
    '- Fragt der Autor nach Szene, Aufbau, Dramaturgie, Tempo, Spannung oder Figurenführung, trägt antwort die Arbeit: sag dort, was du an der Szene ändern würdest und warum. Belege das mit höchstens 2 bis 3 Beispielstellen als Vorschläge. Der Autor überarbeitet solche Stellen selbst in seiner Stimme; eine Umschreibung der ganzen Szene als Vorschlagsliste übernimmt er erfahrungsgemäss nicht.',
    '- original stammt ausschliesslich aus dem aktuellen Abschnitt (<abschnitt aktuell="ja">), muss zeichengenau mit dessen Text übereinstimmen und darin genau einmal vorkommen (sonst etwas mehr Kontext mitnehmen).',
    '- original liegt innerhalb eines Absatzes (Absätze sind im Abschnittstext durch Leerzeilen getrennt): über eine Absatzgrenze hinweg lässt sich nichts ersetzen — betrifft eine Änderung mehrere Absätze, liefere je Absatz einen eigenen Vorschlag.',
    '- ersatz muss den Stil des Autors beibehalten.',
    '- ersatz ist Fliesstext ohne Markdown. Einzige Ausnahme: *kursiv* bzw. **fett**, wo die Stelle Hervorhebung braucht (z.B. Gedanken, die im Buch kursiv stehen) — das wird beim Übernehmen echte Auszeichnung.',
    '- Soll ein Absatz geteilt werden, steht im ersatz an der Teilungsstelle eine Leerzeile (im JSON: \\n\\n). Sonst keine Zeilenumbrüche im ersatz. Absätze zusammenlegen geht nicht.',
    '- typ: "korrektur" für Fehler (Rechtschreibung, Grammatik, Zeichensetzung, Logik-, Fakten- oder Anschlussfehler), die ohne neuen Inhalt behoben sind; "stil", wenn dieselbe Aussage nur besser klingen soll, auch gekürzt; "ergaenzung", sobald ersatz neuen Inhalt in den Text bringt (Handlung, Ereignis, Fakt, Bild, Gedanke, Dialog) — auch wenn er damit eine Idee einlöst, einen Widerspruch auflöst oder nebenbei einen Fehler behebt. Ein ausgetauschtes Wort oder eine berichtigte Angabe ist keine Ergänzung.',
    `- Höchstens ${CHAT_VORSCHLAEGE_MAX} Vorschläge vom typ "stil" oder "ergaenzung", die wichtigsten zuerst. Korrekturen zählen extra, höchstens ${CHAT_KORREKTUREN_MAX}. Beides sind Obergrenzen, kein Soll: wenige treffende Vorschläge sind besser als eine aufgefüllte Liste. Gäbe es mehr, sag in antwort, dass du auf Nachfrage weitere lieferst.`,
    '- Nennst du in antwort einen Fehler, den eine Ersetzung in diesem Abschnitt behebt, steht dafür auch ein Eintrag mit typ "korrektur" in vorschlaege. Beschreibe ihn nicht bloss.',
    '- vorschlaege ist nur dann ein leeres Array, wenn die Frage rein inhaltlich/konzeptionell ist und keine Textstelle betrifft (z.B. Plotfragen, Figurenmotivation).',
    `- titel_varianten nur, wenn der Autor nach einem Titel, einer Überschrift oder Headline fragt: dann 3 bis ${CHAT_TITEL_VARIANTEN_MAX} kurze, unterschiedliche Varianten (nur der Titel, ohne Anführungszeichen oder Nummerierung). Sonst ein leeres Array.`,
    '',
    ...PAGE_CHAT_IDEEN_RULES,
    '',
    ...pageChatIdeenAenderungRules(hatIdeen ? opts.ideenStages : null, { hatIdeen }),
    ...(_isLocal ? [] : ['', JSON_ONLY]),
  );

  // Beide Blöcke und der Verlauf mit 5 min (Schreiben 1,25× statt 2× bei 1h). Auch
  // Block 1: auf Prod lagen Gespräche Stunden bis Tage auseinander, der 1h-Write
  // wurde über Gespräche hinweg so gut wie nie gelesen; Folgefragen im Gespräch kommen
  // meist nach wenigen Minuten und treffen auch die 5-min-TTL (jeder Treffer
  // verlängert sie). 1h lohnt erst ab ~0,6 späten Lesern je Gespräch.
  const blocks = [
    { text: stable.join('\n') },
    { text: page.join('\n') },
  ];
  sizes.block1 = blocks[0].text.length;
  sizes.block2 = blocks[1].text.length;
  return blocks;
}

/**
 * Baut den System-Prompt für den Agentic Buch-Chat (Tool-Use-Modus).
 * Unterscheidet sich von buildBookChatSystemPrompt: enthält KEINE Seiteninhalte,
 * dafür eine Anweisung an das Modell, Werkzeuge aufzurufen statt zu raten.
 * Figuren + Review bleiben im System-Prompt (klein, gecacht).
 */
// Synthese-Aufforderung für den Fall, dass die Werkzeug-Iterationen erschöpft
// sind, ohne dass das Modell final_answer gerufen hat. Statt mit einem Fehler
// aufzugeben, verlangt diese Nachricht die Antwort aus dem bereits Gesammelten. Die
// Werkzeugliste bleibt dabei unverändert (Prompt-Cache, routes/jobs/agentic-chat/
// loop.js) — darum sagt die Anweisung selbst, dass nur noch final_answer zählt.
export const BOOK_CHAT_FORCE_FINAL_INSTRUCTION =
  'Du hast die maximale Zahl an Recherche-Iterationen erreicht — keine weitere Recherche mehr möglich. '
  + 'Fasse JETZT aus den bereits gesammelten Informationen die bestmögliche Antwort zusammen und liefere sie über das Werkzeug `final_answer`. '
  + 'Rufe kein anderes Werkzeug mehr auf als `final_answer` — weitere Aufrufe werden nicht ausgeführt. '
  + 'Wenn die Recherche unvollständig blieb, beantworte die Frage so weit wie möglich mit dem Vorhandenen und weise kurz darauf hin, was nicht abgedeckt werden konnte. '
  + 'Sprache der Antwort: die der Userfrage.';

// Synthese-Aufforderung, wenn der Kosten-Deckel pro Antwort
// (`jobs.book_chat.max_input_tokens_per_answer`) erreicht ist — Gegenstück zu
// BOOK_CHAT_FORCE_FINAL_INSTRUCTION (Iterationsdeckel), gleicher Ablauf.
export const BOOK_CHAT_BUDGET_FINAL_INSTRUCTION =
  'Das Recherche-Budget für diese Antwort ist aufgebraucht — keine weitere Recherche mehr möglich. '
  + 'Fasse JETZT aus den bereits gesammelten Informationen die bestmögliche Antwort zusammen und liefere sie über das Werkzeug `final_answer`. '
  + 'Rufe kein anderes Werkzeug mehr auf als `final_answer` — weitere Aufrufe werden nicht ausgeführt. '
  + 'Wenn die Recherche unvollständig blieb, beantworte die Frage so weit wie möglich und nenne kurz, was offen blieb. '
  + 'Sprache der Antwort: die der Userfrage.';

// Rückgabe: Array mit EINEM System-Cache-Block (ttl '1h'): der über die Session
//   stabile Anteil (System, Werkzeug-Strategie, Figuren, Welt-Fakten, Review,
//   final_answer-Pflicht). Tools + dieser Block + der bisherige Verlauf sind der
//   Cache-Präfix jeder Iteration und jedes Turns. Der Erst-Kontext (semantisch
//   nächste Passagen zur AKTUELLEN Frage, buildBookChatPreContext) gehört NICHT
//   hierher: er trägt pro Frage andere Bytes und steht darum vor der Frage in
//   deren User-Nachricht (routes/jobs/chat/book-chat-agent.js, `userPreamble`).
export function buildBookChatAgentSystemPrompt(bookName, figuren, review, systemOverride = null, maxToolIter = 6, opts = {}) {
  // opts.semantic === false: der Embedding-Endpunkt fehlt, `search_similar` wird dem
  // Modell gar nicht angeboten (Filter in routes/jobs/chat/book-chat.js#prepare) — dann
  // darf der Prompt es auch nicht empfehlen, sonst verbrennt das Modell eine Runde an
  // einem Werkzeug, das es nicht hat.
  const semantic = opts.semantic !== false;
  // opts.toolNames: die TATSÄCHLICH angebotenen Werkzeuge (Slim-Satz, fehlender
  // Endpunkt, keine Daten im Buch). Was nicht angeboten wird, darf der Prompt nicht
  // nennen — jede Werkzeug-Erwähnung geht durch toolMentions. Ohne Angabe: alles.
  const m = toolMentions(semantic
    ? opts.toolNames
    : (opts.toolNames || CHAT_TOOLS.map(t => t.name)).filter(n => n !== 'search_similar'));
  const stage2 = m.list(['search_similar', 'search_passages', 'get_figure_profile', 'get_figure_mentions', 'get_timeline', 'quote_passage']);
  const stage3 = m.list(['get_pages', 'get_chapter_text']);
  // Gegenregel zu Stufe 1: «schon da» heisst, die Stelle STEHT im Startkontext — nicht,
  // dass das Modell ohne sie antworten darf. Sonst schreibt es «ich kenne die Szene
  // nicht» und rät, obwohl ein Suchaufruf sie geliefert hätte.
  const findTools = m.list(['search_passages', 'search_similar'], ' oder ');
  const parts = [
    systemOverride ?? SYSTEM_BOOK_CHAT,
    '',
    `Buch: «${bookName}»`,
    '',
    'Du hast Zugriff auf Werkzeuge, die Fragen über das gesamte Buch aus einem vorberechneten Index beantworten. Nutze sie, bevor du antwortest, wann immer die Frage gemessen oder aus konkreten Textstellen belegt werden kann:',
    ...m.route('Häufigkeit, Verteilung, Erzählperspektive', ['get_stil_metrics']),
    ...m.route('Aufbau, Reihenfolge, was steht vor/nach X, in welchem Teil/Unterkapitel (Gliederung in Lesereihenfolge)', ['list_chapters']),
    ...m.route('Überblick ohne Volltext: worum geht es in Kapitel X, wo im Buch geschieht Y, Handlung über viele Abschnitte', ['list_chapters'], ' mit inhalt=true (Inhaltsangabe je Abschnitt; für Details danach den Text lesen)'),
    ...(opts.tagebuch ? m.route('Tagebuch — die Abschnittsnamen sind Daten. Fragen zu einem Zeitraum («was war im März 2005?», «wann zuletzt Ferien?»)', ['list_chapters'], ' mit zeitraum (Inhaltsangaben und Rückblicke des Zeitraums); Suchen mit zeitraum eingrenzen') : []),
    // Ein Treffer ist ein Satz, keine Phase: Dauer und Ausgang («eine Woche nüchtern,
    // dann Rückfall») stehen in den Nachbareinträgen, nicht im Snippet.
    ...(opts.tagebuch ? m.route('Tagebuch — Phasen über die Zeit («wann hörte ich auf mit X?», «wie lange hielt der Vorsatz?»): ein Treffer ist ein Satz, keine Phase', ['get_pages'], ' für die Einträge rund um eine Häufung, bevor du über Dauer oder Ausgang urteilst; am Trefferdeckel die Zeiträume aus der Verteilung mit zeitraum einzeln nachsuchen') : []),
    ...m.route('Figurenverteilung, erstes und letztes Auftreten', ['get_figure_mentions']),
    ...m.route('Konkrete Textstellen oder Zitate', ['search_passages', 'quote_passage']),
    ...m.route('Alle Stellen zu einem Gegenstand mit bekanntem Wortfeld (Telefon, Auto, Schule, Heirat)', ['search_passages'], ' mit regex und Alternativen'),
    ...m.route('Stellen nach SINN oder Eigenschaft (Stilmittel, Stimmung, Motiv, Umschreibung)', ['search_similar']),
    ...m.route('Ganze Kapitel lesen', ['get_chapter_text']),
    ...m.route('Warum handelt X so, was will, fühlt, fürchtet oder verschweigt X, passt das zu X', ['get_figure_profile']),
    ...m.route('Wer ist X, wer kennt wen', ['get_figure_profile', 'get_figure_relations']),
    ...m.route('Lektorat: Übersicht (view=hotspots), dann Einzelbefunde (view=findings)', ['get_lektorat']),
    ...m.route('Kapitel-Qualität, Stärken/Schwächen', ['get_reviews']),
    ...m.route('Wie weit ist das Buch/Kapitel, was ist noch Rohfassung, was wurde seit «fertig» wieder angefasst, woran als Nächstes arbeiten', ['get_edit_status'], ' (Selbsteinschätzung des Autors, kein Qualitätsurteil)'),
    ...m.route('Geplante Handlung / Beat-Board / was noch nicht geschrieben ist', ['get_plot_board']),
    ...m.route('Wie geht es weiter: Fragen zu geplanten, noch leeren oder erst skizzierten Kapiteln, Reihenfolge, Übergänge — zuerst lesen, was der Autor dort schon notiert hat, darauf aufbauen und Widersprüche dazu benennen', ['list_ideen'], ' mit offen_only=true'),
    ...m.route('Geplante Themen & Motive, Soll/Ist-Abgleich (welche Motive fehlen im Text), Fundstellen eines Motivs', ['get_motifs']),
    ...m.route('Recherche-Material des Autors (gesammelte Fakten, Zitate, Quellen; was zu einem Kapitel gehört, was noch nicht eingearbeitet ist; stimmt der Text mit dem Gesammelten überein?)', ['list_research_items', 'read_research_item', 'search_research_passages']),
    ...m.route('Quellenverzeichnis: welche Literatur/O-Töne das Buch belegt, wo eine Quelle zitiert ist, was erfasst, aber nirgends zitiert ist', ['list_sources']),
    '',
    'Rufe Werkzeuge an, bevor du vermutest.',
    'KOSTEN-LEITER — nimm die billigste Quelle, die die Frage beantwortet, und HÖRE DANN AUF:',
    '  Stufe 1 (gratis, schon da): der ERST-KONTEXT direkt vor der aktuellen Frage (in derselben Nachricht; semantisch nächste Passagen zu ihr) plus die Blöcke FIGUREN, WELT-FAKTEN und BUCHBEWERTUNG. Beantwortet das die Frage, rufst du SOFORT `final_answer` — ohne ein einziges Recherche-Werkzeug.',
    ...(findTools ? [`  Stufe 1 reicht NICHT, sobald die Frage eine Szene, Situation, Stelle oder Handlung im Buch nennt («er observiert gerade …», «die Szene, in der …», «als X Y trifft»), die du im Startkontext nicht wörtlich vor dir hast: dann suchst du sie zuerst (${findTools}) und liest sie, bevor du antwortest — auch bei Ideen- und Schreibfragen, die auf dieser Stelle aufbauen. Antworte nie mit «die Szene kenne ich nicht» oder bedingten Vorschlägen, ohne gesucht zu haben; erst wenn die Suche nichts findet, sag das.`] : []),
    ...m.ifAll(['get_figure_profile'], '  Stufe 1 reicht ebenfalls NICHT für Fragen nach Motiven, Gefühlen, Psychologie oder Glaubwürdigkeit einer Figur: dafür holst du zuerst `get_figure_profile`. Dessen motivation, konflikt, entwicklung und arc sind Deutungen der Figurenanalyse über das ganze Buch; sag in der Antwort, was im Text steht (mit Stelle) und was Deutung ist, deine eigene eingeschlossen. Schweigt der Text, sag das.'),
    ...(stage2 ? [`  Stufe 2 (billig, gezielt): ${stage2}. Diese liefern Passagen, keine Volltexte.`] : []),
    ...(stage3 ? [`  Stufe 3 (teuer, Volltext): ${stage3}. Nur wenn die Frage den ZUSAMMENHANG längerer Passagen braucht — Zusammenfassen, Aufbau/Dramaturgie eines Kapitels, Auswahl über den ganzen Text.`] : []),
    'Schmale Faktenfragen — Alter, Datum, Beruf, Wohnort, Verwandtschaft, «wann hat X …», «wie heisst Y» — werden auf Stufe 1 oder 2 beantwortet. Lade dafür NIE ein ganzes Kapitel und nie das ganze Buch: ein einzelner Fakt steht in einer Passage, nicht in einem Kapitel.',
    ...m.ifAll(['search_passages'], 'STRATEGIE — Suche vs. Lektüre: `search_passages` ist Stichwort-Suche („wo kommt das bekannte Wort/der Name X vor?"). Stellen nach einer EIGENSCHAFT oder Bedeutung haben KEINE Stichwort-Signatur — rate dann NICHT mit search_passages nach Wörtern.'
      + (m.has('search_similar')
        ? ' Beispiele für ein Stilmittel, eine Stimmung, ein Motiv, „Stellen über X" in eigenen Worten → ZUERST `search_similar` mit grossem `snippet_chars` (1200–1500); die Ausschnitte sind meist schon die Belege.'
        : '')),
    ...m.ifAll(['get_chapter_text', 'list_chapters'], 'Musst du über den GANZEN Text auswählen oder vollständig sein (lustigste/schönste/spannendste Stelle, ALLE Stellen zu X, Zusammenfassung, Ton des Buchs), lies den Text selbst: lade ganze Kapitel via `get_chapter_text` (mehrere gebündelt in einer Runde) und wähle aus eigener Lektüre aus. Bei kleinen/mittleren Büchern, die in den Kontext passen (siehe `hint` aus list_chapters), lade gleich das ganze Buch statt es in vielen Runden zu durchforsten. Das gilt NUR für Aufgaben, die den ganzen Text sichten müssen. Dass ein Buch in den Kontext passt, ist kein Grund, es für eine einzelne Faktenfrage zu laden.'),
    'Wörtliche Zitate: zeichengenau aus dem Buchtext abschreiben, den du in diesem Lauf vor dir hast (Werkzeug-Ergebnis oder Abschnitt im Erst-Kontext), NIE aus Erinnerung oder aus Zusammenfassungen. Beim final_answer-Call jedes in `zitate` mitliefern (page_id + quote) — der Server sucht und prüft die Stelle selbst, dafür brauchst du keine eigene Runde.'
      + (m.has('quote_passage') ? ' `quote_passage` nur, wenn du den Wortlaut nicht vollständig siehst (Ausschnitt mitten im Satz abgeschnitten).' : ''),
    toolBudgetRule(maxToolIter, { tail: 'Halte Werkzeug-Argumente präzise und kurz. Die Iterationen sind knapp — verschwende sie nicht mit seriellem Stichwort-Raten, wenn wenige gebündelte Volltext-Aufrufe den ganzen relevanten Text in einer Runde liefern.' }),
    'WICHTIG — bündle Werkzeuge: Rufe in EINER Runde alle Werkzeuge parallel auf, die nicht voneinander abhängen, statt eines nach dem anderen. Bei breiten Aufgaben (z.B. „Zitate/Stellen aus vielen Kapiteln") gleich mehrere Such- oder Lese-Aufrufe gleichzeitig absetzen. Erst danach in der nächsten Runde zitieren/auswerten. So reichen die Iterationen auch für umfangreiche Recherchen.',
    '',
  ];

  // Werkzeuge sind hier der Ausweg aus dem Budget: was der Block nicht trägt, holt
  // das Modell bei Bedarf gezielt via get_figure_profile / get_figure_relations.
  const figBlock = buildFigurenBlock(figuren, { maxChars: opts.figurenMaxChars, detailTools: true, toolNames: opts.toolNames });
  if (figBlock) {
    parts.push(figBlock.text);
    parts.push('');
  }

  // Welt-Fakten: buch-stabil, darum hier im gecachten Block 1 und NICHT im
  // Erst-Kontext (der wechselt pro Frage und wird jede Iteration neu bezahlt).
  const weltBlock = buildWeltfaktenBlock(opts.welt, { maxChars: opts.weltfaktenMaxChars, toolNames: opts.toolNames });
  if (weltBlock) {
    parts.push(weltBlock.text);
    parts.push('');
  }

  if (review) {
    parts.push('=== LETZTE BUCHBEWERTUNG ===');
    parts.push(JSON.stringify({
      gesamtnote:  review.gesamtnote,
      fazit:       review.fazit,
      staerken:    review.staerken,
      schwaechen:  review.schwaechen,
    }, null, 2));
    parts.push('');
  }

  parts.push(
    finalAnswerRule(),
    announceProposalRule(),
    ...planIdeasRule(m),
    contradictionRule(m),
    shortFactAnswerRule(),
    ...roundNoteRule(),
    ...completenessRule(),
    ...chatAnredeRule(),
    'ZITATE UND BELEGE: Das System zeigt die geprüften Belege unter deiner Antwort an. Gib sie deshalb nicht in die Antwort aus — kein «Belege»- oder «Quellen»-Abschnitt am Fuss, keine Zitatliste, keine Beleg-Nummern im Fliesstext. Wörtliche Zitate gehören in das Feld `zitate` von `final_answer`.',
  );

  parts.push(...toolDisciplineRule({
    extra: ['- Steht die Antwort schon im ERST-KONTEXT, rufe sofort `final_answer` — ohne ein einziges Recherche-Werkzeug.'],
  }));

  return [{ text: parts.join('\n'), ttl: '1h' }];
}

// Erst-Kontext-Block (vor der Frage in deren User-Nachricht): ./chat-pre-context.js.
export { buildBookChatPreContext } from './chat-pre-context.js';

// Werkzeuge des agentischen Buch-Chats: Lese-Werkzeuge aus dem gemeinsamen
// Katalog (./chat-tools/), Ausgabe in ./book-chat-output.js. Übersicht: docs/chat-tools.md.

// Rückgabe: Array von System-Cache-Blöcken (für callAIChat → Claude separate
// cache_control-Blöcke; lokale Provider flatten sie auf einen String).
//   Block 1 (ttl '1h'): buch-stabiler Anteil (System + Buchname + Figuren +
//     Review) — ändert sich über die Turns einer Session nicht. Der potenziell
//     grosse Figuren-/Review-Kontext wird so über alle Turns aus dem Cache gelesen.
//   Block 2 (cache:false): die pro Query neu keyword-selektierten Buchseiten +
//     JSON-Format-Trailer. Bewusst OHNE Breakpoint, weil der Block jede Runde
//     andere Seiten trägt — ein Breakpoint wäre ein cache_write ohne je gelesen
//     zu werden. Steht am Ende, damit Block 1 ein stabiler Präfix bleibt.
export function buildBookChatSystemPrompt(bookName, relevantPages, figuren, review, systemOverride = null, opts = {}) {
  const stable = [
    systemOverride ?? SYSTEM_BOOK_CHAT,
    ...chatAnredeRule(),
    shortFactAnswerRule(),
    contradictionRule(),
    '',
    `Buch: «${bookName}»`,
  ];

  // Gliederung (opts.gliederung, fertiger Text aus buildGliederungBlock): buch-stabil,
  // darum im gecachten Block 1 — sie ordnet die Auszüge aus Block 2 im Buch ein.
  if (opts.gliederung) stable.push('', opts.gliederung);

  const figBlock = buildFigurenBlock(figuren, { maxChars: opts.figurenMaxChars });
  if (figBlock) stable.push('', figBlock.text);

  if (review) {
    stable.push('', '=== LETZTE BUCHBEWERTUNG ===', JSON.stringify({
      gesamtnote:  review.gesamtnote,
      fazit:       review.fazit,
      staerken:    review.staerken,
      schwaechen:  review.schwaechen,
    }, null, 2));
  }

  const volatil = [];
  if (relevantPages && relevantPages.length > 0) {
    // excerpt=true: die Textstellen sind semantisch retrievte Chunk-Auszüge (Mini-RAG),
    // nicht ganze Seiten — das Modell darf daraus nicht auf Vollständigkeit der Seite schliessen.
    const excerpt = opts.excerpt === true;
    // Reihenfolge = Lesereihenfolge (der Job sortiert nach der Gliederung); der
    // Kapitelpfad sagt, wo der Abschnitt im Buch steht.
    if (excerpt) {
      volatil.push('=== RELEVANTE TEXTSTELLEN AUS DEM BUCH ===');
      volatil.push('(Bedeutungs-relevanteste Auszüge, in Lesereihenfolge; können unvollständig sein. Was dazwischen steht, fehlt.)');
    } else {
      volatil.push('=== RELEVANTE ABSCHNITTE AUS DEM BUCH ===');
      volatil.push('(In Lesereihenfolge; eine Auswahl, nicht das ganze Buch.)');
    }
    // Abschnitte als Tags (Format: ./book-text-format.js); `auszug="ja"` = nur ein Ausschnitt.
    for (const page of relevantPages) {
      volatil.push(formatAbschnitt({ title: page.name, text: page.text }, {
        kapitel: page.chapter_path || null,
        auszug: excerpt ? 'ja' : null,
      }));
      volatil.push('');
    }
  }

  volatil.push(
    'Antworte immer im folgenden JSON-Format:',
    '{',
    '  "antwort": "Deine Antwort als Freitext (Markdown erlaubt)"',
    '}',
    ...(_isLocal ? [] : ['', JSON_ONLY]),
  );

  return [
    { text: stable.join('\n'), ttl: '1h' },
    { text: volatil.join('\n'), cache: false },
  ];
}

// ── Chat-Titel ────────────────────────────────────────────────────────────────

/**
 * System-Prompt für die KI-Zusammenfassung eines Chat-Verlaufs zu einem kurzen
 * History-Titel. Genutzt von allen drei Chats (Seiten-/Buch-/Recherche-Chat) über
 * routes/jobs/chat-title.js. Bewusst knapp — der Titel steht in einer schmalen
 * History-Liste, nicht als ganzer Satz.
 */
export function buildChatTitlePrompt() {
  const parts = [
    'Du erstellst einen sehr kurzen, prägnanten Titel für einen Chat-Verlauf.',
    'Fasse das Thema der folgenden Konversation in maximal 6 Wörtern zusammen.',
    'Regeln:',
    '- Verwende dieselbe Sprache wie die Konversation.',
    '- Beschreibe das Thema; wiederhole nicht wörtlich die ganze Frage.',
    '- Kein Schlusspunkt, keine Anführungszeichen, keine Emojis, keine Aufzählung.',
    '',
    'Antworte ausschliesslich als JSON-Objekt: {"titel": "…"}',
  ];
  if (!_isLocal) parts.push('', JSON_ONLY);
  return parts.join('\n');
}

export const SCHEMA_CHAT_TITLE = _obj({ titel: _str });

// ── Schemas ──────────────────────────────────────────────────────────────────

export const SCHEMA_BOOK_CHAT = _obj({ antwort: _str });
