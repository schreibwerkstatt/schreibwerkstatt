// Dynamische JSON-Schemas für Grammar-Constrained Decoding (lokale Provider) +
// statische Konsolidierungs-Schemas. _rebuildKomplettSchemas() baut die _isLocal-abhängigen
// Schemas nach configurePrompts() neu.
import { _isLocal } from '../state.js';
import { _obj, _str, _num } from '../schema-utils.js';
import { KONTINUITAET_TYPEN } from './schema-strings.js';
import { RELATION_TYPES } from '../../book/beziehung-typen.js';
import { DELTA_FIGUR_FELDER, DELTA_ORT_FELDER } from './delta.js';

// ═════════════════════════════════════════════════════════════════════════════
// JSON-Schemas für Grammar-Constrained Decoding (lokale Provider)
// ═════════════════════════════════════════════════════════════════════════════
// Beziehungs-Items: für lokale Provider werden `machtverhaltnis` und `naehe` absichtlich aus dem
// JSON-Schema weggelassen – kleine Modelle setzen es fast immer 0 oder halluzinieren.
// Lieber das Feld leer lassen als falsche Werte anzeigen. Für Claude bleibt es erhalten.

// Listen-Deckel der Chunk-Extraktion (nur lokale Provider, die Grammar setzt `maxItems`
// hart durch). Ohne Deckel geraten lokale Modelle in Zählschleifen — erfundene
// Beziehungen mit hochgezählter figur_id, bis das Output-Limit reisst, und der ganze
// Chunk-Pass ist verloren; dasselbe auf Figuren-Ebene (eine Randfigur wird immer wieder
// neu ausgegeben). Der Figuren-Deckel muss darum so knapp sein, dass eine voll
// ausgeschriebene Liste (~350 Tokens pro Figur) ins Extraktions-Output-Budget passt —
// sonst reisst das Limit vor dem Deckel. Ein Kapitel-Chunk liefert legitim selten über
// 35 Figuren. Die Konsolidierungs-Schemas unten bleiben ungedeckelt (sie fassen das
// ganze Buch zusammen).
const EXTRACT_MAX = {
  figuren: 40, beziehungen: 15, belege: 5, kapitel: 100, zitate: 5, eigenschaften: 10,
  orte: 60, songs: 30, fakten: 80, szenen: 60, namen: 40,
  assignments: 40, lebensereignisse: 10,
};
const _arr = (items, max) => (_isLocal
  ? { type: 'array', items, maxItems: EXTRACT_MAX[max] }
  : { type: 'array', items });
// Ungedeckelt für die Konsolidierungs-Schemas; Schema-Builder nehmen `arr` als Parameter.
const _plainArr = (items) => ({ type: 'array', items });

const _bzBeleg = _obj({ kapitel: _str, seite: _str });
// Beziehungstyp als enum: mit Grammar setzt das Modell genau einen Listenwert statt
// des abgeschriebenen «a|b»-Beispiels oder eines eigenen Typs.
const _bzTyp = { type: 'string', enum: RELATION_TYPES };
// `withName` (nur Konsolidierung): der Zielname neben der id. In der geteilten
// Konsolidierung steht das Ziel oft in einem ANDEREN Teil — ohne Namensfeld muss das
// Modell eine id erfinden, die dann eine Figur des eigenen Teils trifft
// (routes/jobs/komplett/phases/figuren-konsol.js#mergeKonsolParts bindet über den Namen).
const _bzItem = (arr, withName = false) => _obj({
  figur_id: _str,
  ...(withName ? { name: _str } : {}),
  typ: _bzTyp,
  ...(_isLocal ? {} : { machtverhaltnis: _num, naehe: _num }),
  beschreibung: _str,
  belege: arr(_bzBeleg, 'belege'),
});

