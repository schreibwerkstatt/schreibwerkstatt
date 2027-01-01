// Tabellen-Block im Seiten-HTML — SSoT fuer Markup, Selektoren, das Auslesen und
// das Zurueckschreiben. Jeder Pfad, der Tabellen erzeugt, findet, zaehlt oder
// rendert, geht hier durch: der Gitter-Dialog im Notebook-Editor, der Mount ins
// contenteditable, die Leseansichten, der Share-Reader, die serverseitige
// Anker-Indexierung und alle Exportwege (HTML/EPUB/Markdown/TXT/PDF/DOCX/WP).
//
// Persistiertes Markup:
//
//   <table data-bid="a1b2c3d4">
//     <caption>Umsatz nach Jahr</caption>
//     <thead><tr><th scope="col">Jahr</th><th scope="col" data-align="right">Umsatz</th></tr></thead>
//     <tbody><tr><td>2023</td><td data-align="right">1.2 Mio</td></tr></tbody>
//   </table>
//
// KEIN MARKER-KLASSENNAME. Jedes `<table>` ist eine Tabelle — anders als beim
// Diagramm (`pre.mermaid`), das sich von einem gewoehnlichen Codeblock
// unterscheiden muss. Tabellen liegen ausserdem schon im Bestand: der
// DOCX-Import behaelt sie (lib/import-parsers/docx.js, mammoth), der ODT-Import
// baut sie (lib/import-parsers/odt.js). Ein Marker haette daraus Buerger zweiter
// Klasse gemacht, die weiterhin still zu Fliesstext plattgedrueckt werden.
//
// DIE NUMMER GEHOERT NICHT IN DIE BESCHRIFTUNG. In `<caption>` steht der Text
// des Autors, nie „Tab. 3.2:". Die Nummer ist eine Eigenschaft des Ausgabewegs
// (kapitelweise, Kapitel-Scope-Export zaehlt ab 1, Profil ohne Kapitelnummern
// zaehlt buchweit) und entsteht bei jedem Export neu — lib/xref-render.js setzt
// sie, genau wie bei der Abbildungslegende. Waere sie persistiert, truege das
// Manuskript die Zaehlung vom Einfuegetag bis in alle Ewigkeit.
//
// AUSRICHTUNG HAT EINEN TRAEGER: `data-align` an der Zelle, und die Kopfzelle
// ist fuer ihre Spalte autoritativ. Die Alternative (`data-align="l,r,r"` an der
// Tabelle) waere kompakter, aber CSS kann `text-align` nicht aus einer
// Spaltenangabe ableiten — es braucht die Zelle. Zwei Traeger waeren eine
// Drift-Quelle, `style` ist per harter Regel ausgeschlossen.
//
// ZELLEN TRAGEN NUR INLINE-INHALT (Auszeichnung, Quellen-Chip, Querverweis).
// Keine Bloecke, keine verschachtelten Tabellen, kein colspan/rowspan. Der
// Gitter-Dialog erzwingt das ohnehin; fuer den PDF-Messer ist es die Grenze
// zwischen „Spaltenbreiten berechnen" und „Textsatz-Projekt".
//
// Modul ist DOM-agnostisch (Browser-DOM wie linkedom auf dem Server) — darum
// genau eine Implementierung fuer beide Seiten, serverseitig per dynamic
// import() ueber lib/esm-bridge.js geladen (Muster wie cite-html.js).

import { escHtml } from '../utils/escape.js';
import { CITE_CLASS, CITE_ATTR_SRC, CITE_ATTR_LOC, CITE_ATTR_MODE } from '../sources/cite-html.js';
import { XREF_CLASS, XREF_ATTR_KIND, XREF_ATTR_ID, XREF_ATTR_FMT } from '../xrefs/xref-html.js';

export const TABLE_SEL = 'table';

// Traeger der Spaltenausrichtung an der Zelle (siehe Kopf: ein Traeger).
export const TABLE_ATTR_ALIGN = 'data-align';

// Ausrichtungen, die eine Spalte tragen kann. `left` ist die Vorgabe und wird
// nicht ins Markup geschrieben.
export const TABLE_ALIGNS = ['left', 'center', 'right'];

