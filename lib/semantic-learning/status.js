'use strict';
// Geteilte Antwortform des Lernstands: eigener Stand (routes/semantic-learning.js)
// und alle Konten (routes/admin-semantic-learning.js).

const { MIN_LABELS, MIN_PER_CLASS, MIN_PRECISION, MIN_QUERIES } = require('./train');

function requirements() {
  return { minLabels: MIN_LABELS, minPerClass: MIN_PER_CLASS, minPrecision: MIN_PRECISION, minQueries: MIN_QUERIES };
}

function emptyTaskRow(task) {
  return { task, labels: 0, positives: 0, negatives: 0, active: false, threshold: null, metrics: null, trainedAt: null };
}

module.exports = { requirements, emptyTaskRow };
