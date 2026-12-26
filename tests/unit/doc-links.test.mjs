// Doku-Verweise: jeder relative Markdown-Link in den getrackten .md-Dateien zeigt
// auf eine vorhandene Datei, jeder #anker auf eine Überschrift (GitHub-Regeln)
// oder ein <a id>. Die Doku ist die Karte, nach der ein Agent arbeitet — ein
// toter Link nach einem Umbau schickt ihn still ins Leere.
// Ausgenommen: externe URLs, Codeblöcke und Inline-Code (Beispiele).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const DOCS = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter((f) => f && !f.startsWith('tests/fixtures/') && fs.existsSync(path.join(ROOT, f)));

const stripFences = (md) => md.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, '');
const slug = (h) => h.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase()
  .replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');

const anchorCache = new Map();
function anchorsOf(rel) {
  if (!anchorCache.has(rel)) {
    const md = stripFences(read(rel));
    const seen = new Map();
    const set = new Set([...md.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)].map((m) => m[1]));
    for (const m of md.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
      const base = slug(m[1]);
      const n = seen.get(base) || 0;
      set.add(n ? `${base}-${n}` : base);
      seen.set(base, n + 1);
    }
    anchorCache.set(rel, set);
  }
  return anchorCache.get(rel);
}

function brokenLinks(file, md = read(file)) {
  const out = [];
  const text = stripFences(md).replace(/`[^`\n]*`/g, '');
  for (const [, target] of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(target)) continue;
    const [pathPart, anchor] = target.split('#');
    const rel = pathPart
      ? path.relative(ROOT, path.resolve(ROOT, path.dirname(file), decodeURIComponent(pathPart)))
      : file;
    if (!fs.existsSync(path.join(ROOT, rel))) out.push(`${file}: ${target} (Datei fehlt)`);
    else if (anchor && rel.endsWith('.md') && !anchorsOf(rel).has(decodeURIComponent(anchor))) out.push(`${file}: ${target} (Anker fehlt)`);
  }
  return out;
}

test('Doku-Links zeigen auf vorhandene Dateien und Anker', () => {
  assert.ok(DOCS.includes('CLAUDE.md') && DOCS.includes('.claude/commands/feature.md'), 'Scan findet die Doku nicht');
  const broken = DOCS.flatMap((f) => brokenLinks(f));
  assert.deepEqual(broken, [], `Tote Links (Ziel verschoben oder umbenannt?):\n  ${broken.join('\n  ')}`);
});

test('der Prüfer erkennt tote Ziele und überspringt Beispiele', () => {
  assert.equal(brokenLinks('docs/x.md', '[a](gibt-es-nicht.md) [b](../CLAUDE.md#gibt-es-nicht)').length, 2);
  assert.deepEqual(brokenLinks('docs/x.md', '`[a](url)` [b](https://x.y) [c](../CLAUDE.md#arbeitsweise)\n```\n[d](weg.md)\n```\n'), []);
  assert.equal(slug('Merge ([a/b.js](../a/b.js))'), 'merge-abjs');
});
