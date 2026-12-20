'use strict';
// Herkunft einer Idee: welcher Chat sie vorgeschlagen bzw. aus welchem
// Analyse-Befund (Kapitel-/Buchbewertung, Kontinuitaet, Redundanz,
// Erzaehlprofil) sie festgehalten wurde. Eigene Tabelle statt Spalte an
// `ideen`, weil eine Idee mehrere Herkuenfte tragen kann: beim Zusammenfuehren
// ziehen die Zeilen der aufgehenden Ideen ins Ziel um (db/ideen.js#mergeIdeen).
// Keine Zeile = von Hand angelegt — so stehen auch alle bestehenden Ideen da.
//
// `kind` ohne CHECK: geprueft wird im Server gegen
// lib/ideen-status.js#IDEE_SOURCE_KINDS; ein neuer Key braucht so keinen
// Tabellen-Neuaufbau. `ref` ist der Schluessel des Befunds innerhalb seiner
// Herkunft und traegt nur die Dubletten-Sperre (je Person, Buch, Herkunft —
// gelesen ueber den JOIN auf `ideen`, db/ideen.js#findIdeeBySource).
module.exports = {
  version: 392,
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS idea_sources (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      idea_id    INTEGER NOT NULL REFERENCES ideen(id) ON DELETE CASCADE,
      kind       TEXT    NOT NULL,
      ref        TEXT,
      created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_idea_sources_idea ON idea_sources(idea_id)');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_idea_sources_ref ON idea_sources(kind, ref)
               WHERE ref IS NOT NULL`);
  },
};
