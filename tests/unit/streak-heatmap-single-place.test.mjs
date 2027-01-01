// Die 52-Wochen-Heatmap hat ein Markup (DESIGN.md «Book-Overview-Tiles»).
// Geprueft wird: `.overview-streak-grid` steht nur im Fragment
// partials/streak-heatmap.html, und jede Karte mit der Legende daneben bindet
// dieses Fragment ein statt ein eigenes Raster zu bauen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../../public/partials/', import.meta.url);
const files = readdirSync(DIR).filter(f => f.endsWith('.html')).map(f => [f, readFileSync(new URL(f, DIR), 'utf8')]);

test('Raster-Markup nur im Fragment', () => {
  assert.deepEqual(files.filter(([, s]) => /class="[^"]*overview-streak-(grid|week|scroll)/.test(s)).map(([f]) => f), ['streak-heatmap.html']);
});

test('Konsumenten binden das Fragment ein', () => {
  const users = files.filter(([f, s]) => f !== 'streak-heatmap.html' && s.includes('overview-streak-legend"'));
  assert.ok(users.length >= 2, 'Buch-Übersicht und Meine Statistik');
  for (const [f, s] of users) assert.ok(s.includes('<!-- @include streak-heatmap -->'), f);
});