// Tiefe-Felder (aeusseres/stimme/hintergrund/arc) nur für Claude: lokale Grammar
// (_obj → alle Properties required) würde kleine Modelle zwingen, sie zu füllen →
// Halluzination/Bloat. Analog zum machtverhaltnis-Gating in _bzItem.
const _figurSchemaProps = (arr = _arr, { bzName = false } = {}) => ({
  id: _str,
  katalog_id: _str,
  name: _str,
  kurzname: _str,
  weitere_namen: arr(_str, 'namen'),
  ist_erzaehler: { type: 'boolean' },
  typ: _str,
  geburtstag: _str,
  geschlecht: _str,
  beruf: _str,
  wohnadresse: _str,
  ...(_isLocal ? {} : {
    aeusseres: _str,
    stimme: _str,
    hintergrund: _str,
  }),
  rolle: _str,
  motivation: _str,
  konflikt: _str,
  beschreibung: _str,
  sozialschicht: _str,
  praesenz: { type: 'string', enum: ['zentral', 'regelmaessig', 'punktuell', 'randfigur'] },
  ...(_isLocal
    ? { entwicklung: _str }
    : { arc: _obj({ typ: _str, anfang: _str, wendepunkte: { type: 'array', items: _str }, ende: _str }) }),
  erste_erwaehnung: _str,
  schluesselzitate: arr(_str, 'zitate'),
  eigenschaften: arr(_str, 'eigenschaften'),
  kapitel: arr(_obj({ name: _str, haeufigkeit: _num }), 'kapitel'),
  beziehungen: arr(_bzItem(arr, bzName), 'beziehungen'),
});

// _figurSchema und alle abgeleiteten Schemas werden in _rebuildKomplettSchemas() bei jedem
// configurePrompts-Aufruf neu gebaut, damit der dynamisch gesetzte _isLocal-Flag korrekt
// wirkt (z.B. machtverhaltnis-Weglassen).
let _figurSchema = _obj(_figurSchemaProps());

// Stammdaten-Schema OHNE Beziehungen (Claude-Single-Pass A1).
const _figurStammSchemaProps = () => {
  const p = _figurSchemaProps();
  delete p.beziehungen;
  return p;
};
let _figurStammSchema = _obj(_figurStammSchemaProps());

const _ortSchemaWith = (arr) => _obj({
  id: _str,
  katalog_id: _str,
  name: _str,
  typ: _str,
  beschreibung: _str,
  land: _str,
  erste_erwaehnung: _str,
  stimmung: _str,
  // Elternort: id eines Orts derselben Antwort (szenen-ort-refs.js#resolveOrtTeilVon).
  teil_von: _str,
  kapitel: arr(_obj({ name: _str, haeufigkeit: _num }), 'kapitel'),
  figuren_namen: arr(_str, 'namen'),
});

// Rolle einer Figur am Song — Werte = lib/song-fig-rollen.js (gegated in
// tests/unit/songs-prompt.test.mjs).
const _songFigRolle = { type: 'string', enum: ['spielt', 'singt', 'komponiert', 'hört', 'erwähnt'] };
// Art des Eintrags — Werte = lib/song-arten.js (gegated in tests/unit/songs-prompt.test.mjs).
const _songArt = { type: 'string', enum: ['song', 'album', 'interpret'] };

const _songSchemaWith = (arr) => _obj({
  id: _str,
  titel: _str,
  interpret: _str,
  art: _songArt,
  genre: _str,
  kontext_typ: _str,
  beschreibung: _str,
  stimmung: _str,
  erste_erwaehnung: _str,
  kapitel: arr(_obj({ name: _str, haeufigkeit: _num }), 'kapitel'),
  figuren_namen: arr(_obj({ name: _str, rolle: _songFigRolle }), 'namen'),
});

let _ortSchema = _ortSchemaWith(_arr);
let _songSchema = _songSchemaWith(_arr);

const _faktSchema = _obj({ kategorie: _str, subjekt: _str, fakt: _str, seite: _str });

export let SCHEMA_KOMPLETT_EXTRAKTION = null;
export let SCHEMA_KOMPLETT_FIGUREN_PASS = null;
export let SCHEMA_KOMPLETT_FIGUREN_STAMM = null;
export let SCHEMA_KOMPLETT_ORTE_PASS = null;
export let SCHEMA_KOMPLETT_FAKTEN_PASS = null;
export let SCHEMA_KOMPLETT_EVENTS = null;
export let SCHEMA_KOMPLETT_DELTA = null;
export let SCHEMA_FIGUREN_KONSOL = null;
export let SCHEMA_BEZIEHUNGEN = null;

