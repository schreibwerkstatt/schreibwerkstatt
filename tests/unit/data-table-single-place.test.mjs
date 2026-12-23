// Gate fuer die Tabellen-Grundform (DESIGN.md „Sortierbare Tabelle" →
// „Grundform der Tabelle"): jede <table> im Markup traegt `data-table`
// (components/data-table.css) — Kopfzeile, Zeilenabstand, Hover und Zahlen-
// Spalte `.num` stehen an einem Ort. Eine Feature-Klasse daneben traegt nur
// ihre Abweichung. Ohne Gate standen 15 Tabellen-Familien mit vier Kopfzeilen-
// Stilen und Zeilenpolstern zwischen 3 und 12 px nebeneinander.
//
// Geprueft wird:
//   1. Jede <table> in public/partials/*.html und public/index.html hat
//      `data-table` in ihrem class-Attribut — ausser ihre Klasse steht in
//      EXCEPTIONS (mit Grund).
//   2. Keine Feature-Zahlenklasse mehr neben `.num`: ein `<td>`/`<th>` in einer
//      data-table traegt keine Klasse `*-num` (die Grundform hat `.num`).
//   3. EXCEPTIONS enthaelt keine Leiche (Klasse kommt im Markup noch vor).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const PARTIALS = join(ROOT, 'public', 'partials');

// Klasse am <table> → Grund, warum die Grundform nicht passt.
const EXCEPTIONS = {
  'heatmap-table': 'Heatmap: feste Zeilen/Spalten-Semantik, bewusst dichte Farbzellen',
  'overview-presence-matrix': 'Präsenz-Matrix: Zellen sind Farbfelder, keine Datenzeilen',
  'ap-table': 'Autorenprofil: Spaltenköpfe sind Buchtitel (keine Caps), klebende Kennzahl-Spalte, border-collapse: separate',
  'figur-cv-table': 'Lebenslauf-Matrix: Spaltenköpfe sind Figurennamen (keine Caps), feste Spaltenbreiten',
  'tw-table': 'Titelwerkstatt: jede Datenzeile ist EINE colspan-Zelle mit eigenem Grid',
  'job-stats-table': 'Job-Statistik-Kachel: aufklappbare Zeilen mit verschachtelter Lauf-Tabelle',
  'job-runs-table': 'Lauf-Tabelle innerhalb einer aufgeklappten Job-Statistik-Zeile',
  'table-dialog-grid': 'Tabellen-Dialog des Notebook-Editors: Größenraster zum Anklicken, keine Daten',
};

function sources() {
  const files = readdirSync(PARTIALS).filter((f) => f.endsWith('.html')).map((f) => join(PARTIALS, f));
  files.push(join(ROOT, 'public', 'index.html'));
  return files.map((f) => ({ rel: f.slice(ROOT.length), text: readFileSync(f, 'utf8') }));
}

// `[^>]` matcht in JS auch Zeilenumbrüche — mehrzeilige Tags zählen mit.
const TABLE_RE = /<table\b[^>]*>/g;
const classOf = (tag) => (tag.match(/\sclass="([^"]*)"/) || [, ''])[1].split(/\s+/).filter(Boolean);

test('jede <table> trägt data-table oder steht begründet in EXCEPTIONS', () => {
  const hits = [];
  for (const { rel, text } of sources()) {
    for (const m of text.matchAll(TABLE_RE)) {
      const cls = classOf(m[0]);
      if (cls.includes('data-table')) continue;
      if (cls.some((c) => c in EXCEPTIONS)) continue;
      const line = text.slice(0, m.index).split('\n').length;
      hits.push(`${rel}:${line}  class="${cls.join(' ')}"`);
    }
  }
  assert.deepEqual(hits, [], 'Tabelle ohne Grundform `data-table` (components/data-table.css):\n' + hits.join('\n'));
});

test('Zahlen-Spalten in einer data-table nur über .num', () => {
  const hits = [];
  for (const { rel, text } of sources()) {
    for (const m of text.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/g)) {
      if (!classOf(m[0].match(TABLE_RE)[0]).includes('data-table')) continue;
      for (const c of m[0].matchAll(/<t[hd]\b[^>]*\sclass="([^"]*)"/g)) {
        const bad = c[1].split(/\s+/).find((x) => /-num$/.test(x));
        if (bad) hits.push(`${rel}  ${bad}`);
      }
    }
  }
  assert.deepEqual([...new Set(hits)], [], 'Feature-Zahlenklasse statt `.num`:\n' + [...new Set(hits)].join('\n'));
});

test('EXCEPTIONS ohne Leichen', () => {
  const all = sources().map((s) => s.text).join('\n');
  const dead = Object.keys(EXCEPTIONS).filter((c) => !new RegExp(`<table\\b[^>]*\\b${c}\\b`).test(all));
  assert.deepEqual(dead, [], 'Ausnahme ohne Tabelle im Markup — entfernen:\n' + dead.join('\n'));
});
