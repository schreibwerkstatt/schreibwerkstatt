// Text-Logik der Synonymsuche: Wort erkennen, Satz-Kontext schneiden,
// Schreibung des Ersatzworts angleichen.
//
// Konsumenten: SPA-Picker ([editor/synonyme.js], Notebook- und Focus-Editor),
// der Alpine-freie Controller ([cards/editor-synonyme/controller.js]), der im
// OTA-Editor-Bundle an den nativen Mac-Focus-Writer geht, und der Prompt-Bau
// ([prompts/synonym.js], Fenster um das Wort). Darum framework-frei; einziger
// Import ist die pure Abkürzungsregel (shared/abbreviation-dot.js) — das Modul
// landet über die Import-Closure des Controllers im Bundle.

import { isAbbreviationBefore } from '../../shared/abbreviation-dot.js';

// Ein Synonym-Kandidat: beginnt mit Buchstabe/Ziffer, danach Buchstaben, Ziffern,
// Kombinationszeichen, Bindestrich und beide Apostrophe (geht's / geht’s).
const WORD_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*$/u;
const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}'’-]/u;
// Zeichen, die am Wortrand nicht zum Wort gehören („Haus- und Gartenarbeit",
// «'Wort'»).
const EDGE_RE = /^['’-]+|['’-]+$/gu;

// Satz-Kontext für den KI-Call: grösser als jeder normale Satz, klein genug,
// dass ein Absatz ohne Satzzeichen nicht als Ganzes mitgeht.
export const SENTENCE_MAX = 600;

/** Kanonische Form eines markierten Worts: NFC (zerlegte Umlaute aus macOS-
 *  Paste), Randzeichen ab. Liefert '' für alles, was kein Einzelwort ist. */
export function normalizeSynonymWord(text) {
  const w = String(text || '').normalize('NFC').trim().replace(EDGE_RE, '');
  return WORD_RE.test(w) ? w : '';
}

/** Wortgrenzen um `offset` in einem Text-Knoten-String. Liefert
 *  `{ start, end, word }` (word bereits normalisiert, Randzeichen ausserhalb
 *  von start/end) oder null. */