function _szenenField() {
  return _arr(_obj({
    // Kennung einer erfassten Szene (S<figure_scenes.id>); lokale Modelle bekommen keine Liste.
    ...(_isLocal ? {} : { katalog_id: _str }),
    seite: _str,
    kapitel: _str,
    titel: _str,
    wertung: { type: 'string', enum: ['stark', 'mittel', 'schwach'] },
    kommentar: _str,
    figuren_namen: _arr(_str, 'namen'),
    // Kennungen aus orte derselben Antwort (szenen-ort-refs.js löst sie zum Namen auf).
    orte_refs: _arr(_str, 'namen'),
  }), 'szenen');
}

// Whitelist für Event-Subtypen (Phase 2). KI darf nur diese Werte liefern;
// Server-Save fällt sonst auf 'sonstiges' zurück. SSoT des KI-Vertrags – die
// Server-Persistenz (db/event-subtyp.js) MUSS deckungsgleich bleiben (gegated
// durch tests/unit/event-subtyp-drift.test.mjs).
export const EVENT_SUBTYP_ENUM = [
  'geburt', 'tod', 'hochzeit', 'liebe', 'trennung', 'krankheit',
  'reise', 'umzug', 'konflikt', 'wendepunkt', 'entdeckung', 'verlust', 'sieg',
  'ausbildung', 'abschluss', 'stellenantritt', 'berufswechsel', 'jobverlust', 'pensionierung',
  'extern_politisch', 'extern_wirtschaftlich', 'extern_natur', 'extern_kulturell', 'extern_krieg',
  'sonstiges',
];

// Datumsfelder eines Events sind NULLABLE-Zahlen. Zwingend so, nicht als _num:
// `_obj` macht jede Property required, und mit `type: 'number'` kann ein lokaler
// Provider unter Constrained Decoding gar kein `null` erzeugen — er muss dann
// eine Zahl setzen und waehlt 0. Genau dieser 0-Platzhalter ist es, den
// lib/datum-parse#normalizeDatumFields serverseitig wieder einfangen muss.
// Claude ignoriert Schemas (callAI), dort traegt allein die Prompt-Regel.
const _numOrNull = { type: ['number', 'null'] };

const _EVENT_DATUM_FIELDS = {
  datum:            _str,
  datum_label:      _str,
  datum_year:       _numOrNull,
  datum_month:      _numOrNull,
  datum_day:        _numOrNull,
  datum_ende_year:  _numOrNull,
  datum_ende_month: _numOrNull,
  datum_ende_day:   _numOrNull,
  story_tag:        _numOrNull,
  datum_unsicher:   { type: 'boolean' },
};

function _assignmentsField() {
  return _arr(_obj({
    figur_name: _str,
    lebensereignisse: _arr(_obj({
      ..._EVENT_DATUM_FIELDS,
      subtyp: { type: 'string', enum: EVENT_SUBTYP_ENUM },
      ereignis: _str,
      typ: { type: 'string', enum: ['persoenlich', 'extern'] },
      bedeutung: _str,
      seite: _str,
      kapitel: _str,
    }), 'lebensereignisse'),
  }), 'assignments');
}

function _buildExtraktionSchema() {
  return _obj({
    figuren: _arr(_figurSchema, 'figuren'),
    orte: _arr(_ortSchema, 'orte'),
    songs: _arr(_songSchema, 'songs'),
    fakten: _arr(_faktSchema, 'fakten'),
    szenen: _szenenField(),
    assignments: _assignmentsField(),
  });
}

function _buildFigurenPassSchema() {
  return _obj({
    figuren: _arr(_figurSchema, 'figuren'),
    assignments: _assignmentsField(),
  });
}

// Claude-Single-Pass A1: reine Figuren-Stammdaten OHNE Beziehungen UND OHNE
// Lebensereignisse – Events zieht Claude in einen eigenen Pass (SCHEMA_KOMPLETT_EVENTS),
// damit das gesamte Output-Budget der Event-Erfassung gewidmet ist (analog Fakten-Pass C).
function _buildFigurenStammSchema() {
  return _obj({
    figuren: _arr(_figurStammSchema, 'figuren'),
  });
}

