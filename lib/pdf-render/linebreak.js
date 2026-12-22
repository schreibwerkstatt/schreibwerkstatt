'use strict';
// Zeilenumbruch des eigenen Layouters: Runs → Tokens → Zeilen mit vorgemessenen
// Breiten. Gezeichnet und paginiert wird in justify.js; dieses Modul entscheidet
// nur, welches Wort auf welche Zeile kommt.
//
// Geteilt von Fliesstext, Überschriften, Listen, Gedichten/Code, Initialen-
// Absatz (dropcap.js) und Fussnotenapparat (footnotes.js) — EIN Umbruch, damit
// Silbentrennung, Notenmarker und Überlänge-Behandlung überall gleich wirken.

const { _runFontKey } = require('./fonts');
const { measureText, measureTextRaw } = require('./measure');

const SHY = '­';
const SHY_RE = new RegExp(SHY, 'g');

// Schliessende Interpunktion, die nie allein umbrechen und nie einen justierten
// Wortabstand vor sich bekommen darf.
const CLINGING_PUNCT = /^[.,;:!?…·)\]}»›”’%‰]+$/;

// Umbrechbarer Leerraum. Bewusst NICHT `\s`: das umfasst auch die festen
// Leerzeichen U+00A0 (geschütztes Leerzeichen), U+2007 (Ziffernleerzeichen),
// U+202F (schmales geschütztes Leerzeichen) und U+FEFF — die setzt der Autor
// gerade, damit «S. 12» oder «5 %» NICHT getrennt wird. Sie bleiben Teil des Worts.
const BREAKABLE_WS = '[ \\t\\n\\r\\f\\v\\u1680\\u2000-\\u2006\\u2008-\\u200a\\u2028\\u2029\\u205f\\u3000]';
const BREAKABLE_SPLIT_RE = new RegExp(`(${BREAKABLE_WS}+)`);
const BREAKABLE_ONLY_RE = new RegExp(`^${BREAKABLE_WS}+$`);
/** Feste Leerzeichen, die pdfkit (JS-`\s`) im wordSpacing-Zweig trotzdem trennt. */
const NBSP_RE = /[\u00a0\u2007\u202f]/;
const NBSP = '\u00a0';

// Ab dieser Laenge ist ein Token kein Wort mehr (URL, Hash, Zeichenkette ohne
// Leerraum): keine Silbentrennung, Breite aus Zeichenbreiten summiert statt pro
// Rest-String neu gemessen. Das längste deutsche Wort im Gebrauch liegt bei ~65.
const LONG_TOKEN = 100;

// Notbruch-Stellen für überlange Wörter ohne Trennstelle (URLs, Pfade,
// Komposita mit Bindestrich): NACH diesen Zeichen darf umbrochen werden, ohne
// dass ein Trennstrich dazukommt.
const EMERGENCY_BREAK_CHARS = new Set(['/', '-', '.', '?', '&', '=', '_', '–', '—']);

// Hochstellung (Notenziffern des Anmerkungsapparats). Zwei Groessen statt einer
// echten OpenType-Variante: `sups` haben die wenigsten Google-Fonts, und eine
// fehlende Glyphe waere im PDF eine Leerstelle mitten im Satz. Skalierte Ziffern
// funktionieren in jeder Schrift.
//
// 0.62 / 0.34 sind die ueblichen Werte fuer Werksatz: klein genug, um nicht als
// Fliesstext gelesen zu werden, gross genug zum Lesen; die Grundlinie hebt sich
// um gut ein Drittel der Schriftgroesse, sodass die Ziffer unter der Oberlaenge
// bleibt und die Zeilenhoehe nicht sprengt.
const SUP_SCALE = 0.62;
const SUP_RISE = 0.34;
// Tiefstellung (H₂O): dieselbe Grösse, Grundlinie um gut ein Siebtel der
// Schriftgrösse gesenkt — die Ziffer bleibt über der Unterlänge.
const SUB_DROP = 0.15;

/** Schriftgroesse eines Runs — hoch-/tiefgestellte kleiner als der Fliesstext. */
function _sizeFor(style, sizePt) {
  return style && (style.sup || style.sub) ? sizePt * SUP_SCALE : sizePt;
}

