'use strict';
// Coverage-Self-Audit (F2): Stichprobe und Auswertung. Rein. Der Call: ./phases/coverage.js.
const { formatAbschnitt, formatAbschnitte } = require('../shared/book-text-format');

/** Coverage-Self-Audit (F2): Stichprobengrösse. `minSetting` (ai.komplett.coverage_audit_chapters)
 *  ist die Untergrenze, 0 = aus; darüber wächst die Stichprobe mit einem Drittel der Kapitel,
 *  gedeckelt auf COVERAGE_MAX_CHAPTERS. Ein festes N mass bei 5 Kapiteln mehr als die Hälfte,
 *  bei 180 Kapiteln unter 2 %. Der Deckel hält die Messung (sie schreibt nichts in den
 *  Katalog) bei grossen Büchern bezahlbar. Rein. */
const COVERAGE_MAX_CHAPTERS = 20;
function coverageSampleSize(minSetting, chapterCount) {
  const min = Math.max(0, Math.min(COVERAGE_MAX_CHAPTERS, parseInt(minSetting, 10) || 0));
  if (min <= 0) return 0;
  return Math.min(COVERAGE_MAX_CHAPTERS, Math.max(min, Math.ceil((chapterCount || 0) / 3)));
}

/** Coverage-Self-Audit (F2): wählt bis zu `n` gleichmässig über das Buch verteilte,
 *  nicht-leere Kapitel als Stichprobe und baut je Kapitel den Prüftext (auf
 *  `maxCharsPerChapter` gedeckelt — die Stichprobe misst Recall, nicht Vollextraktion).
 *  Deterministisch (kein Zufall) → reproduzierbar. Pure, testbar. */
function sampleChapters(groups, groupOrder, n, maxCharsPerChapter = 40000) {
  if (!groups || !groupOrder || n <= 0) return [];
  const nonEmpty = groupOrder.filter(k => {
    const g = groups.get(k);
    return g && (g.pages || []).some(p => (p.text || '').trim());
  });
  if (!nonEmpty.length) return [];
  const count = Math.min(n, nonEmpty.length);
  const idxs = new Set();
  for (let i = 0; i < count; i++) {
    idxs.add(Math.min(nonEmpty.length - 1, Math.floor((i + 0.5) * nonEmpty.length / count)));
  }
  return [...idxs].map(i => {
    const g = groups.get(nonEmpty[i]);
    // Deckel auf Abschnittsebene: der letzte Abschnitt wird im Text gekürzt, nicht
    // das formatierte Ergebnis — sonst bliebe ein offenes `<abschnitt>`-Tag stehen.
    const kept = [];
    let used = 0;
    for (const p of (g.pages || [])) {
      const head = formatAbschnitt({ title: p.title, text: '' }).length;
      const room = maxCharsPerChapter - used - head;
      if (room <= 0) break;
      const text = p.text.length > room ? p.text.slice(0, room) : p.text;
      kept.push({ title: p.title, text });
      used += head + text.length + 2;
      if (text.length < p.text.length) break;
    }
    return { name: g.name, chText: formatAbschnitte(kept) };
  });
}

/** Coverage-Self-Audit (F2): aggregiert die Per-Stichprobe-Ergebnisse zu einem Recall-Score
 *  = erkannte / (erkannte + fehlende). null, wenn die Stichprobe keine Entitäten enthielt.
 *  Pure, testbar. */
function computeCoverageScore(samples) {
  let erkannt = 0, fehlend = 0;
  const missFig = [], missOrt = [];
  for (const s of (samples || [])) {
    erkannt += (Number(s?.erkannte_figuren) || 0) + (Number(s?.erkannte_orte) || 0);
    const mf = (s?.fehlende_figuren || []).filter(Boolean);
    const mo = (s?.fehlende_orte || []).filter(Boolean);
    fehlend += mf.length + mo.length;
    missFig.push(...mf); missOrt.push(...mo);
  }
  const denom = erkannt + fehlend;
  return {
    score: denom > 0 ? Math.round((erkannt / denom) * 100) / 100 : null,
    erkannt, fehlend,
    missingFiguren: [...new Set(missFig)].slice(0, 20),
    missingOrte: [...new Set(missOrt)].slice(0, 20),
  };
}

module.exports = {
  sampleChapters, coverageSampleSize, computeCoverageScore,
};
