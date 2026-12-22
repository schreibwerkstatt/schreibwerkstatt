'use strict';
// Stempel des juengsten lokalen Edits eines Abschnitts, der mit einem Blog-Push
// rausgeht: Text (`pages.updated_at`), Titel-Werkstatt und Blog-Daten. Die
// beiden letzten bewegen `pages.updated_at` nicht — wer nur die Seite
// vergleicht, haelt einen geaenderten Teaser oder ein neues Beitragsbild fuer
// „synchron" (Badge) bzw. ueberschreibt sie beim Pull still.
// Frontend-Pendant: public/js/cards/sync/sync-core.js#computeSyncStatus.

const { latest } = require('../blog-merge');
const { headlineUpdatedAt } = require('../../db/headline');
const { blogMetaUpdatedAt } = require('../../db/blog-meta');

/** Juengster Stempel der Metadaten (Titel-Werkstatt, Blog-Daten) oder null. */
function metaUpdatedAt(pageId) {
  return latest(headlineUpdatedAt(pageId), blogMetaUpdatedAt(pageId)) || null;
}

/** Juengster lokaler Edit: Seite (`pageUpdatedAt`) oder Metadaten. */
function localEditAt(pageId, pageUpdatedAt) {
  return latest(pageUpdatedAt, metaUpdatedAt(pageId)) || null;
}

module.exports = { metaUpdatedAt, localEditAt };
