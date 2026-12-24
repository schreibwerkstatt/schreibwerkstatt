// Gate: ein Job-Start, der einen laufenden Job gleichen Schlüssels wiederverwendet,
// antwortet überall gleich — `{ jobId, existing: true }` (Form von startBookJob in
// routes/jobs/shared/start-job.js). Ein zweites Feld daneben zwingt jeden Aufrufer,
// beide Namen zu kennen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith('.js')) yield p;
  }
}

test('Job-Start-Dedup antwortet mit existing, nicht mit deduplicated', () => {
  const hits = [];
  for (const file of walk(path.join(root, 'routes'))) {
    const src = fs.readFileSync(file, 'utf8');
    src.split('\n').forEach((line, i) => {
      if (/res\.json\(\{[^}]*\bdeduplicated\s*:/.test(line)) hits.push(`${path.relative(root, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});
