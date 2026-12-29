'use strict';
// Komplettanalyse-Jobs — Facade. Aufgeteilt nach Job-Typ:
//   job-komplett.js     — Volllauf, Katalog-Pipeline P1–P6 (runKomplettAnalyseJob).
//   delta/job.js        — Delta-Lauf «Nur Änderungen» (runKomplettDeltaJob).
//   delta/nacht-cron.js — Delta-Lauf für alle Bücher × User, abgeschaltet (runKomplettDeltaAll).
//   pruefung/job-kontinuitaet.js — Standalone-Kontinuitätscheck (runKontinuitaetJob).
//   pruefung/job-erzaehlprofil.js— Standalone-Erzählprofil (runErzaehlprofilJob).
//   pruefung/job-faktencheck.js  — Standalone-Weltfakten-Realitätscheck (runFaktencheckJob).

const { runKomplettAnalyseJob } = require('./job-komplett');
const { runKomplettDeltaJob } = require('./delta/job');
const { runKomplettDeltaAll } = require('./delta/nacht-cron');
const { runKontinuitaetJob } = require('./pruefung/job-kontinuitaet');
const { runErzaehlprofilJob } = require('./pruefung/job-erzaehlprofil');
const { runFaktencheckJob } = require('./pruefung/job-faktencheck');

module.exports = { runKomplettAnalyseJob, runKomplettDeltaJob, runKontinuitaetJob, runErzaehlprofilJob, runFaktencheckJob, runKomplettDeltaAll };
