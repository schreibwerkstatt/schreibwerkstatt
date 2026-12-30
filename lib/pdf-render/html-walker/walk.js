'use strict';
// Block-Ebene des Walkers: Page-HTML → flache Blockliste (Format: Kopf von
// lib/pdf-render/html-walker.js).

const { parseHTML } = require('linkedom');
const {
  SKIP_TAGS, _tagOf, _hasClass, _anchorBid, _inlineStyle, _collectChildrenRuns, _collectInline,
  _isInlineNode, _trimRuns, _runsToBlocks,
} = require('./inline');
const { _walkTable } = require('./table');
const { isPoem, isMsgThread, walkPoem, walkMessages, walkPre } = require('./verse');

// Gemischter Inhalt (Container mit Text UND Blöcken: body, div, blockquote,
// figure, li): aufeinanderfolgende Text-/Inline-Knoten bilden EINEN Absatz mit
// ihrer Auszeichnung, jedes Block-Kind wird für sich gewalkt — alles in
// Dokumentreihenfolge (`<li>A<ul>…</ul>B</li>` → A, Liste, B). `style` ist der
// Stil, den der Container selbst seinem Text gibt; `skip` blendet Kinder aus,
// die der Aufrufer selbst behandelt (Legende einer Abbildung).
function _walkMixed(nodes, ctx, blocks, style = {}, skip = null) {
  const runs = [];
  const flush = () => { if (runs.length) blocks.push(..._runsToBlocks(runs.splice(0))); };
  for (const node of nodes) {
    if (skip && skip(node)) continue;
    if (_isInlineNode(node)) {
      _collectInline(node, { style, preserveWhitespace: false, allowBlocks: true }, runs);
    } else {
      flush();
      _walkNode(node, ctx, blocks);
    }
  }
  flush();
}

