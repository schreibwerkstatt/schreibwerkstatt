// Komplettanalyse, Delta-Lauf: nur die geänderten Abschnitte gegen den Bestand abgleichen.
// Das Modell bekommt die Abschnitte im Volltext, dazu alles, was der Katalog zu genau
// diesen Abschnitten führt, und meldet ausschliesslich Unterschiede: neu, geändert, weg.
// Was es nicht erwähnt, bleibt. Verweise laufen über Kennungen, nie über Namen:
//   A<page_id> Abschnitt · K<figures.id> Figur · O<locations.id> Schauplatz ·
//   S<figure_scenes.id> Szene · E<figure_events.id> Ereignis · F<world_facts.id> Fakt ·
//   M<songs.id> Song · B<figure_relations.id> Beziehung
//
// Eigener System-Prompt (SYSTEM_KOMPLETT_DELTA) und eigenes Schema: beides steht NICHT in
// KOMPLETT_EXTRACT_VERSION — eine Änderung hier darf den Extraktions-Cache des Volllaufs
// nicht verwerfen. Feld-Schemas und Regeln kommen aus schema-strings.js, damit ein
// Eintrag aus dem Delta-Lauf aussieht wie einer aus dem Volllauf.
import { _jsonOnly } from '../state.js';
import { xmlAttr } from '../book-text-format.js';
import { pairSide } from './konsolidierung.js';
import {
  RELATION_TYPES_PROMPT, FIGUREN_STAMM_SCHEMA, figurenBasisRules, ORTE_SCHEMA, ORTE_RULES,
  SONGS_SCHEMA, SONGS_RULES, FAKTEN_RULES, _schemaBody, EREIGNIS_RULES_GEMEINSAM,
  SZENE_TITEL_SPEC, SZENE_KOMMENTAR_SPEC, SZENE_TITEL_RULE, SZENE_KOMMENTAR_RULE,
  SZENE_DEFINITION_RULE, SZENEN_SCHNITT_BESTAND, SZENE_WERTUNG_RULE,
} from './schema-strings.js';

/** Felder, die der Delta-Lauf an einer Bestandsfigur / einem Bestandsort ändern darf.
 *  `name` nur, wo bisher eine Rollenbezeichnung steht. Identität (Typ, Präsenz) und buchweite Urteile (arc) bleiben dem Volllauf: sie
 *  lassen sich an ein paar Abschnitten nicht beurteilen. */
export const DELTA_FIGUR_FELDER = ['beruf', 'wohnadresse', 'geburtstag', 'aeusseres', 'stimme', 'hintergrund',
  'rolle', 'motivation', 'konflikt', 'beschreibung', 'sozialschicht', 'name'];
export const DELTA_ORT_FELDER = ['beschreibung', 'stimmung', 'land'];

const _ABSCHNITT = '"abschnitt": "Kennung des Abschnitts, in dem es steht (Wert von id, z.B. A12)"';
const _DATUM = `"datum": "Original-Datum-Notation", "datum_label": "lesbarer Original-String",
        "datum_year": 1850, "datum_month": null, "datum_day": null,
        "datum_ende_year": null, "datum_ende_month": null, "datum_ende_day": null,
        "story_tag": null, "datum_unsicher": false`;

