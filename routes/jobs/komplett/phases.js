'use strict';
// Facade der Phasen des Volllaufs (./job-komplett.js). Delta-Lauf und Prüfungen holen
// Geteiltes direkt aus phases/ (Zeitstrahl, tokens). Aufteilung:
//   extraktion             – Phase 1 Vollextraktion (Single-/Multi-Pass) + Completeness-Gap
//   figuren                – Phase 2 Figuren-Konsolidierung + Soziogramm
//   orte                   – Phase 3 Orte/Songs (+ Fallback-Merges, Prelim, paralleler Orte-Call)
//   beziehungen-zeitstrahl – Phase 3b kapitelübergreifende Beziehungen + Phase 6 Zeitstrahl
//   coverage               – Coverage-Self-Audit (Extraktions-Recall, rein diagnostisch)
const { runPhase1 } = require('./phases/extraktion');
const { runPhase2 } = require('./phases/figuren');
const {
  runPhase3, runPhase3Songs, buildPrelimFigurenKompakt, runPhase3OrteCall,
} = require('./phases/orte');
const { runPhase3b, runZeitstrahl, runZeitstrahlPhase } = require('./phases/beziehungen-zeitstrahl');
const { runCoverageAudit } = require('./phases/coverage');

module.exports = {
  runPhase1, runPhase2, runPhase3, runPhase3Songs,
  buildPrelimFigurenKompakt, runPhase3OrteCall, runPhase3b, runZeitstrahl,
  runZeitstrahlPhase, runCoverageAudit,
};
