// Gate fuer Rueckmeldungen (DESIGN.md «Rückmeldungen: ein Ort je Kontext»):
// je Kontext genau eine Klasse —
//   Formular / Dialog-Eingabe   → .card-form-error / .card-form-saved / .card-form-warn
//   Vorgang einer Karte          → .card-status (+ --error)
//   Hinweisstreifen ueber Inhalt → .status-banner (+ --ok/--warn/--err/--info/--neutral)
// `.error-msg`/`.success-msg` bleiben fuer Inline-Fragmente in JS-erzeugten
// Status-Strings (status-msg.css) und kommen im Markup nicht vor.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const PUBLIC = join(REPO_ROOT, 'public');
const rel = (p) => relative(REPO_ROOT, p);

function walk(dir, ext, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'vendor' || entry === 'fonts') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, ext, out);
    else if (ext.test(entry)) out.push(full);
  }
  return out;
}

const htmlFiles = () => walk(PUBLIC, /\.html$/).filter((f) => !/landing|share/.test(rel(f)));

test('keine Eigenbau-Rueckmeldeklassen im Markup', () => {
  const BAD = [
    [/\bclass="[^"]*\b(?:error|success)-msg\b/, '.error-msg/.success-msg (→ .card-form-error bzw. .card-status--error)'],
    [/\b(?:error|success)-msg--banner\b/, '…-msg--banner (→ .status-banner--err/--ok)'],
    [/\bmuted-msg--error\b/, '.muted-msg--error (→ .card-status--error)'],
    [/\b(?!card-)[a-z-]+-status--error\b/, '<feature>-status--error (→ .card-status--error)'],
  ];
  const hits = [];
  for (const f of htmlFiles()) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const [re, hint] of BAD) if (re.test(line)) hits.push(`${rel(f)}:${i + 1}  ${hint}`);
    });
  }
  assert.deepEqual(hits, [], 'Rueckmeldung ausserhalb der drei Orte:\n' + hits.join('\n'));
});

// Banner-Klassen mit eigener Flaeche. Ausnahmen mit Grund.
const BANNER_ALLOW = {
  'public/css/layout/layout-base.css': 'App-Chrom: Session-/Dev-Leiste am Fensterrand (fix positioniert, global), kein Hinweis ueber einem Inhalt',
  'public/css/components/onboarding.css': 'Willkommens-Kopf der Onboarding-Karte in Karten-Akzentfarbe, keine Statusmeldung',
};

test('Banner-Flaechen nur aus status-banner.css', () => {
  const hits = [];
  for (const f of walk(join(PUBLIC, 'css'), /\.css$/)) {
    const r = rel(f);
    if (r === 'public/css/components/status-banner.css' || BANNER_ALLOW[r] || /\/share\/|share\.css|tokens/.test(r)) continue;
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim();
      if (!/-banner(?![\w-]*__)/.test(sel)) continue;
      if (/(?:^|;|\s)(?:background|border|border-color|border-left)\s*:/.test(m[2])) hits.push(`${r}: ${sel.replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(hits, [],
    'Banner mit eigener Flaeche/Rahmen — `status-banner status-banner--<ton>` setzen, Feature-Klasse traegt nur Abstand:\n' + hits.join('\n'));
});

test('Banner-Allowlist ist nicht verwaist', () => {
  const stale = Object.keys(BANNER_ALLOW).filter((p) => {
    try { return !/-banner/.test(readFileSync(join(REPO_ROOT, p), 'utf8')); } catch { return true; }
  });
  assert.deepEqual(stale, []);
});