const _SCHEMA = `Antworte mit diesem JSON-Schema:
{
  "neu": {
    ${_schemaBody(FIGUREN_STAMM_SCHEMA)},
    ${_schemaBody(ORTE_SCHEMA)},
    ${_schemaBody(SONGS_SCHEMA)},
    "szenen": [
      { ${_ABSCHNITT}, "titel": "${SZENE_TITEL_SPEC}", "wertung": "stark|mittel|schwach", "kommentar": "${SZENE_KOMMENTAR_SPEC}",
        "figuren": ["K12", "fig_1"], "orte": ["O7", "ort_1"], "nach": "Kennung der Bestandsszene, hinter der sie spielt (z.B. S5); leer wenn sie die erste ihres Abschnitts ist" }
    ],
    "ereignisse": [
      { ${_ABSCHNITT}, "ereignis": "Was passierte – neutral formuliert", "typ": "persoenlich|extern", "subtyp": "Wert aus der Liste unten",
        ${_DATUM},
        "figuren": [{ "id": "K12", "bedeutung": "Bedeutung für diese Figur (1 Satz, leer wenn nicht klar)" }] }
    ],
    "fakten": [
      { ${_ABSCHNITT}, "kategorie": "figur|ort|objekt|organisation|technik|regel|kultur|historie|zeit|soziolekt|ereignis|sonstiges",
        "subjekt": "Über wen/was geht es", "fakt": "Was genau behauptet wird (1 Satz)" }
    ],
    "beziehungen": [
      { ${_ABSCHNITT}, "von": "K12", "zu": "fig_1", "typ": "${RELATION_TYPES_PROMPT}", "machtverhaltnis": 0, "naehe": 0, "beschreibung": "1 Satz" }
    ]
  },
  "geaendert": {
    "figuren": [{ "id": "K12", "feld": "${DELTA_FIGUR_FELDER.join('|')}", "wert": "neuer Wert des ganzen Feldes", "grund": "was der Text jetzt anders sagt (1 Satz)", ${_ABSCHNITT} }],
    "orte": [{ "id": "O7", "feld": "${DELTA_ORT_FELDER.join('|')}", "wert": "neuer Wert des ganzen Feldes", "grund": "1 Satz", ${_ABSCHNITT} }],
    "szenen": [{ "id": "S5", "…": "alle Felder wie unter neu.szenen, ohne nach" }],
    "ereignisse": [{ "id": "E9", "…": "alle Felder wie unter neu.ereignisse" }],
    "fakten": [{ "id": "F3", "…": "alle Felder wie unter neu.fakten" }],
    "beziehungen": [{ "id": "B8", "…": "alle Felder wie unter neu.beziehungen" }]
  },
  "weg": [{ "id": "S5", "grund": "warum der Text das nicht mehr hergibt (1 Satz)" }],
  "songs_im_text": [{ "id": "M4", ${_ABSCHNITT}, "figuren": [{ "id": "K12", "rolle": "spielt|singt|komponiert|hört|erwähnt" }] }]
}`;

