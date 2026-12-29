'use strict';
// Welche Figuren und Schauplätze nennt eine Frage an den Recherche-Chat? Nur deren
// Beschreibung geht mit (Block vor der Frage, public/js/prompts/recherche-world.js) —
// der System-Prompt trägt die Namen.

const { mentionsName } = require('../../lib/figure-name-patterns');
const { chatNamePatterns } = require('./chat/page-chat-figuren');

const MENTIONED_MAX = 8;
// Ein Wort, das in mehr Ortsnamen steht («Olten», «Wohnung»), bezeichnet keinen davon.
const WORD_MAX_PLACES = 3;
const WORD_MIN_LEN = 5;

const _words = (s) => new Set((String(s || '').match(/[\p{L}\p{M}\d]+/gu) || [])
  .filter(w => w.length >= WORD_MIN_LEN && /^\p{Lu}/u.test(w)));

/**
 * @param {string} text  die Frage (samt offener Fragen davor)
 * @param {Array<{name: string, kurzname?: string, weitere_namen?: string, kontext?: string}>} figures  entityList('figur', …, { withNames: true })
 * @param {Array<{name: string, kontext?: string}>} locations  entityList('ort')
 */
function mentionedEntities(text, figures = [], locations = []) {
  if (!text) return { figures: [], locations: [] };
  const figs = figures.filter(f => chatNamePatterns(f).some(p => mentionsName(text, p)));

  const asked = _words(text);
  const placesByWord = new Map();
  if (asked.size) {
    for (const l of locations) for (const w of _words(l.name)) {
      if (asked.has(w)) placesByWord.set(w, [...(placesByWord.get(w) || []), l]);
    }
  }
  const byWord = new Set([...placesByWord.values()].filter(ls => ls.length <= WORD_MAX_PLACES).flat());
  const locs = locations.filter(l => byWord.has(l) || (l.name && text.includes(l.name)));
  return { figures: figs.slice(0, MENTIONED_MAX), locations: locs.slice(0, MENTIONED_MAX) };
}

module.exports = { mentionedEntities };
