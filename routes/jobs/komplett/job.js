'use strict';
// Komplettanalyse-Jobs — Facade. Aufgeteilt nach Job-Typ:
//   job-komplett.js     — Katalog-Pipeline (P1–P6) + Nacht-Cron (runKomplettAnalyseAll).
//   job-delta.js        — Delta-Lauf «Nur Änderungen» (runKomplettDeltaJob).
//   job-kontinuitaet.js — Standalone-Kontinuitätscheck (runKontinuitaetJob).
//   job-erzaehlprofil.js— Standalone-Erzählprofil (runErzaehlprofilJob).
//   job-faktencheck.js  — Standalone-Weltfakten-Realitätscheck (runFaktencheckJob).
//   job-shared.js       — Verify-Stufe, Anachronismus-Datenbasis, Claude-Overrides.

const { runKomplettAnalyseJob, runKomplettAnalyseAll } = require('./job-komplett');
const { runKomplettDeltaJob } = require('./job-delta');
const { runKontinuitaetJob } = require('./job-kontinuitaet');
const { runErzaehlprofilJob } = require('./job-erzaehlprofil');
const { runFaktencheckJob } = require('./job-faktencheck');

module.exports = { runKomplettAnalyseJob, runKomplettDeltaJob, runKontinuitaetJob, runErzaehlprofilJob, runFaktencheckJob, runKomplettAnalyseAll };
