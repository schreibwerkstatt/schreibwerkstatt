// Buchgestaltungs-Vorlagen für Werke aus vielen eigenständigen Stücken:
// Kurzprosa, Tagebuch, Blog. Regeln für Vorlagen (Teilkonfiguration, kein
// Werk-Text, `lh()` für den Durchschuss): pdf-export-templates.js — dort stehen
// auch der Katalog und die übrigen Vorlagen.
//
// Gemeinsam: keine Nummerierung (Titel, Datum und Jahr tragen die Ordnung) und
// ein Kolumnentitel, der sagt, in welchem Stück man gerade blättert.

import { lineHeightFor as lh } from './pdf-font-metrics.js';

const PRINT = { bleedMm: 0, cropMarks: false, blackTextKOnly: false, dpiWarnThreshold: 300, padToEvenPages: true };

// ── Kurzprosa ───────────────────────────────────────────────────────────────
// 12.85 × 19.84 cm (KDP 5.06 × 7.81″). Viele kurze Texte mit satzlangen Titeln:
// Titel linksbündig und klein genug für zwei Zeilen, flacher Vorschlag (bei fünf
// Seiten je Text kostet ein tiefer Anfang ein Zehntel des Buchs), jeder Text auf
// der nächsten Seite statt auf Recto, Kolumnentitel mit dem Titel des Texts.
// Satzbreite 96.5 mm ≈ 65 Zeichen.
export const KURZPROSA = {
  layout: {
    pageSize: 'custom', customWidthMm: 128.5, customHeightMm: 198.4,
    marginsMm: { top: 19, right: 14, bottom: 20, left: 18 },
    mirrorMargins: true,
    headerLeft: '', headerCenter: '{chapter}', headerRight: '',
    headerVersoLeft: '', headerVersoCenter: '{title}', headerVersoRight: '',
    footerLeft: '', footerCenter: '{page}', footerRight: '',
    hfStyle: { header: { recto: { center: { italic: true } }, verso: { center: { upper: true } } } },
    headerRule: false, footerRule: false,
    // Seitenzahl auch auf der ersten Seite: bei so kurzen Texten bliebe sonst
    // jede fünfte Seite ohne Zahl, und das Verzeichnis zeigte ins Leere.
    showHeaderOnChapterStart: false, showFooterOnChapterStart: true,
    justify: true, hyphenate: true, widowOrphanControl: true,
    pageCountMode: 'body', pageNumberStart: 1, pageNumberFirstVisible: 1,
    frontMatterNumbering: 'none',
  },
  font: {
    body:        { family: 'EB Garamond', weight: 400, sizePt: 10.5, lineHeight: lh('EB Garamond', 1.40), paragraphGap: 0, firstLineIndentMm: 4.5, color: '#1a1a1a', numerals: 'auto' },
    heading:     { family: 'Playfair Display', weight: 600, sizes: { h1: 17, h2: 15, h3: 13, h4: 12, h5: 11.5, h6: 11 }, color: '#1a1a1a' },
    title:       { family: 'Playfair Display', weight: 600, sizePt: 28, color: '#1a1a1a' },
    subtitle:    { family: 'EB Garamond', weight: 400, sizePt: 14, color: '#3a3a3a' },
    byline:      { family: 'EB Garamond', weight: 400, sizePt: 12, color: '#3a3a3a' },
    dedication:  { family: 'EB Garamond', weight: 400, sizePt: 11.5, color: '#1a1a1a', italic: true },
    frontMatter: { family: 'EB Garamond', weight: 400, sizePt: 11.5, color: '#1a1a1a', italic: true },
    authorBio:   { family: 'EB Garamond', weight: 400, sizePt: 10.5, lineHeight: lh('EB Garamond', 1.38), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    bibliography:{ family: 'EB Garamond', weight: 400, sizePt: 9.5, lineHeight: lh('EB Garamond', 1.32), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    footnote:    { family: 'EB Garamond', weight: 400, sizePt: 8, lineHeight: lh('EB Garamond', 1.28), color: '#333333', italic: false },
    imprint:     { family: 'EB Garamond', weight: 400, sizePt: 8.5, color: '#3a3a3a', italic: false },
    year:        { family: 'EB Garamond', weight: 400, sizePt: 12, color: '#3a3a3a', italic: false },
    toc:         { family: 'EB Garamond', weight: 400, sizePt: 10.5, lineHeight: lh('EB Garamond', 1.40), paragraphGap: 0.2, color: '#1a1a1a' },
    tocTitle:    { family: 'Playfair Display', weight: 600, sizePt: 17, color: '#1a1a1a' },
    header:      { family: 'EB Garamond', weight: 400, sizePt: 8.5, color: '#555555' },
    footer:      { family: 'EB Garamond', weight: 400, sizePt: 9.5, color: '#555555' },
  },
  chapter: {
    breakBefore: 'always', breakBeforeSubchapter: true, firstChapterOnRecto: true, blankPageAfter: false,
    numbering: 'none', numberingMode: 'flat',
    titleStyle: 'left-rule', dropCap: false, spaceBeforeMm: 18,
    pageStructure: 'nested', pageBreakBetweenPages: true,
    titleRule: true, pageTitleRule: false,
    ruleStyle: 'single', ruleWeight: 'hairline', ruleWidth: 'short', rulePosition: 'below',
  },
  cover: { enabled: true, fit: 'cover' },
  toc: {
    enabled: true, depth: 1, includePages: true,
    showPageNumbers: true, titleAlign: 'left',
    indentMm: 5, leader: 'none', pageNumReserveMm: 12, startOnRecto: true,
  },
  extras: { imprintPosition: 'front', imprintOnVerso: true, dedicationOnRecto: true, barcode: true },
  footnotes: { separator: true, separatorWidthMm: 25, gapMm: 2, hangMm: 3.5, maxHeightPct: 35 },
  // Chatverläufe in Gegenwartstexten als Blasen, nicht als Dialogzeilen.
  messages: { style: 'bubbles' },
  print: PRINT,
  coverSpec: { paperBulkMmPer1000: 57.2 },
  pdfa: { standard: 'pdfa', conformance: 'B' },
};

// ── Tagebuch ────────────────────────────────────────────────────────────────
// 14.8 × 21 cm, gedacht als Jahresband (Kapitel = Jahr, Unterkapitel = Monat,
// Abschnitt = Tag). Einträge laufen durch — ein Umbruch je Tag ergäbe Hunderte
// halbleere Seiten im Jahr. Eine Haarlinie über dem Datum trennt sie, der Monat
// öffnet eine neue Seite, das Jahr eine rechte. Kolumnentitel: Monat (Verso) und
// Datum (Recto), das Verzeichnis endet beim Monat.
// Satzbreite 111 mm ≈ 71 Zeichen.
export const TAGEBUCH = {
  layout: {
    pageSize: 'custom', customWidthMm: 148, customHeightMm: 210,
    marginsMm: { top: 21, right: 16, bottom: 22, left: 21 },
    mirrorMargins: true,
    headerLeft: '', headerCenter: '{pageTitle}', headerRight: '',
    headerVersoLeft: '', headerVersoCenter: '{chapter}', headerVersoRight: '',
    footerLeft: '', footerCenter: '{page}', footerRight: '',
    headerRule: false, footerRule: false,
    showHeaderOnChapterStart: false, showFooterOnChapterStart: true,
    justify: true, hyphenate: true, widowOrphanControl: true,
    pageCountMode: 'body', pageNumberStart: 1, pageNumberFirstVisible: 1,
    frontMatterNumbering: 'none',
  },
  font: {
    // Versalziffern: Datum und Uhrzeit stehen in jedem Eintrag.
    body:        { family: 'Crimson Pro', weight: 400, sizePt: 10.5, lineHeight: lh('Crimson Pro', 1.38), paragraphGap: 0, firstLineIndentMm: 4.5, color: '#1a1a1a', numerals: 'lining' },
    heading:     { family: 'Lato', weight: 700, sizes: { h1: 26, h2: 17, h3: 14, h4: 11.5, h5: 11, h6: 10.5 }, color: '#2b2b2b' },
    title:       { family: 'Lato', weight: 700, sizePt: 28, color: '#2b2b2b' },
    subtitle:    { family: 'Lato', weight: 400, sizePt: 14, color: '#4a4a4a' },
    byline:      { family: 'Lato', weight: 400, sizePt: 11, color: '#4a4a4a' },
    dedication:  { family: 'Crimson Pro', weight: 400, sizePt: 12, color: '#1a1a1a', italic: true },
    frontMatter: { family: 'Crimson Pro', weight: 400, sizePt: 12, color: '#1a1a1a', italic: true },
    authorBio:   { family: 'Crimson Pro', weight: 400, sizePt: 10.5, lineHeight: lh('Crimson Pro', 1.38), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    bibliography:{ family: 'Crimson Pro', weight: 400, sizePt: 9.5, lineHeight: lh('Crimson Pro', 1.32), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    footnote:    { family: 'Crimson Pro', weight: 400, sizePt: 8.5, lineHeight: lh('Crimson Pro', 1.28), color: '#333333', italic: false },
    imprint:     { family: 'Crimson Pro', weight: 400, sizePt: 9, color: '#3a3a3a', italic: false },
    year:        { family: 'Lato', weight: 400, sizePt: 12, color: '#4a4a4a', italic: false },
    toc:         { family: 'Crimson Pro', weight: 400, sizePt: 10.5, lineHeight: lh('Crimson Pro', 1.50), paragraphGap: 0.2, color: '#1a1a1a' },
    tocTitle:    { family: 'Lato', weight: 700, sizePt: 17, color: '#2b2b2b' },
    header:      { family: 'Lato', weight: 400, sizePt: 8, color: '#666666' },
    footer:      { family: 'Lato', weight: 400, sizePt: 8.5, color: '#666666' },
  },
  chapter: {
    breakBefore: 'right-page', breakBeforeSubchapter: true, firstChapterOnRecto: true, blankPageAfter: false,
    numbering: 'none', numberingMode: 'flat',
    titleStyle: 'minimal', dropCap: false, spaceBeforeMm: 24,
    pageStructure: 'nested', pageBreakBetweenPages: false,
    titleRule: false, pageTitleRule: true,
    ruleStyle: 'single', ruleWeight: 'hairline', ruleWidth: 'full', rulePosition: 'above',
  },
  cover: { enabled: true, fit: 'cover' },
  toc: {
    enabled: true, depth: 2, includePages: false,
    showPageNumbers: true, titleAlign: 'left',
    indentMm: 6, leader: 'none', pageNumReserveMm: 12, startOnRecto: true,
  },
  extras: { imprintPosition: 'front', imprintOnVerso: true, dedicationOnRecto: true, barcode: true },
  footnotes: { separator: true, separatorWidthMm: 25, gapMm: 2, hangMm: 4, maxHeightPct: 35 },
  print: PRINT,
  coverSpec: { paperBulkMmPer1000: 60 },
  pdfa: { standard: 'pdfa', conformance: 'B' },
};

// ── Blog als Buch ───────────────────────────────────────────────────────────
// 15.5 × 22 cm (BoD/tredition). Kapitel = Jahr, Abschnitt = Beitrag: Beiträge
// laufen durch, jeder mit Verzeichnis-Zeile — nach Titeln sucht man hier.
// Absatzabstand statt Einzug, weil Blogtexte aus kurzen Absätzen,
// Zwischentiteln, Listen und Bildern bestehen; Bilder profitieren von der
// Satzbreite 119 mm ≈ 72 Zeichen.
export const BLOG = {
  layout: {
    pageSize: 'custom', customWidthMm: 155, customHeightMm: 220,
    marginsMm: { top: 21, right: 16, bottom: 24, left: 20 },
    mirrorMargins: true,
    headerLeft: '', headerCenter: '{pageTitle}', headerRight: '',
    headerVersoLeft: '', headerVersoCenter: '{chapter}', headerVersoRight: '',
    footerLeft: '', footerCenter: '{page}', footerRight: '',
    // Keine Kopflinie: beginnt ein Beitrag oben, stiesse sie an die Titellinie.
    headerRule: false, footerRule: false,
    showHeaderOnChapterStart: false, showFooterOnChapterStart: true,
    justify: true, hyphenate: true, widowOrphanControl: true,
    pageCountMode: 'body', pageNumberStart: 1, pageNumberFirstVisible: 1,
    frontMatterNumbering: 'none',
  },
  font: {
    body:        { family: 'PT Serif', weight: 400, sizePt: 10, lineHeight: lh('PT Serif', 1.42), paragraphGap: 0.45, firstLineIndentMm: 0, color: '#1a1a1a', numerals: 'lining' },
    heading:     { family: 'Open Sans', weight: 700, sizes: { h1: 24, h2: 18, h3: 15, h4: 13.5, h5: 11.5, h6: 10.5 }, color: '#1f3a4d' },
    title:       { family: 'Open Sans', weight: 700, sizePt: 28, color: '#1f3a4d' },
    subtitle:    { family: 'Open Sans', weight: 400, sizePt: 14, color: '#444444' },
    byline:      { family: 'Open Sans', weight: 400, sizePt: 11, color: '#444444' },
    dedication:  { family: 'PT Serif', weight: 400, sizePt: 11, color: '#1a1a1a', italic: true },
    frontMatter: { family: 'PT Serif', weight: 400, sizePt: 11, color: '#1a1a1a', italic: false },
    authorBio:   { family: 'PT Serif', weight: 400, sizePt: 9.5, lineHeight: lh('PT Serif', 1.40), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    bibliography:{ family: 'PT Serif', weight: 400, sizePt: 9, lineHeight: lh('PT Serif', 1.34), paragraphGap: 0.3, color: '#1a1a1a', italic: false },
    footnote:    { family: 'PT Serif', weight: 400, sizePt: 7.5, lineHeight: lh('PT Serif', 1.30), color: '#333333', italic: false },
    imprint:     { family: 'PT Serif', weight: 400, sizePt: 8.5, color: '#3a3a3a', italic: false },
    year:        { family: 'Open Sans', weight: 400, sizePt: 11, color: '#444444', italic: false },
    toc:         { family: 'PT Serif', weight: 400, sizePt: 9.5, lineHeight: lh('PT Serif', 1.40), paragraphGap: 0.15, color: '#1a1a1a' },
    tocTitle:    { family: 'Open Sans', weight: 700, sizePt: 17, color: '#1f3a4d' },
    header:      { family: 'Open Sans', weight: 400, sizePt: 7.5, color: '#666666' },
    footer:      { family: 'Open Sans', weight: 400, sizePt: 8, color: '#666666' },
  },
  chapter: {
    breakBefore: 'right-page', breakBeforeSubchapter: true, firstChapterOnRecto: true, blankPageAfter: false,
    numbering: 'none', numberingMode: 'flat',
    titleStyle: 'centered-large', dropCap: false, spaceBeforeMm: 24,
    pageStructure: 'nested', pageBreakBetweenPages: false,
    titleRule: false, pageTitleRule: true,
    ruleStyle: 'single', ruleWeight: 'thin', ruleWidth: 'short', rulePosition: 'above',
  },
  cover: { enabled: true, fit: 'cover' },
  toc: {
    enabled: true, depth: 1, includePages: true,
    showPageNumbers: true, titleAlign: 'left',
    indentMm: 4, leader: 'none', pageNumReserveMm: 12, startOnRecto: true,
  },
  extras: { imprintPosition: 'front', imprintOnVerso: true, dedicationOnRecto: true, barcode: true },
  footnotes: { separator: true, separatorWidthMm: 30, gapMm: 2, hangMm: 4, maxHeightPct: 45 },
  table: { width: 'full', borders: 'horizontal', zebra: false },
  messages: { style: 'bubbles' },
  print: PRINT,
  coverSpec: { paperBulkMmPer1000: 60 },
  pdfa: { standard: 'pdfa', conformance: 'B' },
};
