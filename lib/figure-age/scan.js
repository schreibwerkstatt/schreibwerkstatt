'use strict';
// Kandidatensuche: welche Saetze eines Seitentexts sagen etwas ueber das Alter
// welcher Figur? Reine Funktionen — der Aufrufer (routes/jobs/figur-alter.js)
// bringt die Namensmuster mit (lib/page-index.js#buildFigureNamePatterns), damit
// dieses Modul ohne DB testbar bleibt und es fuer „was gilt als Erwaehnung
// dieser Figur" nur eine Definition gibt.

const { extractAgeSignals, splitSentences, foldWord, COARSE_RE } = require('./patterns');
const { NAME_BEFORE, NAME_AFTER, isNameCased } = require('../figure-name-patterns');
const { escapeRegex } = require('../regex-escape.js');

/** Nachschlage-Struktur fuer „welche Figur wird hier genannt".
 *  `figures`: [{ id, patterns: [{ text }] }] */
function buildNameIndex(figures) {
  const byForm = new Map();   // gefaltete Musterform → Set<figure id>
  const rawByForm = new Map(); // gefaltete Musterform → Schreibweise im Muster
  const forms = [];
  for (const f of figures || []) {
    for (const p of f.patterns || []) {
      const raw = String(p?.text ?? '').trim();
      if (!raw) continue;
      const key = foldWord(raw);
      if (!byForm.has(key)) { byForm.set(key, new Set()); rawByForm.set(key, raw); forms.push(raw); }
      byForm.get(key).add(f.id);
    }
  }
  if (!forms.length) return null;
  const esc = escapeRegex;
  // Laengste Form zuerst: sonst gewinnt „Anna" gegen „Anna Berg".
  const alt = [...forms].sort((a, b) => b.length - a.length).map(esc).join('|');
  return {
    byForm,
    rawByForm,
    // Dieselbe Klammerung wie der Erwaehnungs-Index (lib/figure-name-patterns.js):
    // Wortgrenze umlaut-sicher, Genitiv zaehlt mit; m[1] bleibt die nackte Form.
    // Treffer zaehlen nur gross geschrieben (_formIds → isNameCased).
    re: new RegExp(`${NAME_BEFORE}(${alt})${NAME_AFTER}`, 'giu'),
  };
}

/** Figuren-IDs zum Treffer `hit` oder undefined, wenn er nicht wie ein Name
 *  geschrieben ist (lib/figure-name-patterns.js#isNameCased). */
function _formIds(index, hit) {
  const key = foldWord(hit);
  return isNameCased(hit, index.rawByForm.get(key)) ? index.byForm.get(key) : undefined;
}

/** Figuren-IDs, die in `text` genannt werden. */
function figuresInText(text, index) {
  if (!index || !text) return [];
  index.re.lastIndex = 0;
  const out = new Set();
  let m;
  while ((m = index.re.exec(text)) !== null) {
    const ids = _formIds(index, m[1]);
    if (ids) for (const id of ids) out.add(id);
    if (index.re.lastIndex === m.index) index.re.lastIndex++;
  }
  return [...out];
}

const SATZ_MAX = 320;