// Deckel gegen ein versehentlich eingefuegtes Datenblatt. Der PDF-Messer laeuft
// pro Zelle durch die Umbruchmaschinerie; eine Tabelle mit 20 000 Zellen
// blockiert den Renderer, und im Manuskript hat sie ohnehin nichts verloren.
export const TABLE_MAX_COLS = 24;
export const TABLE_MAX_ROWS = 400;

// Inline-Auszeichnung, die eine Zelle behalten darf. Alles andere fliegt beim
// Auslesen raus — nicht als Sicherheitsschicht (das ist stripActiveContent am
// Schreib-Chokepoint), sondern damit ein aus Word importierter `<font>`-Wald
// nicht durch den Dialog wieder in die Persistenz wandert.
const INLINE_KEEP = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'MARK', 'A', 'BR', 'CODE', 'SUB', 'SUP', 'SPAN']);

// Bloecke, die Import-Markup in Zellen legt. Die Huelle faellt (eine Zelle
// traegt nur Inline-Inhalt), ihre Grenze bleibt als `<br>` — sonst klebten die
// Woerter zweier Absaetze aneinander.
const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'CAPTION', 'TR',
  'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
]);
// Platzhalter einer Blockgrenze, bis `_cellHtmlOf` sie zu `<br>` zusammenfasst.
const BREAK = '\u0001';

// Marker-Klassen, die ein `<span>` behalten darf, und die Attribute, die mit
// ihm reisen. Beides kommt aus den SSoT-Modulen von Quellen-Chip und
// Querverweis — eine von Hand gepflegte Kopie verlor `data-xref-fmt`, und der
// Verweis sprang nach jedem Tabellen-Dialog auf seine Vorgabe-Anzeigeform.
const SPAN_KEEP_CLASSES = new Set([CITE_CLASS, XREF_CLASS]);
const INLINE_KEEP_ATTRS = [
  'class', 'href',
  CITE_ATTR_SRC, CITE_ATTR_LOC, CITE_ATTR_MODE,
  XREF_ATTR_KIND, XREF_ATTR_ID, XREF_ATTR_FMT,
];

/** Ist `el` eine Tabelle? */
export function isTableEl(el) {
  return !!el && el.tagName === 'TABLE';
}

/** Naechste Tabelle ab `node` aufwaerts (Textknoten erlaubt). */
export function closestTableEl(node, root = null) {
  const el = node && node.nodeType === 3 ? node.parentNode : node;
  const hit = el?.closest?.(TABLE_SEL);
  if (!hit) return null;
  if (root && !root.contains(hit)) return null;
  return hit;
}

// ── Auslesen ────────────────────────────────────────────────────────────────

