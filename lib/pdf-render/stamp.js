'use strict';
// Nach-Body-Pässe, die über die gepufferte Seitenfolge iterieren und via
// switchToPage auf einzelne Seiten stempeln: TOC-Seitenzahlen, Titelei-
// Nummerierung, laufende Kopf-/Fusszeile und Schnittmarken. Kein Layout-Fluss,
// nur nachträgliches Zeichnen auf fertige Seiten.

const { MM_TO_PT, _romanize, _isVersoPageIdx } = require('./layout');
const { _drawHeaderFooter, _drawCropMarks } = require('./chrome');
const { TOC_PAGENUM_RESERVE_FALLBACK_PT, _drawLeader } = require('./pages');
const { bodyPageStates, chapterStartSet: _chapterStartSet } = require('./page-numbers');

// TOC-Page-Numbers-Stempel-Pass: für jeden Plan-Eintrag mit gerenderter Position
// die effektive Body-Pagenummer rechts ausrichten. Einträge mit pageIdx < 0
// (über TOC-Tiefe gefiltert / nicht im Body gerendert) und Ziel-Seiten im
// Counter-Skip (bodyPageNum == null) werden geskippt.
function stampTocPageNumbers(doc, { tocEffective, tocPlan, tocPositions, pageNumByIdx, config }) {
  if (!(tocEffective.enabled && tocEffective.showPageNumbers && tocPositions.length === tocPlan.length)) return;
  const tocFont = config.font.toc || config.font.body;
  const reservePt = (tocEffective.pageNumReserveMm != null)
    ? tocEffective.pageNumReserveMm * MM_TO_PT
    : TOC_PAGENUM_RESERVE_FALLBACK_PT;
  for (let i = 0; i < tocPlan.length; i++) {
    const pos = tocPositions[i];
    const plan = tocPlan[i];
    if (!pos || plan.pageIdx < 0) continue;
    const bodyPageNum = pageNumByIdx.get(plan.pageIdx);
    if (bodyPageNum == null) continue;
    doc.switchToPage(pos.tocPageIdx);
    // save/restore PRO SEITE: ein save auf Seite A und das restore auf Seite B
    // schrieben ein unpaariges Q in B's Content-Stream (PDF-Syntaxfehler).
    doc.save();
    doc.font('toc').fontSize(tocFont.sizePt || 11).fillColor(tocFont.color || '#000000');
    const pageW = doc.page.width;
    // Rechtsmarge der Ziel-Seite lesen: switchToPage stellt die pro-Seite
    // gespeicherten (bei mirrorMargins bereits gespiegelten) Margins wieder her,
    // sodass die Seitenzahl auf Verso/Recto am selben Bund-relativen Ort steht
    // wie die Leader-Reserve im _renderToc-Pass.
    const xRight = pageW - doc.page.margins.right - reservePt;
    doc.text(String(bodyPageNum), xRight, pos.y, {
      width: reservePt,
      align: 'right',
      lineBreak: false,
    });
    // Leader nur zusammen mit der Zahl (vermessen in _renderToc).
    _drawLeader(doc, pos.leader);
    doc.restore();
  }
}

// Sprungmarken der Verzeichnisse (Inhalt, Abbildungen, Tabellen): jede Zeile
// fuehrt auf den Anfang ihrer Zielseite. `rows`: [{ fromIdx, box, toIdx }].
// Der Aufrufer laesst den Pass im PDF/X weg — der Druckstandard verbietet
// Anmerkungen im Satzspiegel.
function linkDirectoryRows(doc, rows) {
  const named = new Set();
  for (const { fromIdx, box, toIdx } of rows) {
    const name = `seite-${toIdx}`;
    if (!named.has(name)) {
      named.add(name);
      doc.switchToPage(toIdx);
      doc.addNamedDestination(name);
    }
    doc.switchToPage(fromIdx);
    doc.goTo(box.x, box.y, box.w, box.h, name);
  }
}

// Zeilen des Inhaltsverzeichnisses fuer linkDirectoryRows. Anders als die
// Seitenzahl haengt der Sprung nicht an der Zaehlung: auch ein Kapitel ohne
// gedruckte Nummer ist ein Ziel.
function tocLinkRows(tocPlan, tocPositions) {
  return tocPositions.flatMap((pos, i) => (pos && tocPlan[i].pageIdx >= 0
    ? [{ fromIdx: pos.tocPageIdx, box: pos.box, toIdx: tocPlan[i].pageIdx }] : []));
}