/** Whitespace einebnen — die Zitat-Pruefung vergleicht normalisiert. */
function trimSatz(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** Spannen, an denen eine der Figuren `ids` in `t` genannt wird. */
function _mentionSpans(t, index, ids) {
  if (!index || !ids?.length) return [];
  const want = new Set(ids);
  const out = [];
  index.re.lastIndex = 0;
  let m;
  while ((m = index.re.exec(t)) !== null) {
    const hit = _formIds(index, m[1]);
    if (hit && [...hit].some(id => want.has(id))) out.push({ start: m.index, end: m.index + m[0].length });
    if (index.re.lastIndex === m.index) index.re.lastIndex++;
  }
  return out;
}

/**
 * Prompt-Fenster eines Kandidatensatzes, hoechstens `max` Zeichen. Ein Ausschnitt
 * MUSS die Altersangabe enthalten — sonst sieht das Modell die Zahl nicht, und die
 * Zitat-Pruefung verwirft ein korrektes Zitat. Darum wird um die (erste harte)
 * Angabe geschnitten und nicht am Anfang: ein langer Vorsatz („Figur steht im Satz
 * davor") verdraengte die Zahl sonst ganz. Passt die naechste Nennung der Figur mit
 * ins Fenster, kommt sie mit. Geschnitten wird an Wortgrenzen und ohne Auslassungs-
 * zeichen — das Fenster bleibt ein woertliches Stueck des Texts.
 */
function clipSatz(text, index, ids, max = SATZ_MAX) {
  const t = trimSatz(text);
  if (t.length <= max) return t;
  const sig = extractAgeSignals(t);
  if (!sig.length) return t.slice(0, max);
  const main = sig.find(x => !x.weak) || sig[0];
  let lo = main.offset, hi = main.end ?? main.offset + 1;
  const near = _mentionSpans(t, index, ids)
    .map(n => ({ ...n, d: n.end <= lo ? lo - n.end : Math.max(0, n.start - hi) }))
    .sort((a, b) => a.d - b.d)[0];
  if (near && Math.max(hi, near.end) - Math.min(lo, near.start) <= max) {
    lo = Math.min(lo, near.start); hi = Math.max(hi, near.end);
  }
  const room = max - (hi - lo);
  let start = Math.max(0, lo - Math.floor(room / 2));
  let end = Math.min(t.length, start + max);
  start = Math.max(0, end - max);
  if (start > 0) { const sp = t.indexOf(' ', start); if (sp !== -1 && sp < lo) start = sp + 1; }
  if (end < t.length) { const sp = t.lastIndexOf(' ', end); if (sp >= hi) end = sp; }
  return t.slice(start, end).trim();
}

/**
 * Kandidatensaetze einer Seite.
 * @param {string} text   Seitentext (schon HTML-frei).
 * @param {object} index  aus buildNameIndex.
 * @param {object} meta   { page_id, chapter_id, chapter, page_name, ordinal }
 * @returns {Array} [{ figure_id, satz, signale, page_id, chapter, ordinal, offset, indirekt }]
 *   `indirekt` = die Figur steht nicht im Satz selbst, sondern im Satz davor
 *   (Pronomen-Anschluss: „Sie war damals zwoelf."). Das Modell erfaehrt das und
 *   entscheidet, ob der Bezug traegt.
 */
function scanPage(text, index, meta = {}, narrator = null) {
  if (!text || !index) return [];
  const sentences = splitSentences(text);
  const erz = _narratorCtx(text, narrator);
  const out = [];
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    if (!COARSE_RE.test(s.text)) continue;
    const signale = extractAgeSignals(s.text);
    if (!signale.length) continue;
    const named = figuresInText(s.text, index);
    let ids = named;
    let indirekt = false;
    if (!ids.length && i > 0) {
      ids = figuresInText(sentences[i - 1].text, index);
      indirekt = true;
    }
    const push = (id, satz, opts = {}) => out.push({
      figure_id: id,
      satz,
      signale,
      page_id: meta.page_id ?? null,
      page_name: meta.page_name ?? null,
      chapter: meta.chapter ?? null,
      chapter_id: meta.chapter_id ?? null,
      ordinal: meta.ordinal ?? 0,
      offset: s.start,
      indirekt: opts.indirekt ?? indirekt,
      ...(opts.erzaehler ? { erzaehler: true } : {}),
    });
    if (ids.length) {
      const satz = clipSatz(indirekt ? `${sentences[i - 1].text} ${s.text}` : s.text, index, ids);
      if (satz) for (const id of ids) push(id, satz);
    }
    // Ich-Erzählstimme: «Verkatert sein mit dreissig …» nennt keinen Namen. Gilt, wenn
    // die Angabe in der Erzählung steht (nicht in direkter Rede — dort spricht eine
    // andere Figur von sich) und ein Ich-Pronomen der Erzählung den Satz trägt: im Satz
    // selbst oder, wenn der Satz keine Figur nennt, im Satz davor. Das Modell prüft den
    // Bezug wie bei jedem Pronomen-Anschluss.
    if (erz && !ids.includes(erz.id) && erz.narrationSignal(s)) {
      const viaPrev = !named.length && i > 0 && erz.firstPerson(sentences[i - 1]);
      if (erz.firstPerson(s) || viaPrev) {
        const satz = clipSatz(viaPrev && !erz.firstPerson(s) ? `${sentences[i - 1].text} ${s.text}` : s.text, index, [erz.id]);
        if (satz) push(erz.id, satz, { indirekt: true, erzaehler: true });
      }
    }
  }
  return out;
}