const _REGELN = `Abgleich-Regeln (gehen allen folgenden Regeln vor):
- Die Antwort enthält immer alle Bereiche und Listen des Schemas. Leere Listen als [] ausgeben, nie weglassen. «…» im Schema steht für die ausgeschriebenen Felder des genannten Bereichs und kommt in der Antwort nicht vor.
- <bestand> ist der Katalog zu genau diesen Abschnitten, erhoben an einer FRÜHEREN Fassung ihres Texts. Prüfe jeden Eintrag gegen den heutigen Text und melde nur, was nicht mehr stimmt oder fehlt.
- Was noch stimmt, NICHT ausgeben – auch nicht sinngleich, schöner formuliert oder unter «neu». Ein nicht erwähnter Eintrag bleibt, wie er ist. Sind alle Einträge aktuell, sind alle Listen leer; das ist ein gültiges Ergebnis.
- «geaendert»: derselbe Eintrag, aber der Text sagt heute sachlich etwas anderes (andere Beteiligte, anderer Ort, anderes Datum, anderer Verlauf). Eine bloss andere Formulierung im Text ist keine Änderung.
- «weg»: nur S-, E- und F-Kennungen aus <bestand>, und nur wenn keiner der gezeigten Abschnitte den Eintrag noch belegt. Steht er jetzt in einem anderen gezeigten Abschnitt, ist er «geaendert». Figuren, Schauplätze und Beziehungen nie als «weg» melden: sie können in Abschnitten vorkommen, die du nicht siehst.
- «neu»: was der heutige Text hergibt und weder in <bestand> noch in <katalog> steht. Vollständig erfassen wie bei einer Erstanalyse.
- songs_im_text: jeder Song aus <bekannte_songs>, der in einem gezeigten Abschnitt vorkommt, auch in anderer Schreibweise oder nur umschrieben – einmal je Abschnitt, mit den Figuren, die ihn DORT spielen, singen, hören oder erwähnen. Diese Liste ist die Ausnahme von «was noch stimmt, nicht ausgeben». Ein bekannter Song gehört nie unter neu.songs.
- Einträge mit dem Zusatz «vom Autor gepflegt» weder ändern noch als «weg» melden noch ein zweites Mal als «neu» anlegen. Steht der Zusatz hinter einem einzelnen Feld, gilt er nur für dieses Feld: seinen Wert nicht ändern, die übrigen Felder normal prüfen. Hinter dem Typ einer Beziehung gilt er für Figuren, Richtung und Typ.
- Figuren und Schauplätze aus <katalog> sind bekannt, auch unter anderem Namen: mit ihrer Kennung verweisen, nicht neu anlegen. Unter neu.figuren und neu.orte nur, wer oder was dort fehlt; «katalog_id» bleibt dabei leer.
- geaendert.orte: NUR wenn ein gezeigter Abschnitt dem heutigen Feldwert in <bestand> widerspricht oder ein leeres Feld belegt. geaendert.figuren: in denselben zwei Fällen, dazu die Ergänzung der nächsten Regel. «wert» ersetzt das ganze Feld: das weiterhin Gültige übernehmen, das Überholte ersetzen. Dass die gezeigten Abschnitte etwas nicht erwähnen, ist kein Widerspruch – der Rest des Buchs belegt es.
- geaendert.figuren ergänzen (nur beschreibung, rolle, motivation, konflikt, hintergrund, aeusseres, stimme): wenn die gezeigten Abschnitte etwas Wesentliches über die Figur zeigen, das in KEINEM ihrer Felder steht – eine neue Seite ihres Charakters, eine veränderte Stellung in der Handlung, ein neues Ziel, ein neuer oder gelöster Konflikt, neue Vorgeschichte. Prüfe das für jede Figur in <bestand>, die in den Abschnitten handelt. Die gültigen Sätze des Felds bleiben im Wortlaut stehen, dazu kommen ein bis zwei Sätze; ist das Feld dafür schon zu lang (Satzzahl der Feldregel plus zwei), Nebensächliches kürzen statt weiter anhängen. Kein Anlass sind ein einzelner Moment, ein weiteres Beispiel für schon Beschriebenes oder eine schönere Formulierung; was geschieht, gehört zu den Ereignissen.
- geaendert.figuren mit feld «name»: NUR wenn eine Figur in <katalog> bloss nach ihrer Rolle heisst («Barkeeper der Vario Bar») und ein gezeigter Abschnitt ihren Namen nennt. «wert» ist der Name, wie er im Text steht. Eine Figur, die schon einen Namen hat, behält ihn.
- <umfeld> fasst Abschnitte davor und danach zusammen. Es hilft beim Verstehen (wer ist «er», wann spielt das) und ist KEINE Quelle: daraus nichts erfassen.
- Verweise nur mit Kennungen, die im Prompt stehen (A…, K…, O…, S…, E…, F…, M…, B…) oder die du in dieser Antwort unter «neu» vergeben hast (fig_…, ort_…). Nie erfinden, nie einen Namen statt der Kennung.
- neu.beziehungen: nur Paare, die in <beziehungen> fehlen. typ beschreibt die ROLLE von «zu»: Robert hat Mutter Sandra → { von: Robert, zu: Sandra, typ: elternteil }. machtverhaltnis und naehe ganzzahlig -2 bis 2, 0 wenn unklar (machtverhaltnis: 2 = «zu» dominiert klar; naehe: 2 = innig, -2 = feindselig).
- geaendert.beziehungen: NUR Beziehungen aus <bestand>, und nur wenn ein gezeigter Abschnitt ihnen ausdrücklich widerspricht (aus Freunden sind Geschwister geworden, das Ehepaar ist getrennt). Beziehungen gelten für das ganze Buch: ein Streit, eine Versöhnung oder eine Stimmung in diesen Abschnitten ist kein Widerspruch. von und zu bleiben dasselbe Paar; «beschreibung» wird ganz ersetzt, das weiterhin Gültige übernehmen.
- Ein Ereignis, das mehrere Figuren betrifft, ist EIN Eintrag mit allen Figuren. Kennt <bestand> das Ereignis, aber eine Figur fehlt darin: das ganze Ereignis unter geaendert.ereignisse mit der vollständigen Figurenliste.`;

/** System-Prompt des Delta-Laufs. `kontext`: book_settings.buch_kontext. */
export function buildSystemKomplettDelta(prefix, rules, kontext) {
  return `${prefix}

${rules}

${_SCHEMA}

${_REGELN}

Für neue und geänderte Einträge gelten dieselben Feldregeln wie bei der Erstanalyse. Wo sie von figuren_namen, seite oder orte_refs sprechen, gelten hier die Kennungen des Schemas oben.

Figuren-Regeln:
${figurenBasisRules(kontext)}

Schauplatz-Regeln:
${ORTE_RULES}

Musik-Regeln:
${SONGS_RULES}

${FAKTEN_RULES}

Szenen-Regeln:
${SZENE_DEFINITION_RULE}
- ${SZENEN_SCHNITT_BESTAND}
${SZENE_WERTUNG_RULE} Allein wegen einer anderen Einschätzung ist eine Szene nicht «geaendert».
${SZENE_TITEL_RULE}
${SZENE_KOMMENTAR_RULE}

${EREIGNIS_RULES_GEMEINSAM}${_jsonOnly()}`;
}