function _walkBlock(el, ctx, blocks) {
  const tag = _tagOf(el);
  if (SKIP_TAGS.has(tag)) return;

  if (isPoem(el, tag)) {
    const b = walkPoem(el);
    if (b) blocks.push(b);
    return;
  }

  if (isMsgThread(el, tag)) {
    const b = walkMessages(el);
    if (b) blocks.push(b);
    return;
  }

  if (tag === 'div') {
    // Generischer div ohne Poem-Klasse → durchwalken (importiertes HTML nutzt
    // teilweise Wrapper-Divs).
    _walkMixed(el.childNodes, ctx, blocks);
    return;
  }

  if (tag === 'p') {
    // Ein Bild im Absatz (html-clean packt jedes Top-Level-<img> in ein <p>)
    // wird ein eigener Bildblock, Text davor/danach bleibt in Reihenfolge.
    const runs = [];
    _collectChildrenRuns(el, { style: {}, preserveWhitespace: false, allowBlocks: true }, runs);
    const out = _runsToBlocks(runs);
    // Block-ID des Absatzes am ersten Textabsatz: der DOCX-Export setzt daraus
    // das Lesezeichen, an dem ein Word-Rücklauf den Absatz wiederfindet
    // (docs/word-review.md). Alle anderen Konsumenten ignorieren das Feld.
    const pBid = _anchorBid(el);
    const firstPara = pBid && out.find(b => b.kind === 'paragraph');
    if (firstPara) firstPara.bid = pBid;
    if (out.length) blocks.push(...out);
    // Leerer Absatz (vom Autor gesetzte Leerzeile) = Szenentrenner. Block
    // erhalten — der Renderer rückt den Folgeabsatz dann nicht ein (nur bei
    // aktivem Erstzeilen-Einzug).
    else blocks.push({ kind: 'blankline' });
    return;
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(3, parseInt(tag[1]));
    const runs = [];
    _collectChildrenRuns(el, { style: {}, preserveWhitespace: false }, runs);
    const trimmed = _trimRuns(runs);
    const text = trimmed.map(r => r.text).join('').trim();
    // `runs` nur, wenn die Überschrift Hochgestelltes trägt (Notenmarker im
    // Fussnotenmodus, m²): dann setzt der PDF-Renderer sie über den Layouter und
    // die Note geht nicht verloren. Die übrigen Konsumenten lesen weiter `text`.
    if (text) {
      const hasSup = trimmed.some(r => r.sup);
      const h = hasSup ? { kind: 'heading', level, text, runs: trimmed.map(r => (r.text === '\n' ? { ...r, text: ' ' } : r)) } : { kind: 'heading', level, text };
      const hBid = _anchorBid(el);
      if (hBid) h.bid = hBid;
      blocks.push(h);
    }
    return;
  }

  if (tag === 'ul' || tag === 'ol') {
    const items = [];
    // Kinder, die kein <li> sind (eine Unterliste direkt in der Liste, loser
    // Text), gehören zum Punkt davor — vor dem ersten Punkt bilden sie einen
    // eigenen. Leerraum zwischen den Punkten zählt nicht.
    let pending = [];
    const flushPending = () => {
      if (!pending.length) return;
      const sub = [];
      _walkMixed(pending, ctx, sub);
      pending = [];
      if (!sub.length) return;
      if (items.length) items[items.length - 1].push(...sub);
      else items.push(sub);
    };
    for (const child of el.childNodes) {
      if (_tagOf(child) === 'li') {
        flushPending();
        const sub = [];
        _walkMixed(child.childNodes, ctx, sub);
        items.push(sub);
      } else {
        pending.push(child);
      }
    }
    flushPending();
    if (items.length) {
      const list = { kind: 'list', ordered: tag === 'ol', items };
      // Fortgesetzte Nummerierung (`<ol start="4">`, entsteht z.B., wenn der
      // Editor eine Liste auftrennt). Fehlt das Attribut, zählt die Liste ab 1.
      const start = tag === 'ol' ? parseInt(el.getAttribute?.('start'), 10) : NaN;
      if (Number.isFinite(start) && start !== 1) list.start = start;
      blocks.push(list);
    }
    return;
  }

  if (tag === 'blockquote') {
    const sub = [];
    _walkMixed(el.childNodes, ctx, sub);
    // `cited` = belegtes Blockzitat (`data-src`, Markup-SSoT
    // public/js/sources/cite-html.js). Der Renderer setzt es aufrecht und
    // kleiner; ein blockquote ohne Zeiger bleibt das stilistische Zitat/Motto.
    // Der Zeigerwert selbst interessiert hier nicht — der sichtbare Kurzbeleg
    // steckt als Chip im Text und ist schon zu Runs geworden.
    if (sub.length) blocks.push({ kind: 'blockquote', blocks: sub, cited: el.hasAttribute('data-src') });
    return;
  }

  if (tag === 'pre') {
    blocks.push(walkPre(el));
    return;
  }

  if (tag === 'img') {
    const src = el.getAttribute('src');
    const alt = el.getAttribute('alt') || '';
    if (src) blocks.push({ kind: 'image', src, alt });
    return;
  }

  if (tag === 'figure') {
    _walkFigure(el, ctx, blocks);
    return;
  }

  if (tag === 'hr') {
    let kind = 'hr';
    if (_hasClass(el, 'blankpage')) kind = 'blankpage';
    else if (_hasClass(el, 'pagebreak')) kind = 'pagebreak';
    blocks.push({ kind });
    return;
  }

  if (tag === 'table') {
    const block = _walkTable(el);
    if (block) blocks.push(block);
    return;
  }

  // Unbekannt (`<section>`, ein Inline-Element auf Block-Position) → als
  // Container mit gemischtem Inhalt; der Stil des Elements selbst (em, a, …)
  // gilt für seinen Text, ein enthaltenes Bild wird ein eigener Block.
  _walkMixed(el.childNodes, ctx, blocks, _inlineStyle(tag, el, {}));
}

// Legende und Bildnachweis einer Abbildung: nur die EIGENEN (direkte Kinder),
// nie die einer verschachtelten Abbildung.
const _isFigCaption = (n) => _tagOf(n) === 'figcaption';
// Selektor: Kopie der SSoT public/js/figure/figure-html.js, gegated durch
// tests/unit/figure-drift.test.mjs.
const FIGURE_CREDIT_SEL = 'p.figure-credit';
const _isFigCredit = (n) => n.nodeType === 1 && typeof n.matches === 'function' && n.matches(FIGURE_CREDIT_SEL);

// Darstellung der Abbildung (Bild-Dialog). Klassen + Anteile: Kopie der SSoT
// public/js/figure/figure-html.js (FIGURE_CLASS_PREFIX, FIGURE_SIZE_FRACTION),
// gegated durch tests/unit/figure-drift.test.mjs. Ein PDF kennt keinen
// Textumfluss: links/rechts rueckt das Bild nur an den Rand.
const FIGURE_SIZE_FRACTION = { full: 1, large: 0.75, medium: 0.5, small: 0.33 };
function _figureLayout(el) {
  const cls = String(el.getAttribute('class') || '').split(/\s+/);
  const size = Object.keys(FIGURE_SIZE_FRACTION).find(k => k !== 'full' && cls.includes(`figure--${k}`)) || 'full';
  const side = ['left', 'right'].find(a => cls.includes(`figure--${a}`));
  return { widthFrac: FIGURE_SIZE_FRACTION[size], align: size !== 'full' && side ? side : 'center' };
}

