'use strict';
// Zeilenblöcke des Walkers: Gedicht (`div.poem`), Codeblock (`<pre>`) und
// Nachrichtenverlauf (`div.msg-thread`). Allen dreien ist gemeinsam, dass die
// Zeile die Einheit ist, nicht der Absatz.

const { msgNameSides } = require('../../msg-lines');
const {
  SKIP_TAGS, _tagOf, _hasClass, _anchorBid, _collectChildrenRuns, _collectInline, _isInlineNode, _trimVerse, _splitLines,
} = require('./inline');

// Klassen des Nachrichtenverlaufs — Kopie der SSoT public/js/messages/msg-html.js
// (CJS kann sie nicht synchron laden), gegated durch
// tests/unit/msg-thread-drift.test.mjs.
const MSG_THREAD_CLASS = 'msg-thread';
const MSG_KIND_CLASS = { in: 'msg-in', out: 'msg-out', name: 'msg-name', meta: 'msg-meta' };

// Zeilenart einer Verlaufszeile: die ERSTE Zeilenklasse in der Reihenfolge des
// class-Attributs (wie msg-html.js#msgKind), ohne Zeilenklasse eingehend.
const _KIND_BY_CLASS = Object.fromEntries(Object.entries(MSG_KIND_CLASS).map(([k, c]) => [c, k]));
function _msgKind(el) {
  for (const c of (el.getAttribute('class') || '').split(/\s+/)) {
    if (_KIND_BY_CLASS[c]) return _KIND_BY_CLASS[c];
  }
  return 'in';
}

function isPoem(el, tag) {
  return (tag === 'div' || tag === 'blockquote') && _hasClass(el, 'poem');
}

function isMsgThread(el, tag) {
  return tag === 'div' && _hasClass(el, MSG_THREAD_CLASS);
}

// div.poem → `{ kind: 'poem', lines }`. Erkennt sowohl <div class="poem"> als
// auch <blockquote class="poem">. Jede Quell-Zeile = eigenes Run-Array.
//
// Leere Zeilen ([]) bleiben als Strophen-Trenner erhalten; der Block-Renderer
// setzt für jede leere Zeile ein moveDown (Strophen-Abstand). Doppelte/führende/
// schliessende Leerzeilen werden danach kollabiert.
//
// Zwei Schreibweisen kommen vor, beide aus dem Editor: ein Absatz pro Vers
// (Enter) mit leerem Absatz als Strophen-Trenner, oder ein Absatz pro
// Strophe mit <br> zwischen den Versen (Shift+Enter, auch jeder Import).
// Trägt auch nur ein Absatz mehrere Verse, ist es die zweite Schreibweise —
// dann ist jede Absatzgrenze ein Strophenwechsel und bekommt eine leere
// Zeile. Sonst liefen alle Strophen in jedem Export ohne Abstand ineinander.
//
// Text und Auszeichnung direkt im Container (ohne Absatz) bilden zusammen
// EINE Gruppe — Verse daraus trennt <br> bzw. der Zeilenumbruch im Text.
function walkPoem(el) {
  const ctx = { style: { italic: true }, preserveWhitespace: true };
  const groups = [];
  let loose = [];
  const flushLoose = () => {
    if (!loose.length) return;
    const lines = _splitLines(loose, true).map(_trimVerse);
    loose = [];
    // Nur Leerraum (Einrückung zwischen den Absätzen) ist keine Gruppe.
    if (lines.some(l => l.length)) groups.push(lines);
  };
  for (const child of el.childNodes) {
    if (child.nodeType === 1 && /^(p|div)$/i.test(child.tagName)) {
      flushLoose();
      const runs = [];
      _collectChildrenRuns(child, ctx, runs);
      // Wenn der Absatz selbst <br>s enthält, splitten wir hier auf.
      const acc = _splitLines(runs).map(_trimVerse);
      // Leerer Absatz (<p></p> / <p><br></p>) → eine leere Strophen-Trenner-Zeile.
      if (acc.every(a => !a.length)) groups.push([[]]);
      else groups.push(acc);
    } else {
      _collectInline(child, ctx, loose);
    }
  }
  flushLoose();
  const stanzaParas = groups.some(g => g.filter(l => l.length).length > 1);
  const lines = [];
  groups.forEach((g, i) => {
    if (stanzaParas && i > 0) lines.push([]);
    lines.push(...g);
  });
  // Führende/schliessende + aufeinanderfolgende Leerzeilen kollabieren.
  const collapsed = [];
  for (const l of lines) {
    if (!l.length && (!collapsed.length || !collapsed[collapsed.length - 1].length)) continue;
    collapsed.push(l);
  }
  while (collapsed.length && !collapsed[collapsed.length - 1].length) collapsed.pop();
  return collapsed.length ? { kind: 'poem', lines: collapsed } : null;
}

