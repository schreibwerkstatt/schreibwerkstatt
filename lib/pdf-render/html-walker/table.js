'use strict';
// Tabellen-Zweig des Walkers.

const { _collectChildrenRuns, _collectInline, _isInlineNode, _trimRuns, _anchorBid, _tagOf } = require('./inline');

/** Zeilen DIESER Tabelle: direkte `<tr>`-Kinder und die ihrer `<thead>`/
 *  `<tbody>`/`<tfoot>` — nie die einer Tabelle in einer Zelle. */
function _ownRows(table) {
  const rows = [];
  for (const c of table.children || []) {
    const t = _tagOf(c);
    if (t === 'tr') rows.push(c);
    else if (t === 'thead' || t === 'tbody' || t === 'tfoot') {
      for (const r of c.children || []) if (_tagOf(r) === 'tr') rows.push(r);
    }
  }
  return rows;
}

// Tabelle → `{ kind: 'table', caption, align, header, rows }`.
//
// Zellen sind Run-Arrays, keine Bloecke: der Markup-Vertrag
// (public/js/table/table-html.js) erlaubt in einer Zelle nur Inline-Inhalt, und
// damit laufen Quellen-Chip, Querverweis und Auszeichnung durch dieselbe
// Inline-Maschinerie wie im Fliesstext. Traegt eine importierte Zelle doch einen
// Block, wird sein Text eingesammelt — verlustfrei, durch Leerraum abgesetzt, nur ohne
// Blockstruktur.
//
// Toleriert dasselbe Import-Markup wie tableModel(): fehlendes `<thead>` (erste
// Ganz-`<th>`-Zeile gilt als Kopf), fehlendes `<tbody>`, unterschiedlich lange
// Zeilen. `colspan` wird als Spaltenbreite mitgezaehlt UND beim Einsortieren
// uebersprungen: der Inhalt steht in der ersten Spalte des Verbunds, die
// restlichen bleiben leer. Ohne das Ueberspringen rutschte jede Zelle nach einem
// Verbund um dessen Spannweite nach links und stuende unter der falschen
// Kopfzeile — sichtbar nur bei Import-Markup (Word/ODT), wo verbundene Zellen
// vorkommen; der Gitter-Dialog erzeugt sie nicht.
function _walkTable(el) {
  const capEl = Array.from(el.children || []).find(c => _tagOf(c) === 'caption') || null;
  const caption = capEl
    ? _trimRuns((() => { const r = []; _collectChildrenRuns(capEl, { style: {}, preserveWhitespace: false }, r); return r; })())
    : [];

  const cellRuns = (td) => {
    const runs = [];
    // Ein Block in der Zelle (Absatz, verschachtelte Tabelle aus einem Import)
    // ist durch Leerraum von seinen Nachbarn getrennt — sonst klebten die
    // Wörter an der Blockgrenze aneinander.
    const gap = () => { if (runs.length && !/\s$/.test(runs[runs.length - 1].text)) runs.push({ text: ' ' }); };
    for (const child of td.childNodes) {
      const block = !_isInlineNode(child);
      if (block) gap();
      _collectInline(child, { style: {}, preserveWhitespace: false }, runs);
      if (block) gap();
    }
    // Weiche Umbrueche in einer Zelle werden zu Leerzeichen: eine Zeile im
    // Tabellensatz bricht nach der Spaltenbreite, nicht nach dem `<br>` des
    // Autors — ein erzwungener Umbruch in einer 3 cm breiten Spalte erzeugt nur
    // Lueckentext.
    return _trimRuns(runs.map(r => (r.text === '\n' ? { ...r, text: ' ' } : r)));
  };

  const trs = _ownRows(el);
  const parsed = [];
  for (const tr of trs) {
    const cells = Array.from(tr.children || [])
      .filter(c => c.tagName === 'TD' || c.tagName === 'TH');
    if (!cells.length) continue;
    parsed.push({
      header: cells.every(c => c.tagName === 'TH'),
      cells: cells.map(c => ({
        runs: cellRuns(c),
        align: String((c.getAttribute && c.getAttribute('data-align')) || '').toLowerCase(),
        span: Math.max(1, parseInt((c.getAttribute && c.getAttribute('colspan')) || '1', 10) || 1),
        rspan: Math.max(1, parseInt((c.getAttribute && c.getAttribute('rowspan')) || '1', 10) || 1),
      })),
    });
  }
  if (!parsed.length) return caption.length ? { kind: 'paragraph', runs: caption } : null;

  // Zeilen auf ein Raster legen. Zwei Achsen, dieselbe Regel: `colspan`
  // ueberspringt Spalten in DIESER Zeile, `rowspan` belegt sie in den FOLGENDEN.
  // Der Inhalt steht in der ersten Spalte des Verbunds, die mitueberdeckten
  // bleiben leer — und OHNE Ausrichtungsangabe: eine Aussage ueber eine Spalte
  // macht nur eine Zelle, die wirklich dort steht.
  const blank = () => ({ runs: [], align: '' });
  const carry = [];   // Spalte → wie viele weitere Zeilen sie von oben belegt ist
  const grid = [];
  for (const row of parsed) {
    const out = [];
    let c = 0;
    for (const cell of row.cells) {
      while ((carry[c] || 0) > 0) c++;   // von oben belegt → ueberspringen
      for (let k = 0; k < cell.span; k++) {
        out[c + k] = k === 0 ? { runs: cell.runs, align: cell.align } : blank();
        // `rspan` (nicht rspan-1): am Zeilenende laeuft jede Belegung um eins ab,
        // danach steht genau die Zahl der FOLGE-Zeilen drin.
        if (cell.rspan > 1) carry[c + k] = cell.rspan;
      }
      c += cell.span;
    }
    grid.push(out);
    for (let i = 0; i < carry.length; i++) if (carry[i] > 0) carry[i] -= 1;
  }

  const cols = Math.max(...grid.map(r => r.length), 1);
  const fill = (r) => Array.from({ length: cols }, (_, i) => r[i] || blank());
  const headerCells = parsed[0].header ? fill(grid[0]) : null;
  const bodyRows = (parsed[0].header ? grid.slice(1) : grid).map(fill);

  // Ausrichtung pro Spalte: Kopfzelle autoritativ, sonst die erste Zelle der
  // Spalte mit Angabe. Dieselbe Regel wie im Markup-Vertrag — hier ein zweites
  // Mal, weil dieses Modul CJS ist und den ESM-Vertrag nicht importieren kann.
  // Gegated durch tests/unit/pdf-table.test.mjs.
  const align = [];
  for (let c = 0; c < cols; c++) {
    let a = headerCells?.[c]?.align;
    if (!a || !['left', 'center', 'right'].includes(a)) {
      a = '';
      for (const r of bodyRows) {
        const v = r[c]?.align;
        if (v && ['left', 'center', 'right'].includes(v)) { a = v; break; }
      }
    }
    align.push(a || 'left');
  }

  return {
    kind: 'table',
    // Anker-ID des Querverweis-Systems (`data-bid`, vergeben am Schreib-
    // Chokepoint). Der Body-Renderer meldet damit die Seite, auf der die
    // Tabelle beginnt — Grundlage des Tabellenverzeichnisses mit Seitenzahlen
    // (lib/pdf-render/anchor-dir.js). Fehlt sie, faellt der Eintrag im
    // Verzeichnis weg; gerendert wird die Tabelle trotzdem.
    bid: _anchorBid(el),
    caption,
    align,
    header: headerCells ? headerCells.map(c => c.runs) : null,
    rows: bodyRows.map(r => r.map(c => c.runs)),
  };
}

module.exports = { _walkTable };