// Titelei-Nummerierungs-Pass (eigener Zählstrang). Nummeriert die Seiten
// zwischen Cover und Body-Start (Titel/Widmung/Motto/TOC) — Cover nie
// (Full-Bleed), leere/Impressum-Seiten auch nicht. 'roman' → i, ii, iii,
// 'arabic' → 1, 2, 3. Nur Footer, kein laufender Header. Sichtbar erst ab
// frontMatterNumberFirstVisible; frühere Seiten zählen mit, zeigen keine Nummer.
function stampFrontMatterNumbering(doc, { layout, range, coverPageCount, bodyStartPageIdx, blankPageIdxs, book, author, margins, marginsFor = null, isVerso = null, trimOffsetPt = 0, chromeFonts, truncated = null }) {
  const versoAt = isVerso || ((i) => _isVersoPageIdx(i, coverPageCount));
  let clamped = false;
  const fmNumbering = layout.frontMatterNumbering; // 'none' | 'roman' | 'arabic'
  if (fmNumbering !== 'roman' && fmNumbering !== 'arabic') return false;
  const fmStartIdx = range.start + coverPageCount;
  let fmCnt = 0;
  for (let i = fmStartIdx; i < bodyStartPageIdx; i++) {
    // Leere Rückseiten und das Impressum verbrauchen eine Zahl, zeigen sie aber
    // nicht — sonst stünden gerade Zahlen rechts.
    fmCnt += 1;
    if (blankPageIdxs.has(i)) continue;
    if (fmCnt < layout.frontMatterNumberFirstVisible) continue;
    const label = fmNumbering === 'roman' ? _romanize(fmCnt).toLowerCase() : String(fmCnt);
    doc.switchToPage(i);
    clamped = _drawHeaderFooter(doc, layout, {
      trimOffsetPt,
      truncated,
      title: book.name || '',
      author,
      chapter: '',
      pageTitle: '',
      page: label,
      pages: null,
      isVerso: versoAt(i),
      skipHeader: true,
    }, marginsFor ? marginsFor(i) : margins, chromeFonts) || clamped;
  }
  return clamped;
}

// Beide Kopf-/Fusszeilen-Pässe liefern `true`, wenn eine Zeile mangels Rand
// geklemmt wurde (chrome.js#hfRowY, Befund `meta.headerFooterClamped`), und
// sammeln gekürzte Texte in der Map `truncated` (Befund `meta.headerFooterTruncated`).
//
// Header/Footer-Stempel-Pass für alle Body-Pages. Aktuelle Kapitel-/Page-
// Bezeichnung über die First-Page-Maps; Seitenzahl aus pageNumByIdx (null →
// {page} bleibt leer); Sichtbarkeits-Gate ab pageNumberFirstVisible.
//
// Kapitelanfang (Kopf-/Fusszeile unterdrückt) ist nur ein Eintrag mit
// `opensPage` (body.js: Top-Level-Kapitel bzw. Sub-Kapitel auf eigener Seite),
// der OBEN auf der Seite steht (page-numbers.js#chapterStartSet) — ein Kapitel
// mitten auf der Seite ist kein Seitenanfang, oben läuft dort der Vorgänger. `{chapter}` und
// `{pageTitle}` nennen den Eintrag am Kopf der Seite (bodyPageStates) — auch
// ein Sub-Kapitel, das ohne eigene Seite beginnt, gilt ab der Folgeseite.
function stampHeaderFooter(doc, { range, bodyStartPageIdx, layout, blankPageIdxs, chapterFirstPage, pageTitleFirstPage, chapterEndSet, pageNumByIdx, totalBodyPages, book, author, margins, marginsFor = null, isVerso = null, trimOffsetPt = 0, chromeFonts, truncated = null }) {
  const versoAt = isVerso || ((i) => _isVersoPageIdx(i));
  let clamped = false;
  const chapterStartSet = _chapterStartSet({ range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage });
  const skipHeaderOnChapter = !layout.showHeaderOnChapterStart;
  const skipFooterOnChapter = layout.showFooterOnChapterStart === false;
  const skipHeaderOnChapterEnd = layout.showHeaderOnChapterEnd === false;
  const skipFooterOnChapterEnd = layout.showFooterOnChapterEnd === false;
  // Kapitel und Abschnitt je Seite: der Eintrag an ihrem Kopf (SSoT mit dem
  // Seitenzahl-Pass, page-numbers.js#bodyPageStates).
  for (const st of bodyPageStates({ range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage })) {
    const i = st.pageIdx;
    const chapterTitle = st.chapter?.title || '';
    const pageTitle = st.page?.title || '';
    if (blankPageIdxs.has(i)) continue; // leere Verso-Seiten + Impressum: kein Header/Footer
    doc.switchToPage(i);
    const rawPageNum = pageNumByIdx.get(i); // null fuer geskippte Pages → {page} bleibt leer
    const pageNum = (rawPageNum != null && rawPageNum >= layout.pageNumberFirstVisible) ? rawPageNum : null;
    const isChapterStart = chapterStartSet.has(i);
    const isChapterEnd = chapterEndSet.has(i);
    clamped = _drawHeaderFooter(doc, layout, {
      trimOffsetPt,
      truncated,
      title: book.name || '',
      author,
      chapter: chapterTitle,
      pageTitle,
      page: pageNum,
      pages: totalBodyPages,
      isVerso: versoAt(i),
      skipHeader: (isChapterStart && skipHeaderOnChapter) || (isChapterEnd && skipHeaderOnChapterEnd),
      skipFooter: (isChapterStart && skipFooterOnChapter) || (isChapterEnd && skipFooterOnChapterEnd),
    }, marginsFor ? marginsFor(i) : margins, chromeFonts) || clamped;
  }
  return clamped;
}

// Schnittmarken-Pass auf ALLEN Seiten (inkl. Frontmatter/Cover), im Markenrand
// ausserhalb der BleedBox. `trimOffsetPt` = Abstand Medienkante → Endformat.
function stampCropMarks(doc, { trimOffsetPt }) {
  const full = doc.bufferedPageRange();
  for (let i = full.start; i < full.start + full.count; i++) {
    doc.switchToPage(i);
    _drawCropMarks(doc, trimOffsetPt);
  }
}

module.exports = {
  linkDirectoryRows, tocLinkRows, stampTocPageNumbers, stampFrontMatterNumbering, stampHeaderFooter, stampCropMarks };
