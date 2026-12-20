'use strict';
// lib/content-store/anchor-meta.js — welche Bereiche der Buch-Kanal nach
// Zusammenfuehren/Teilen/Loeschen eines Abschnitts meldet.

const test = require('node:test');
const assert = require('node:assert/strict');
const { kindsFromMoved, KIND_BY_TABLE, DELETE_KINDS } = require('../../lib/content-store/anchor-meta');

test('kindsFromMoved: Tabellen mit und ohne Spalte, Nullen und Unbekanntes fallen weg', () => {
  const kinds = kindsFromMoved({
    'ideen.page_id': 2,
    research_item_findings: 1,
    'motif_pages.page_id': 0,
    'lektorat_time.page_id': 4,
    'figures.erste_erwaehnung_page_id': 1,
    'draft_figure_occurrences.page_id': 3,
  });
  assert.deepEqual(kinds.sort(), ['figuren', 'ideen', 'recherche']);
  assert.deepEqual(kindsFromMoved(null), []);
});

test('Bereichsnamen sind die des Frontends (KIND_CARDS)', async () => {
  const { KIND_CARDS } = await import('../../public/js/app/app-collab-stream.js');
  const known = Object.keys(KIND_CARDS);
  for (const k of [...Object.values(KIND_BY_TABLE), ...DELETE_KINDS, 'redaktion']) {
    assert.ok(known.includes(k), `unbekannter Bereich ${k}`);
  }
});