// Claude-Single-Pass E: nur Lebensereignisse pro Figur (eigener Call gegen den
// gecachten Buchtext-Block). Volle Modell-Aufmerksamkeit auf vollständige
// Event-Erfassung, ohne mit Figuren-Stammdaten ums Attention-Budget zu konkurrieren.
function _buildEventsPassSchema() {
  return _obj({ assignments: _assignmentsField() });
}

// Claude zieht Fakten in einen eigenen Pass (SCHEMA_KOMPLETT_FAKTEN_PASS); nur lokale
// Provider behalten fakten im kombinierten Pass-B-Schema. Schema-Gating muss zur
// _isLocal-Gating in buildKomplettSchemaOrteSzenen (extraktion.js) passen.
function _buildOrtePassSchema() {
  return _obj({
    orte: _arr(_ortSchema, 'orte'),
    songs: _arr(_songSchema, 'songs'),
    ...(_isLocal ? { fakten: _arr(_faktSchema, 'fakten') } : {}),
    szenen: _szenenField(),
  });
}

function _buildFaktenPassSchema() {
  return _obj({ fakten: _arr(_faktSchema, 'fakten') });
}

// Delta-Lauf (./delta.js): Bestand per Kennung, Verweise ebenso. Steht in keinem
// Extraktions-Hash (prompts.js#_komplettExtractHash).
function _buildDeltaSchema() {
  const list = (items) => _plainArr(_obj(items));
  const id = { id: _str }, abschnitt = { abschnitt: _str };
  const szene = {
    ...abschnitt, titel: _str, wertung: { type: 'string', enum: ['stark', 'mittel', 'schwach'] },
    kommentar: _str, figuren: _plainArr(_str), orte: _plainArr(_str),
  };
  const ereignis = {
    ...abschnitt, ereignis: _str, typ: { type: 'string', enum: ['persoenlich', 'extern'] },
    subtyp: { type: 'string', enum: EVENT_SUBTYP_ENUM }, ..._EVENT_DATUM_FIELDS,
    figuren: list({ ...id, bedeutung: _str }),
  };
  const fakt = { ...abschnitt, kategorie: _str, subjekt: _str, fakt: _str };
  const beziehung = { ...abschnitt, von: _str, zu: _str, typ: _bzTyp, machtverhaltnis: _num, naehe: _num, beschreibung: _str };
  const feld = (felder) => ({
    ...id, feld: { type: 'string', enum: felder }, wert: _str, grund: _str, ...abschnitt,
  });
  return _obj({
    neu: _obj({
      figuren: _plainArr(_figurStammSchema), orte: _plainArr(_ortSchema), songs: _plainArr(_songSchema),
      szenen: list({ ...szene, nach: _str }),
      ereignisse: list(ereignis),
      fakten: list(fakt),
      beziehungen: list(beziehung),
    }),
    geaendert: _obj({
      figuren: list(feld(DELTA_FIGUR_FELDER)), orte: list(feld(DELTA_ORT_FELDER)),
      szenen: list({ ...id, ...szene }), ereignisse: list({ ...id, ...ereignis }), fakten: list({ ...id, ...fakt }),
      beziehungen: list({ ...id, ...beziehung }),
    }),
    weg: list({ ...id, grund: _str }),
    songs_im_text: list({ ...id, ...abschnitt, figuren: list({ ...id, rolle: _songFigRolle }) }),
  });
}

function _buildBeziehungenSchema() {
  const belegeField = { belege: { type: 'array', items: _bzBeleg } };
  const props = _isLocal
    ? { von: _str, zu: _str, typ: _bzTyp, beschreibung: _str, ...belegeField }
    : { von: _str, zu: _str, typ: _bzTyp, machtverhaltnis: _num, naehe: _num, beschreibung: _str, ...belegeField };
  return _obj({ beziehungen: { type: 'array', items: _obj(props) } });
}

