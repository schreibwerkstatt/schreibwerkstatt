'use strict';
// Lese-Filter der Beat-Fundstellen (Score-Floor + nur anspringbare Treffer).
// Eine Definition für Board-Payload (routes/plot-helpers.js) und Prompt-Kontext
// (routes/jobs/plot/context.js): beide urteilen über «schwach» auf derselben
// Menge, sonst zeigt das Board amber und der Prompt hält den Beleg für sicher.

const appSettings = require('./app-settings');

function anchorReadOpts(userEmail = null) {
  return { minScore: Number(appSettings.get('plot.anchor.min_score')) || 0, navigableOnly: true, userEmail };
}

module.exports = { anchorReadOpts };