function _normText(s) {
  return String(s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

// Leerraum im Zell-HTML wie im Klartext zusammenfassen. Import-Markup ist oft
// eingerueckt (`<td>\n  2023\n</td>`); ohne das galt eine solche Zelle als
// ausgezeichnet (`html !== escHtml(text)`), und die Einrueckung wanderte beim
// Speichern in die Persistenz. Zellen tragen nur Inline-Inhalt, dort ist
// Leerraum ohnehin nicht signifikant.
function _collapseWs(html) {
  return String(html || '').replace(/\s+/g, ' ').trim();
}

// Script-URLs im `href`. Browser entfernen Tab und Zeilenumbruch aus URLs und
// ignorieren fuehrende Steuerzeichen — `java&#9;script:` ist darum dieselbe
// URL. Erst normalisieren, dann pruefen; gleiche Liste wie stripActiveContent
// (lib/html-clean.js).
function _isActiveUrl(v) {
  const norm = String(v || '').replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
  return norm.startsWith('javascript:') || norm.startsWith('vbscript:') || norm.startsWith('data:text/html');
}

/** Inline-HTML einer Zelle auf die erlaubte Auszeichnung reduzieren.
 *  Rekursiv: ein nicht erlaubtes Element verschwindet, sein Inhalt bleibt;
 *  Blockgrenzen stehen als `BREAK` darin (aufgeloest in `_cellHtmlOf`). */
function _inlineHtml(node) {
  let out = '';
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType === 3) {
      out += escHtml(String(child.textContent || '').replace(/ /g, ' '));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName;
    if (!INLINE_KEEP.has(tag)) {
      // Verschachtelte Tabelle: ihre Zellen trennt ein Leerzeichen.
      const edge = BLOCK_TAGS.has(tag) ? BREAK : (tag === 'TD' || tag === 'TH' ? ' ' : '');
      out += edge + _inlineHtml(child) + edge;
      continue;
    }
    if (tag === 'BR') { out += '<br>'; continue; }
    // Ein `<span>` ohne Quellen-/Verweis-Marker ist Import-Kruscht und traegt
    // nichts — sein Inhalt bleibt, die Huelle fliegt.
    const cls = String(child.getAttribute?.('class') || '');
    if (tag === 'SPAN' && !cls.split(/\s+/).some(c => SPAN_KEEP_CLASSES.has(c))) { out += _inlineHtml(child); continue; }
    // Ein `<mark>` mit Klasse ist eine Laufzeit-Marke (Befund, Treffer), keine
    // Auszeichnung des Autors.
    if (tag === 'MARK' && cls) { out += _inlineHtml(child); continue; }
    const attrs = [];
    for (const name of INLINE_KEEP_ATTRS) {
      const v = child.getAttribute?.(name);
      if (v == null || v === '') continue;
      if (name === 'href' && _isActiveUrl(v)) continue;
      // Klassen traegt nur der Marker-Span; `MsoBold` & Co. bleiben draussen.
      if (name === 'class' && tag !== 'SPAN') continue;
      attrs.push(`${name}="${escHtml(String(v))}"`);
    }
    const open = attrs.length ? `<${tag.toLowerCase()} ${attrs.join(' ')}>` : `<${tag.toLowerCase()}>`;
    out += `${open}${_inlineHtml(child)}</${tag.toLowerCase()}>`;
  }
  return out;
}

/** Erlaubtes HTML einer Zelle oder Beschriftung: Leerraum zusammengefasst,
 *  Blockgrenzen als `<br>` — am Rand und neben einem vorhandenen `<br>` fallen
 *  sie weg. */
function _cellHtmlOf(el) {
  const html = _collapseWs(_inlineHtml(el));
  if (!html.includes(BREAK)) return html;
  return html
    .replace(/(?:<br>| )*\u0001(?:<br>|[ \u0001])*/g, BREAK)
    .replace(/^((?:<(?!br>)[^>]*>)*)\u0001/, '$1')
    .replace(/\u0001((?:<\/[^>]*>)*)$/, '$1')
    .replace(/\u0001/g, '<br>');
}

/** Klartext dazu: Blockgrenze und `<br>` zaehlen als Leerzeichen. */
function _plainText(node) {
  let out = '';
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType === 3) { out += child.textContent || ''; continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName;
    const gap = tag === 'BR' || tag === 'TD' || tag === 'TH' || BLOCK_TAGS.has(tag) ? ' ' : '';
    out += gap + _plainText(child) + gap;
  }
  return out;
}

/** Leere Modell-Zelle. */
export const blankCell = () => ({ html: '', text: '', origText: '', align: null, rich: false });

/** Eine Zelle als Modell: `html` ist die erlaubte Auszeichnung, `text` die
 *  Klartextform fuer den Dialog und fuer die Spaltenbreiten-Schaetzung. */
function _cellModel(td) {
  const html = _cellHtmlOf(td);
  const text = _normText(_plainText(td));
  const align = String(td.getAttribute?.(TABLE_ATTR_ALIGN) || '').toLowerCase();
  return {
    html,
    text,
    // Klartext beim Auslesen. Der Dialog bindet `text`; solange `text` gleich
    // `origText` ist, gilt `html` (dieselbe Regel wie bei der Beschriftung mit
    // `captionText`) — wer tippt und zuruecknimmt, behaelt seine Auszeichnung.
    origText: text,
    align: TABLE_ALIGNS.includes(align) ? align : null,
    // Nur wahr, wenn die Zelle mehr traegt als ihren Klartext.
    rich: html !== escHtml(text),
  };
}

/** Traegt die Zelle nichts — weder Text noch Auszeichnung (ein Quellen-Chip
 *  ohne Text zaehlt als Inhalt)? */