/** Vertikaler Versatz des Zeichen-Ursprungs fuer einen hoch- oder
 *  tiefgestellten Run.
 *
 *  pdfkit setzt `y` auf die OBERKANTE der Zeile, nicht auf die Grundlinie. Eine
 *  kleinere Schrift an derselben Oberkante haette damit automatisch eine hoehere
 *  Grundlinie — aber um einen von der Schrift abhaengigen Betrag. Darum wird hier
 *  zurueckgerechnet: gewuenscht ist Grundlinie(sup) = Grundlinie(Fliesstext) −
 *  SUP_RISE·Groesse bzw. Grundlinie(sub) = Grundlinie(Fliesstext) +
 *  SUB_DROP·Groesse, und der Versatz ergibt sich aus der Oberlaenge der Schrift.
 *
 *  Muss aufgerufen werden, NACHDEM die Schrift am doc gesetzt ist (`doc._font`).
 *  Fehlt die Metrik, faellt es auf 0.75 zurueck — der Ueblichkeitswert fuer
 *  Serifen-Werksatzschriften. */
function _scriptOffset(doc, style, sizePt) {
  if (!style || !(style.sup || style.sub)) return 0;
  const asc = Number.isFinite(doc?._font?.ascender) ? doc._font.ascender / 1000 : 0.75;
  const shift = style.sup ? -SUP_RISE * sizePt : SUB_DROP * sizePt;
  return asc * sizePt * (1 - SUP_SCALE) + shift;
}

/** Font-Key eines Tokens. `plainFont` (Überschriften): die Rolle hat keine
 *  registrierten Varianten, dann trägt jeder Run den Basis-Schnitt. `doc`
 *  entscheidet, ob Code im Fliesstext eine eigene Rolle hat (fonts.js). */
function _fontKeyOf(style, o, doc = null) {
  if (o && o.plainFont) return o.fontKeyBase || 'body';
  return _runFontKey(style || {}, (o && o.fontKeyBase) || 'body', doc);
}

function _styleSig(s) {
  if (!s) return '|||||||';
  return `${s.bold ? 1 : 0}|${s.italic ? 1 : 0}|${s.underline ? 1 : 0}|${s.strike ? 1 : 0}|`
    + `${s.sup ? 1 : 0}|${s.sub ? 1 : 0}|${s.code ? 1 : 0}|${s.link || ''}`;
}