export function _rebuildKomplettSchemas() {
  _figurSchema = _obj(_figurSchemaProps());
  _figurStammSchema = _obj(_figurStammSchemaProps());
  _ortSchema = _ortSchemaWith(_arr);
  _songSchema = _songSchemaWith(_arr);
  SCHEMA_KOMPLETT_EXTRAKTION = _buildExtraktionSchema();
  SCHEMA_KOMPLETT_FIGUREN_PASS = _buildFigurenPassSchema();
  SCHEMA_KOMPLETT_FIGUREN_STAMM = _buildFigurenStammSchema();
  SCHEMA_KOMPLETT_ORTE_PASS = _buildOrtePassSchema();
  SCHEMA_KOMPLETT_FAKTEN_PASS = _buildFaktenPassSchema();
  SCHEMA_KOMPLETT_EVENTS = _buildEventsPassSchema();
  SCHEMA_KOMPLETT_DELTA = _buildDeltaSchema();
  // `quellnamen`: Eingabenamen, die das Modell in diese Figur zusammengeführt hat. Ohne
  // das Feld ist eine Zusammenführung unter neuem Namen von einer weggelassenen Figur
  // nicht zu unterscheiden (phases/figuren-konsol.js#restoreOmittedFiguren).
  SCHEMA_FIGUREN_KONSOL = _obj({ figuren: { type: 'array', items: _obj({
    ..._figurSchemaProps(_plainArr, { bzName: true }),
    quellnamen: _plainArr(_str),
  }) } });
  SCHEMA_BEZIEHUNGEN = _buildBeziehungenSchema();
}

_rebuildKomplettSchemas();

// ── Statische Schemas (nicht _isLocal-abhängig) ──────────────────────────────

// `quellnamen` (wie SCHEMA_FIGUREN_KONSOL): Eingabenamen bzw. -titel, die das Modell in
// diesen Eintrag zusammengeführt hat. Ohne sie ist ein absichtlich aufgegangenes Synonym
// von einem vergessenen Eintrag nicht zu unterscheiden (phases/orte/orte-merge.js
// #restoreOmittedOrte, phases/orte/songs-merge.js#restoreOmittedSongs).
const _withQuellnamen = (schema) => ({
  ...schema,
  required: [...schema.required, 'quellnamen'],
  properties: { ...schema.properties, quellnamen: _plainArr(_str) },
});

export const SCHEMA_ORTE_KONSOL = _obj({ orte: { type: 'array', items: _withQuellnamen(_ortSchemaWith(_plainArr)) } });

export const SCHEMA_SONGS_KONSOL = _obj({ songs: { type: 'array', items: _withQuellnamen(_songSchemaWith(_plainArr)) } });

export const SCHEMA_SOZIOGRAMM_KONSOL = _obj({
  figuren:     { type: 'array', items: _obj({ id: _str, sozialschicht: _str }) },
  beziehungen: { type: 'array', items: _obj({ from_fig_id: _str, to_fig_id: _str, machtverhaltnis: _num }) },
});

export const SCHEMA_ZEITSTRAHL = _obj({
  ereignisse: {
    type: 'array',
    items: _obj({
      ..._EVENT_DATUM_FIELDS,
      subtyp: { type: 'string', enum: EVENT_SUBTYP_ENUM },
      ereignis: _str,
      typ: { type: 'string', enum: ['persoenlich', 'extern'] },
      bedeutung: _str,
      kapitel: { type: 'array', items: _str },
      seiten: { type: 'array', items: _str },
      figuren: { type: 'array', items: _obj({ id: _str, name: _str, typ: _str }) },
    }),
  },
});

export const SCHEMA_KONTINUITAET_FAKTEN = _obj({
  fakten: { type: 'array', items: _faktSchema },
});

// Verify-Stufe: pro gemeldetem Multi-Pass-Problem die Bestätigung mit Originaltext.
// `grund` vor `bestaetigt`: ein Modell generiert in Feldreihenfolge — stünde das Urteil
// vorn, wäre der Grund nur dessen Rechtfertigung (Begründung zuerst wie `begruendung`).
export const SCHEMA_KONTINUITAET_VERIFY = _obj({
  grund: _str,
  bestaetigt: { type: 'boolean' },
});

