'use strict';
// Lernstand des semantischen Active Learning über ALLE Konten — Admin-Tab
// Semantik. Der eigene Lernstand liegt unter /semantic-learning/status und
// wird im Profil-Reiter «Lernstand» gezeigt. Nur Lesen, hinter requireAdmin.

const express = require('express');
const { requireAdmin } = require('../lib/admin-mw');
const { setContext } = require('../lib/log-context');
const learningDb = require('../db/semantic-learning');
const { currentModelKey, TASKS } = require('../lib/semantic-learning/shared');
const { requirements, emptyTaskRow } = require('../lib/semantic-learning/status');

const router = express.Router();
router.use(requireAdmin);
router.use((req, _res, next) => { setContext({ book: null }); next(); });

router.get('/status', (req, res) => {
  const modelKey = currentModelKey();
  const accounts = new Map();
  for (const row of learningDb.learningStatusAll(modelKey)) {
    let acc = accounts.get(row.userEmail);
    if (!acc) {
      acc = { email: row.userEmail, displayName: row.displayName, byTask: new Map() };
      accounts.set(row.userEmail, acc);
    }
    const { userEmail: _u, displayName: _d, ...taskRow } = row;
    acc.byTask.set(row.task, taskRow);
  }
  res.json({
    modelKey,
    requirements: requirements(),
    accounts: [...accounts.values()].map(acc => ({
      email: acc.email,
      displayName: acc.displayName,
      tasks: TASKS.map(task => acc.byTask.get(task) || emptyTaskRow(task)),
    })),
  });
});

module.exports = router;
