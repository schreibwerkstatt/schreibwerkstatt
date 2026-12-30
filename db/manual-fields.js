'use strict';
// Feld-Schutz: was der Autor an einem Eintrag der Analyse geändert hat, bleibt bei ihm, die
// übrigen Felder derselben Zeile pflegt die Analyse weiter (docs/komplett.md «Autorenpflege
// schlägt Analyse»). Ein Muster für alle Tabellen mit `manual_fields` (JSON-Array).
//
// Eine Zeile, die gepflegt ist, aber keine Feldliste trägt (Altbestand, altes Bundle,
// übernommen aus einem Vorband), schützt alle Felder.
const { parseJsonArray } = require('../lib/json-col');

/** @param {string[]} fields  kanonische Reihenfolge
 *  @param {string[][]} groups  Felder, die nur gemeinsam geschützt sind
 *  @param {(row) => boolean} edited  gepflegt? */
function manualFields(fields, groups = [], edited = (row) => !!row.manually_edited) {
  const withGroups = (set) => {
    for (const g of groups) if (g.some(f => set.has(f))) for (const f of g) set.add(f);
    return set;
  };
  /** Geschützte Felder einer Zeile als Set. */
  const fieldSet = (row) => {
    if (!row) return new Set();
    if (row.manual_fields == null) return new Set(edited(row) ? fields : []);
    return withGroups(new Set(parseJsonArray(row.manual_fields).filter(f => fields.includes(f))));
  };
  /** Set → Spaltenwert (leer → NULL). */
  const serialize = (set) => {
    const full = withGroups(new Set(set));
    const arr = fields.filter(f => full.has(f));
    return arr.length ? JSON.stringify(arr) : null;
  };
  return { fields: Object.freeze([...fields]), fieldSet, serialize, withGroups };
}

// Zeitstrahl-Ereignis: `datum_label` steht für alle Datums-Spalten.
const EVENT = manualFields(['ereignis', 'datum_label', 'typ', 'subtyp', 'bedeutung']);
// Buchfakt: Subjekt und Aussage sind zusammen der Wortlaut (Aussage-Schlüssel). `kapitel`: der
// Autor hat Kapitel zugeordnet (world_fact_chapters.manual), das hält die Zeile am Leben.
const FACT = manualFields(['fakt', 'subjekt', 'kategorie', 'kapitel'], [['fakt', 'subjekt']]);
// Beziehung: `paar` (beide Figuren samt Typ) ist bei jeder Kante des Autors geschützt.
const RELATION = manualFields(['paar', 'beschreibung', 'machtverhaltnis', 'naehe'], [], (row) => row.origin === 'manual');

module.exports = { manualFields, EVENT, FACT, RELATION };
