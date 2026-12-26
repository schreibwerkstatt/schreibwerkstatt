'use strict';
// Body-Render-Loop: iteriert die koaleszierten Blöcke, rendert Kapitel-
// Überschriften (mit Break-/Recto-Logik + Tiefen-abgestuftem Vorschub) und die
// zugehörigen HTML-Items. Sammelt die First-Page-Anker (Kapitel + Buch-
// seiten) für die späteren Header/Footer- und Seitenzahl-Pässe und schreibt die
// gerenderte pageIdx in den TOC-Plan zurück. Kapitel-Labels kommen vorab aus
// numbering.js (SSoT mit dem TOC-Plan).

const { parseHtmlToBlocks } = require('./html-walker');
const { splitBreakParagraphs } = require('./break-paragraphs');
const { MM_TO_PT, _currentPageIdx, _nextPageIdx } = require('./layout');
const { drawChapterNumber, chapterNumberHeight, drawRule, ruleHeight } = require('./heading-deco');
const headingStyle = require('../heading-style');
const { _renderBlock } = require('./blocks');
const { minLeadHeight, ensureRoom } = require('./keep');
const { throwIfAborted } = require('../abort.js');
const { setImmediate: yieldToLoop } = require('timers/promises');

// Nach so vielen Millisekunden Satz gibt der Render-Loop den Event-Loop frei:
// ein Buch mit 1,5 Mio. Zeichen rendert sonst Sekunden am Stück synchron, und
// der Server beantwortet in der Zeit keinen einzigen Request. Zeit statt
// Blockzahl, weil Blöcke von einer Zeile bis zu einer Seite Blocksatz reichen —
// ein fester Zähler liess bei langen Absätzen jeden Request Hunderte ms warten,
// und ein Request braucht mehrere Loop-Runden (I/O, Session, Static).
const YIELD_AFTER_MS = 20;

/**
 * @returns {Promise<{bodyStartPageIdx:number, chapterFirstPage:Array, pageTitleFirstPage:Array}>}
 */
