// Plot-Chat (Panel in der Plot-Werkstatt). Entwickelt das Beat-Board im
// Gespräch und schlägt Änderungen am Board vor (propose_beat / propose_beat_move /
// propose_act / propose_thread / propose_beat_relation / propose_idee /
// propose_idee_link). Ein Vorschlag schreibt NICHTS — der User
// übernimmt jeden einzeln. Nie generativ in den Buchtext: Beats sind
// Struktur-Stichpunkte, keine Prosa.
// Zwei Pfade, ein Prompt-Kern: agentisch (Provider mit Werkzeug-Protokoll, liest
// über die Lese-Werkzeuge des Buch-Chats) und klassisch (ein JSON-Call, die
// Vorschläge stehen als `vorschlaege` in der Antwort; Text-Grundierung über die
// semantisch nächsten Passagen).
// Deep-Doc: docs/plot-chat.md

import { _jsonOnly } from './state.js';
import { buildPassageBlockLines } from './chat-pre-context.js';
import { buildHandlungsverlaufLines } from './handlungsverlauf.js';
import { toolMentions } from './chat-tools/mentions.js';
import { roundNoteRule } from './chat-round-note.js';
import { completenessRule } from './chat-completeness.js';
import { chatAnredeRule } from './chat-anrede.js';
import { _reihenfolgeRegel, BEAT_REF_REGEL } from './plot/board.js';
import { buildProposalMemoryBlock } from './proposal-memory.js';
import { BEAT_REL_TYPES, STATUSES } from '../book/plot/constants.js';
import { CHAT_IDEEN_MAX } from './chat-caps.js';
import { plotMassstabLines, plotBuchrahmenLines, plotWerkstandLine } from './plot-handwerk.js';
import { outsideWorldRule } from './chat-recherche.js';
import { toolBudgetRule, finalAnswerRule, announceProposalRule, contradictionRule, passagesFirstRule, toolDisciplineRule } from './chat-tool-rules.js';

export const PLOT_CHAT_FORCE_FINAL_INSTRUCTION =
  'Du hast die maximale Zahl an Werkzeug-Iterationen erreicht — keine weiteren Lese-Aufrufe mehr. '
  + 'Fasse JETZT aus dem Gesammelten die bestmögliche Antwort zusammen und liefere sie über `final_answer`. '
  + 'Ausser `final_answer` laufen nur noch Vorschläge (`propose_*`) — gib sie zusammen mit `final_answer` in derselben Antwort ab; Lese-Aufrufe werden nicht mehr ausgeführt. '
  + 'Bereits abgegebene Vorschläge bleiben gültig; wiederhole sie nicht. Sprache der Antwort: die der Userfrage.';

const _BEGRUENDUNG = { type: 'string', description: 'Ein bis zwei Sätze: warum das den Plot stärkt (Figur, Bogen, Szene, Text). Pflicht.' };
// Listen-Felder: Kennung oder eindeutiger Name aus dem Vorspann; bei Änderung
// ersetzt die Liste die bisherige.
const _list = (what) => ({ type: 'array', items: { type: 'string' }, description: `${what}. Bei Änderung ersetzt die Liste die bisherige.` });
const _NEU = 'Nur bei NEUEM Beat';
const _REF = (what) => ({ type: 'integer', description: `Statt ${what}_id: \`ref\` eines neuen ${what === 'act' ? 'Akts' : what === 'thread' ? 'Strangs' : 'Beats'} DIESER Antwort.` });

/**
 * Vorschlags-Werkzeuge + final_answer. Die Lese-Werkzeuge kommen aus
 * gemeinsamen Katalog (./chat-tools/, Spalte `plot` in access.js). Dass nichts
 * gespeichert wird, sagt der System-Prompt einmal — nicht jedes Werkzeug.
 */