const _GEPFLEGT = ' [vom Autor gepflegt]';
const _refs = (list, prefix) => (list || []).map(id => `${prefix}${id}`).join(', ');
const _line = (...parts) => parts.filter(Boolean).join(' | ');

// Zusatz am einzelnen Feld; ist der ganze Eintrag gepflegt, steht er nur einmal am Ende.
const _schutz = (e, feld) => (!e.gepflegt && e.geschuetzt?.includes(feld) ? _GEPFLEGT : '');

function _felder(e, felder) {
  if (e.gepflegt) return '';
  return felder.map(f => `\n  ${f}: ${e[f] ? String(e[f]).replace(/\s+/g, ' ').trim() : '(leer)'}${_schutz(e, f)}`).join('');
}

function _datum(e) {
  return `${e.datum_label || e.datum || 'ohne Datum'}${e.datum_unsicher ? ' (abgeleitet)' : ''}`;
}

/** Bestand eines Blocks als Text. Form: db/komplett-delta-bestand.js#loadDeltaBestand. */
export function buildDeltaBestandBlock(b) {
  const sect = (titel, lines) => (lines.length ? `${titel}:\n${lines.join('\n')}` : `${titel}: (keine)`);
  return [
    sect('Szenen', (b.szenen || []).map(s => _line(`S${s.id} [A${s.page_id}] ${s.titel}`, s.wertung,
      _refs(s.figuren, 'K'), _refs(s.orte, 'O'), s.kommentar))),
    sect('Ereignisse', (b.ereignisse || []).map(e => _line(`E${e.id} [A${e.page_id}] ${_refs(e.figuren, 'K')}`, _datum(e),
      `${e.typ || 'persoenlich'}/${e.subtyp || 'sonstiges'}`, e.ereignis) + (e.gepflegt ? _GEPFLEGT : ''))),
    sect('Fakten', (b.fakten || []).map(f => _line(`F${f.id} [${_refs(f.page_ids, 'A')}] ${f.kategorie}${_schutz(f, 'kategorie')}`, f.subjekt, f.fakt)
      + (f.gepflegt ? _GEPFLEGT : ''))),
    sect('Beziehungen zwischen Figuren dieser Abschnitte', (b.beziehungen || []).filter(r => r.imBlock).map(r => _line(`B${r.id} K${r.von} → K${r.zu}`, `${r.typ}${_schutz(r, 'paar')}`,
      r.naehe == null ? '' : `naehe ${r.naehe}${_schutz(r, 'naehe')}`, r.machtverhaltnis == null ? '' : `machtverhaltnis ${r.machtverhaltnis}${_schutz(r, 'machtverhaltnis')}`,
      r.beschreibung && `${r.beschreibung}${_schutz(r, 'beschreibung')}`)
      + (r.gepflegt ? _GEPFLEGT : ''))),
    sect('Figuren dieser Abschnitte, heutige Felder', (b.figuren || []).map(f =>
      `K${f.id} ${f.name}${f.gepflegt ? _GEPFLEGT : ''}${_felder(f, DELTA_FIGUR_FELDER.filter(x => x !== 'name'))}`)),
    sect('Schauplätze dieser Abschnitte, heutige Felder', (b.orte || []).map(o =>
      `O${o.id} ${o.name}${o.gepflegt ? _GEPFLEGT : ''}${_felder(o, DELTA_ORT_FELDER)}`)),
  ].join('\n\n');
}

/**
 * User-Turn eines Blocks.
 * @param {object} p
 * @param {string} p.bookName
 * @param {string} p.text          Abschnitte im Buchformat, je Tag mit `id="A<page_id>"`
 * @param {string} p.katalogBlock  katalog-anker.js#loadKatalogAnker(...).block
 * @param {object} p.bestand       db/komplett-delta-bestand.js#loadDeltaBestand
 * @param {Array}  p.umfeld        [{ titel, kapitel, inhalt }] in Lesereihenfolge
 */