export function isBlankCell(cell) {
  if (cell == null) return true;
  if (typeof cell === 'string') return !cell.trim();
  return !String(cell.text || '').trim() && !(cell.rich && cell.html);
}

function _rowCells(tr) {
  return Array.from(tr.children || []).filter(c => c.tagName === 'TD' || c.tagName === 'TH');
}

function _section(tr) {
  return tr.parentNode?.tagName || '';
}

/** Kopfzeile: ganz aus `<th>`, oder in `<thead>` — Import-Markup legt dort
 *  gern `<td>` ab, gemeint ist trotzdem der Spaltenkopf. */
function _isHeaderRow(tr) {
  const cells = _rowCells(tr);
  if (!cells.length) return false;
  return _section(tr) === 'THEAD' || cells.every(c => c.tagName === 'TH');
}

// Lesereihenfolge der Zeilengruppen: HTML4 erlaubt `<tfoot>` vor `<tbody>`, die
// Summenzeile gehoert trotzdem ans Ende.
const _SECTION_RANK = { THEAD: 0, TFOOT: 2 };

/** Gruende, aus denen `tableModel` eine Tabelle als verlustbehaftet meldet.
 *  Der Dialog nennt sie einzeln (i18n `editor.table.lossyReason.<code>`). */
export const TABLE_LOSSY_REASONS = ['span', 'block', 'image', 'rows', 'cols', 'rowHeader', 'cellAlign'];

const _spanOf = (cell, name) => Math.max(1, parseInt(cell.getAttribute?.(name) || '1', 10) || 1);

/** Zellen einer Zeile auf ihre Spalten legen. Der Inhalt eines Verbunds steht
 *  in dessen erster Spalte, die ueberdeckten bleiben leer — sonst rutschte jede
 *  Zelle dahinter unter eine fremde Kopfzeile. Gleiche Regel wie im PDF-Satz
 *  (lib/pdf-render/html-walker/table.js). `carry`: Spalte → wie viele weitere
 *  Zeilen ein `rowspan` von oben sie belegt. Hoechstens eine Spalte ueber dem
 *  Deckel: das reicht, um ihn als ueberschritten zu melden. */
function _placeRow(cells, carry) {
  const out = [];
  let c = 0;
  for (const cell of cells) {
    while (carry[c] > 0) c++;
    if (c > TABLE_MAX_COLS) break;
    const end = Math.min(c + _spanOf(cell, 'colspan'), TABLE_MAX_COLS + 1);
    const rs = _spanOf(cell, 'rowspan');
    out[c] = _cellModel(cell);
    for (let k = c; k < end; k++) {
      out[k] ||= blankCell();
      // `rs` statt `rs - 1`: am Zeilenende laeuft jede Belegung um eins ab.
      if (rs > 1) carry[k] = rs;
    }
    c = end;
  }
  for (let i = 0; i < carry.length; i++) if (carry[i] > 0) carry[i] -= 1;
  return Array.from(out, cell => cell || blankCell());
}

/** Tabelle als Modell lesen. Gegenstueck zu `buildTableHtml` — der Round-Trip
 *  Modell → HTML → Modell ist stabil (gegated in tests/unit/table-html.test.mjs).
 *
 *  Toleriert Import-Markup: fehlendes `<thead>` (erste Ganz-`<th>`-Zeile gilt
 *  als Kopf), fehlendes `<tbody>`, unterschiedlich lange Zeilen (werden auf die
 *  breiteste aufgefuellt).
 *
 *  VERLUSTBEHAFTETE FAELLE werden gemeldet, nicht stillschweigend geschluckt:
 *  `lossy` ist wahr, sobald `buildTableHtml(tableModel(el))` etwas vom
 *  Quell-Markup nicht wiedergibt — verbundene Zellen, Blockinhalt (wird zu
 *  `<br>`), Bilder, Zeilen oder
 *  Spalten ueber dem Deckel, `<th>` ausserhalb der Kopfzeile (Zeilenkoepfe,
 *  mehrzeiliger Kopf), eine Zellausrichtung, die von ihrer Spalte abweicht.
 *  `lossyReasons` nennt die Gruende (Codes aus TABLE_LOSSY_REASONS). Der Dialog
 *  warnt damit VOR dem Speichern — eine aus Word importierte Tabelle soll man
 *  nicht versehentlich planieren.
 *
 *  Die Beschriftung behaelt ihre Auszeichnung nach derselben Regel wie eine
 *  Zelle: `captionHtml` traegt sie, `captionText` den Klartext beim Auslesen.
 *  Solange `caption` unveraendert ist, schreibt `buildTableHtml` das HTML.
 *
 *  @returns {{ caption: string, captionText: string, captionHtml: string,
 *              align: string[], header: object[]|null, rows: object[][],
 *              lossy: boolean, lossyReasons: string[] }}
 */