/** Werkzeuge für die Ich-Erzählstimme einer Seite. `narrator`: { id, pronouns: [...],
 *  dialogRanges: [[start, end], …] } (Bereiche direkter Rede im Seitentext,
 *  lib/page-index.js#findDialogRanges). null, wenn das Buch keine hat. */
function _narratorCtx(text, narrator) {
  if (!narrator || narrator.id == null || !narrator.pronouns?.length) return null;
  const ranges = narrator.dialogRanges || [];
  // Satztext ohne direkte Rede (Leerzeichen statt Zeichen, Offsets bleiben gleich).
  const narration = (s) => {
    if (!ranges.length) return s.text;
    const chars = s.text.split('');
    for (const [a, b] of ranges) {
      for (let k = Math.max(a, s.start); k < Math.min(b, s.start + chars.length); k++) chars[k - s.start] = ' ';
    }
    return chars.join('');
  };
  const esc = escapeRegex;
  const pron = new RegExp(`(?<![\\p{L}])(?:${narrator.pronouns.map(esc).join('|')})(?![\\p{L}])`, 'iu');
  return {
    id: narrator.id,
    firstPerson: (s) => pron.test(narration(s)),
    narrationSignal: (s) => extractAgeSignals(narration(s)).length > 0,
  };
}

/**
 * Kandidaten aus den Nachrichten eines Verlaufs (SMS/Chat, docs/nachrichtenverlauf.md).
 * Nachrichten laufen NICHT durch `scanPage`: ohne Satzzeichen klebte eine Zeile an
 * der Absenderzeile, an der naechsten Nachricht und am Erzaehlsatz danach — „bin
 * jetzt 18 jahre alt [Ende] Anna legte das Handy weg." band die 18 als direkte
 * Angabe an Anna. Darum ist jede Nachricht ihr eigenes Fenster, ohne Anschluss an
 * den Satz davor:
 *   - eine im Text genannte Figur ist direkt gemeint („Anna wird 40 Jahre alt");
 *   - der Absender (geltende Namenszeile ihrer Seite, eingehend wie ausgehend —
 *     lib/html-text.js#msgUtterances) ist indirekt gemeint — „ich werd 30 jahre
 *     alt" spricht ueber den Absender, das Modell prueft den Bezug;
 *   - eine Nachricht ohne Namenszeile ihrer Seite und ohne Figur im Text ergibt
 *     nichts: wem das Telefon gehoert, steht dann nirgends.
 * Der Satz traegt den Absender als „Name: …" voran, damit das Modell sieht, wer
 * schreibt.
 * @param {Array} utterances  aus lib/html-text.js#msgUtterances: [{ sender, text }]
 * @param {object} meta       wie scanPage; `offset` = Sortierposition auf der Seite
 */
function scanMsgUtterances(utterances, index, meta = {}) {
  if (!index) return [];
  const out = [];
  for (const u of utterances || []) {
    if (!u?.text || !COARSE_RE.test(u.text)) continue;
    const signale = extractAgeSignals(u.text);
    if (!signale.length) continue;
    const direkt = figuresInText(u.text, index);
    const vomAbsender = u.sender ? figuresInText(u.sender, index).filter(id => !direkt.includes(id)) : [];
    if (!direkt.length && !vomAbsender.length) continue;
    const sender = u.sender ? trimSatz(u.sender) : '';
    // Der Absender steht immer vorn — nur der Nachrichtentext wird gefenstert.
    const body = clipSatz(u.text, index, direkt, SATZ_MAX - (sender ? sender.length + 2 : 0));
    const satz = sender ? `${sender}: ${body}` : body;
    const push = (id, indirekt) => out.push({
      figure_id: id,
      satz,
      signale,
      page_id: meta.page_id ?? null,
      page_name: meta.page_name ?? null,
      chapter: meta.chapter ?? null,
      chapter_id: meta.chapter_id ?? null,
      ordinal: meta.ordinal ?? 0,
      offset: meta.offset ?? 0,
      indirekt,
    });
    for (const id of direkt) push(id, false);
    for (const id of vomAbsender) push(id, true);
  }
  return out;
}

/** Hat ein Kandidat eine harte (nicht-schwache) Alters- oder Geburtsjahr-Angabe? */
function isStrong(c) {
  return (c.signale || []).some(sg => !sg.weak && (sg.art === 'alter' || sg.art === 'geburtsjahr'));
}