async function renderBody(doc, { blocks, config, labels, tocPlan, renderCtx, geo, blankPageIdxs, dropCapHint, firstParaHint, anchorPages = null, signal = null, lang = 'de', sectionTitles = true }) {
  // Linie, Nummer und Ausrichtung der Ueberschriften (SSoT mit dem EPUB).
  const hStyle = headingStyle.fromPdfChapter(config.chapter);
  const ruleSlots = headingStyle.ruleSlots(hStyle.rulePosition);
  const emSize = config.font.body.sizePt || 11;
  const bodyStartPageIdx = _nextPageIdx(doc);
  // Plan-Einträge per (blockIdx,itemIdx) statt linearer Suche pro Überschrift.
  const planByKey = new Map(tocPlan.map(e => [`${e.blockIdx}:${e.itemIdx}`, e]));
  let lastYield = performance.now();
  const tick = async () => {
    throwIfAborted(signal, 'PDF render aborted');
    if (performance.now() - lastYield >= YIELD_AFTER_MS) {
      await yieldToLoop();
      lastYield = performance.now();
      throwIfAborted(signal, 'PDF render aborted');
    }
  };
  // Seite je Abbildung/Tabelle (`data-bid` → pageIdx) fuer das Abbildungs- und
  // Tabellenverzeichnis. Der BODY ist SSoT dafuer — dieselbe Zweipass-Mechanik
  // wie beim Inhaltsverzeichnis: der Plan steht vorher, die Seitenzahl traegt
  // der Stempel-Pass nach. Gemeldet wird aus dem Block-Renderer heraus, weil
  // erst dort feststeht, auf welcher Seite der Block nach seinem eigenen
  // Umbruch landet.
  const reportAnchor = anchorPages
    ? (bid) => { if (!anchorPages.has(bid)) anchorPages.set(bid, _currentPageIdx(doc)); }
    : null;
  // PDF-Lesezeichen als echter Baum statt flacher Liste: outlineStack[d] haelt
  // den zuletzt geoeffneten Knoten der Tiefe d (Index 0 = Dokumentwurzel). Ein
  // Kapitel der Tiefe d haengt an stack[d-1], ein Seitentitel an stack[depth] —
  // damit spiegelt die Lesezeichen-Leiste dieselbe Gliederung wie das
  // Inhaltsverzeichnis (Kapitel > Sub-Kapitel > Seite).
  const outlineStack = [doc.outline];
  let topChapterCounter = 0;
  const chapterFirstPage = [];  // [{ pageIdx, title, chapterId, skipPageCounter, depth, opensPage, atTop, seq }]
  const pageTitleFirstPage = []; // [{ pageIdx, title, pageId, atTop, seq }] — pro Buchseite
  // Gemeinsame Laufnummer beider Anker-Listen: page-numbers.js#bodyPageStates
  // verschränkt sie damit in Body-Reihenfolge.
  let anchorSeq = 0;

  // Frische Seite = seit ihrem Anlegen nichts gesetzt. Gemerkt wird der Cursor
  // direkt nach dem Anlegen (der Geometrie-Hook läuft vorher und hat ihn auf
  // den finalen Rand gesetzt). Nicht aus `doc.y > margins.top` ableiten: nach
  // `disableBodyInset` liegt der Cursor einer frischen Seite um den Inset unter
  // dem nun kleineren Rand, und die Seite sähe beschrieben aus.
  const fresh = { idx: -1, y: 0 };
  const onPageAdded = () => { fresh.idx = _currentPageIdx(doc); fresh.y = doc.y; };
  doc.on('pageAdded', onPageAdded);
  const pageIsFresh = () => _currentPageIdx(doc) === fresh.idx
    && (doc.y <= fresh.y + 1 || doc.y <= doc.page.margins.top + 1);
  // Auf eine Seite, die schon als Leerseite markiert ist, darf nichts mehr —
  // sie bekäme sonst Inhalt ohne Kopf-/Fusszeile und Seitenzahl.
  const onBlankPage = () => blankPageIdxs.has(_currentPageIdx(doc));
  // Umbruch nur, wo er eine Seite beendet: auf einer frischen Seite erzeugte
  // ein zweites addPage eine leere Seite MIT Kopf-/Fusszeile und Nummer.
  const needsNewPage = () => !pageIsFresh() || onBlankPage();
  // Manueller Umbruch (`pagebreak`, Folgeseite eines `blankpage`, blocks.js):
  // nur vorgemerkt, vollzogen erst vor dem nächsten gesetzten Inhalt. Folgt
  // nichts mehr, entsteht keine Seite — sonst stünde am Buchende bzw. vor der
  // Backmatter eine leere Seite mit Kopf-/Fusszeile und Nummer.
  const pendingBreak = {
    pending: false,
    request() { if (needsNewPage()) this.pending = true; },
    flush() {
      if (!this.pending) return;
      this.pending = false;
      if (needsNewPage()) doc.addPage();
    },
  };
  const blockDepth = (b, i) => (b.isChapter ? labels[i].depth : 1);
  const breaksAsParagraphs = !!config.layout.breaksAsParagraphs;
  const parseItem = (block, it) => {
    const parsed = parseHtmlToBlocks(it.html);
    // Verzeichnisse und Notenlisten sind Einträge, kein Fliesstext.
    return breaksAsParagraphs && !block.isBibliography && !it.isEndnotes ? splitBreakParagraphs(parsed) : parsed;
  };

  try {
    doc.addPage();
    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi];
      pendingBreak.flush();
      // Top-Level-Sektion = Kapitel auf Ebene 1 ODER manuell hinzugefuegte
      // Nicht-Kapitel-Seite (chapter_id null). Beide teilen die Seitenumbruch-
      // Logik, damit eine Custom-Seite mit korrektem Satzspiegel/Recto-Verso auf
      // einer frischen Seite beginnt, statt inline in die vorherige Seite zu
      // fliessen — sonst landet sie bei mirrorMargins auf der falschen Buchseite
      // und der Bundsteg sitzt auf der falschen Kante.
      const depth = blockDepth(block, bi);
      const isTopLevel = depth === 1;
      // topChapterCounter zaehlt fuer die Break-Logik immer — auch unnumbered
      // Kapitel + Custom-Seiten brauchen den Page-Break.
      if (isTopLevel) topChapterCounter += 1;
      // Page-Break-Verhalten:
      //  - Top-Level (depth 1): plus Recto-Adjust.
      //  - Sub-Kapitel: standardmaessig inline; Break nur bei breakBeforeSubchapter
      //    und nicht bei generellem 'none'.
      const breakModeOn = config.chapter.breakBefore !== 'none';
      const wantBreak = breakModeOn && (isTopLevel || config.chapter.breakBeforeSubchapter);
      let didBreak = false;
      // Umbruch nur, wenn die Seite schon etwas trägt (oder eine Leerseite ist) —
      // endete der Vorgänger mit einem manuellen Umbruch, steht der Cursor bereits
      // auf einer frischen Seite.
      if ((wantBreak && needsNewPage()) || onBlankPage()) {
        doc.addPage();
        didBreak = true;
      }
      if (isTopLevel && config.chapter.breakBefore === 'right-page'
          && (topChapterCounter > 1 || didBreak)
          && geo.isVerso(_currentPageIdx(doc))) {
        // Die übersprungene Verso-Seite bleibt leer: ohne Kopf-/Fusszeile und
        // Seitenzahl, Zählung nach den Leerseiten-Regeln (page-numbers.js). Gilt
        // auch für eine frische Verso-Seite, die ein manueller Umbruch hinterliess.
        blankPageIdxs.add(_currentPageIdx(doc));
        doc.addPage();
        didBreak = true;
      }
      const pageHasContent = !pageIsFresh();
      // Nur das erste Item vorab parsen: die Kapitelüberschrift braucht für ihre
      // Keep-with-next-Prüfung dessen ersten Block. Die übrigen parst der Item-
      // Loop erst nach Abbruch-Prüfung und Event-Loop-Freigabe — sonst stünde
      // der Server bei einem grossen Kapitel für das Parsen am Stück.
      const parsedItems = new Array(block.items.length).fill(null);
      if (block.items.length) parsedItems[0] = parseItem(block, block.items[0]);
      let chapterAtTop = null; // Seite, auf deren Kopf dieses Kapitel steht
      // Ein Abschnitt ohne Kapitel (Vorwort, Nachwort) trägt seinen Titel wie ein
      // unnummeriertes Hauptkapitel — ausser er bringt selbst eine Überschrift mit.
      const drawTitle = block.isChapter
        || (sectionTitles && !!block.title && !block.ownHead && parsedItems[0]?.[0]?.kind !== 'heading');
      if (drawTitle) {
        // Vertikaler Vorschub: pro Tiefe abgestuft, damit Sub-Kapitel nicht mit
        // demselben spaceBeforeMm wie Top-Level-Kapitel beginnen.
        const depthSpaceFactor = depth === 1 ? 1 : depth === 2 ? 0.4 : 0.2;
        const spaceAbove = config.chapter.spaceBeforeMm * MM_TO_PT * depthSpaceFactor;
        if (!pageHasContent || didBreak) {
          doc.y = doc.page.margins.top + spaceAbove;
        } else {
          doc.y += spaceAbove;
        }
        const label = labels[bi].label;
        const numberText = headingStyle.numberText(label, depth, hStyle, lang);
        const style = config.chapter.titleStyle;
        const sizes = config.font.heading.sizes;
        // Tiefe → Heading-Groesse: depth 1 = h1 (bei 'minimal' h2), depth 2 = h2, depth 3 = h3.
        let titleSize;
        if (depth === 1) {
          titleSize = style === 'minimal' ? sizes.h2 : sizes.h1;
        } else if (depth === 2) {
          titleSize = sizes.h2;
        } else {
          titleSize = sizes.h3;
        }
        // Hauptkapitel richten sich nach dem Titel-Stil, Unterkapitel nach subTitleAlign.
        const titleAlign = depth === 1
          ? (style === 'centered-large' ? 'center' : 'left')
          : hStyle.subTitleAlign;
        // Linie: Hauptkapitel bei 'left-rule' oder titleRule, Unterkapitel bei subTitleRule.
        const withRule = depth === 1 ? (style === 'left-rule' || !!config.chapter.titleRule) : hStyle.subTitleRule;
        const headingColor = config.font.heading.color || '#000000';
        const numberOpts = { titleSize, align: titleAlign, color: headingColor, style: hStyle, lang };
        const ruleOpts = { style: hStyle, align: titleAlign, color: headingColor, emSize };
        doc.font('heading').fontSize(titleSize).fillColor(headingColor);
        // Keep-with-next: ein Sub-Kapitel mitten auf der Seite nimmt seinen
        // Titel, einen etwaigen Seitentitel und zwei Zeilen Text mit — sonst
        // Umbruch vor dem Titel.
        if (pageHasContent && !didBreak) {
          const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
          let need = doc.heightOfString(block.title, { width: w });
          need += chapterNumberHeight(doc, numberText, numberOpts);
          if (withRule && ruleSlots.above) need += ruleHeight(hStyle, emSize, 'above');
          if (withRule && ruleSlots.below) need += ruleHeight(hStyle, emSize, 'below');
          doc.font('heading').fontSize(titleSize);
          need += doc.currentLineHeight(true) * (depth === 1 ? 1.2 : 0.6);
          const firstItem = block.items[0];
          if (firstItem && firstItem.heading && config.chapter.pageStructure === 'nested') {
            doc.font('heading').fontSize(sizes.h4 || sizes.h3);
            need += doc.heightOfString(firstItem.heading, { width: w }) + doc.currentLineHeight(true) * 1.2;
            doc.font('heading').fontSize(titleSize);
          }
          need += await minLeadHeight(doc, parsedItems[0]?.[0], renderCtx);
          // Reine Kapitel-Ueberschrift (Text erst im Unterkapitel): Platz fuer
          // dessen Titel und den Textanfang mitnehmen, sonst bliebe sie allein
          // am Seitenfuss stehen.
          if (!block.items.length) need += doc.currentLineHeight(true) * 4;
          if (ensureRoom(doc, need)) { doc.y = doc.page.margins.top + spaceAbove; didBreak = true; }
        }
        if (withRule && ruleSlots.above) drawRule(doc, { ...ruleOpts, where: 'above' });
        drawChapterNumber(doc, numberText, numberOpts);
        doc.font('heading').fontSize(titleSize).fillColor(headingColor);
        doc.text(block.title, { align: titleAlign });
        if (withRule && ruleSlots.below) drawRule(doc, ruleOpts);
        doc.font('heading').fontSize(titleSize);
        doc.moveDown(depth === 1 ? 1.2 : 0.6);
        const outlineParent = outlineStack[depth - 1] || doc.outline;
        const outlineNode = outlineParent.addItem(label ? `${label}. ${block.title}` : block.title);
        outlineStack[depth] = outlineNode;
        outlineStack.length = depth + 1;
        const chapterPageIdx = _currentPageIdx(doc);
        // `opensPage`: nur ein Kapitel, das eine Seite eröffnet, unterdrückt dort
        // Kopf-/Fusszeile und begrenzt die Kapitel-Endseite des Vorgängers —
        // Top-Level-Kapitel immer, Sub-Kapitel nur, wenn sie oben auf einer Seite
        // beginnen (breakBeforeSubchapter oder Zufall). Ein Sub-Kapitel mitten
        // auf der Seite ist kein Kapitelanfang im Seitenbild. Alle Einträge
        // bleiben in der Liste: `{chapter}` und der Seitenzähler-Skip folgen
        // jedem Kapitel.
        const opensPage = isTopLevel || didBreak || !pageHasContent;
        // `atTop`: steht der Titel wirklich oben auf seiner Seite? Daran hängt,
        // wem die Seite gehört (Zähler-Skip, {chapter}; page-numbers.js). Ein
        // Top-Level-Kapitel bei breakBefore='none' eröffnet zwar (opensPage),
        // steht aber mitten im Text.
        const atTop = didBreak || !pageHasContent;
        if (atTop) chapterAtTop = chapterPageIdx;
        chapterFirstPage.push({
          pageIdx: chapterPageIdx,
          title: block.title,
          chapterId: block.chapterId,
          skipPageCounter: !!block.skipPageCounter,
          depth,
          opensPage,
          atTop,
          seq: anchorSeq++,
        });
        const planChapter = planByKey.get(`${bi}:-1`);
        if (planChapter) planChapter.pageIdx = chapterPageIdx;
        // DropCap nur am Top-Level-Kapitel-Start, nicht bei Sub-Kapiteln — und nie
        // im Quellenverzeichnis (eine Initiale auf dem ersten Eintrag wäre Unsinn).
        dropCapHint.pending = depth === 1 && !!config.chapter.dropCap && !block.isBibliography;
        // Erster Absatz nach Kapitel-Title nicht einruecken (Buchkonvention).
        firstParaHint.pending = true;
      } else {
        // Abschnitt ohne Kapitel, dessen Inhalt die Ueberschrift selbst mitbringt.
        // Er beginnt wie ein Kapitel: Kolumnentitel und Kapitelgrenze folgen ihm.
        const atTop = didBreak || !pageHasContent;
        if (atTop) chapterAtTop = _currentPageIdx(doc);
        chapterFirstPage.push({
          pageIdx: _currentPageIdx(doc), title: block.title, chapterId: null,
          skipPageCounter: false, depth: 1, opensPage: true, atTop, seq: anchorSeq++,
        });
        // Vorhandenen TOC-Eintrag auf die Startseite verankern, damit die
        // Verzeichnis-Seitenzahl stimmt (der Body ist SSoT fuer pageIdx).
        const planEntry = planByKey.get(`${bi}:-1`);
        if (planEntry) planEntry.pageIdx = _currentPageIdx(doc);
        // Lesezeichen wie der Verzeichnis-Eintrag: die Seite steht auf oberster
        // Ebene, ein folgendes Sub-Kapitel hängt (wie im Verzeichnis eingerückt)
        // darunter.
        if (block.title) {
          outlineStack[1] = doc.outline.addItem(block.title);
          outlineStack.length = 2;
        }
      }
      if (block.items.length) geo.enableBodyInset();
      // Verzeichniseinträge (synthetische Gruppe aus lib/bibliography.js) laufen
      // durch denselben Walker/Block-Renderer, aber mit eigener Font-Rolle, ohne
      // Erstzeilen-Einzug und mit hängendem Einzug statt dessen.
      //
      // Derselbe Satz gilt für den Anmerkungsapparat (lib/endnotes.js) — auch er ist
      // ein Verzeichnis, nur mitten im Buch. Er hängt aber als EINZELNES Item am
      // Kapitel-Block (die Noten stehen hinter dem Kapiteltext, nicht davor), darum
      // wird der Kontext hier pro Item entschieden statt pro Block.
      const baseCtx = { ...renderCtx, geo, blankPageIdxs, signal, pendingBreak };
      const listCtx = { ...baseCtx, textRole: 'bibliography', hyphenate: renderCtx.hyphenateBibliography || null, bodyFirstLineIndentPt: 0, hangingIndentPt: renderCtx.bibliographyHangPt || 0 };
      const blockCtx = block.isBibliography ? listCtx : baseCtx;
      for (let ii = 0; ii < block.items.length; ii++) {
        const it = block.items[ii];
        if (!parsedItems[ii]) {
          await tick();
          parsedItems[ii] = parseItem(block, it);
        }
        const itemBlocks = parsedItems[ii];
        pendingBreak.flush();
        if (it.breakBefore && needsNewPage()) doc.addPage();
        // Steht der Abschnitt oben auf seiner Seite? Frische Seite, oder erster
        // Abschnitt direkt unter einem Kapitel, das selbst oben steht.
        let itemAtTop = pageIsFresh() || (ii === 0 && chapterAtTop === _currentPageIdx(doc));
        // Zeichnet dieses Item einen eigenen Seitentitel? Davon haengt ab, auf
        // welcher Skala die Ueberschriften LAUFEN, die der Autor im Seitentext
        // gesetzt hat (siehe blocks.js, `subHeadings`).
        const drewPageTitle = !!it.heading && config.chapter.pageStructure === 'nested';
        if (drewPageTitle) {
          doc.moveDown(0.6);
          const headingColor = config.font.heading.color || '#000000';
          // Dachzeile ueber der Beitragsueberschrift (Titel-Werkstatt, gesetzt in
          // coalesce.js). Kleiner als die h2 und im Fliesstext-Schnitt — sie ist
          // Einordnung, keine zweite Ueberschrift. Nur journalistische Buecher
          // tragen sie ueberhaupt; sonst ist `it.kicker` leer.
          if (it.kicker) {
            doc.font('body').fontSize(Math.max(6, (config.font.body.sizePt || 11) - 2)).fillColor(headingColor);
            doc.text(it.kicker, { align: 'left' });
            doc.moveDown(0.15);
          }
          // Seitentitel ist die VIERTE Ueberschriftenstufe (h4), nicht h2: eine
          // Seite sitzt unter der tiefstmoeglichen Kapitelebene, und mit h2 waere
          // sie in einem Sub-Kapitel so gross wie dessen eigene Ueberschrift bzw.
          // in einem Sub-Sub-Kapitel groesser als dieses.
          const sizes = config.font.heading.sizes;
          doc.font('heading').fontSize(sizes.h4 || sizes.h3).fillColor(headingColor);
          const pageRule = !!config.chapter.pageTitleRule;
          const pageRuleOpts = { style: hStyle, align: hStyle.pageTitleAlign, color: headingColor, emSize };
          // Keep-with-next: Seitentitel + zwei Zeilen des ersten Blocks.
          {
            const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
            let need = doc.heightOfString(it.heading, { width: w }) + doc.currentLineHeight(true) * 0.6
              + await minLeadHeight(doc, itemBlocks[0], blockCtx);
            if (pageRule && ruleSlots.above) need += ruleHeight(hStyle, emSize, 'above');
            if (pageRule && ruleSlots.below) need += ruleHeight(hStyle, emSize, 'below');
            if (ensureRoom(doc, need)) itemAtTop = true;
            doc.font('heading').fontSize(sizes.h4 || sizes.h3).fillColor(headingColor);
          }
          if (pageRule && ruleSlots.above) {
            drawRule(doc, { ...pageRuleOpts, where: 'above' });
            doc.font('heading').fontSize(sizes.h4 || sizes.h3).fillColor(headingColor);
          }
          doc.text(it.heading, { align: hStyle.pageTitleAlign });
          if (pageRule && ruleSlots.below) drawRule(doc, pageRuleOpts);
          doc.font('heading').fontSize(sizes.h4 || sizes.h3);
          doc.moveDown(0.6);
          const planSub = planByKey.get(`${bi}:${ii}`);
          if (planSub) planSub.pageIdx = _currentPageIdx(doc);
          // Lesezeichen unter dem laufenden Kapitel (block.isChapter ist hier
          // zwingend gegeben — `heading` setzt coalesce.js nur im Kapitel-Zweig).
          const pageOutlineParent = outlineStack[depth] || outlineStack[outlineStack.length - 1] || doc.outline;
          pageOutlineParent.addItem(it.heading);
          if (config.chapter.dropCap) dropCapHint.pending = true;
          firstParaHint.pending = true;
        }
        // Anker für `{pageTitle}`: Start jedes Items markiert Übergang auf neue
        // Buchseite. Header/Footer-Pass setzt darüber pro PDF-Page den
        // jeweils gültigen Page-Namen ein.
        if (it.pageName) {
          pageTitleFirstPage.push({
            pageIdx: _currentPageIdx(doc),
            title: it.pageName,
            pageId: it.pageId ?? null,
            atTop: itemAtTop,
            seq: anchorSeq++,
          });
        }
        const baseItemCtx = it.isEndnotes ? listCtx : blockCtx;
        const withAnchors = reportAnchor ? { ...baseItemCtx, onAnchorStart: reportAnchor } : baseItemCtx;
        const itemCtx = drewPageTitle ? { ...withAnchors, subHeadings: true } : withAnchors;
        for (let k = 0; k < itemBlocks.length; k++) {
          await tick();
          await _renderBlock(doc, itemBlocks[k], itemCtx, itemBlocks[k + 1]);
        }
        parsedItems[ii] = null; // Speicher freigeben, sobald gesetzt
      }
      // Inset deaktivieren BEVOR blankPageAfter / nächster Chapter-AddPage
      // ausgelöst wird — sonst erbt die Leer-/Recto-Folgeseite den Body-Inset.
      geo.disableBodyInset();
      // «Leere Seite nach Kapitelende»: nur am Ende eines Hauptkapitels samt
      // Unterkapiteln — also vor dem nächsten Top-Level-Block bzw. am Body-Ende.
      // Hinter jedem Block landete das folgende Unterkapitel auf der Leerseite.
      // Hat ein manueller Umbruch die Folgeseite schon frisch angelegt, wird
      // diese zur Leerseite, statt eine zweite dahinter zu legen.
      const endsTopLevel = bi + 1 >= blocks.length || blockDepth(blocks[bi + 1], bi + 1) === 1;
      if (config.chapter.blankPageAfter && endsTopLevel && !onBlankPage()) {
        // Ein vorgemerkter Umbruch geht in dieser Leerseite auf.
        pendingBreak.pending = false;
        if (!pageIsFresh()) doc.addPage();
        blankPageIdxs.add(_currentPageIdx(doc));
      }
    }
    // Body-Ende: ein noch offener Umbruch entfällt (es folgt nichts). Eine
    // frische, unbeschriebene Seite (leerer Abschnitt mit eigenem Umbruch) wird
    // zur Leerseite — ohne Kopf-/Fusszeile und Seitenzahl, ausserhalb von {pages}.
    pendingBreak.pending = false;
    if (pageIsFresh() && !onBlankPage()) blankPageIdxs.add(_currentPageIdx(doc));
  } finally {
    doc.removeListener('pageAdded', onPageAdded);
  }

  return { bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage };
}

module.exports = { renderBody };
