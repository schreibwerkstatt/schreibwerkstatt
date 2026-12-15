// Gate fuer Rueckmeldungen (DESIGN.md «Rückmeldungen: ein Ort je Kontext»):
// je Kontext genau eine Klasse —
//   Formular / Dialog-Eingabe   → .card-form-error / .card-form-saved / .card-form-warn
//   Vorgang einer Karte          → .card-status (+ --error)
//   Hinweisstreifen ueber Inhalt → .status-banner (+ --ok/--warn/--err/--info/--neutral)
// `.error-msg`/`.success-msg` bleiben fuer Inline-Fragmente in JS-erzeugten
// Status-Strings (status-msg.css) und kommen im Markup nicht vor.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, assertNoStale, cssRules, cssSources, rel, walk } from './_helpers/scan.mjs';

const PUBLIC = join(REPO_ROOT, 'public');

const htmlFiles = () => walk(PUBLIC, { ext: /\.html$/, skipDirs: ['vendor', 'fonts'] }).filter((f) => !/landing|share/.test(rel(f)));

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
  for (const { rel: r, text } of cssSources({ exclude: [/\/share\/|share\.css|tokens/] })) {
    if (r === 'public/css/components/status-banner.css' || BANNER_ALLOW[r]) continue;
    for (const { selector: sel, body, line } of cssRules(text)) {
      if (!/-banner(?![\w-]*__)/.test(sel)) continue;
      if (/(?:^|;|\s)(?:background|border|border-color|border-left)\s*:/.test(body)) hits.push(`${r}:${line}: ${sel.replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(hits, [],
    'Banner mit eigener Flaeche/Rahmen — `status-banner status-banner--<ton>` setzen, Feature-Klasse traegt nur Abstand:\n' + hits.join('\n'));
});

test('Banner-Allowlist ist nicht verwaist', () => {
  const css = new Map(cssSources().map((s) => [s.rel, s.raw]));
  assertNoStale(BANNER_ALLOW, (p) => /-banner/.test(css.get(p) ?? ''));
});