export function wordBoundsAt(text, offset) {
  let s = offset;
  let e = offset;
  while (s > 0 && WORD_CHAR_RE.test(text[s - 1])) s--;
  while (e < text.length && WORD_CHAR_RE.test(text[e])) e++;
  // Randzeichen aus dem Bereich schieben, damit die Ersetzung sie stehen lässt.
  while (s < e && /['’-]/u.test(text[s])) s++;
  while (e > s && /['’-]/u.test(text[e - 1])) e--;
  if (e <= s) return null;
  const word = normalizeSynonymWord(text.slice(s, e));
  return word ? { start: s, end: e, word } : null;
}

// Endet der Satz an Index `i` (ein `.`/`!`/`?`/`…`) in `full`?
function _isBoundary(full, i) {
  const ch = full[i];
  if (ch !== '.') return true;
  // „..." gilt als Auslassung am Satzende, nur der letzte Punkt zählt.
  if (full[i + 1] === '.') return false;
  // Abkürzung, Initiale, Ordnungszahl („z. B.", „3. Mai"): ../../shared/abbreviation-dot.js.
  if (isAbbreviationBefore(full, i)) return false;
  // Nach dem Punkt muss ein neuer Satz beginnen (Grossbuchstabe, Ziffer,
  // öffnendes Zeichen) oder der Text enden.
  const rest = full.slice(i + 1).replace(/^[\s"»«“”‚‘')\]]+/u, '');
  if (!rest) return true;
  return !/^\p{Ll}/u.test(rest);
}

/** Schneidet den Satz um `offset` aus einem whitespace-normalisierten Text.
 *  Überlange Sätze werden auf ein Fenster um das Wort gekürzt. Liefert
 *  `{ text, at }` — `at` ist die Position des Worts in `text`, damit der
 *  Server das gemeinte Vorkommen markieren kann, nicht das erste gleiche. */
export function sentenceSpan(full, offset, wordLength = 0) {
  if (!full) return { text: '', at: 0 };
  let start = 0;
  for (let i = offset - 1; i >= 0; i--) {
    if (/[.!?…]/u.test(full[i]) && _isBoundary(full, i)) { start = i + 1; break; }
  }
  let end = full.length;
  for (let i = offset + Math.max(wordLength, 1); i < full.length; i++) {
    if (/[.!?…]/u.test(full[i]) && _isBoundary(full, i)) { end = i + 1; break; }
  }
  // Schliessende Zeichen direkt nach dem Satzende gehören zum Satz.
  while (end < full.length && /["»“”‘')\]]/u.test(full[end])) end++;
  const raw = full.slice(start, end);
  const lead = raw.length - raw.trimStart().length;
  const sentence = raw.trim();
  const at = Math.max(0, offset - start - lead);
  if (sentence.length <= SENTENCE_MAX) return { text: sentence, at };
  return windowSpan(sentence, at, wordLength, SENTENCE_MAX);
}

export function sentenceAround(full, offset, wordLength = 0) {
  return sentenceSpan(full, offset, wordLength).text;
}

/** Fenster von höchstens `max` Zeichen um [offset, offset+len), an Wortgrenzen
 *  geschnitten und mit „…" markiert. Liefert `{ text, at }` mit der Position
 *  von `offset` im Fenster. Geteilt mit dem Server-Deckel. */
export function windowSpan(text, offset, len, max) {
  if (text.length <= max) return { text, at: offset };
  const pad = Math.max(0, Math.floor((max - len) / 2));
  let s = Math.max(0, offset - pad);
  let e = Math.min(text.length, s + max);
  s = Math.max(0, e - max);
  if (s > 0) { const sp = text.indexOf(' ', s); if (sp > -1 && sp < offset) s = sp + 1; }
  if (e < text.length) { const sp = text.lastIndexOf(' ', e); if (sp > offset + len) e = sp; }
  const slice = text.slice(s, e);
  const lead = slice.length - slice.trimStart().length;
  const prefix = s > 0 ? '…' : '';
  return {
    text: prefix + slice.trim() + (e < text.length ? '…' : ''),
    at: prefix.length + Math.max(0, offset - s - lead),
  };
}

export function windowAround(text, offset, len, max) {
  return windowSpan(text, offset, len, max).text;
}

/** Steht ein Wort am Satzanfang? `prefix` = Text des Blocks vor dem Wort. */
export function isSentenceStart(prefix) {
  const p = String(prefix || '').replace(/[\s"„“”«»‹›‚‘'(\[—–-]+$/u, '');
  if (!p) return true;
  const i = p.length - 1;
  return /[.!?…]/u.test(p[i]) && _isBoundary(p + ' X', i);
}

/** Gleicht die Schreibung des Ersatzworts an das Original an: VERSALIEN
 *  bleiben Versalien, am Satzanfang wird gross geschrieben. Mitten im Satz
 *  bleibt die Schreibung des Vorschlags (Substantive, Eigennamen). */
export function matchSynonymCase(original, replacement, atSentenceStart) {
  const o = String(original || '');
  const r = String(replacement || '');
  if (!o || !r) return r;
  const letters = o.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toLocaleUpperCase() && letters !== letters.toLocaleLowerCase()) {
    return r.toLocaleUpperCase();
  }
  if (atSentenceStart && /^\p{Lu}/u.test(o)) {
    return r.charAt(0).toLocaleUpperCase() + r.slice(1);
  }
  return r;
}

/** Steht an der gemerkten Stelle noch das gesuchte Wort? Vor dem Ersetzen
 *  geprüft: der Picker bleibt offen, während die KI lädt, und der Editor behält
 *  den Fokus — wer in der Zeit ins Wort tippt oder es löscht, bekäme sonst das
 *  veränderte Wort ersetzt bzw. das Synonym an der Schreibmarke eingefügt. */
export function synonymRangeHolds(range, word) {
  if (!range) return false;
  const now = normalizeSynonymWord(range.toString());
  return !!now && now === normalizeSynonymWord(word);
}

/** Tastatur im offenen Picker. Der Fokus bleibt im Editor; nur diese Tasten
 *  gehören dem Picker: ↑/↓ wandern zyklisch durch alle Einträge (Thesaurus,
 *  «Weitere …», dann KI), Enter übernimmt den gewählten (ohne Wahl bleibt Enter ein
 *  Zeilenumbruch), Escape schliesst. Gehaltenes Enter (`repeat`) schluckt der
 *  Picker mit `none`: nach «Weitere …» steht die Wahl auf einem Wort, das der
 *  User nie bestätigt hat. Ebenso das Kürzel selbst, gehalten oder doppelt
 *  gedrückt: der Picker zeigt das Wort schon. `count` = Anzahl Einträge, `active` =
 *  gewählter Index oder -1. Liefert `{ action, index? }` oder null (Taste
 *  gehört dem Editor). */
export function synonymPickerKey(e, { count, active }) {
  if (!e || e.isComposing) return null;
  if (isSynonymHotkey(e)) return { action: 'none' };
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === 'Escape') return { action: 'close' };
  if (e.shiftKey) return null;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!count) return null;
    const down = e.key === 'ArrowDown';
    if (active < 0) return { action: 'move', index: down ? 0 : count - 1 };
    return { action: 'move', index: (active + (down ? 1 : count - 1)) % count };
  }
  if (e.key === 'Enter' && active >= 0 && active < count) {
    return e.repeat ? { action: 'none' } : { action: 'apply', index: active };
  }
  return null;
}

const _jobClaims = new Map(); // Schlüssel → Anzahl offener Anfragen

/** Meldet eine Anfrage an den KI-Job von `key` (Wort + Satz + Stelle) an. Der
 *  Server gibt gleichen Anfragen denselben laufenden Job; bricht die ältere ab,
 *  darf sie ihn nicht löschen, solange eine neuere darauf wartet. Liefert die
 *  Freigabe: sie gibt true zurück, wenn niemand sonst den Job braucht, und wirkt
 *  einmal. */
export function claimSynonymJob(key) {
  _jobClaims.set(key, (_jobClaims.get(key) || 0) + 1);
  let open = true;
  return () => {
    if (!open) return false;
    open = false;
    const left = _jobClaims.get(key) - 1;
    if (left > 0) _jobClaims.set(key, left); else _jobClaims.delete(key);
    return left <= 0;
  };
}

// ── Vorschlagslisten ──────────────────────────────────────────────────────

const _key = (s) => String(s?.wort || '').trim().toLocaleLowerCase();

/** `list` ohne die Einträge, deren Wort `other` schon führt (Gross-/
 *  Kleinschreibung egal). Der Picker filtert damit die später eintreffende
 *  KI-Liste gegen den Thesaurus — die bereits sichtbare Liste springt nicht. */
export function withoutDuplicates(list, other) {
  const seen = new Set((Array.isArray(other) ? other : []).map(_key));
  return (Array.isArray(list) ? list : []).filter(s => !seen.has(_key(s)));
}

/** Teilt eine Thesaurus-Liste nach Bedeutungsgruppe (`gruppe` vom Server) in
 *  Blöcke, in Server-Reihenfolge. Ein Eintrag ohne `gruppe` bleibt in der
 *  laufenden Gruppe (alter Server: eine einzige). `max` deckelt die Anzahl. */
export function groupSynonyms(list, max = Infinity) {
  const groups = [];
  let cur = null;
  let curId;
  for (const s of Array.isArray(list) ? list : []) {
    if (!s?.wort) continue;
    const id = Number.isInteger(s.gruppe) ? s.gruppe : curId;
    if (!cur || id !== curId) {
      if (groups.length >= max) break;
      cur = [];
      groups.push(cur);
      curId = id;
    }
    cur.push(s);
  }
  return groups;
}

/** Wörter, die der Thesaurus ohne «Weitere anzeigen» höchstens zeigt. */
export const THES_WORDS_MAX = 8;

/** Gekürzte Thesaurus-Ansicht: ganze Gruppen in Server-Reihenfolge, solange
 *  die Summe der Wörter `maxWords` nicht übersteigt; danach Schluss, eine
 *  spätere kleinere Gruppe rückt nicht vor (die Reihenfolge ist die Wertung
 *  des Servers). Die erste Gruppe steht immer da, allein zu lang auf
 *  `maxWords` gekürzt. Hält die KI-Sektion ohne Scrollen sichtbar, auch wenn
 *  wenige Gruppen viele Wörter tragen. `maxWords` 0 klappt alles ein (Treffer über
 *  die Grundform: ungebeugt, im Satz meist falsch). `hasMore`: etwas ist verborgen. */
export function visibleSynonymGroups(groups, maxWords = THES_WORDS_MAX) {
  const all = (Array.isArray(groups) ? groups : []).filter(g => Array.isArray(g) && g.length);
  if (!all.length) return { groups: [], hasMore: false };
  if (maxWords <= 0) return { groups: [], hasMore: true };
  const [first] = all;
  if (first.length > maxWords) return { groups: [first.slice(0, maxWords)], hasMore: true };
  const shown = [first];
  let words = first.length;
  for (let i = 1; i < all.length; i++) {
    if (words + all[i].length > maxWords) break;
    shown.push(all[i]);
    words += all[i].length;
  }
  return { groups: shown, hasMore: shown.length < all.length };
}

// ── DOM-Teil ──────────────────────────────────────────────────────────────

const _entryWord = (el) => (el?.querySelector?.('.synonym-word')?.textContent || '').trim().toLocaleLowerCase();
const PICKER_SECTION_SEL = '.synonym-picker-section';
const MORE_CLASS = 'synonym-more';

/** Was ↑/↓ im Picker erreicht, in Bildschirm-Reihenfolge: alle Wörter und der
 *  Knopf «Weitere Bedeutungen anzeigen», solange er sichtbar ist. */
export function synonymPickerEntries(pickerEl) {
  if (!pickerEl) return [];
  return [...pickerEl.querySelectorAll(`.synonym-entry, .${MORE_CLASS}`)]
    .filter(el => !isSynonymMore(el) || el.getClientRects().length > 0);
}

/** Reihenfolge der Sektionen: bei Grundform-Treffern (`lemma`: «zeigen» zu
 *  «zeigte») stehen die passend gebeugten KI-Vorschläge oben, sonst der
 *  Thesaurus. Verschiebt den DOM-Knoten, damit ↑/↓ und Tab der Ansicht folgen. */
export function orderSynonymSections(pickerEl, aiFirst) {
  const thes = pickerEl?.querySelector('[data-source="thesaurus"]');
  const ai = pickerEl?.querySelector('[data-source="ai"]');
  if (!thes || !ai) return;
  const [first, second] = aiFirst ? [ai, thes] : [thes, ai];
  if (first.nextElementSibling !== second) second.parentNode.insertBefore(first, second);
}

/** Der Knopf «Weitere Bedeutungen anzeigen»? Nach Enter darauf rückt die Wahl
 *  auf das erste neue Wort: es steht an der Stelle des Knopfs. */
export const isSynonymMore = (el) => !!el?.classList?.contains(MORE_CLASS);

/** Merkt sich den per ↑/↓ gewählten Picker-Eintrag (Wort + Sektion) und
 *  liefert eine Funktion, die ihn nach dem Neuzeichnen unter `entries`
 *  wiederfindet: dasselbe Wort (Schreibung egal, wie withoutDuplicates),
 *  bevorzugt in derselben Sektion — ist es aus der KI-Liste gefallen, steht es
 *  jetzt im Thesaurus. Der Knopf «Weitere …» bleibt der Knopf. Ohne Wahl oder Treffer: null. Web-App und
 *  Mac-Controller teilen das. */
export function rememberSynonymEntry(el) {
  if (isSynonymMore(el)) return (entries) => entries.find(isSynonymMore) || null;
  const word = _entryWord(el);
  const section = el?.closest?.(PICKER_SECTION_SEL) || null;
  return (entries) => {
    if (!word) return null;
    const same = (e) => _entryWord(e) === word;
    return entries.find(e => same(e) && e.closest(PICKER_SECTION_SEL) === section) || entries.find(same) || null;
  };
}

const BLOCK_SEL = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, td, th, dt, dd, div';

// Umschliessender Textblock der Range, nie ausserhalb von `root`.
function _blockOf(range, root) {
  let node = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;
  const block = node?.closest?.(BLOCK_SEL);
  if (block && (!root || root.contains(block))) return block;
  return root || block || node;
}

// Text einer Range mit kollabiertem Whitespace. Zeilenumbrüche und verschachtelte
// Blöcke (Unterliste) trennen Wörter: `textContent` klebte sie zusammen.
function _spacedText(range) {
  const frag = range.cloneContents();
  for (const el of frag.querySelectorAll(`br, ${BLOCK_SEL}`)) { el.before(' '); el.after(' '); }
  return frag.textContent.replace(/\s+/g, ' ');
}

// Text des Blocks bzw. nur der Teil vor der Range-Start-Position, beide gleich
// normalisiert (führender Whitespace weg).
function _blockText(block, until = null) {
  const r = document.createRange();
  r.selectNodeContents(block);
  if (until) r.setEnd(until.startContainer, until.startOffset);
  return _spacedText(r).trimStart();
}

/** Satz-Kontext um die Range: `{ satz, wortOffset, sentenceStart }`.
 *  `wortOffset` = Position des Worts in `satz` (null, wenn unbekannt) — der
 *  Server markiert damit das gemeinte Vorkommen statt des ersten gleichen. */
export function synonymContext(range, wort, root) {
  const block = _blockOf(range, root);
  const full = block ? _blockText(block).trimEnd() : '';
  if (!full) return { satz: wort, wortOffset: 0, sentenceStart: true };
  let prefix = null;
  try { prefix = _blockText(block, range); } catch { /* Fallback via indexOf */ }
  let offset = prefix != null ? prefix.length : -1;
  if (offset < 0 || offset > full.length) offset = full.indexOf(wort);
  if (offset < 0) return { satz: windowAround(full, 0, 0, SENTENCE_MAX), wortOffset: null, sentenceStart: false };
  const { text, at } = sentenceSpan(full, offset, wort.length);
  if (!text) return { satz: wort, wortOffset: 0, sentenceStart: true };
  return {
    satz: text,
    wortOffset: text.slice(at, at + wort.length) === wort ? at : null,
    sentenceStart: isSentenceStart(full.slice(0, offset)),
  };
}

/** Synonym-Griff: Cmd/Ctrl+Shift+S, ohne Alt. */
export function isSynonymHotkey(e) {
  return !!(e && (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey
    && (e.key || '').toLowerCase() === 's');
}

// Text-Knoten als ein String, mit Rückweg von der Position zum Knoten.
function _textRun(nodes) {
  const parts = [];
  let text = '';
  for (const node of nodes) {
    parts.push({ node, from: text.length });
    text += node.data;
  }
  return { text, parts };
}

// Range über [start, end) eines _textRun. Der Anfang liegt im Knoten des ersten,
// das Ende im Knoten des letzten Zeichens, nie an der Kante des Nachbarn: sonst
// landete der Ersatz neben statt in der Formatierung.
function _runRange({ parts }, start, end) {
  const at = (pos) => parts.findLast(p => p.from <= pos && p.node.data.length);
  const first = at(start);
  const last = at(end - 1);
  const range = document.createRange();
  range.setStart(first.node, start - first.from);
  range.setEnd(last.node, end - last.from);
  return range;
}

// Zusammenhängender Text um `node`: alle Text-Knoten des Blocks, zwischen denen
// nur Formatierung liegt. <br>, verschachtelte Blöcke und nicht editierbare
// Bausteine (Belege, Querverweise) trennen.
function _inlineRun(node) {
  const block = node.parentElement?.closest(BLOCK_SEL) || node.parentNode;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let run = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const isText = n.nodeType === Node.TEXT_NODE;
    if (isText && (n.parentElement.closest(BLOCK_SEL) || block) === block
      && n.parentElement.isContentEditable === node.parentElement.isContentEditable) {
      run.push(n);
    } else if (isText || n.matches(`br, img, ${BLOCK_SEL}`)) {
      if (run.includes(node)) break;
      run = [];
    }
  }
  return run.includes(node) ? run : [node];
}

/** Range genau um das Wort einer Auswahl. Ein Doppelklick nimmt unter Windows
 *  das Leerzeichen mit, ein Dreifachklick reicht bis in den nächsten Absatz:
 *  ersetzt würde sonst mehr als das Wort. */
function _wordRangeIn(range) {
  const root = range.commonAncestorContainer;
  const nodes = [];
  if (root.nodeType === Node.TEXT_NODE) nodes.push(root);
  else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (range.intersectsNode(n)) nodes.push(n);
  }
  if (!nodes.length) return null;
  const run = _textRun(nodes);
  const last = run.parts[run.parts.length - 1];
  let start = range.startContainer === nodes[0] ? range.startOffset : 0;
  let end = range.endContainer === last.node ? last.from + range.endOffset : run.text.length;
  while (start < end && !run.text[start].trim()) start++;
  while (end > start && !run.text[end - 1].trim()) end--;
  while (start < end && /['’-]/u.test(run.text[start])) start++;
  while (end > start && /['’-]/u.test(run.text[end - 1])) end--;
  return end > start ? _runRange(run, start, end) : null;
}

/** Ziel der Synonymsuche aus der aktuellen Auswahl: markiertes Einzelwort,
 *  sonst das Wort unter dem Caret (die Auswahl wird dann darauf erweitert).
 *  Liefert `{ range, word, caret }` oder null; `caret` ist der ursprüngliche
 *  Caret, wenn die Auswahl erweitert wurde, sonst null (Rückweg:
 *  restoreSynonymCaret). Der Aufrufer hat schon geprüft, dass die Auswahl in
 *  seinem Editor liegt. */
export function synonymTargetFromSelection(sel) {
  if (!sel || sel.rangeCount === 0) return null;
  const r = sel.getRangeAt(0);
  if (!sel.isCollapsed) {
    const word = normalizeSynonymWord(sel.toString());
    const range = word ? _wordRangeIn(r) : null;
    return range ? { range, word, caret: null } : null;
  }
  const node = r.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const run = _textRun(_inlineRun(node));
  const hit = wordBoundsAt(run.text, run.parts.find(p => p.node === node).from + r.startOffset);
  if (!hit) return null;
  const range = _runRange(run, hit.start, hit.end);
  const caret = r.cloneRange();
  sel.removeAllRanges();
  sel.addRange(range.cloneRange());
  return { range, word: hit.word, caret };
}

/** Schliesst der Picker ohne Übernahme (Escape, ×, Tastenanschlag), kommt der
 *  Caret zurück, den synonymTargetFromSelection zur Wortauswahl erweitert hat —
 *  sonst überschriebe der nächste Anschlag das Wort. Nur solange die Auswahl
 *  noch genau das Wort ist: hat der Nutzer sie inzwischen selbst gesetzt, bleibt
 *  sie. Liefert true, wenn zurückgesetzt wurde. */
export function restoreSynonymCaret(range, caret) {
  if (!range || !caret || !caret.startContainer?.isConnected) return false;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount !== 1) return false;
  const cur = sel.getRangeAt(0);
  try {
    if (cur.compareBoundaryPoints(Range.START_TO_START, range) !== 0
      || cur.compareBoundaryPoints(Range.END_TO_END, range) !== 0) return false;
  } catch { return false; }
  sel.removeAllRanges();
  sel.addRange(caret.cloneRange());
  return true;
}

/** Taste, die bei offenem Picker nichts am Text ändert und ihn offen lässt:
 *  reine Modifier. Jede andere Taste, die nicht dem Picker gehört
 *  (synonymPickerKey), schliesst ihn; stand vorher nur ein Caret, kommt er
 *  vorher zurück und die Taste wirkt dort statt auf das markierte Wort. */
export function isSynonymModifierKey(e) {
  return ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'OS', 'AltGraph'].includes(e?.key);
}