// Runs → flache Item-Liste: Wörter, Leerzeichen (je mit Herkunfts-Style, damit
// Unterstrich/Link innerhalb eines mehrwortigen Runs durchgezogen wird) und
// harte Umbrüche (\n aus <br>). Mehrfach-Whitespace kollabiert, führende/
// abschliessende Leerzeichen fallen weg.
function _tokenize(runs) {
  const raw = [];
  for (const r of runs) {
    if (r.text === '\n') { raw.push({ br: true }); continue; }
    for (const part of String(r.text || '').split(BREAKABLE_SPLIT_RE)) {
      if (part === '') continue;
      if (BREAKABLE_ONLY_RE.test(part)) raw.push({ space: true, style: r });
      else raw.push({ word: part, style: r });
    }
  }
  const out = [];
  for (const it of raw) {
    if (it.space) {
      const last = out[out.length - 1];
      if (!last || last.space || last.br) continue; // führende/doppelte Spaces droppen
    }
    out.push(it);
  }
  while (out.length && out[out.length - 1].space) out.pop();
  // ── Klebe-Regeln ───────────────────────────────────────────────────────────
  // Zwei Fälle, in denen zwei benachbarte Wort-Tokens NICHT durch einen
  // Zeilenumbruch getrennt werden dürfen. Ergebnis ist jeweils ein
  // VERBUND-Token (`parts`), das jeden Teil mit seinem EIGENEN Style behält —
  // die Teile werden nur gemeinsam umbrochen, nicht gemeinsam formatiert.
  //
  //   1. Schliessende Interpunktion (typisch der Punkt nach </em>/<strong>/</a>)
  //      stammt aus einem eigenen Run. Ungeklebt landet sie als einzelner Punkt
  //      auf der neuen Zeile bzw. bekommt im Blocksatz eine Lücke davor. Ein
  //      vom Autor gesetztes Leerzeichen davor («5 %», «Und dann …») bleibt
  //      sichtbar stehen — als festes Leerzeichen im Verbund: nie gelöscht,
  //      nie gedehnt, nie Umbruchstelle.
  //
  //   2. Eine hochgestellte Notenziffer (`sup`, siehe lib/endnotes.js), der
  //      unmittelbar — ohne Leerzeichen — ein Wort vorausging. Ungeklebt rutscht
  //      die Ziffer allein auf die Folgezeile; ist das ein SEITENumbruch, steht
  //      sie auf einer anderen Seite als ihre Note. Ein vom Autor gesetztes
  //      Leerzeichen vor dem Marker bleibt dagegen respektiert (dann kein Kleben).
  const glued = [];
  for (const it of out) {
    if (it.word && CLINGING_PUNCT.test(it.word)) {
      const sp = glued.length && glued[glued.length - 1].space ? glued[glued.length - 1] : null;
      const prev = glued[glued.length - (sp ? 2 : 1)];
      if (prev && (prev.word || prev.parts)) {
        if (sp) glued.pop();
        glued[glued.length - 1] = sp
          ? _glue(_glue(prev, { word: NBSP, style: sp.style }), it)
          : _glue(prev, it);
        continue;
      }
    }
    // 2. (und allgemein) Zwei Wort-Tokens OHNE Leerraum dazwischen stammen aus
    //    zwei Runs desselben Worts: Notenziffer hinter dem Wort, «<b>Haus</b>tür»,
    //    ein festes Leerzeichen als eigener Textknoten («S.&nbsp;12»). Dazwischen
    //    liegt keine Umbruchstelle.
    if (it.word) {
      const prev = glued[glued.length - 1];
      if (prev && (prev.word || prev.parts)) { glued[glued.length - 1] = _glue(prev, it); continue; }
    }
    glued.push(it);
  }
  return glued;
}

/** Noten-IDs, die eine fertig umbrochene Zeile traegt, in Reihenfolge.
 *  Verbund-Tokens werden aufgefaltet — sonst entgeht genau der geklebte Marker. */