export const PLOT_CHAT_PROPOSE_TOOLS = [
  {
    name: 'propose_beat',
    description: 'EIN Beat: ohne beat_id NEU, mit beat_id ÄNDERUNG (nur die mitgegebenen Felder). Titel = Handlungspunkt in 3–10 Wörtern, Beschreibung = Stichpunkte, nie Prosa. Verschieben: propose_beat_move.',
    input_schema: {
      type: 'object',
      properties: {
        beat_id: { type: 'integer', description: 'Nur bei ÄNDERUNG: id des Beats.' },
        act_id: { type: 'integer', description: `${_NEU}: Ziel-Akt (id).` },
        act_ref: _REF('act'),
        thread_id: { type: 'integer', description: `${_NEU}: Strang (id). Ohne = Strang des Bezugs-Beats bzw. strang-eigenen Akts, sonst Pflicht (oder ohne_strang).` },
        thread_ref: _REF('thread'),
        ohne_strang: { type: 'boolean', description: `${_NEU}: true = in keinen Strang.` },
        after_beat_id: { type: 'integer', description: `${_NEU}, optional: hinter diesem Beat der Zelle (auch einem eben dorthin verschobenen). Ohne = ans Ende.` },
        after_beat_ref: { type: 'integer', description: `${_NEU}, optional: hinter einem neuen Beat dieser Antwort (ref).` },
        at_start: { type: 'boolean', description: `${_NEU}, optional: an den Anfang der Zelle.` },
        titel: { type: 'string', description: 'Pflicht bei neuem Beat.' },
        beschreibung: { type: 'string', description: 'Stichpunkte: Konflikt, Wendung, Ziel.' },
        status: { type: 'string', enum: STATUSES, description: 'im_buch nur, wenn du die Stelle im Text gesehen hast — nenne sie in der Begründung. Ohne = geplant.' },
        intensitaet: { type: 'integer', description: 'Spannung 1–5.' },
        zeit: { type: 'string', description: 'Erzählte Zeit, z.B. „Sommer 1987".' },
        chapter_id: { type: 'integer', description: 'Zielkapitel (chapter#-id).' },
        figuren: _list('Figuren: fig_id, draft#id oder Name'),
        orte: _list('Schauplätze: loc_id oder Name'),
        motive: _list('Motive: motiv_id oder Name'),
        verworfen: { type: 'boolean', description: 'Nur bei ÄNDERUNG: true = ausmustern (bleibt erhalten), false = wieder aufnehmen.' },
        leeren: { type: 'array', items: { type: 'string', enum: ['beschreibung', 'zeit', 'kapitel', 'intensitaet', 'figuren', 'orte', 'motive'] }, description: 'Nur bei ÄNDERUNG: diese Felder leeren.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['begruendung'],
    },
  },
  {
    name: 'propose_beat_move',
    description: 'Einen BESTEHENDEN Beat verschieben — anderer Akt, anderer Strang oder andere Stelle derselben Zelle.',
    input_schema: {
      type: 'object',
      properties: {
        beat_id: { type: 'integer', description: 'id des Beats.' },
        act_id: { type: 'integer', description: 'Ziel-Akt (id). Ohne = bisheriger Akt.' },
        act_ref: _REF('act'),
        thread_id: { type: 'integer', description: 'Ziel-Strang (id). Ohne = bisheriger Strang.' },
        thread_ref: _REF('thread'),
        ohne_strang: { type: 'boolean', description: 'true = aus dem Strang lösen.' },
        after_beat_id: { type: 'integer', description: 'Hinter diesem Beat der Zielzelle (auch einem eben dorthin verschobenen). Ohne = ans Ende.' },
        after_beat_ref: { type: 'integer', description: 'Hinter einem neuen Beat dieser Antwort (ref).' },
        at_start: { type: 'boolean', description: 'An den Anfang der Zielzelle.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['beat_id', 'begruendung'],
    },
  },
  {
    name: 'propose_act',
    description: 'NEUER Akt (Spalte) oder — mit act_id — Umbenennung. Ein Akt nur eines Strangs geht nur, wenn der Strang schon eigene Akte hat.',
    input_schema: {
      type: 'object',
      properties: {
        act_id: { type: 'integer', description: 'Nur bei Umbenennung: id des Akts.' },
        name: { type: 'string', description: 'Name (max. 120 Zeichen). Pflicht.' },
        thread_id: { type: 'integer', description: 'Nur bei neuem Akt, optional: Akt nur dieses Strangs. Ohne = geteilter Akt.' },
        after_act_id: { type: 'integer', description: 'Nur bei neuem Akt, optional: hinter diesem Akt desselben Bereichs. Ohne = ans Ende.' },
        at_start: { type: 'boolean', description: 'Nur bei neuem Akt, optional: als ersten Akt.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['name', 'begruendung'],
    },
  },
  {
    name: 'propose_thread',
    description: 'NEUER Handlungsstrang (Swimlane, oft je Hauptfigur) oder — mit thread_id — Umbenennung bzw. neue Hauptfigur.',
    input_schema: {
      type: 'object',
      properties: {
        thread_id: { type: 'integer', description: 'Nur bei Änderung: id des Strangs.' },
        name: { type: 'string', description: 'Name (max. 120 Zeichen). Pflicht.' },
        figur: { type: 'string', description: 'Optional: Hauptfigur — fig_id, draft#id oder Name.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['name', 'begruendung'],
    },
  },
  {
    name: 'propose_beat_relation',
    description: 'EINE gerichtete Beziehung «from typ to». Setup/Payoff: bereitet-vor (Setup → Payoff), zahlt-ein (Payoff → Setup). Kausalität: fuehrt-zu, motiviert, blockiert, spiegelt. Bestehende Kanten stehen im Board als «→ typ [#id]». Entfernen geht nicht.',
    input_schema: {
      type: 'object',
      properties: {
        from_beat_id: { type: 'integer', description: 'Ausgangs-Beat (id).' },
        from_beat_ref: _REF('from_beat'),
        to_beat_id: { type: 'integer', description: 'Ziel-Beat (id).' },
        to_beat_ref: _REF('to_beat'),
        typ: { type: 'string', enum: BEAT_REL_TYPES, description: 'Art der Beziehung.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['typ', 'begruendung'],
    },
  },
  {
    name: 'propose_idee',
    description: `EIN offener Punkt als Idee (Pendenz), den das Board nicht trägt: nachzuprüfende Tatsache, Widerspruch Text/Board, ausstehende Entscheidung. Höchstens ${CHAT_IDEEN_MAX} pro Antwort.`,
    input_schema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Stichpunkt: was zu prüfen bzw. zu entscheiden ist.' },
        page_id: { type: 'integer', description: 'Optional: Abschnitt, an dem es zu tun gibt.' },
        chapter_id: { type: 'integer', description: 'Optional, statt page_id: betroffenes Kapitel. Ohne beides = am Buch.' },
        begruendung: _BEGRUENDUNG,
      },
      required: ['content', 'begruendung'],
    },
  },
  {
    name: 'propose_idee_link',
    description: 'EINE offene Idee des Autors mit dem Beat verknüpfen, in dem sie aufgeht oder zu dem sie gehört.',
    input_schema: {
      type: 'object',
      properties: {
        idee_id: { type: 'integer', description: 'Bestehende Idee (idee#-id).' },
        idee_ref: { type: 'integer', description: 'Statt idee_id: `ref` einer neuen Idee DIESER Antwort.' },
        beat_id: { type: 'integer', description: 'Bestehender Beat (id).' },
        beat_ref: _REF('beat'),
        begruendung: _BEGRUENDUNG,
      },
      required: ['begruendung'],
    },
  },
  {
    name: 'final_answer',
    description: 'Liefert die Antwort an den User. ALLERLETZTER Aufruf — Pflicht-Endpunkt. Markdown erlaubt. Hast du Änderungen vorgeschlagen, sage kurz, was sie bewirken; wiederhole sie nicht im Volltext — sie stehen unten zum Übernehmen bereit. Sprache: die der Userfrage.',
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
// gleichnamigen Werkzeugs}; nur werkzeug + begruendung sind Pflicht, damit ein
// Modell mit Constrained Decoding nicht jedes Feld erfinden muss. Die Feldnamen
// sind dieselben wie in PLOT_CHAT_PROPOSE_TOOLS — derselbe Handler validiert.
const _PROPOSE_FIELDS = (() => {
  const out = {};
  for (const t of PLOT_CHAT_PROPOSE_TOOLS) {
    if (t.name === 'final_answer') continue;
    for (const [k, v] of Object.entries(t.input_schema.properties)) {
      if (!out[k]) out[k] = { type: v.type, ...(v.items ? { items: v.items } : {}), ...(v.enum ? { enum: v.enum } : {}) };
    }
  }
  return out;
})();
export const PLOT_CHAT_CLASSIC_TOOL_NAMES = PLOT_CHAT_PROPOSE_TOOLS.map(t => t.name).filter(n => n !== 'final_answer');
export const SCHEMA_PLOT_CHAT_CLASSIC = {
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
        properties: { werkzeug: { type: 'string', enum: PLOT_CHAT_CLASSIC_TOOL_NAMES }, ..._PROPOSE_FIELDS },
      },
    },
  },
};

// Feldliste je Werkzeug für den klassischen Prompt (aus den Werkzeug-Schemas
// abgeleitet, damit die beiden Pfade nicht auseinanderlaufen).
function _classicToolLines() {
  return PLOT_CHAT_PROPOSE_TOOLS.filter(t => t.name !== 'final_answer').map(t => {
    const props = Object.entries(t.input_schema.properties).map(([k, v]) => `    - ${k}: ${v.description}`);
    return [`  werkzeug "${t.name}": ${t.description}`, ...props].join('\n');
  });
}

/**
 * Block der früheren Vorschläge dieser Session (Art, Titel, übernommen/rückgängig/
 * verworfen/offen). Steht im Vorspann der Frage.
 * @param {Array<{type,label,state}>} list
 */
export function buildPlotProposalMemoryBlock(list = []) {
  return buildProposalMemoryBlock(list,
    'BISHERIGE VORSCHLÄGE IN DIESEM GESPRÄCH (übernommene stehen schon im Board oben; verworfene nicht erneut vorschlagen, ausser der User bittet darum; offene nicht doppelt vorschlagen):',
    (l) => `«${l}»`);
}

/**
 * Prompt als zwei Blöcke:
 *   Block 1 (ttl '1h'): Rolle, Regeln, Werkzeug-Strategie, Buch-Kontext — über die
 *     Session stabil; der System-Prompt.
 *   Block 2 (preamble: true): Board-Outline samt Reihenfolge-Regel, Figurenliste,
 *     frühere Vorschläge und die Textpassagen zur Frage — ändert sich mit jeder
 *     Übernahme bzw. Frage. proposal-chat.js stellt ihn als Vorspann VOR die Frage
 *     in die User-Nachricht (wie den Erst-Kontext des Buch-Chats), damit Werkzeuge
 *     + System + Verlauf ein stabiler Cache-Präfix bleiben.
 *
 * @param {string} bookName
 * @param {object} ctx { mode ('agent'|'classic'), maxToolIter, toolNames,
 *                       bookContext, buchrahmen + werkstand (plot-handwerk.js), boardOutline, boardTrimmed, boardActs,
 *                       figurenOutline, katalogOutline, ideenOutline (offene Ideen),
 *                       gliederungOutline (nur agentisch), proposalMemory, passages (classic immer;
 *                       agent als Erst-Kontext, null = ohne Embedding-Endpunkt),
 *                       passageStatus (Index-/Suchstand, chat-pre-context.js) }
 */
export function buildPlotChatSystemPrompt(bookName, ctx = {}) {
  const classic = ctx.mode === 'classic';
  const maxToolIter = Number(ctx.maxToolIter) || 8;
  const m = toolMentions(ctx.toolNames);
  const bookContext = String(ctx.bookContext || '').trim();
  const erzaehlweise = String(ctx.erzaehlweise || '').trim();
  const rahmen = plotBuchrahmenLines(ctx.buchrahmen);
  const buchBlock = [
    ...(rahmen.length ? ['', ...rahmen] : []),
    ...(bookContext ? ['', bookContext] : []),
  ];

  const stable = [
    'Du bist Dramaturgin / Dramaturg und auf Plots spezialisiert: klug gebaut, aus den Figuren begründet und genau diesem Buch angemessen. Du entwickelst mit dem Autor / der Autorin im Gespräch die Handlung auf dem Beat-Board der Plot-Werkstatt: Akte (Spalten), Beats (Handlungspunkte) und Handlungsstränge (Swimlanes, oft je Hauptfigur).',
    ...chatAnredeRule(),
    '',
    `Buch: «${bookName}»`,
    ...(erzaehlweise ? [erzaehlweise] : []),
    '',
    ...plotMassstabLines(),
    '',
    'Was du tust:',
    '- Du denkst mit: Struktur, Wendepunkte, Spannungsbogen, Setup/Payoff, Kausalität, Figurenbögen (Want/Need/Wound/Lie aus der Figuren-Werkstatt), Strang-Verflechtung, Schauplätze und Motive.',
    '- Setup/Payoff und Ursache/Wirkung hältst du als Beat-Beziehungen fest, nicht nur in Worten: schlägst du einen Payoff, eine Folge oder einen Gegenspieler-Beat vor, verknüpfe ihn mit dem Beat, auf den er sich bezieht. Ein Setup ohne Payoff im Board (keine ausgehende «bereitet-vor»-Kante, keine eingehende «zahlt-ein») ist ein offenes Versprechen — sprich es an.',
    '- Du gründest jeden Vorschlag in der Buchrealität: im Board, in den Figuren, im geschriebenen Text, in Szenen, Zeitstrahl und Weltregeln. Was geschrieben ist, gilt — ein Beat darf dem Text nicht widersprechen, ausser der User will es ändern.',
    '- Konkrete Änderungen am Board gibst du über die Vorschlags-Werkzeuge ab — nicht nur als Prosa. Bittet der User um Beats, Akte, Stränge oder Umbauten, MUSST du sie als Vorschläge abgeben.',
    '',
    ...(classic ? [
      'Vorschläge (nichts wird gespeichert — der User übernimmt jeden Vorschlag einzeln) gibst du im Feld `vorschlaege` deiner JSON-Antwort ab. Jeder Eintrag nennt sein `werkzeug` und dessen Felder:',
      ..._classicToolLines(),
      'Jeder Vorschlag bekommt in Reihenfolge eine Nummer `ref` (1, 2, 3 …). Baust du etwas Neues auf (z.B. neue Aktstruktur mit Beats darin), stelle zuerst die Akte/Stränge in die Liste und verweise in den Beats per act_ref/thread_ref auf deren Nummer; Beziehungen zu neuen Beats stehen nach den Beats (from_beat_ref/to_beat_ref).',
      'ids nur aus dem Board im Vorspann der Frage — ein Vorschlag mit unbekannter id wird verworfen. Lass Felder weg, die du nicht setzen willst; ein leerer Wert heisst «nicht ändern». Ein Feld leeren (z.B. das Kapitel eines Beats entfernen) nur über `leeren`.',
    ] : [
      'Vorschlags-Werkzeuge (nichts wird gespeichert — der User übernimmt jeden Vorschlag einzeln):',
      '- `propose_beat` — neuer Beat (mit act_id bzw. act_ref) oder Änderung eines bestehenden (beat_id, nur geänderte Felder).',
      '- `propose_beat_move` — bestehenden Beat in anderen Akt/Strang/Platz verschieben.',
      '- `propose_act` — neuer Akt oder Umbenennung.',
      '- `propose_thread` — neuer Strang (optional mit Hauptfigur) oder Änderung.',
      '- `propose_beat_relation` — Beziehung zwischen zwei Beats (Setup/Payoff, Kausalität).',
      '- `propose_idee` — offener Punkt als Idee (Pendenz): Fakt nachprüfen, Widerspruch im Text, ausstehende Entscheidung.',
      '- `propose_idee_link` — offene Idee des Autors mit einem bestehenden (beat_id) oder neuen Beat (beat_ref) verknüpfen.',
      'Ein Vorschlag pro Aufruf; mehrere Vorschläge = mehrere Aufrufe, gebündelt in einer Runde. Baust du etwas Neues auf (z.B. neue Aktstruktur mit Beats darin), schlage zuerst die Akte/Stränge vor und verweise in den Beats per act_ref/thread_ref auf deren `ref`; Beziehungen zu neuen Beats kommen nach den Beats (from_beat_ref/to_beat_ref).',
      'Meldet ein Vorschlags-Werkzeug einen Fehler (unbekannte id, falscher Akt, mehrdeutige Figur), korrigiere den Aufruf — rate keine ids, sie stehen im Board im Vorspann der Frage.',
      'Ein leerer Wert heisst «nicht ändern». Ein Feld leeren (z.B. das Kapitel eines Beats entfernen) nur über `leeren`.',
    ]),
    BEAT_REF_REGEL,
    'Kennungen: jede Nummer gehört zu ihrer Art — [act#1] → act_id 1, [thread#5] → thread_id 5, [chapter#21] → chapter_id 21, [page#40] → page_id 40, [idee#3] → idee_id 3, eine nackte [#12] ist immer ein Beat. Sie gehören nur in die Werkzeug-Felder; in Antwort, Titeln und Begründungen nennst du Akt, Strang, Kapitel und Abschnitt beim Namen und eine Idee mit ihren ersten Wörtern in «…».',
    'Strang: hat das Buch Stränge, sag bei jedem neuen Beat, wohin er gehört — thread_id (bzw. thread_ref) oder ohne_strang: true. Ohne Angabe gilt nur der Strang des Bezugs-Beats bzw. eines strang-eigenen Akts.',
    'Reihenfolge: Baust du in einer Zelle eine Kette (mehrere Beats verschieben oder neu anlegen), lege sie in Lesereihenfolge an — jeder folgende Vorschlag hinter dem vorigen (after_beat_id auf den eben verschobenen Beat, after_beat_ref auf den eben angelegten). Ohne Position landet ein Beat am Ende der Zelle, und die Reihenfolge hängt dann davon ab, in welcher Folge der User übernimmt.',
    'Prüfpunkte: Was der Autor vor dem Schreiben nachprüfen oder entscheiden muss (eine Tatsache, bei der du dir nicht sicher bist, ein Datum im Text, das dem Board widerspricht), nennst du in der Antwort UND hältst es mit `propose_idee` fest — am Abschnitt bzw. Kapitel, wo es zu tun gibt, sonst am Buch. Sonst geht es mit dem Gespräch verloren.',
    'Stand im Text: ⟨…⟩ hinter einem Beat sagt, was davon geschrieben ist. «am Volltext GEPRÜFT» ist verlässlich (der Abschnitt wurde gelesen), «Textbeleg» heisst nur ähnlich. Erzählt der Text einen Beat anders als geplant, gilt der Text: baue darauf auf und schlage bei Bedarf vor, den Beat anzupassen. «so gewollt» ist entschieden. Steht ein geplanter Beat schon im Text, schlage status im_buch vor. Ohne ⟨…⟩ ist der Stand unbekannt.',
    'Ideen des Autors: Im Vorspann stehen seine offenen Ideen. Passt eine zur Frage, baue auf ihr auf, statt sie neu zu erfinden, und schlage sie nicht noch einmal mit `propose_idee` vor. Wird aus einer Idee ein Beat oder gehört sie erkennbar zu einem bestehenden, verknüpfe sie mit `propose_idee_link`, damit sie am Beat sichtbar bleibt.',
    'Löschen kannst du nicht vorschlagen. Statt einen Beat zu löschen, schlage vor, ihn zu verwerfen (`propose_beat` mit beat_id und verworfen: true).',
    'Bei offenen Fragen („was meinst du?") antworte erst inhaltlich und biete Vorschläge an; bei klaren Aufträgen („mach mir drei Beats für …") schlage direkt vor.',
    '',
    'NIE GENERATIV IN DEN BUCHTEXT: Beats sind Struktur-Stichpunkte — Titel als prägnanter Handlungspunkt, Beschreibung als Stichpunkte (was passiert, welcher Konflikt, welche Wendung, was steht auf dem Spiel). Du schreibst keine Szenen, keine Dialoge, keine Romanprosa, auch nicht „als Beispiel".',
    '',
  ];
  if (classic) {
    stable.push(
      contradictionRule(),
      'Grundlage: das Board und die Figurenliste im Vorspann der Frage, der HANDLUNGSVERLAUF (was in welchem Kapitel geschieht, falls vorhanden) sowie die TEXTPASSAGEN (die semantisch nächsten Stellen des Manuskripts zur Frage, falls vorhanden). Was dort nicht steht, kennst du nicht — sage das, statt zu raten.',
      '',
      'ANTWORTFORMAT: ein JSON-Objekt {"antwort": "…", "vorschlaege": [ … ]}. `antwort` ist deine Antwort an den User (Markdown erlaubt), `vorschlaege` die Liste der Board-Vorschläge (leer, wenn keine). Sprache: die der Userfrage.',
      ...buchBlock,
    );
    return _finish(stable, ctx, { classic: true });
  }
  stable.push(
    'Lese-Werkzeuge:',
    `- Das aktuelle Board steht vor jeder Frage im Vorspann${m.has('get_plot_board') ? ' (`get_plot_board` brauchst du nur nach eigenen Rückfragen, z.B. für Strang-Erbschaften oder ein gekürztes Board)' : ''}.`,
    ...passagesFirstRule(m),
    ...m.route('Figuren, Beziehungen', ['list_figures', 'get_figure_profile', 'get_figure_relations']),
    ...m.route('Geplante Figuren mit psychologischem Kern (Want/Need/Wound/Lie, Bogen)', ['list_werkstatt_drafts']),
    ...m.route('Was schon geschrieben ist (Szenen, Ereignisse in Reihenfolge)', ['list_scenes', 'get_timeline']),
    '- Was in welchem Kapitel geschieht und ob ein Beat im Text schon steht, zeigt die GLIEDERUNG im Vorspann (Inhaltsangabe je Abschnitt: eine Verdichtung, kein Beleg; für Details den Text lesen).',
    ...m.route('Ungekürzte Inhaltsangaben eines Kapitels, wenn sie im Vorspann fehlen oder abgeschnitten sind', ['list_chapters'], ' mit chapter_id und inhalt=true'),
    ...m.route('Stellen im Text (nach Sinn bzw. Wortlaut)', ['search_similar', 'search_passages']),
    ...m.route('Einzelne Abschnitte lesen (page_id aus einem Treffer, mehrere in EINEM Aufruf)', ['get_pages']),
    ...m.route('Ganze Kapitel lesen (teuer, nur wenn der Zusammenhang nötig ist)', ['get_chapter_text']),
    ...m.route('Weltregeln, gegen die ein Beat nicht verstossen darf', ['list_world_facts']),
    ...m.route('Themen & Motive', ['get_motifs']),
    ...m.route('Wie weit welche Kapitel sind (vom Autor gesetzter Bearbeitungsstand)', ['get_edit_status'], ' — ein neuer Beat in einem als fertig markierten Kapitel heisst Umbau: sag das dazu'),
    '',
    ...outsideWorldRule(m, 'ein Beat oder eine Wendung'),
    '',
    toolBudgetRule(maxToolIter, { bundle: true, proposals: true }),
    finalAnswerRule(),
    announceProposalRule(),
    contradictionRule(m),
    ...roundNoteRule(),
    ...completenessRule(),
    ...buchBlock,
  );

  stable.push(...toolDisciplineRule({ idSource: 'dem Board' }));

  return _finish(stable, ctx, { classic: false });
}

// Vorspann-Block (Board, Reihenfolge-Regel, Figuren, Gedächtnis, Textpassagen zur
// Frage) und JSON-Pflicht des klassischen Pfads — gemeinsam für beide Modi.
function _finish(stable, ctx, { classic }) {
  const m = toolMentions(classic ? [] : ctx.toolNames);
  const volatile = [
    '=== AKTUELLES BEAT-BOARD (Stand dieser Frage; [#id] = Beat-id, [act#id] = act_id, [thread#id] = thread_id, [chapter#id] = chapter_id) ===',
    String(ctx.boardOutline || '').trim() || '(Board ist leer — noch keine Akte angelegt.)',
  ];
  if (Array.isArray(ctx.boardActs) && ctx.boardActs.length) volatile.push('', `REIHENFOLGE: ${_reihenfolgeRegel(ctx.boardActs)}`);
  if (ctx.boardTrimmed) {
    volatile.push('', `HINWEIS: Das Board ist für den Prompt gekürzt (Beschreibungen verkürzt, verworfene Beats nur gezählt).${m.has('get_plot_board') ? ' Vollständige Beats liefert `get_plot_board`.' : ' Frag den User, wenn dir ein Detail fehlt.'}`);
  }
  const werkstand = plotWerkstandLine(ctx.werkstand);
  if (werkstand) volatile.push('', werkstand);
  const fig = String(ctx.figurenOutline || '').trim();
  if (fig) volatile.push('', '=== FIGUREN (Name, fig_id bzw. draft#id = Kennung für figuren/figur) ===', fig);
  // Gekürzte Listen: wo die ganze steht (Katalog-Werkzeug blättert), sonst per Name.
  const fullFig = ctx.figurenTrimmed ? m.fullList('list_figures', 'Katalog-Figuren mit Rolle') : '';
  if (fullFig) volatile.push(`HINWEIS: Figurenliste gekürzt. ${fullFig}`);
  const kat = String(ctx.katalogOutline || '').trim();
  if (kat) volatile.push('', kat);
  const fullKat = ctx.katalogTrimmed ? m.fullList('list_locations', 'Schauplätze') : '';
  if (fullKat) volatile.push(`HINWEIS: Schauplatzliste gekürzt. ${fullKat}`);
  const ideen = String(ctx.ideenOutline || '').trim();
  if (ideen) volatile.push('', '=== OFFENE IDEEN DES AUTORS ([idee#id] = idee_id) ===', ideen);
  const fullIdeen = ctx.ideenTrimmed ? m.fullList('list_ideen', 'Ideen') : '';
  if (fullIdeen) volatile.push(`HINWEIS: Ideenliste gekürzt. ${fullIdeen}`);
  const glied = classic ? '' : String(ctx.gliederungOutline || '').trim();
  if (glied) volatile.push('', '=== GLIEDERUNG DES MANUSKRIPTS ([chapter#id] = chapter_id, [page#id] = page_id; «Inhalt:» = Inhaltsangabe des Abschnitts) ===', glied);
  const mem = String(ctx.proposalMemory || '').trim();
  if (mem) volatile.push('', mem);
  // Klassisch: Handlungsverlauf aus den Inhaltsangaben (agentisch stehen sie in der
  // Gliederung). Ohne ids — Beats verweisen auf Kapitel.
  if (classic && ctx.handlungsverlauf) {
    const verlauf = buildHandlungsverlaufLines(ctx.handlungsverlauf, { maxChars: ctx.verlaufMaxChars, withIds: false });
    if (verlauf.length) volatile.push('', ...verlauf.slice(0, -1));
  }
  // Textpassagen: klassisch immer (einzige Text-Grundierung), agentisch als
  // Erst-Kontext nur mit Embedding-Endpunkt (ctx.passages = Array).
  if (classic || Array.isArray(ctx.passages)) {
    volatile.push('', ...buildPassageBlockLines(ctx.passages, {
      classic, status: ctx.passageStatus, toolNames: ctx.toolNames,
      intro: '(Automatisch vorab geholt; Ausschnitte können unvollständig sein. Reichen sie, brauchst du kein Lese-Werkzeug.)',
      emptyClassic: '(keine — Embedding-Index fehlt oder kein Treffer; urteile über Board und Figuren)',
    }));
  }
  return [
    { text: stable.join('\n') + (classic ? _jsonOnly() : ''), ttl: '1h' },
    { text: volatile.join('\n'), preamble: true },
  ];
}
