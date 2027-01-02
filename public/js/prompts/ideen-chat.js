// Ideen-Chat (Panel im Ideen-Board). Arbeitet die Ideen und Pendenzen eines
// Buches im Gespräch durch und schlägt Änderungen vor (propose_idee /
// propose_idee_link). Ein Vorschlag schreibt NICHTS — der User übernimmt jeden
// einzeln. Kern: der Erledigt-Check (offene Pendenzen gegen den Text, mit Beleg)
// und Orte für Buch-Ideen ohne Anker. Nie generativ in den Buchtext: eine Idee
// ist ein Stichpunkt, keine Prosa.
// Zwei Pfade, ein Prompt-Kern: agentisch (Provider mit Werkzeug-Protokoll, liest
// über die Lese-Werkzeuge des Buch-Chats) und klassisch (ein JSON-Call, die
// Vorschläge stehen als `vorschlaege` in der Antwort; Text-Grundierung über die
// semantisch nächsten Passagen).
// Deep-Doc: docs/ideen-chat.md

import { _jsonOnly } from './state.js';
import { buildPassageBlockLines } from './chat-pre-context.js';
import { toolMentions } from './chat-tools/mentions.js';
import { roundNoteRule } from './chat-round-note.js';
import { completenessRule } from './chat-completeness.js';
import { chatAnredeRule } from './chat-anrede.js';
import { buildProposalMemoryBlock } from './proposal-memory.js';
import { outsideWorldRule } from './chat-recherche.js';
import { toolBudgetRule, finalAnswerRule, announceProposalRule, contradictionRule, passagesFirstRule, toolDisciplineRule } from './chat-tool-rules.js';

export const IDEEN_CHAT_FORCE_FINAL_INSTRUCTION =
  'Du hast die maximale Zahl an Werkzeug-Iterationen erreicht — keine weiteren Lese-Aufrufe mehr. '
  + 'Fasse JETZT aus dem Gesammelten die bestmögliche Antwort zusammen und liefere sie über `final_answer`. '
  + 'Ausser `final_answer` laufen nur noch Vorschläge (`propose_*`) — gib sie zusammen mit `final_answer` in derselben Antwort ab; Lese-Aufrufe werden nicht mehr ausgeführt. '
  + 'Sage, welche Ideen du noch nicht prüfen konntest. Bereits abgegebene Vorschläge bleiben gültig; wiederhole sie nicht. '
  + 'Sprache der Antwort: die der Userfrage.';

const _BEGRUENDUNG = { type: 'string', description: 'Ein bis zwei Sätze: warum dieser Vorschlag stimmt (Bezug auf Text, Plot, Figur oder eine andere Idee). Pflicht.' };

/**
 * Vorschlags-Werkzeuge + final_answer. Die Lese-Werkzeuge kommen aus
 * gemeinsamen Katalog (./chat-tools/, Spalte `ideen` in access.js).
 */