export function tableModel(el) {
  const empty = {
    caption: '', captionText: '', captionHtml: '',
    align: [], header: null, rows: [], lossy: false, lossyReasons: [],
  };
  if (!isTableEl(el)) return empty;

  // Nur die eigene Beschriftung und die eigenen Zeilen — `querySelector` fände
  // auch die einer verschachtelten Tabelle (Import-Markup), und deren Zeilen
  // stuenden dann ein zweites Mal im Gitter.
  const capEl = Array.from(el.children || []).find(c => c.tagName === 'CAPTION') || null;
  const caption = capEl ? _normText(_plainText(capEl)) : '';
  const capHtml = capEl ? _cellHtmlOf(capEl) : '';
  // Nur wenn die Beschriftung mehr traegt als ihren Klartext — sonst gilt
  // `caption` allein, wie bei einer Zelle mit `rich: false`.
  const captionHtml = capHtml && capHtml !== escHtml(caption) && /</.test(capHtml) ? capHtml : '';
  const capFields = { caption, captionText: caption, captionHtml };

  const trs = Array.from(el.querySelectorAll?.('tr') || [])
    .filter(tr => tr.closest?.(TABLE_SEL) === el)
    .map((tr, i) => ({ tr, i, rank: _SECTION_RANK[_section(tr)] ?? 1 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(x => x.tr);
  if (!trs.length) return { ...empty, ...capFields };

  const reasons = new Set();
  const rowsRaw = [];
  let carry = [];
  let group = null;
  for (const tr of trs) {
    const cells = _rowCells(tr);
    for (const c of cells) {
      if (_spanOf(c, 'colspan') > 1 || _spanOf(c, 'rowspan') > 1) reasons.add('span');
      if (c.querySelector?.('img,svg,picture,video')) reasons.add('image');
      if (c.querySelector?.('p,div,ul,ol,table,blockquote,pre,figure')) reasons.add('block');
    }
    // Ein `rowspan` endet an seiner Zeilengruppe (HTML-Regel).
    if (tr.parentNode !== group) { carry = []; group = tr.parentNode; }
    rowsRaw.push({
      header: _isHeaderRow(tr),
      // Kopf-Semantik, die beim Schreiben verloren geht, wenn die Zeile nicht
      // die erste ist: `<th>` oder eine weitere Zeile in `<thead>`.
      hasTh: _section(tr) === 'THEAD' || cells.some(c => c.tagName === 'TH'),
      cells: _placeRow(cells, carry),
    });
  }

  // Kopfzeile: die erste Zeile, wenn sie aus `<th>` besteht — egal ob in
  // `<thead>` oder direkt in `<tbody>` (Import-Markup hat oft kein thead).
  let header = null;
  let body = rowsRaw;
  if (rowsRaw[0]?.header) {
    header = rowsRaw[0].cells;
    body = rowsRaw.slice(1);
  }
  // Jedes weitere `<th>` (Zeilenkopf, zweite Kopfzeile) wird beim Schreiben
  // zu `<td>` — die Kopf-Semantik faellt weg.
  if (body.some(r => r.hasTh)) reasons.add('rowHeader');

  const widest = Math.max(header ? header.length : 0, ...body.map(r => r.cells.length), 1);
  const cols = Math.min(TABLE_MAX_COLS, widest);
  if (widest > TABLE_MAX_COLS) reasons.add('cols');
  const rows = body.slice(0, TABLE_MAX_ROWS);
  if (body.length > TABLE_MAX_ROWS) reasons.add('rows');

  const pad = (cells) => {
    const out = cells.slice(0, cols);
    while (out.length < cols) out.push(blankCell());
    return out;
  };

  // Ausrichtung pro Spalte: die Kopfzelle ist autoritativ. Ohne Kopfzeile
  // gewinnt die erste Zelle der Spalte, die eine Angabe traegt.
  const headerCells = header ? pad(header) : null;
  const bodyRows = rows.map(r => pad(r.cells));
  const align = [];
  for (let c = 0; c < cols; c++) {
    let a = headerCells?.[c]?.align || null;
    if (!a) for (const r of bodyRows) { if (r[c]?.align) { a = r[c].align; break; } }
    align.push(a || 'left');
  }

  // Ausrichtung hat einen Traeger pro Spalte: eine Zelle mit eigener, davon
  // abweichender Angabe verliert sie beim Schreiben.
  const colCells = [...(headerCells ? [headerCells] : []), ...bodyRows];
  if (colCells.some(r => r.some((cell, c) => cell.align && cell.align !== align[c]))) {
    reasons.add('cellAlign');
  }

  const lossyReasons = TABLE_LOSSY_REASONS.filter(r => reasons.has(r));
  return {
    ...capFields, align, header: headerCells, rows: bodyRows,
    lossy: lossyReasons.length > 0, lossyReasons,
  };
}

/** Alle Tabellen unter `root` in Dokumentreihenfolge, je mit Modell. */
export function collectTables(root) {
  if (!root?.querySelectorAll) return [];
  return Array.from(root.querySelectorAll(TABLE_SEL)).map(el => ({ el, model: tableModel(el) }));
}

// ── Erzeugen ────────────────────────────────────────────────────────────────

// Letzte Reissleine gegen aktive Inhalte in durchgereichtem Zell-HTML. Die
// tragende Schicht ist stripActiveContent am Schreib-Chokepoint
// (lib/html-clean.js) — hier steht sie, weil `buildTableHtml` auch im Browser
// laeuft und der Dialog `html` aus dem DOM uebernimmt.
//
// Gearbeitet wird NUR innerhalb von Tags: Zelltext ist escaped (`<` steht dort
// als `&lt;`), ein Muster ueber den ganzen String traefe sonst Inhalt —
// „online = ja" sah aus wie ein `on*`-Attribut und verschwand.
function _stripDanger(html) {
  return String(html || '')
    .replace(/<\s*\/?\s*script[^>]*>/gi, '')
    .replace(/<[a-z][^>]*>/gi, tag => tag
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s([a-z-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (m, name, raw) => {
        const v = raw.replace(/^["']|["']$/g, '').replace(/&#0*9;|&#x0*9;|&tab;/gi, '');
        return _isActiveUrl(v) ? '' : m;
      }));
}

/** Zellinhalt einer Modell-Zelle zu HTML.
 *  Eine Zelle darf ein String sein (→ escaped) oder ein Objekt aus
 *  `tableModel`. Bei einem Objekt entscheidet `rich`: unangetastete
 *  Auszeichnung bleibt, sonst gilt der Klartext. */
function _cellHtml(cell) {
  if (cell == null) return '';
  if (typeof cell === 'string') return escHtml(cell);
  if (cell.rich && cell.html) return _stripDanger(cell.html);
  if (typeof cell.text === 'string') return escHtml(cell.text);
  return cell.html ? _stripDanger(cell.html) : '';
}

function _alignAttr(align) {
  const a = String(align || '').toLowerCase();
  return a && a !== 'left' && TABLE_ALIGNS.includes(a) ? ` ${TABLE_ATTR_ALIGN}="${a}"` : '';
}

/** Markup fuer eine Tabelle. Einziger Erzeuger — kein Konsument baut das
 *  `<table>`-Markup selbst zusammen.
 *
 *  `model`: { caption?, align?: string[], header?: cells|null, rows: cells[][] }
 *  Eine Zelle ist ein String oder ein Objekt aus `tableModel`.
 *
 *  `scope="col"` an den Kopfzellen ist Pflicht und kein Detail: es ist die
 *  Angabe, aus der ein Screenreader die Spaltenzuordnung liest, und es traegt
 *  die Barrierefreiheits-Metadaten des EPUB (lib/export-builders/epub.js).
 */
export function buildTableHtml(model) {
  const m = model || {};
  const rows = Array.isArray(m.rows) ? m.rows.slice(0, TABLE_MAX_ROWS) : [];
  const header = Array.isArray(m.header) && m.header.length ? m.header : null;
  const cols = Math.min(TABLE_MAX_COLS, Math.max(
    header ? header.length : 0,
    ...rows.map(r => (Array.isArray(r) ? r.length : 0)), 1,
  ));
  const align = Array.isArray(m.align) ? m.align : [];

  const cell = (tag, c, i) => {
    const attrs = (tag === 'th' ? ' scope="col"' : '') + _alignAttr(align[i]);
    return `<${tag}${attrs}>${_cellHtml(c)}</${tag}>`;
  };
  const row = (cells, tag) => {
    const list = Array.isArray(cells) ? cells.slice(0, cols) : [];
    while (list.length < cols) list.push('');
    return `<tr>${list.map((c, i) => cell(tag, c, i)).join('')}</tr>`;
  };

  const caption = _normText(m.caption);
  // Unveraenderte Beschriftung behaelt ihre Auszeichnung (siehe tableModel).
  const captionInner = m.captionHtml && caption && caption === _normText(m.captionText)
    ? _stripDanger(m.captionHtml)
    : escHtml(caption);
  const parts = ['<table>'];
  if (caption) parts.push(`<caption>${captionInner}</caption>`);
  if (header) parts.push(`<thead>${row(header, 'th')}</thead>`);
  parts.push(`<tbody>${rows.map(r => row(r, 'td')).join('')}</tbody>`);
  parts.push('</table>');
  return parts.join('');
}

/** Leeres Modell fuer den Dialog: Kopfzeile plus `rows` Datenzeilen. */
export function emptyTableModel(cols = 3, rows = 2) {
  const c = Math.max(1, Math.min(TABLE_MAX_COLS, parseInt(cols, 10) || 3));
  const r = Math.max(1, Math.min(TABLE_MAX_ROWS, parseInt(rows, 10) || 2));
  return {
    caption: '',
    captionText: '',
    captionHtml: '',
    align: Array.from({ length: c }, () => 'left'),
    header: Array.from({ length: c }, blankCell),
    rows: Array.from({ length: r }, () => Array.from({ length: c }, blankCell)),
    lossy: false,
    lossyReasons: [],
  };
}

/** Kopie des Modells ohne leere Kopfzeile und ohne leere Zeilen am Ende —
 *  so speichert der Gitter-Dialog. Eine leere Kopfzeile druckte das PDF auf
 *  jeder Seite als leeren Kopf; eine per Enter angehaengte, nie befuellte
 *  Zeile ist kein Inhalt. Leere Zeilen in der Mitte bleiben (Absicht moeglich).
 *  Das uebergebene Modell bleibt unangetastet (der Dialog vergleicht dagegen). */
export function trimTableModel(model) {
  const m = model || {};
  const rows = Array.isArray(m.rows) ? m.rows.slice() : [];
  while (rows.length && (Array.isArray(rows.at(-1)) ? rows.at(-1) : []).every(isBlankCell)) rows.pop();
  const header = Array.isArray(m.header) && !m.header.every(isBlankCell) ? m.header : null;
  return { ...m, header, rows };
}

// ── Editor-Laufzeit ─────────────────────────────────────────────────────────

/** Tabellen im contenteditable atomar machen: der Caret springt darueber,
 *  Backspace loescht den Block als Ganzes, bearbeitet wird ausschliesslich im
 *  Gitter-Dialog. Freies Tippen in einer contenteditable-Tabelle laesst
 *  Chromium beim Zell-Merge die berechneten CSS-Werte als Inline-`style`
 *  einbacken — und `style` darf nach der harten Regel „Styles nur in
 *  public/css" nicht in die Persistenz.
 *
 *  Setzt nur Laufzeit-Attribute; `contenteditable` wird beim Speichern von
 *  lib/html-clean.js gestrippt und ist nie persistiert. */
export function markTablesAtomic(root) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll(TABLE_SEL)) {
    el.setAttribute('contenteditable', 'false');
  }
}
