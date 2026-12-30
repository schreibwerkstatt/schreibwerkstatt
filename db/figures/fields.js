'use strict';
// Feld-Schutz der Figuren-Stammdaten (docs/komplett.md «Autorenpflege schlägt Analyse»).
// Kern: db/manual-fields.js.
//
// `figures.manual_fields` ist ein JSON-Array der Felder, die der Autor geändert hat; nur
// diese lässt die Analyse stehen. `manually_edited` bleibt als «mindestens ein Feld
// geschützt» daneben (Badge, Merge, Bundles). Den letzten Analysewert eines geschützten
// Felds hält `ki_werte` (JSON Feld → Wert) bzw. für Name/Geschlecht/Geburtsdatum die eigene
// Spalte (KI_COL); ein ungeschütztes Feld IST sein Analysewert.
const { manualFields } = require('../manual-fields');

// Stammdaten-Spalten, die sowohl die Analyse als auch der Autor schreibt.
const CURATED_FIELDS = Object.freeze([
  'name', 'kurzname', 'typ', 'geburtstag', 'geschlecht', 'beruf', 'wohnadresse',
  'aeusseres', 'stimme', 'hintergrund', 'beschreibung', 'sozialschicht', 'praesenz',
  'rolle', 'motivation', 'konflikt', 'entwicklung', 'arc', 'ist_erzaehler',
]);
// Dazu die Eigenschaften (figure_tags).
const FIG_MANUAL_FIELDS = Object.freeze([...CURATED_FIELDS, 'eigenschaften']);
const KI_COL = Object.freeze({ name: 'ki_name', geschlecht: 'ki_geschlecht', geburtstag: 'ki_geburtstag' });

// Bogen und Entwicklungstext sind zwei Formen derselben Aussage: die Karte zeigt den Text,
// sobald er vom Bogen abweicht. Sie werden darum immer gemeinsam geschützt und freigegeben.
const { fieldSet: manualFieldSet, serialize: serializeManualFields, withGroups } =
  manualFields(FIG_MANUAL_FIELDS, [['entwicklung', 'arc']]);

/** Geschützte Felder für die Oberfläche: der Bogen steckt in «Entwicklung». */
function manualFieldList(row) {
  const set = manualFieldSet(row);
  return FIG_MANUAL_FIELDS.filter(f => f !== 'arc' && set.has(f));
}

/** `fields` um den Partner ergänzt (Auswahl der Oberfläche → Felder der Zeile). */
function expandFields(fields) {
  return [...withGroups(new Set(fields))];
}

/** Steht ein Geburtsdatum aus einem früheren Lauf da, das der letzte im Text nicht fand? Ein
 *  leeres Analysefeld löscht den Bestand nicht (db/figures/save.js); hier wird es sichtbar.
 *  Nie bei einem Datum des Autors oder einer Figur, die die Analyse nicht kennt. */
function geburtstagUnbestaetigt(row) {
  return !!row?.geburtstag && !row.ki_geburtstag && row.ki_name != null && !manualFieldSet(row).has('geburtstag');
}

function parseKiWerte(row) {
  try {
    const o = JSON.parse(row?.ki_werte || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}

/** Objekt → Spaltenwert, nur Einträge geschützter Felder ohne eigene ki_-Spalte. */
function serializeKiWerte(werte, manual) {
  const out = {};
  for (const f of FIG_MANUAL_FIELDS) if (manual.has(f) && !(f in KI_COL) && werte[f] != null) out[f] = werte[f];
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** Der Autor hat `changed` geändert: Schutz-Spalten der Zeile neu. `row` ist der Stand VOR
 *  der Änderung. Ein bisher ungeschützter Wert ist der letzte Analysewert und wird
 *  gesichert — daraus stellt «Analyse-Werte übernehmen» wieder her, und der Abgleich des
 *  nächsten Laufs misst Name/Geschlecht/Geburtsdatum daran statt an der Korrektur.
 *  `tags`: bisherige Eigenschaften. */
function protectFields(row, changed, tags = []) {
  const manual = manualFieldSet(row);
  const werte = parseKiWerte(row);
  const ki = Object.fromEntries(Object.values(KI_COL).map(c => [c, row[c] ?? null]));
  const neu = expandFields(changed);
  if (neu.length) for (const [f, c] of Object.entries(KI_COL)) {
    // Ein unbestätigtes Geburtsjahr bleibt es, solange der Autor ein anderes Feld ändert.
    if (f === 'geburtstag' && !neu.includes(f)) continue;
    if (!manual.has(f)) ki[c] ??= row[f] ?? null;
  }
  for (const f of neu) {
    if (!manual.has(f)) werte[f] = f === 'eigenschaften' ? tags : row[f];
    manual.add(f);
  }
  return { ...protectionColumns(manual, werte), ...ki };
}

/** Feld-Set + Analysewerte → Spalten; `manually_edited` folgt immer dem Set. */
function protectionColumns(manual, werte) {
  const json = serializeManualFields(manual);
  return { manual_fields: json, manually_edited: json ? 1 : 0, ki_werte: serializeKiWerte(werte, manual) };
}

module.exports = {
  CURATED_FIELDS, FIG_MANUAL_FIELDS, KI_COL, manualFieldSet, serializeManualFields, manualFieldList,
  expandFields, geburtstagUnbestaetigt, parseKiWerte, protectFields, protectionColumns,
};