// <figure> umschliesst Bilder (mit optionaler <figcaption>). Inhalt in
// Markup-Reihenfolge: Bilder (auch in <p>/<a> verpackt) und jeder andere
// Block — eine Abbildung kann eine Tabelle, ein Zitat oder einen Codeblock
// rahmen, deren Inhalt sonst verloren ginge. Legende und Nachweis kommen
// danach, damit die Legende direkt am Inhalt steht.
function _walkFigure(el, ctx, blocks) {
  const content = [];
  _walkMixed(el.childNodes, ctx, content, {}, (n) => _isFigCaption(n) || _isFigCredit(n));
  // Die Anker-ID sitzt an der `<figure>`, nicht am `<img>` — sie bekommt nur
  // das erste Bild, damit eine Abbildung mit mehreren Bildern im Verzeichnis
  // genau einen Eintrag hat.
  const figBid = _anchorBid(el);
  const firstImg = content.find(b => b.kind === 'image');
  if (firstImg && figBid && !firstImg.bid) firstImg.bid = figBid;
  const layout = _figureLayout(el);
  for (const b of content) if (b.kind === 'image') Object.assign(b, layout);
  blocks.push(...content.filter(b => b.kind !== 'blankline'));
  // Legende und Bildnachweis (p.figure-credit) sind zwei Absätze, in der
  // Reihenfolge des Markups (Markup-SSoT: public/js/figure/figure-html.js).
  // Beide kursiv, wie die Legende es immer war: das Run-Modell kennt keine
  // Schriftgrösse — die kleinere Type des Nachweises (so steht er am
  // Bildschirm) liesse sich hier nur über eine eigene Schriftrolle im
  // Exportprofil ausdrücken.
  for (const pick of [_isFigCaption, _isFigCredit]) {
    const cap = Array.from(el.children || []).find(pick);
    if (!cap) continue;
    const runs = [];
    _collectChildrenRuns(cap, { style: { italic: true }, preserveWhitespace: false }, runs);
    const t = _trimRuns(runs);
    // `figCaption`: der PDF-Renderer hält die Legende mit ihrem Bild auf
    // einer Seite (block-image.js). Für alle anderen Konsumenten ein Absatz.
    if (!t.length) continue;
    const block = { kind: 'paragraph', runs: t, figCaption: true };
    // Die Legende traegt den Anker mit: sie steht auch dort, wo kein Bild
    // gezeichnet wird (nicht ladbar, gerahmtes Zitat), und liefert dann die
    // Seite des Verzeichniseintrags.
    if (figBid && pick === _isFigCaption) block.anchorBid = figBid;
    blocks.push(block);
  }
}

function _walkNode(node, ctx, blocks) {
  if (node.nodeType === 1) return _walkBlock(node, ctx, blocks);
  if (node.nodeType === 3) _walkMixed([node], ctx, blocks);
}

// Führende/abschliessende Leerzeilen-Blöcke verwerfen und aufeinanderfolgende
// auf einen kollabieren — eine Szenentrenner-Leerzeile, egal wie viele leere
// Absätze die Quelle enthält.
function _normalizeBlanklines(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.kind === 'blankline') {
      if (!out.length) continue;
      if (out[out.length - 1].kind === 'blankline') continue;
    }
    out.push(b);
  }
  while (out.length && out[out.length - 1].kind === 'blankline') out.pop();
  return out;
}

/**
 * Parst einen HTML-Snippet (typisch Page-HTML) in Block-Liste.
 * Eingabe darf außerhalb eines `<body>` stehen — linkedom packt automatisch.
 *
 * @param {string} html
 * @returns {Block[]}
 */
function parseHtmlToBlocks(html) {
  const { document } = parseHTML(`<!doctype html><html><body>${html || ''}</body></html>`);
  const blocks = [];
  _walkMixed(document.body.childNodes, {}, blocks);
  return _normalizeBlanklines(blocks);
}

module.exports = { parseHtmlToBlocks };