// begruendung MUSS das erste Property bleiben: PROBLEME_RULES (schema-strings.js)
// erzwingt Reasoning-First als zentrale False-Positive-Abwehr. _obj() macht alle
// Properties required + additionalProperties:false – ohne dieses Feld verbietet die
// Grammar lokaler Provider (ollama/llama) genau das vom Prompt geforderte Reasoning.
// `typ` als Enum (Schema == Prompt-Enum, KONTINUITAET_TYPEN); `entwarnung` zuletzt:
// die Selbst-Entwarnung des Modells nach dem Ausformulieren — saveKontinuitaetResult
// legt Einträge mit entwarnung===true als verworfen ab (einziges Entwarnungs-Signal,
// kein Text-Fallback über die Prosa).
export const SCHEMA_KONTINUITAET_PROBLEME = _obj({
  begruendung: _str,
  probleme: {
    type: 'array',
    items: _obj({
      schwere: { type: 'string', enum: ['kritisch', 'mittel', 'niedrig'] },
      typ: { type: 'string', enum: KONTINUITAET_TYPEN },
      beschreibung: _str,
      stelle_a: _str,
      stelle_b: _str,
      figuren: { type: 'array', items: _str },
      kapitel: { type: 'array', items: _str },
      empfehlung: _str,
      entwarnung: { type: 'boolean' },
    }),
  },
  zusammenfassung: _str,
});

// Coverage-Self-Audit (F2): pro gesampeltem Kapitel meldet das Modell, wie viele der
// bekannten Figuren/Orte es im Passus wiedererkannt hat und welche NAMENTLICH genannten
// FEHLEN. Der Score wird im Job aus (erkannt / (erkannt + fehlend)) berechnet.
export const SCHEMA_COVERAGE_AUDIT = _obj({
  erkannte_figuren: _num,
  fehlende_figuren: { type: 'array', items: _str },
  erkannte_orte: _num,
  fehlende_orte: { type: 'array', items: _str },
});

// Remap-Rescue: Zuordnung unauflösbarer Figuren-Bezeichnungen zum Katalog (oder «» = keine).
// Runtime-only (kein persistenter Cache) → NICHT in _promptsContentHash.
export const SCHEMA_NAME_RESOLUTION = _obj({
  zuordnungen: {
    type: 'array',
    items: _obj({ name: _str, treffer: _str }),
  },
});

// Alias-Cluster (F3): Cluster von Namensvarianten, die dieselbe Figur bezeichnen
// (Epitheta, Spitznamen, Umbenennungen). `kanonisch` = bevorzugter Name; `aliase` =
// die übrigen Namen aus der Kandidatenliste, die zu derselben Figur gehören.
export const SCHEMA_FIGUREN_ALIAS_CLUSTER = _obj({
  cluster: {
    type: 'array',
    items: _obj({ kanonisch: _str, aliase: { type: 'array', items: _str } }),
  },
});

// Attribut-Widerspruch-Urteil (F4): pro deterministisch gefundenem Kandidatenpaar
// entscheidet das Modell, ob ein echter Kontinuitätswiderspruch vorliegt. Reasoning-First
// als False-Positive-Abwehr (analog SCHEMA_KONTINUITAET_PROBLEME).
export const SCHEMA_ATTR_CONTRADICTION = _obj({
  begruendung: _str,
  widerspruch: { type: 'boolean' },
  schwere: { type: 'string', enum: ['kritisch', 'mittel', 'niedrig'] },
  beschreibung: _str,
  empfehlung: _str,
});

// Entitäten-Paar-Urteil: pro Graubereich-Paar des Matchings (Figur/Ort/Szene) sagt das
// Modell, ob beide Einträge dieselbe Entität bezeichnen. Reasoning-First als
// False-Positive-Abwehr (analog SCHEMA_ATTR_CONTRADICTION); nur `gleich === true`
// führt zu einem Merge, alles andere lässt die Einträge getrennt.
export const SCHEMA_ENTITY_MATCH = _obj({
  paare: {
    type: 'array',
    items: _obj({ nr: _num, begruendung: _str, gleich: { type: 'boolean' } }),
  },
});