export function buildKomplettDeltaPrompt({ bookName, text, katalogBlock, bestand, umfeld = [] }) {
  const bez = (bestand.beziehungen || []).map(r => `K${r.von} → K${r.zu}: ${r.typ}`);
  const songs = (bestand.songs || []).map(s => `M${s.id} ${s.titel}${s.interpret ? ` (${s.interpret})` : ''}`);
  const umfeldBlock = umfeld.length
    ? `\n\n<umfeld>\n${umfeld.map(u => `<zusammenfassung ${xmlAttr('titel', u.titel)}${u.kapitel ? ` ${xmlAttr('kapitel', u.kapitel)}` : ''}>${u.inhalt}</zusammenfassung>`).join('\n')}\n</umfeld>`
    : '';
  return `<aufgabe>
Einige Abschnitte des Buchs «${bookName}» wurden seit der letzten Analyse überarbeitet oder neu geschrieben. Gleiche ihren heutigen Text mit dem Katalog ab und melde nur die Unterschiede: was neu ist, was sich sachlich geändert hat, was weggefallen ist.
</aufgabe>

<katalog>
${katalogBlock || '(leer)'}
</katalog>

<bekannte_songs>
${songs.length ? songs.join('\n') : '(keine)'}
</bekannte_songs>

<beziehungen>
${bez.length ? bez.join('\n') : '(keine)'}
</beziehungen>

<bestand>
${buildDeltaBestandBlock(bestand)}
</bestand>${umfeldBlock}

<geaenderte_abschnitte>
${text}
</geaenderte_abschnitte>`;
}

const _PAAR_ART = { figur: 'Figur', ort: 'Schauplatz', fakt: 'Fakt', name: 'Name', szene: 'Szene', ereignis: 'Ereignis' };

/** Urteil über Verdachtspaare vor dem Speichern (routes/jobs/komplett/delta/dubletten.js).
 *  Antwortform wie buildEntityMatchJudgePrompt (SCHEMA_ENTITY_MATCH). */
export function buildDeltaDublettenPrompt(bookName, paare) {
  const arten = new Set(paare.map(p => p.art));
  const regeln = [
    '- Für JEDES Paar genau einen Eintrag mit derselben Nummer ausgeben.',
    '- KONSERVATIV urteilen: im Zweifel «gleich»: false. Ein doppelter Eintrag stört wenig, ein falsches Zusammenlegen verliert einen echten.',
    arten.has('fakt') && '- Fakt: «gleich» nur, wenn A nichts Wesentliches sagt, das B nicht schon enthält. Andere Formulierung ist gleich; ein anderer Zeitpunkt, ein anderer Gegenstand oder eine zusätzliche Angabe von Gewicht ist es nicht.',
    arten.has('ort') && '- Schauplatz: «gleich» nur, wenn beide denselben Ort meinen (Stube und Wohnzimmer desselben Hauses). Verschiedene Räume, ein Ort und etwas darin oder daneben, verschiedene Adressen sind verschieden.',
    arten.has('figur') && '- Figur: «gleich» nur, wenn es dieselbe Person ist. Verwandte, Gruppen und Personen mit gleicher Rolle an einem anderen Ort sind verschieden.',
    paare.some(p => p.eltern) && '- Figur, beide «Elternteil von» derselben Person: Trägt eine den Namen und die andere nur die Bezeichnung («Adam» und «Lillis Vater»), ist es dieselbe Person, ausser die Angaben nennen Stief-, Schwieger-, Pflege- oder Adoptiveltern. Tragen beide verschiedene Eigennamen, «gleich»: false.',
    arten.has('szene') && '- Szene: Beide stehen im selben Abschnitt. «gleich» nur, wenn sie denselben Moment der Handlung meinen. Zwei Schritte einer Handlung (Streit und Versöhnung) oder eine Szene und ein Teil davon sind verschieden.',
    arten.has('ereignis') && '- Ereignis: «gleich» nur, wenn es dasselbe einmalige Geschehen ist, auch anders formuliert. Plan und Ausführung, Ursache und Folge, ein weiteres Mal oder ein anderer Ort sind verschieden.',
    arten.has('name') && '- Name: A ist eine Figur im Katalog, B der Name, den sie bekommen soll. «gleich» nur, wenn A bloss eine Rolle oder Umschreibung ist und B der Eigenname dieser Person. Heisst A schon mit einem Eigennamen, «gleich»: false.',
    '- Nur die gegebenen Angaben verwenden, nichts über das Buch annehmen.',
  ].filter(Boolean);
  return `Buch: «${bookName}»

Unten stehen Paare aus dem Katalog dieses Buchs. A ist ein neuer Eintrag, B ein bestehender. Entscheide pro Paar, ob A dasselbe ist wie B.

Paare:

${paare.map(p => `${p.nr}. [${_PAAR_ART[p.art]}] A: ${pairSide(p.a)}\n   B: ${pairSide(p.b)}`).join('\n\n')}

Antworte mit diesem JSON-Schema:
{
  "paare": [
    { "nr": 1, "begruendung": "kurze Begründung aus den gegebenen Angaben", "gleich": true }
  ]
}

Regeln:
${regeln.join('\n')}`;
}