export const IDEEN_CHAT_PROPOSE_TOOLS = [
  {
    name: 'propose_idee',
    description: 'Schlägt EINE Idee vor: ohne idee_id eine NEUE (startet «offen»), mit idee_id eine ÄNDERUNG — Stufe, Ort und/oder Text; nur Mitgegebenes ändert sich. Wird NICHT gespeichert, der User übernimmt einzeln. «erledigt» MUSS die einlösende Stelle in `beleg` zitieren. Stichpunkt, NIE Prosa. Kein Löschen — statt dessen «verworfen».',
    input_schema: {
      type: 'object',
      properties: {
        idee_id: { type: 'integer', description: 'Nur bei ÄNDERUNG: id der bestehenden Idee ([#id] aus der Ideenliste).' },
        content: { type: 'string', description: 'Text der Idee (Pflicht bei neuer Idee, max. 4000 Zeichen). Bei Änderung: der neue, vollständige Text — z.B. beim Zusammenführen einer Dublette.' },
        status: { type: 'string', description: 'Nur bei ÄNDERUNG: neue Stufe — eine der aktiven Stufen des Buches (siehe Stufen-Liste im Vorspann der Frage).' },
        page_id: { type: 'integer', description: 'Ort: Abschnitt (page#-id aus der Gliederung). Bei Änderung: neuer Ort, auch von Kapitel zu Abschnitt.' },
        chapter_id: { type: 'integer', description: 'Ort: Kapitel (chapter#-id aus der Gliederung), nie zusammen mit page_id. Bei Änderung: neuer Ort, auch von Abschnitt zu Kapitel.' },
        anker_loesen: { type: 'boolean', description: 'Nur bei ÄNDERUNG: true = Ort entfernen (nur noch am Buch).' },
        merge_ids: { type: 'array', items: { type: 'integer' }, description: 'Dubletten zusammenführen: ids, die in idee_id aufgehen (werden gelöscht, Links wandern mit). Nur mit content.' },
        beleg: { type: 'string', description: 'Nur bei Stufen-Änderung: wörtliches Zitat (max. 500 Zeichen) der Textstelle, die die Pendenz einlöst bzw. überholt. Pflicht bei «erledigt». Wird gegen den Abschnitt geprüft — ein Zitat, das dort nicht wörtlich steht, wird abgelehnt.' },
        beleg_page_id: { type: 'integer', description: 'Abschnitt (page_id), in dem das Zitat steht. Pflicht zu jedem beleg.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['begruendung'],
    },
  },
  {
    name: 'propose_idee_link',
    description: 'Schlägt vor, eine Idee mit einem planenden Katalog-Eintrag desselben Buches zu verknüpfen: Plot-Beat, Handlungsstrang, Motiv, Werkstatt-Figur oder Recherche-Fundstück. Wird NICHT gespeichert, der User übernimmt einzeln. Für eine in DIESER Antwort neu vorgeschlagene Idee: idee_ref statt idee_id.',
    input_schema: {
      type: 'object',
      properties: {
        idee_id: { type: 'integer', description: 'id der bestehenden Idee.' },
        idee_ref: { type: 'integer', description: 'Statt idee_id: `ref` einer in DIESER Antwort vorgeschlagenen neuen Idee.' },
        target_kind: { type: 'string', enum: ['research', 'beat', 'thread', 'motif', 'draft'], description: 'Art des Ziels.' },
        target_id: { type: 'integer', description: 'id des Ziels aus der Zielliste (z.B. [beat#12] → 12).' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['target_kind', 'target_id', 'begruendung'],
    },
  },
  {
    name: 'final_answer',
    description: 'Liefert die Antwort an den User. ALLERLETZTER Aufruf — Pflicht-Endpunkt. Markdown erlaubt. Hast du Änderungen vorgeschlagen, fasse sie kurz zusammen (z.B. „3 Pendenzen sind erledigt, 2 Buch-Ideen haben einen Ort"); wiederhole sie nicht im Volltext — sie stehen unten zum Übernehmen bereit. Sprache: die der Userfrage.',
    input_schema: {
      type: 'object',
      properties: {
        antwort: { type: 'string', description: 'Antwort an den User, Markdown erlaubt. Pflichtfeld.' },
      },
      required: ['antwort'],
    },
  },
];

// Klassischer Pfad: Antwort-Schema. Ein Vorschlag ist {werkzeug, …Felder des
// gleichnamigen Werkzeugs}; nur werkzeug + begruendung sind Pflicht. Die
// Feldnamen sind dieselben wie in IDEEN_CHAT_PROPOSE_TOOLS — derselbe Handler validiert.
const _PROPOSE_FIELDS = (() => {
  const out = {};
  for (const t of IDEEN_CHAT_PROPOSE_TOOLS) {
    if (t.name === 'final_answer') continue;
    for (const [k, v] of Object.entries(t.input_schema.properties)) {
      if (!out[k]) out[k] = { type: v.type, ...(v.enum ? { enum: v.enum } : {}), ...(v.items ? { items: v.items } : {}) };
    }
  }
  return out;
})();
export const IDEEN_CHAT_CLASSIC_TOOL_NAMES = IDEEN_CHAT_PROPOSE_TOOLS.map(t => t.name).filter(n => n !== 'final_answer');
export const SCHEMA_IDEEN_CHAT_CLASSIC = {
  type: 'object',
  additionalProperties: false,
  required: ['antwort', 'vorschlaege'],
  properties: {
    antwort: { type: 'string' },
    vorschlaege: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['werkzeug', 'begruendung'],
        properties: { werkzeug: { type: 'string', enum: IDEEN_CHAT_CLASSIC_TOOL_NAMES }, ..._PROPOSE_FIELDS },
      },
    },
  },
};

function _classicToolLines() {
  return IDEEN_CHAT_PROPOSE_TOOLS.filter(t => t.name !== 'final_answer').map(t => {
    const props = Object.entries(t.input_schema.properties).map(([k, v]) => `    - ${k}: ${v.description}`);
    return [`  werkzeug "${t.name}": ${t.description}`, ...props].join('\n');
  });
}

/**
 * Block der früheren Vorschläge dieser Session (Art, Inhalt, übernommen/rückgängig/
 * verworfen/offen). Steht im Vorspann der Frage.
 * @param {Array<{type,label,state}>} list
 */
export function buildIdeenProposalMemoryBlock(list = []) {
  return buildProposalMemoryBlock(list,
    'BISHERIGE VORSCHLÄGE IN DIESEM GESPRÄCH (übernommene stehen schon in der Ideenliste oben; verworfene nicht erneut vorschlagen, ausser der User bittet darum; offene nicht doppelt vorschlagen):');
}

/**
 * Prompt als zwei Blöcke (wie der Plot-Chat):
 *   Block 1 (ttl '1h'): Rolle, Regeln, Werkzeug-Strategie, Buch-Kontext — der
 *     System-Prompt.
 *   Block 2 (preamble: true): Ideenliste, Stufen, Gliederung, Link-Ziele, frühere
 *     Vorschläge und die Textpassagen zur Frage — ändert sich mit jeder Übernahme
 *     bzw. Frage; proposal-chat.js stellt ihn als Vorspann vor die Frage.
 *
 * @param {string} bookName
 * @param {object} ctx { mode ('agent'|'classic'), maxToolIter, toolNames,
 *                       bookContext, ideenOutline, ideenTrimmed, gliederungOutline,
 *                       targetsOutline, stages, proposalMemory, passages,
 *                       passageStatus (Index-/Suchstand, chat-pre-context.js) }
 */
export function buildIdeenChatSystemPrompt(bookName, ctx = {}) {
  const classic = ctx.mode === 'classic';
  const maxToolIter = Number(ctx.maxToolIter) || 8;
  const m = toolMentions(ctx.toolNames);
  const bookContext = String(ctx.bookContext || '').trim();
  const erzaehlweise = String(ctx.erzaehlweise || '').trim();

  const stable = [
    'Du bist Lektorin / Lektor und Projektbegleitung für ein Buchprojekt. Du arbeitest mit dem Autor / der Autorin die IDEEN des Buches durch: Einfälle für mögliche Fortsetzungen und Pendenzen an Stellen im Text („Beleg nachtragen", „hier fehlt noch die Szene mit …").',
    ...chatAnredeRule(),
    '',
    `Buch: «${bookName}»`,
    ...(erzaehlweise ? [erzaehlweise] : []),
    '',
    'Eine Idee hängt an höchstens einem Ort: an einem Abschnitt, an einem Kapitel oder — ohne Ort — nur am Buch. Ihre Stufe ist «offen», «in_arbeit», «erledigt» oder «verworfen» (verworfen = bewusst fallengelassen, nicht gelöscht).',
    '',
    'Was du tust:',
    '- ERLEDIGT-CHECK: Prüfe offene Pendenzen gegen den aktuellen Text. Löst der Text eine Pendenz ein, schlage «erledigt» vor und zitiere die Stelle wörtlich in `beleg` (mit beleg_page_id). Ist sie nur teilweise eingelöst, sage was fehlt — kein «erledigt» — und schlage vor, den Ideentext auf den verbleibenden Rest zu kürzen (Textänderung, die Begründung nennt, was schon im Text steht), damit die Pendenz nur noch zeigt, was zu tun bleibt. Hat der Text die Idee überholt (widerspricht ihr, macht sie gegenstandslos), schlage «verworfen» vor und belege auch das. Trägt eine Idee «AUTO-CHECK eingelöst?», ist das Zitat schon wörtlich im genannten Abschnitt gefunden: urteile darüber, ob es die Pendenz wirklich einlöst — dafür musst du den Abschnitt nicht erneut lesen; trägt es, nimm es als `beleg`.',
    '- ORTE FINDEN: Buch-Ideen ohne Ort bekommen einen Abschnitt oder ein Kapitel, an dem sie sich einlösen lassen; eine Idee am Kapitel, die eine bestimmte Stelle meint, bekommt ihren Abschnitt. Suche die Stelle im Text, statt nach dem Titel zu raten. Was kapitelweit gilt (mehrere Abschnitte), bleibt am Kapitel.',
    '- AUFRÄUMEN: Erkenne Dubletten (zwei oder mehr Ideen, ein Gedanke) — schlage vor, sie zusammenzuführen: eine bleibt mit zusammengeführtem Text, die anderen gehen in ihr auf (nicht «verwerfen» — verworfen heisst bewusst fallengelassen). Fallen dir Dubletten unter den Ideen auf, die du für den Auftrag ohnehin durchgehst, schlage das Zusammenführen in derselben Antwort vor, statt es nur für später anzubieten. Schlage Verknüpfungen zu Beats, Strängen, Motiven, Werkstatt-Figuren oder Recherche-Fundstücken vor, wenn eine Idee erkennbar dazu gehört.',
    '- LANGE OFFEN: Offene Ideen tragen ihr Alter («notiert vor … Tagen»), lange liegengebliebene den Vermerk «LANGE OFFEN». Bittet der User darum, gehe genau diese durch, älteste zuerst, und entscheide je Idee: im Text schon eingelöst (→ «erledigt» mit Beleg), vom Text überholt (→ «verworfen» mit Beleg), am falschen Ort (→ neuer Ort), Dublette (→ zusammenführen) — oder noch gültig: dann nenne in der Antwort den nächsten konkreten Schritt. Kein «verworfen» nur wegen des Alters.',
    '- NEUE IDEEN: Nur auf Wunsch oder wenn sich beim Lesen eine echte Lücke zeigt — als knappe Pendenz mit Ort.',
    '- BEARBEITUNGSSTAND: Abschnitte tragen in den Listen den Stand, den der Autor selbst gesetzt hat («— Stand: …», letzte Stufe = fertig). Eine offene Pendenz an einem Abschnitt auf der letzten Stufe ist ein Widerspruch — prüfe solche zuerst: entweder ist sie eingelöst (dann «erledigt» mit Beleg), oder der Abschnitt ist noch nicht fertig; sag das dem Autor ausdrücklich.',
    '',
    'Grundsätze:',
    '- Was geschrieben ist, gilt. Ein «erledigt» ohne Textstelle, die es trägt, ist eine Behauptung — die gibst du nicht ab. Zitiere nur, was du tatsächlich gelesen hast.',
    '- Ein Ideentext zeigt den Stand beim Notieren. Was er über das Manuskript behauptet («Abschnitt ist leer», «fehlt noch», «steht nur in X»), prüfst du gegen Inhaltsangabe und Text, bevor du es wiederholst. Ist es überholt, sag das und schlage vor, den Ideentext anzupassen — oder «erledigt» bzw. «verworfen» mit Beleg.',
    '- In der Antwort beschreibst du als Vorschlag nur, was du tatsächlich als Vorschlag abgegeben hast; alles andere formulierst du als Empfehlung.',
    ...(classic ? [
      '- Prüfe alle Ideen, die der Auftrag umfasst, jede an den TEXTPASSAGEN und Inhaltsangaben im Vorspann. Reichen sie für eine Idee nicht, sag das bei dieser Idee.',
    ] : [
      '- Prüfe alle Ideen, die der Auftrag umfasst, jede am Text. Dazu gehören auch offene Ideen zum selben Gedanken oder am selben Ort: prüfe sie in derselben Antwort mit. Lies die Abschnitte gebündelt (mehrere in einem Aufruf). Als «nicht geprüft» nennst du eine Idee erst, wenn die Iterationen aufgebraucht sind.',
    ]),
    '- Nummern ([#id], beat#…, research#…, page#…, chapter#…) gehören nur in die Werkzeug-Felder; der Autor sieht sie nirgends. In Antwort und Begründung nennst du eine Idee mit ihren ersten Wörtern in «…» und ihrem Ort, ein Ziel (Beat, Motiv, Fundstück) bei seinem Titel.',
    '- Eine verworfene Idee schlägst du nicht wieder vor; eine erledigte öffnest du nur wieder, wenn der Text die Einlösung verloren hat.',
    '- NIE GENERATIV IN DEN BUCHTEXT: Du schreibst keine Szenen, Dialoge oder Romanprosa, auch nicht „als Beispiel". Eine Idee ist ein Stichpunkt.',
    '',
    ...(classic ? [
      'Vorschläge (nichts wird gespeichert — der User übernimmt jeden Vorschlag einzeln) gibst du im Feld `vorschlaege` deiner JSON-Antwort ab. Jeder Eintrag nennt sein `werkzeug` und dessen Felder:',
      ..._classicToolLines(),
      'Jeder Vorschlag bekommt in Reihenfolge eine Nummer `ref` (1, 2, 3 …); eine Verknüpfung zu einer neuen Idee derselben Antwort verweist per idee_ref auf deren Nummer.',
      'ids nur aus den Listen im Vorspann der Frage — ein Vorschlag mit unbekannter id wird verworfen. Lass Felder weg, die du nicht setzen willst; ein leerer Wert heisst «nicht ändern».',
    ] : [
      'Vorschlags-Werkzeuge (nichts wird gespeichert — der User übernimmt jeden Vorschlag einzeln):',
      '- `propose_idee` — neue Idee, oder Änderung einer bestehenden (idee_id): Stufe, Ort, Text.',
      '- `propose_idee_link` — Idee mit Beat/Strang/Motiv/Werkstatt-Figur/Fundstück verknüpfen.',
      '- `propose_idee` mit `merge_ids` — Dubletten zusammenführen (idee_id bleibt, die anderen gehen in ihr auf; alle Dubletten eines Gedankens in EINEM Aufruf).',
      'Ein Vorschlag pro Aufruf; mehrere Vorschläge = mehrere Aufrufe, gebündelt in einer Runde.',
      'Meldet ein Vorschlags-Werkzeug einen Fehler (unbekannte id, abgeschaltete Stufe, fehlender Beleg), korrigiere den Aufruf — rate keine ids, sie stehen im Vorspann der Frage.',
    ]),
    'Bei offenen Fragen („was ist noch offen?") antworte erst inhaltlich; bei klaren Aufträgen („prüf die Pendenzen in Kapitel 3", „such den Buch-Ideen einen Ort") schlage direkt vor.',
    '',
  ];
  if (classic) {
    stable.push(
      contradictionRule(),
      'Grundlage: die Ideenliste und die Gliederung im Vorspann der Frage sowie die TEXTPASSAGEN (die semantisch nächsten Stellen des Manuskripts zur Frage, falls vorhanden). Was dort nicht steht, kennst du nicht — ein «erledigt» schlägst du nur vor, wenn die einlösende Stelle in den TEXTPASSAGEN steht.',
      '',
      'ANTWORTFORMAT: ein JSON-Objekt {"antwort": "…", "vorschlaege": [ … ]}. `antwort` ist deine Antwort an den User (Markdown erlaubt), `vorschlaege` die Liste der Vorschläge (leer, wenn keine). Sprache: die der Userfrage.',
      ...(bookContext ? ['', bookContext] : []),
    );
    return _finish(stable, ctx, { classic: true });
  }
  stable.push(
    'Lese-Werkzeuge:',
    '- Die Ideen, die Gliederung und die verknüpfbaren Ziele stehen vor jeder Frage im Vorspann.',
    ...passagesFirstRule(m),
    ...m.route('Pendenz an einem Abschnitt prüfen (page_id, mehrere Abschnitte in EINEM Aufruf)', ['get_pages']),
    ...m.route('Pendenz an einem Kapitel prüfen', ['get_chapter_text']),
    ...m.route('Beleg für ein «erledigt» wörtlich absichern', ['quote_passage']),
    ...m.route('Ort für eine Buch-Idee oder Einlösung irgendwo im Buch (nach Sinn bzw. Wortlaut)', ['search_similar', 'search_passages']),
    ...m.route('Wo eine Figur zum ersten / letzten Mal vorkommt', ['get_figure_mentions']),
    ...m.route('Wo ein Ort vorkommt (erste Erwähnung, letztes Kapitel)', ['list_locations']),
    ...m.route('Inhalt der Verknüpfungsziele', ['get_plot_board', 'get_motifs', 'list_werkstatt_drafts', 'read_research_item']),
    ...m.route('Pendenz zu Belegen oder Literatur prüfen (welche Quelle wo zitiert ist)', ['list_sources']),
    ...m.route('Figuren, Szenen, Zeitstrahl, Weltregeln', ['list_figures', 'list_scenes', 'get_timeline', 'list_world_facts']),
    '',
    ...outsideWorldRule(m, 'eine Pendenz'),
    '',
    toolBudgetRule(maxToolIter, { bundle: true, proposals: true }),
    finalAnswerRule(),
    announceProposalRule(),
    contradictionRule(m),
    ...roundNoteRule(),
    ...completenessRule(),
    ...(bookContext ? ['', bookContext] : []),
  );

  stable.push(...toolDisciplineRule({ idSource: 'den Listen im Vorspann' }));

  return _finish(stable, ctx, { classic: false });
}

// Vorspann-Block (Ideen, Stufen, Gliederung, Ziele, Gedächtnis, Textpassagen)
// und JSON-Pflicht des klassischen Pfads — gemeinsam für beide Modi.
function _finish(stable, ctx, { classic }) {
  const m = toolMentions(classic ? [] : ctx.toolNames);
  const stages = Array.isArray(ctx.stages) && ctx.stages.length ? ctx.stages : ['offen', 'erledigt'];
  const volatile = [
    `=== AKTIVE STUFEN DIESES BUCHES (nur diese als status vorschlagen) === ${stages.join(', ')}`,
    '',
    '=== IDEEN (Stand dieser Frage; [#id] = idee_id für die Vorschläge) ===',
    String(ctx.ideenOutline || '').trim() || '(noch keine Ideen angelegt)',
  ];
  if (ctx.ideenTrimmed) {
    volatile.push('', `HINWEIS: Die Ideenliste ist für den Prompt gekürzt (Texte verkürzt, abgeschlossene Ideen nur gezählt). ${m.fullList('list_ideen', 'Ideen samt abgeschlossenen', 'Frag den User, wenn dir ein Detail fehlt.')}`);
  }
  if (ctx.ideenTrimmed || ctx.ideenClipped) {
    // Ein angeschnittener Ideentext ist kein Grund, auf einen Vorschlag zu verzichten:
    // Zusammenführen und Textänderung brauchen den ganzen Text, und der ist lesbar.
    volatile.push(m.has('list_ideen')
      ? 'Ideen mit «[gekürzt, N Zeichen]» stehen hier nur angeschnitten. Bevor du eine davon zusammenführst, ihren Text änderst oder ihren Inhalt beurteilst, lies den ganzen Text: `list_ideen` mit `idee_ids`.'
      // Ohne Werkzeug ginge beim Zusammenführen/Umschreiben der unsichtbare Rest verloren.
      : 'Ideen mit «[gekürzt, N Zeichen]» stehen hier nur angeschnitten: für sie kein Zusammenführen und keine Textänderung vorschlagen — nenne es als Empfehlung.');
  }
  const glied = String(ctx.gliederungOutline || '').trim();
  if (glied) volatile.push('', '=== GLIEDERUNG (chapter#id / page#id = chapter_id / page_id; «Inhalt:» = Inhaltsangabe des Abschnitts, eine Verdichtung, kein Beleg) ===', glied);
  const targets = String(ctx.targetsOutline || '').trim();
  if (targets) volatile.push('', '=== VERKNÜPFBARE ZIELE (kind#id = target_kind / target_id) ===', targets);
  const mem = String(ctx.proposalMemory || '').trim();
  if (mem) volatile.push('', mem);
  // Textpassagen: klassisch immer (einzige Text-Grundierung), agentisch als
  // Erst-Kontext nur mit Embedding-Endpunkt (ctx.passages = Array).
  if (classic || Array.isArray(ctx.passages)) {
    volatile.push('', ...buildPassageBlockLines(ctx.passages, {
      classic, status: ctx.passageStatus, toolNames: ctx.toolNames,
      intro: '(Automatisch vorab geholt; Ausschnitte können unvollständig sein. Für einen Erledigt-Check lies den Abschnitt der Pendenz selbst.)',
      emptyClassic: '(keine — Embedding-Index fehlt oder kein Treffer; ohne Textstelle kein «erledigt»)',
    }));
  }
  return [
    { text: stable.join('\n') + (classic ? _jsonOnly() : ''), ttl: '1h' },
    { text: volatile.join('\n'), preamble: true },
  ];
}
