'use strict';
// Befunde an den Kapiteln, berechnet auf den koaleszierten Blöcken vor dem Satz.
// Sie ändern nichts am PDF und gehen als `meta.*` an den Job:
//  - doubleNumbered: Titel nummerierter Kapitel, die selbst schon eine Nummer
//    tragen («Kapitel 1» unter der automatischen Nummer 1)
//  - emptyChapters: Kapitel, von denen nur der Titel gedruckt wird

const NUM_WORD = 'eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf'
  + '|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const ORDINAL = 'erste[srn]?|zweite[srn]?|dritte[srn]?|vierte[srn]?|fünfte[srn]?|sechste[srn]?|siebte[srn]?|achte[srn]?|neunte[srn]?|zehnte[srn]?'
  + '|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth';
const OWN_NUMBER_RES = [
  // «Kapitel 1», «Chapter IV», «Kapitel Eins»
  new RegExp(`^(?:kapitel|chapter)\\s+(?:\\d+|[ivxlc]+|${NUM_WORD})(?![\\p{L}\\p{N}])`, 'iu'),
  // «Zweites Kapitel», «Third Chapter»
  new RegExp(`^(?:${ORDINAL})\\s+(?:kapitel|chapter)(?![\\p{L}\\p{N}])`, 'iu'),
  // «3. Der Brief», «2.1 Anfang», «4) Ende», «5 – Ankunft»
  /^\d{1,3}(?:\.\d{1,3})*(?:[.):]|\s*[–—-])\s/u,
  /^\d{1,3}(?:\.\d{1,3})+\s/u,
  // «IV. Heimkehr» — römisch nur in Versalien und mit Punkt/Klammer
  /^[IVXLC]+[.):]\s/u,
  // nur die Nummer: «5», «5.», «IV»
  /^(?:\d{1,3}|[IVXLC]+)[.):]?$/u,
];

function titleHasOwnNumber(title) {
  const t = String(title || '').trim();
  return OWN_NUMBER_RES.some(re => re.test(t));
}

// Druckt dieses HTML etwas? Text, Bild oder Tabelle zählen, leere Absätze und
// blosse Leerräume nicht.
function _printsSomething(html) {
  const s = String(html || '');
  if (/<(?:img|table|svg)\b/i.test(s)) return true;
  return /\S/.test(s.replace(/<[^>]*>/g, '').replace(/&(?:nbsp|#160|#xa0);/gi, ' ').replace(/[\u200b\u00ad]/g, ''));
}

/** @param blocks Ausgabe von _coalesceGroups  @param labels computeChapterLabels */
function chapterFindings(blocks, labels) {
  const doubleNumbered = [];
  const emptyChapters = [];
  blocks.forEach((b, i) => {
    if (!b.isChapter || b.isBibliography) return;
    if (labels[i].label && titleHasOwnNumber(b.title)) doubleNumbered.push(b.title);
    // Reine Überschrift über Unterkapiteln ist gewollt.
    const next = blocks[i + 1];
    const hasSub = !!next?.isChapter && labels[i + 1].depth > labels[i].depth;
    if (!hasSub && !b.items.some(it => _printsSomething(it.html))) emptyChapters.push(b.title);
  });
  return { doubleNumbered, emptyChapters };
}

module.exports = { chapterFindings, titleHasOwnNumber };
