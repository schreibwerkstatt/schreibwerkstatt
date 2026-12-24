// Kein Mittelpunkt «·» als Trenner in sichtbaren Texten oder KI-Prompts.
// Der Punkt liest sich wie maschinell gesetzt; die App trennt mit normaler
// Zeichensetzung: Kennzahlen und Meta-Zeilen mit Komma, Status + Erklärung mit
// Doppelpunkt, Legenden mit Satzpunkt/Strichpunkt, Alternativen mit « / »,
// Paare mit Klammer («Chrome (macOS)»), Aufzählungen im Prompt mit «- ».
// Kommentare und Log-Zeilen sind frei.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk, REPO_ROOT, rel } from './_helpers/scan.mjs';

// Begründete Ausnahmen (Datei → Grund).
const ALLOW = {
  'routes/jobs/shared/ai.js': 'HTML-Entity-Tabelle (middot → ·), kein Trenner',
  'lib/pdf-render/linebreak.js': 'Satzzeichen-Klasse für den Zeilenumbruch',
  'public/js/app/app-chrome.js': 'Avatar-Platzhalter ohne Initialen',
  'public/js/page-revision-diff.js': 'leere Diff-Zelle, aria-hidden',
  'public/js/editor/notebook/save-outage.js': 'Diagnose-Zeile für Log/Fehlerbericht',
  'public/js/editor/notebook/conflict-report.js': 'Diagnose-Zeile für Log/Fehlerbericht',
  'routes/book-editor.js': 'Log-Zeile',
  'routes/search.js': 'Log-Zeile',
  'routes/jobs/chat/page-chat-context.js': 'Log-Zeile (Prompt-Grössen)',
  'routes/jobs/book-map.js': 'completeJob-Detail = Log',
  'routes/jobs/redundancy.js': 'completeJob-Detail = Log',
};
// i18n-Keys, in denen «·» ein Malzeichen ist.
const I18N_ALLOW = new Set(['wortschatz.kpi.source.heaps']);

function stripComments(src, kind) {
  if (kind === 'html') return src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''));
  let s = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''));
  if (kind === 'js') s = s.split('\n').map(l => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
  return s;
}

test('i18n: kein «·» in de/en', () => {
  const treffer = [];
  for (const lang of ['de', 'en']) {
    const dict = JSON.parse(readFileSync(join(REPO_ROOT, 'public/js/i18n', `${lang}.json`), 'utf8'));
    for (const [k, v] of Object.entries(dict)) {
      if (typeof v === 'string' && v.includes('·') && !I18N_ALLOW.has(k)) treffer.push(`${lang}:${k} = ${v}`);
    }
  }
  assert.deepEqual(treffer, [], `«·» in i18n-Texten:\n${treffer.join('\n')}`);
});

test('Code, Partials, CSS, Prompts: kein «·» ausserhalb von Kommentaren und Logs', () => {
  const sources = [
    ...walk(join(REPO_ROOT, 'public/js'), '.js').map(f => [f, 'js']),
    ...walk(join(REPO_ROOT, 'lib'), '.js').map(f => [f, 'js']),
    ...walk(join(REPO_ROOT, 'routes'), '.js').map(f => [f, 'js']),
    ...walk(join(REPO_ROOT, 'public/partials'), '.html').map(f => [f, 'html']),
    ...walk(join(REPO_ROOT, 'public/css'), '.css').map(f => [f, 'css']),
    ...['index.html', 'landing.html', 'share.html'].map(f => [join(REPO_ROOT, 'public', f), 'html']),
  ];
  const treffer = [];
  for (const [file, kind] of sources) {
    const r = rel(file);
    if (ALLOW[r] || r.startsWith('public/js/i18n/') || r.startsWith('public/js/vendor/')) continue;
    const lines = stripComments(readFileSync(file, 'utf8'), kind).split('\n');
    lines.forEach((l, i) => {
      if (l.includes('·') && !/\blogger\.|console\.(log|warn|error)/.test(l)) treffer.push(`${r}:${i + 1}: ${l.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(treffer, [], `«·» als Trenner gefunden (Komma, Doppelpunkt, « / », Klammer oder «- » nehmen):\n${treffer.join('\n')}`);
});