// Weltfakten-Realitätscheck (Faktencheck-Job): pro extrahiertem Welt-Fakt urteilt das
// Modell, ob die Aussage der realen Faktenlage widerspricht — mit Web-Suche als Grundlage.
// Reasoning-First als False-Positive-Abwehr (analog SCHEMA_ATTR_CONTRADICTION). `urteil`
// dreistufig: nur «falsch» erzeugt einen Befund; «unklar» (keine belastbare Quelle) und
// «korrekt» werden verworfen. `quelle` = belegende URL (nur bei «falsch» Pflicht).
export const SCHEMA_FAKT_REALITY = _obj({
  begruendung: _str,
  urteil: { type: 'string', enum: ['korrekt', 'falsch', 'unklar'] },
  schwere: { type: 'string', enum: ['kritisch', 'mittel', 'niedrig'] },
  beschreibung: _str,
  quelle: _str,
  empfehlung: _str,
});

// ── Kapitel-Erzählprofil (Phase «Erzählprofil») ──────────────────────────────
// Pro Kapitel: erkannte Erzählperspektive/-zeit (Enum-Keys deckungsgleich mit
// routes/jobs/narrative-labels.js POV_LABELS/TEMPUS_LABELS — SSoT-Drift vermeiden),
// Erzähler-/Fokusfigur (Klarname), POV-Konfidenz + Beleg, Spannungs-Intensität 1–5,
// dominante Themen/Motive/Symbole. Static (nicht _isLocal-abhängig); die Enums helfen
// lokalen Providern (Grammar-Constrained), Claude ignoriert das Schema.
export const ERZAEHLPROFIL_POV_ENUM = ['ich', 'du', 'er_sie_personal', 'er_sie_auktorial', 'wir', 'gemischt'];
export const ERZAEHLPROFIL_TEMPUS_ENUM = ['praeteritum', 'praesens', 'gemischt'];
const _themaItem = _obj({
  thema: _str,
  typ: { type: 'string', enum: ['thema', 'motiv', 'symbol'] },
  // 2–4 kurze wörtliche Zitate, die das Thema/Motiv im Kapitel belegen.
  belege: { type: 'array', items: _str },
});
const _erzaehlprofilProps = (withKapitel) => ({
  ...(withKapitel ? { kapitel_id: _num, kapitel: _str } : {}),
  perspektive: { type: 'string', enum: ERZAEHLPROFIL_POV_ENUM },
  erzaehlzeit: { type: 'string', enum: ERZAEHLPROFIL_TEMPUS_ENUM },
  erzaehler_figur: _str,
  pov_konfidenz: _num,
  pov_beleg: _str,
  intensitaet: _num,
  intensitaet_begruendung: _str,
  zusammenfassung: _str,
  themen: { type: 'array', items: _themaItem },
});
// Single-Pass (ganzes Buch → Array pro Kapitel).
export const SCHEMA_ERZAEHLPROFIL = _obj({
  kapitel: { type: 'array', items: _obj(_erzaehlprofilProps(true)) },
});
// Multi-Pass (ein Kapitel pro Call; Kapitelname ist im Prompt bekannt).
export const SCHEMA_ERZAEHLPROFIL_CHAPTER = _obj(_erzaehlprofilProps(false));

// KI-Dach-Befund (Autoren-Befund): priorisierte Synthese der deterministischen
// Struktur-Befunde. Das Modell benennt/priorisiert nur die gelieferten Kennzahlen,
// es erfindet keine neuen Befunde (Verankerung erzwungen im Prompt).
export const AUTOREN_BEFUND_KAT_ENUM = ['figuren', 'pacing', 'struktur', 'perspektive', 'kohaerenz', 'thema', 'orte', 'dramaturgie'];
export const SCHEMA_AUTOREN_BEFUND = _obj({
  zusammenfassung: _str,
  befunde: {
    type: 'array',
    items: _obj({
      kategorie: { type: 'string', enum: AUTOREN_BEFUND_KAT_ENUM },
      prio: { type: 'string', enum: ['hoch', 'mittel', 'niedrig'] },
      titel: _str,
      text: _str,
      beleg: _str,
    }),
  },
});
