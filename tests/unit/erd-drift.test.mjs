// docs/erd.md nennt jede Tabelle des Schemas und keine, die es nicht mehr gibt.
// Spalten stehen nicht dort, sondern in db/squashed-schema.js.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { SQUASHED_SCHEMA } from '../../db/squashed-schema.js';

const FTS_SHADOW = /_(data|idx|content|docsize|config)$/;

test('docs/erd.md nennt genau die Tabellen des Schemas', () => {
  const db = new Database(':memory:');
  db.exec(SQUASHED_SCHEMA);
  const all = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_version'").all();
  db.close();
  const fts = all.filter(r => /USING\s+fts5/i.test(r.sql)).map(r => r.name);
  const live = all.map(r => r.name).filter(n => !(FTS_SHADOW.test(n) && fts.includes(n.replace(FTS_SHADOW, ''))));

  const md = readFileSync(new URL('../../docs/erd.md', import.meta.url), 'utf8');
  const listed = new Set([...md.matchAll(/^- \*\*(\w+)\*\*/gm)].map(m => m[1]));
  for (const m of md.matchAll(/^Ohne Anmerkung: (.*)$/gm)) for (const t of m[1].matchAll(/`(\w+)`/g)) listed.add(t[1]);
  const inEdges = [...md.matchAll(/^\s+(\w+)\s+[|}{o.-]+\s+(\w+)\s*:/gm)].flatMap(m => [m[1], m[2]]);

  const known = new Set(live);
  assert.deepEqual(live.filter(t => !listed.has(t)), [], 'Tabelle fehlt in einem Abschnitt von docs/erd.md');
  assert.deepEqual([...new Set([...listed, ...inEdges])].filter(t => !known.has(t)), [], 'docs/erd.md nennt eine Tabelle, die es nicht gibt');
});
