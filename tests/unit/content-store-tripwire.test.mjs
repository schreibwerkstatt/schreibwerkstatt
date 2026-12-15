// Regressionsschutz nach BookStack-Exit: keine `bs*`-Wrapper-Calls
// (bsGet/bsPut/bsPost/bsDelete/bsBatch/bsGetAll) — weder im Server-Code noch im
// Frontend (dort laeuft Storage-Zugriff ueber contentRepo, siehe
// content-repo-tripwire.test.mjs) — und kein BOOKSTACK_URL mehr im Server-Code.
// Falls jemals wieder ein BookStack-Pfad eingefuehrt wird, scheitert CI sofort.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, REPO_ROOT, rel, stripJsLineComment, walk } from './_helpers/scan.mjs';

const SERVER_DIRS = [
  join(REPO_ROOT, 'routes'),
  join(REPO_ROOT, 'lib'),
];

const BS_RE = /\bbs(Get|GetAll|Put|Post|Delete|Batch)\b/;
const BOOKSTACK_URL_RE = /\bBOOKSTACK_URL\b/;

function scan(dirs, re) {
  const violations = [];
  for (const dir of dirs) {
    for (const file of walk(dir, '.js')) {
      const lines = readFileSync(file, 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (re.test(stripJsLineComment(lines[i]))) violations.push(`${rel(file)}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  return violations;
}

test('no bs* wrapper calls in server code or public/js', () => {
  const violations = scan([...SERVER_DIRS, JS_DIR], BS_RE);
  assert.equal(violations.length, 0,
    'bs*-Wrapper-Calls gefunden — BookStack-Backend wurde entfernt:\n  ' + violations.join('\n  '));
});

test('no BOOKSTACK_URL reference in server code', () => {
  const violations = scan(SERVER_DIRS, BOOKSTACK_URL_RE);
  assert.equal(violations.length, 0,
    'BOOKSTACK_URL-Referenz gefunden — BookStack-Backend wurde entfernt:\n  ' + violations.join('\n  '));
});
