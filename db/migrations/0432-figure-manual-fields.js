'use strict';
// Feld-Schutz der Figuren-Stammdaten (docs/komplett.md «Autorenpflege schlägt Analyse»),
// Muster locations.manual_fields (Migration 360).
//
// figures.manual_fields: JSON-Array der vom Autor geänderten Felder. Nur diese lässt die
//   Analyse stehen; `manually_edited` bleibt als «mindestens ein Feld geschützt».
//   Backfill: welche Felder der Autor bisher geändert hat, ist nicht bekannt — bereits
//   gepflegte Figuren schützen darum alle.
// figures.ki_werte: JSON-Objekt Feld → letzter Analysewert der geschützten Felder («Analyse-
//   Werte übernehmen»). Name, Geschlecht und Geburtsdatum stehen in ki_name/ki_geschlecht/
//   ki_geburtstag, dort liest sie auch der Abgleich zwischen den Läufen.
module.exports = {
  version: 432,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(figures)').all().map(c => c.name));
    for (const c of ['manual_fields', 'ki_werte']) {
      if (!cols.has(c)) db.exec(`ALTER TABLE figures ADD COLUMN ${c} TEXT`);
    }
    db.exec(`UPDATE figures
                SET manual_fields = '["name","kurzname","typ","geburtstag","geschlecht","beruf","wohnadresse","aeusseres","stimme","hintergrund","beschreibung","sozialschicht","praesenz","rolle","motivation","konflikt","entwicklung","arc","ist_erzaehler","eigenschaften"]'
              WHERE manually_edited = 1 AND manual_fields IS NULL`);
  },
};
