// Geprueft wird: ein beschrifteter Knopf, der einen KI-/Analyse-Lauf startet,
// sieht ueberall gleich aus — `.btn-compact`, umrandet, nie `primary`. Gefuellt
// ist er nur im Leerzustand (`.card-empty-cta`) oder als Absenden eines
// Formulars (ALLOW, mit Grund). Icon-Knoepfe (Karten- und Abschnittskopf,
// Tabellenzeile) und Menueeintraege sind eigene Muster. DESIGN.md «Buttons».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../../public/partials/', import.meta.url);

// Handler, die einen Lauf starten. Neuer Lauf mit Textknopf ⇒ hier eintragen.
const RUN = /\b(runFigurenAlterScan|runFigurSchulVorschlag|runFigurStationenVorschlag|runFigurenNaehe|runBookMap|runBookMapLabels|runRedundanz|buildRedundanzIndex|nameGuardRun|faktencheckRun|wfFactcheckRun|kontinuitaetRun|kontinuitaetRecheckChanged|generateExpose|twSuggest|runScan|scanMotif|runConsistency|runSourceDetect|runTagebuchRueckblick|runSubmissionPackage|buildIndex|buildSummaries)\(/;
const OTHER_PATTERN = /\b(icon-btn|context-menu-item|card-empty-cta)\b/;
const ALLOW = {
  'submissions-package.html:runSubmissionPackage': 'Absenden des Formulars',
  'buchlandkarte-redundanz.html:buildRedundanzIndex': 'Leerzustand ohne Index bzw. Link im Hinweistext',
};

test('KI-Lauf mit Text: ueberall .btn-compact, nie primary', () => {
  const offenders = [];
  let found = 0;
  for (const file of readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = readFileSync(new URL(file, dir), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const [tag] of html.matchAll(/<button\b(?:"[^"]*"|[^>"])*>/g)) {
      const run = tag.match(/@click[\w.]*="([^"]*)"/)?.[1].match(RUN)?.[1];
      if (!run) continue;
      const cls = tag.match(/\sclass="([^"]*)"/)?.[1] || '';
      if (OTHER_PATTERN.test(cls) || ALLOW[`${file}:${run}`]) continue;
      found++;
      const names = cls.split(/\s+/);
      if (!names.includes('btn-compact') || names.includes('primary')) offenders.push(`${file}: ${run} hat class="${cls}"`);
    }
  }
  assert.ok(found >= 15, `nur ${found} Startknoepfe gefunden — Muster pruefen`);
  assert.deepEqual(offenders, []);
});