/**
 * Auswahl der Kandidaten einer Figur fuer den Prompt.
 *
 * ZWEI ZIELE, die gegeneinander laufen: die harten Angaben duerfen nicht
 * verlorengehen, und die Auswahl darf nicht im ersten Kapitel kleben — das Alter
 * einer Figur ist eine SPANNE ueber das Buch, und die sieht man nur, wenn Anfang
 * und Ende drin sind. Darum: alle harten Funde zuerst (bis zum Deckel), der Rest
 * gleichmaessig ueber die Leserichtung verteilt.
 * Gibt zusaetzlich zurueck, wie viele weggelassen wurden — ein stiller Deckel
 * liest sich wie „mehr gab es nicht".
 */
function selectCandidates(list, max = 12) {
  const items = [...(list || [])].sort((a, b) => (a.ordinal - b.ordinal) || (a.offset - b.offset));
  if (items.length <= max) return { picked: items, dropped: 0 };
  const strong = items.filter(isStrong);
  const weak = items.filter(c => !isStrong(c));
  const picked = [];
  const takeSpread = (arr, n) => {
    if (n <= 0 || !arr.length) return;
    if (arr.length <= n) { picked.push(...arr); return; }
    // Ein einziger Platz: die Mitte. (Die Schrittformel unten teilte durch n − 1 = 0.)
    if (n === 1) { picked.push(arr[Math.floor((arr.length - 1) / 2)]); return; }
    // Erster und letzter immer, dazwischen gleichmaessig.
    const step = (arr.length - 1) / (n - 1);
    const seen = new Set();
    for (let k = 0; k < n; k++) {
      const idx = Math.round(k * step);
      if (!seen.has(idx)) { seen.add(idx); picked.push(arr[idx]); }
    }
  };
  takeSpread(strong, Math.min(max, strong.length));
  takeSpread(weak, max - picked.length);
  picked.sort((a, b) => (a.ordinal - b.ordinal) || (a.offset - b.offset));
  return { picked, dropped: items.length - picked.length };
}

/**
 * Kandidatenstellen aus einer PASSAGE der semantischen Nachlese (Embedding-Chunk,
 * bis ~1500 Zeichen). Ans Modell geht nicht der Passagen-Anfang, sondern der Satz
 * MIT der Angabe — sonst sieht das Modell die Zahl nicht, und die Zitat-Pruefung
 * verwirft ein korrektes Zitat.
 *
 * Die Figur muss in der Passage genannt sein (sonst ist nichts belegt, nur
 * "aehnlich"). Steht sie nicht im Angaben-Satz selbst, wird der naechste
 * vorausgehende Satz mit ihrem Namen vorangestellt, sofern beides in SATZ_MAX passt;
 * `indirekt` sagt dem Modell, dass der Bezug zu pruefen ist. Harte Signale vor
 * schwachen, direkte vor indirekten, dann Leserichtung.
 * @returns {Array} [{ satz, signale, offset, indirekt }] (hoechstens `max`)
 */
function passageStellen(text, index, figureId, { max = 1 } = {}) {
  if (!text || !index) return [];
  const sentences = splitSentences(text);
  const mentions = sentences.map(s => figuresInText(s.text, index).includes(figureId));
  if (!mentions.some(Boolean)) return [];
  const out = [];
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    if (!COARSE_RE.test(s.text)) continue;
    const signale = extractAgeSignals(s.text);
    if (!signale.length) continue;
    let satz = clipSatz(s.text, index, [figureId]);
    let indirekt = false;
    if (!mentions[i]) {
      indirekt = true;
      let k = i - 1;
      while (k >= 0 && !mentions[k]) k--;
      if (k >= 0) {
        const combined = trimSatz(`${sentences[k].text} ${s.text}`);
        if (combined.length <= SATZ_MAX) satz = combined;
      }
    }
    if (!satz) continue;
    out.push({ satz, signale, offset: s.start, indirekt, strong: isStrong({ signale }) });
  }
  out.sort((a, b) => (Number(b.strong) - Number(a.strong))
    || (Number(a.indirekt) - Number(b.indirekt)) || (a.offset - b.offset));
  return out.slice(0, max).map(({ strong, ...rest }) => rest);
}

module.exports = { buildNameIndex, figuresInText, scanPage, scanMsgUtterances, selectCandidates, isStrong, trimSatz, clipSatz, passageStellen };