// div.msg-thread → Nachrichtenverlauf. Jede <p>-Zeile trägt ihre Art als
// Klasse; ohne Zeilenklasse ist sie eingehend. Die Absender-Seite rechnet auf
// der VOLLEN Zeilenfolge, leere Zeilen eingeschlossen — wie der Bildschirm,
// dessen `:has()`-Regel auch eine leere Nachricht als Nachbarn sieht. Erst
// danach fallen leere Zeilen weg: der Abstand zwischen Nachrichten ist Sache
// des Renderers, nicht des Autors.
//
// Inhalt neben den Zeilen (loser Text, ein anderes Element) ist eine
// eingehende Zeile — verloren gehen darf er nicht.
function walkMessages(el) {
  const ctx = { style: {}, preserveWhitespace: false };
  const all = [];
  let loose = [];
  const flushLoose = () => {
    if (loose.length) all.push({ kind: 'in', runs: _trimVerse(loose) });
    loose = [];
  };
  for (const child of el.childNodes) {
    const tag = _tagOf(child);
    if (SKIP_TAGS.has(tag)) continue;
    if (tag === 'p' || (child.nodeType === 1 && !_isInlineNode(child))) {
      flushLoose();
      const runs = [];
      _collectChildrenRuns(child, ctx, runs);
      const line = { kind: tag === 'p' ? _msgKind(child) : 'in', runs: _trimVerse(runs) };
      // Block-ID der Zeile: Lesezeichen im DOCX-Export (docs/word-review.md).
      const bid = tag === 'p' ? _anchorBid(child) : null;
      if (bid) line.bid = bid;
      all.push(line);
    } else {
      _collectInline(child, ctx, loose);
    }
  }
  flushLoose();
  // Absender: Seite der Nachricht darunter (lib/msg-lines.js).
  msgNameSides(all.map((l) => l.kind)).forEach((side, i) => { if (side) all[i].side = side; });
  const lines = all.filter((l) => l.runs.length);
  return lines.length ? { kind: 'messages', lines } : null;
}

// <pre> → `{ kind: 'pre', lines, lang }`: Plain-Text mit erhaltenem Leerraum;
// der Renderer setzt ihn in der Schriftrolle `code`. Zeilen trennt der
// Umbruch im Quelltext und `<br>` (so legt der Notebook-Editor Codezeilen ab).
//
// `lang` traegt die Sprachmarke eines Codeblocks weiter. Genutzt wird das
// bisher nur von `mermaid`: erreicht ein Diagramm den Walker, konnte es
// nicht gerendert werden (lib/diagram-export.js, Invariante B) — der
// Markdown-Export macht daraus dann einen ```mermaid-Block, den GitHub,
// GitLab und Obsidian ihrerseits zeichnen. Aus dem Quelltext-Fallback wird
// dort also wieder ein Bild.
function walkPre(el) {
  const runs = [];
  _collectChildrenRuns(el, { style: {}, preserveWhitespace: true }, runs);
  const text = _splitLines(runs, true).map(l => l.map(r => r.text).join(''));
  const lines = text.map(l => [{ text: l }]);
  const lang = _hasClass(el, 'mermaid') ? 'mermaid' : null;
  return { kind: 'pre', lines, lang };
}

module.exports = { isPoem, isMsgThread, walkPoem, walkMessages, walkPre, MSG_THREAD_CLASS, MSG_KIND_CLASS };