function noteIdsOfLine(line) {
  const out = [];
  for (const it of line.items || []) {
    for (const p of it.parts || [it]) {
      const id = p.style && p.style.noteId;
      if (Number.isInteger(id) && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** Satzspiegel, den die Noten `ids` auf Seite `pageIdx` kosten — gedeckelt wie
 *  `commit` (footnotes.js#effectiveExtra). Toleriert einen Fussnoten-Zustand
 *  ohne die Methode (Test-Attrappen): dann Deckel `capPt` von Hand. */
function noteExtraOf(fn, pageIdx, ids) {
  if (!fn || !ids || !ids.length) return 0;
  if (typeof fn.effectiveExtra === 'function') return fn.effectiveExtra(pageIdx, ids);
  const h = fn.extraHeightFor(pageIdx, ids);
  return Number.isFinite(fn.capPt) ? Math.min(h, fn.capPt) : h;
}

/** Teile eines Tokens als Liste — ein einfaches Wort ist ein Ein-Teil-Verbund. */
function _parts(it) {
  return it.parts ? it.parts : [{ text: it.word, style: it.style }];
}

/** Zwei Tokens zu einem unteilbaren Verbund zusammenfassen. `style` bleibt der
 *  des ERSTEN Teils, damit Aufrufer, die nur `it.style` lesen (Silbentrennung),
 *  etwas Sinnvolles bekommen; gerendert wird jeder Teil mit seinem eigenen. */
function _glue(prev, next) {
  const parts = [..._parts(prev), ..._parts(next)];
  return { parts, word: parts.map(p => p.text).join(''), style: parts[0].style };
}

// Wörter, die nicht nach Sprachregeln getrennt werden: Links und alles, was wie
// eine Adresse aussieht. Die bekommen direkt den Notbruch.
function _isUrlLike(word, style) {
  return !!(style && style.link) || /[/@]|:\/\/|^www\./i.test(word);
}

// Versucht, ein zu langes Wort per Silbentrennung so zu teilen, dass ein
// Präfix + Bindestrich noch in `maxWidth` passt. Gibt { head, tail } zurück
// (head inkl. '-') oder null, wenn keine Trennstelle passt.
//
// Ein Kompositum mit Bindestrich («Nord-Süd-Verbindung») wird bevorzugt NACH
// seinem vorhandenen Bindestrich getrennt — ohne zusätzlichen Trennstrich.
// Erst wenn kein solcher Teil passt, greifen die Silbenfugen innerhalb eines
// Teils («Nord-Süd-Ver-»).
function _tryHyphenate(doc, word, style, maxWidth, o) {
  // Code im Fliesstext wird nie getrennt: ein Trennstrich veränderte ihn.
  if (!o.hyphenate || maxWidth <= 0 || _isUrlLike(word, style) || (style && style.code) || word.length > LONG_TOKEN) return null;
  const hy = o.hyphenate(word) || word;
  const hasHard = /[^-]-(?=[^-])/.test(hy.replace(SHY_RE, ''));
  if (hy.indexOf(SHY) < 0 && !hasHard) return null;
  const fontKey = _fontKeyOf(style, o, doc);
  const size = _sizeFor(style, o.sizePt);
  let bestHard = null;
  let bestSoft = null;
  for (let i = 0; i < hy.length; i++) {
    const ch = hy[i];
    let head = null;
    let hard = false;
    if (ch === SHY) head = hy.slice(0, i).replace(SHY_RE, '') + '-';
    else if (ch === '-' && i > 0 && hy[i - 1] !== '-' && i < hy.length - 1 && hy[i + 1] !== '-') {
      head = hy.slice(0, i + 1).replace(SHY_RE, '');
      hard = true;
    }
    if (head === null) continue;
    const w = measureText(doc, head, fontKey, size);
    if (w > maxWidth) break; // Präfixe werden nur länger → abbrechen
    if (hard) bestHard = { i, head };
    else bestSoft = { i, head };
  }
  const best = bestHard || bestSoft;
  if (!best) return null;
  const tail = hy.slice(best.i + 1).replace(SHY_RE, '');
  if (!tail) return null;
  return { head: best.head, tail };
}

// Notbruch eines Worts, das allein breiter ist als die Zeile: erst an der
// letzten passenden Notbruch-Stelle (nach '/', '-', '.', '?', '&' …), sonst hart
// nach Zeichen. Liefert { head, tail } mit nicht-leerem head (Fortschritt ist
// garantiert: im schlimmsten Fall ein Zeichen pro Zeile) oder null, wenn das
// Wort nicht teilbar ist (ein Zeichen).
//
// Die Probe-Praefixe der binaeren Suche werden ungecacht gemessen — jedes ist
// ein Unikat und wuerde den Breitencache nur fuellen.
function _emergencyBreak(doc, word, style, maxWidth, o) {
  const chars = Array.from(word);
  if (chars.length < 2) return null;
  const fontKey = _fontKeyOf(style, o, doc);
  const size = _sizeFor(style, o.sizePt);
  // Längstes passendes Präfix nach Zeichen (binäre Suche über die Länge).
  let lo = 1, hi = chars.length - 1, fit = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (measureTextRaw(doc, chars.slice(0, mid).join(''), fontKey, size) <= maxWidth) { fit = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (fit < 1) fit = 1;
  // Innerhalb des passenden Präfixes die letzte Notbruch-Stelle suchen — aber
  // nur, wenn sie nicht absurd früh liegt (sonst lieber hart brechen).
  for (let i = fit; i >= Math.max(1, Math.floor(fit / 3)); i--) {
    if (EMERGENCY_BREAK_CHARS.has(chars[i - 1]) && i < chars.length) {
      return { head: chars.slice(0, i).join(''), tail: chars.slice(i).join('') };
    }
  }
  return { head: chars.slice(0, fit).join(''), tail: chars.slice(fit).join('') };
}

// Ueberlanges Token (> LONG_TOKEN Zeichen): Zeichenbreiten einmal messen und
// aufsummieren. Jeder Rest nach einem Notbruch liest seine Breite dann aus der
// Praefixsumme, statt als neuer String gemessen (und gecacht) zu werden — sonst
// waechst Zeit und Speicher quadratisch mit der Tokenlaenge. Kerning zwischen
// den Zeichen faellt dabei weg; bei einer Zeichenkette ohne Leerraum ist das
// unerheblich.
function _longMetrics(doc, word, style, o) {
  const chars = Array.from(word);
  const fontKey = _fontKeyOf(style, o, doc);
  const size = _sizeFor(style, o.sizePt);
  const n = chars.length;
  const ps = new Float64Array(n + 1);
  const cu = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    ps[i + 1] = ps[i] + measureText(doc, chars[i], fontKey, size);
    cu[i + 1] = cu[i] + chars[i].length;
  }
  return { str: word, chars, ps, cu };
}

/** Notbruch eines ueberlangen Tokens ab Zeichen `off`: Zahl der Zeichen im
 *  Kopf (mindestens 1), bevorzugt nach einer Notbruch-Stelle; null, wenn nur
 *  noch ein Zeichen uebrig ist. */
function _longBreak(m, off, maxWidth) {
  const n = m.chars.length;
  if (n - off < 2) return null;
  const base = m.ps[off];
  let lo = 1, hi = n - off - 1, fit = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (m.ps[off + mid] - base <= maxWidth) { fit = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (fit < 1) fit = 1;
  for (let i = fit; i >= Math.max(1, Math.floor(fit / 3)); i--) {
    if (EMERGENCY_BREAK_CHARS.has(m.chars[off + i - 1])) return i;
  }
  return fit;
}

/** Greedy-Zeilenumbruch. Liefert Zeilen mit vorgemessenen Item-Breiten.
 *
 *  Breite pro Zeile: `indentFor(lineIdx)` (falls gesetzt) überschreibt
 *  `firstIndent` (Zeile 0) / `hangIndent` (Folgezeilen). Gebraucht vom Initialen-
 *  Absatz, dessen erste N Zeilen neben dem Initial schmaler laufen. */
function _breakLines(doc, items, o) {
  const { sizePt, totalWidth, firstIndent = 0, hangIndent = 0 } = o;
  const indentFor = typeof o.indentFor === 'function'
    ? o.indentFor
    : (li) => (li === 0 ? firstIndent : hangIndent);
  const lines = [];
  let cur = [];
  let width = 0;      // natürliche Breite (Wörter + Leerzeichen, ohne ws)
  let spaces = 0;
  let avail = totalWidth - indentFor(0);

  const flush = (forced) => {
    while (cur.length && cur[cur.length - 1].space) { const s = cur.pop(); width -= s.w; spaces--; }
    if (cur.length || forced) lines.push({ items: cur, width, spaces, forced });
    cur = []; width = 0; spaces = 0;
    avail = totalWidth - indentFor(lines.length);
  };

  // Breite eines Tokens. Ein Verbund (`parts`) wird teilweise gemessen — jeder
  // Teil in SEINER Schrift und Groesse — und die Teilbreiten werden am Teil
  // gemerkt, damit _renderLine sie nicht neu messen muss.
  const itemWidth = (it) => {
    if (it.long) return it.long.m.ps[it.long.m.chars.length] - it.long.m.ps[it.long.off];
    if (!it.parts) return measureText(doc, it.word, _fontKeyOf(it.style, o, doc), _sizeFor(it.style, sizePt));
    let w = 0;
    for (const p of it.parts) {
      p.w = measureText(doc, p.text, _fontKeyOf(p.style, o, doc), _sizeFor(p.style, sizePt));
      w += p.w;
    }
    return w;
  };

  // Ein Token teilen: Kopf auf die laufende Zeile, Zeile schliessen, Rest als
  // naechstes Token zurueckgeben. ITERATIV (siehe `place`): ein Token aus
  // zehntausenden Zeichen ergibt ebenso viele Zeilen, und eine Rekursion pro
  // Zeile sprengte den Stack.
  const pushHead = (it, head, w, tail) => {
    cur.push({ word: head, style: it.style, w, hyphenated: true }); width += w;
    flush(false);
    return tail;
  };
  const splitWord = (it, part) => pushHead(
    it, part.head, measureText(doc, part.head, _fontKeyOf(it.style, o, doc), _sizeFor(it.style, sizePt)),
    { word: part.tail, style: it.style },
  );
  const splitLong = (it, fit) => {
    const { m, off } = it.long;
    const end = off + fit;
    return pushHead(it, m.str.slice(m.cu[off], m.cu[end]), m.ps[end] - m.ps[off],
      { word: m.str.slice(m.cu[end]), style: it.style, long: { m, off: end } });
  };

  // Verbund aus Teilen (Klebe-Regeln in _tokenize) als Token: ein Teil ist ein
  // einfaches Wort, mehrere bleiben Verbund.
  const fromParts = (parts) => (parts.length === 1
    ? { word: parts[0].text, style: parts[0].style }
    : { parts, word: parts.map(p => p.text).join(''), style: parts[0].style });

  // Kopf eines Teils, der in `room` passt: Silbentrennung, mit `hyphenOnly`
  // nichts weiter, sonst Notbruch (ein überlanger Teil über die Präfixsummen).
  const cutPart = (p, room, hyphenOnly, minHead) => {
    if (room <= 0) return null;
    const hy = _tryHyphenate(doc, p.text, p.style, room, o);
    if (hy || hyphenOnly) return hy;
    if (p.text.length > LONG_TOKEN) {
      const m = _longMetrics(doc, p.text, p.style, o);
      const fit = _longBreak(m, 0, room);
      return fit && fit >= minHead ? { head: m.str.slice(0, m.cu[fit]), tail: m.str.slice(m.cu[fit]) } : null;
    }
    const cut = _emergencyBreak(doc, p.text, p.style, room, o);
    return cut && Array.from(cut.head).length >= minHead ? cut : null;
  };

  // Verbund teilen, der so nicht auf die Zeile passt (URL + Satzzeichen,
  // Kompositum + Notenziffer). Geteilt wird IN einem Teil — bevorzugt in dem,
  // der über den Rand ragt, sonst in einem davor —, nie an der Klebestelle:
  // das Satzzeichen bzw. die Notenziffer bleibt so am letzten Stück. Teile vor
  // dem geteilten bleiben auf der Zeile. Erst wenn kein Teil teilbar ist
  // (lauter Einzelzeichen), und nur auf einer leeren Zeile, fällt die
  // Klebestelle als Umbruch. `minHead`: so viele Zeichen muss ein Notbruch-
  // Kopf mindestens tragen (auf einer schon belegten Zeile lohnt ein
  // Zwei-Zeichen-Stück nicht). Liefert den Rest oder null.
  const splitCompound = (it, room, hyphenOnly, minHead = 1) => {
    const parts = it.parts;
    let k = 0;
    let pre = 0;
    while (k < parts.length && pre + parts[k].w <= room) { pre += parts[k].w; k++; }
    if (k >= parts.length) return null;
    for (let j = k; j >= 0; j--) {
      let before = 0;
      for (let i = 0; i < j; i++) before += parts[i].w;
      const p = parts[j];
      const cut = cutPart(p, room - before, hyphenOnly, minHead);
      if (!cut || !cut.head || !cut.tail) continue;
      const headW = measureText(doc, cut.head, _fontKeyOf(p.style, o, doc), _sizeFor(p.style, sizePt));
      if (before + headW > room + 0.01) continue;
      const head = fromParts([...parts.slice(0, j).map(q => ({ text: q.text, style: q.style })), { text: cut.head, style: p.style }]);
      const w = itemWidth(head);
      cur.push({ ...head, w, hyphenated: true }); width += w;
      flush(false);
      return fromParts([{ text: cut.tail, style: p.style }, ...parts.slice(j + 1).map(q => ({ text: q.text, style: q.style }))]);
    }
    if (hyphenOnly || k === 0 || cur.length) return null;
    const head = fromParts(parts.slice(0, k).map(q => ({ text: q.text, style: q.style })));
    const w = itemWidth(head);
    cur.push({ ...head, w }); width += w;
    flush(false);
    return fromParts(parts.slice(k).map(q => ({ text: q.text, style: q.style })));
  };

  // Ein Token setzen. Liefert den noch zu setzenden Rest (oder null).
  const placeOnce = (tok) => {
    let it = tok;
    if (!it.parts && !it.long && it.word.length > LONG_TOKEN) {
      it = { ...it, long: { m: _longMetrics(doc, it.word, it.style, o), off: 0 } };
    }
    const w = itemWidth(it);
    if (width + w <= avail) { cur.push({ ...it, w }); width += w; return null; }
    if (cur.length === 0) {
      // Allein auf der Zeile und trotzdem zu breit (URL, Kompositum, Pfad):
      // erst Silbentrennung, dann Notbruch — sonst ragt es über den Rand.
      if (it.long) {
        const fit = _longBreak(it.long.m, it.long.off, avail - 0.01);
        if (fit) return splitLong(it, fit);
      } else if (!it.parts) {
        const part = _tryHyphenate(doc, it.word, it.style, avail - 0.01, o)
          || _emergencyBreak(doc, it.word, it.style, avail - 0.01, o);
        if (part) return splitWord(it, part);
      } else {
        const rest = splitCompound(it, avail - 0.01, false);
        if (rest) return rest;
      }
      cur.push({ ...it, w }); width += w; return null;
    }
    // Silbentrennung: ein Verbund nur IN einem Teil (splitCompound), nie an
    // der Klebestelle — sonst waere das Kleben sinnlos.
    // Passt der Verbund auch auf eine eigene Zeile nicht, gleich hier
    // anbrechen (wie ein überlanges Wort unten).
    if (it.parts) {
      const tooWide = w > totalWidth - indentFor(lines.length + 1);
      const rest = splitCompound(it, avail - width - 0.01, true)
        || (tooWide ? splitCompound(it, avail - width - 0.01, false, 4) : null);
      if (rest) return rest;
    }
    const hy = (it.parts || it.long) ? null : _tryHyphenate(doc, it.word, it.style, avail - width - 0.01, o);
    if (hy) return splitWord(it, hy);
    // Wort, das auch auf einer eigenen Zeile nicht passt (URL): gleich hier
    // anbrechen, statt die laufende Zeile kurz stehen zu lassen.
    if (!it.parts && w > totalWidth - indentFor(lines.length + 1)) {
      if (it.long) {
        const { m, off } = it.long;
        const fit = _longBreak(m, off, avail - width - 0.01);
        if (fit >= 4 && m.ps[off + fit] - m.ps[off] <= avail - width) return splitLong(it, fit);
      } else {
        const part = _emergencyBreak(doc, it.word, it.style, avail - width - 0.01, o);
        if (part && Array.from(part.head).length >= 4
            && measureText(doc, part.head, _fontKeyOf(it.style, o, doc), _sizeFor(it.style, sizePt)) <= avail - width) {
          return splitWord(it, part);
        }
      }
    }
    flush(false);
    return it;
  };
  const place = (it) => {
    let next = it;
    while (next) next = placeOnce(next);
  };

  for (const it of items) {
    if (it.br) { flush(true); continue; }
    if (it.space) {
      if (!cur.length) continue;
      const w = measureText(doc, ' ', _fontKeyOf(it.style, o, doc), _sizeFor(it.style, sizePt));
      cur.push({ space: true, style: it.style, w }); width += w; spaces++;
      continue;
    }
    place(it);
  }
  flush(true); // Schlusszeile
  return lines;
}

module.exports = {
  _tokenize, _breakLines, _styleSig, _sizeFor, _fontKeyOf, _glue, _parts, noteIdsOfLine, noteExtraOf,
  _tryHyphenate, _emergencyBreak, _scriptOffset, SUP_SCALE, SUP_RISE, SUB_DROP, SHY,
  BREAKABLE_WS, NBSP_RE, LONG_TOKEN,
};
