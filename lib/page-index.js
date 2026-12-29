'use strict';
// Metrik-Berechnung pro Seite für den Agentic Buch-Chat:
// Pronomen-Counts (narrativ vs. Dialog getrennt), Dialoganteil, Satzzahl,
// Figuren-Erwähnungen. Schreibt in page_stats + page_figure_mentions.

const crypto = require('crypto');
const { db } = require('../db/schema');
const { percentileSorted } = require('./percentile');
const { sentenceRanges: _sentenceRanges, STYLE_WORD_RE: _STYLE_WORD_RE, styleWordKey } = require('./sentence-split');
// LIX/Flesch: das eine Original teilt der Server mit der Lesbarkeit je Absatz im
// Notebook-Editor — sonst widerspräche der Absatz dem Abschnittswert.
const { textReadability } = require('../public/js/shared/readability.js');
// Mindestlänge eines Wiederholungs-Worts: dieselbe wie die Live-Stilmarkierungen.
const { REP_MIN_LEN, isTitleBeforeName } = require('../public/js/shared/style-analysis.js');
const { repetitionStopwords, isRepetitionStopword } = require('../public/js/shared/repetition-stopwords.js');
const { makeRepetitionKey, sentenceStartOffsets } = require('../public/js/shared/repetition-key.js');
const { createLemmatizer } = require('./lexicon/lemma');
const { styleProfile, PRONOUN_GROUPS_DE } = require('./style-lang');

// Änderung dieser Zahl erzwingt Neuberechnung aller Seiten beim nächsten Sync
// (bei Algorithmus-Änderungen: Regex-Grenzen, neue Pronomen-Liste etc.).
// v2: Stil-Heatmap + Lesbarkeit (Füllwörter, Passiv, Adverbien, LIX, Flesch, Wiederholungen).
// v3: Konkrete Treffer-Samples pro Metrik für Drilldown in der Stil-Heatmap.
// v4: Eigennamen (Figuren, Szenen-Titel) werden aus der Wiederholungs-Metrik ausgeschlossen.
// v5: Zusätzlich locations.name ausgeschlossen.
// v6: Dialog-Erkennung erweitert um weitere Anführungszeichen (engl. Smart Quotes,
//     inverted DE »…«, franz. einfach ‹…›, DE einfach ‚…'), Speech-Verb-Heuristik
//     (Er sagte: …) und Em-Dash-Zeilenanfang (— Ich komme.).
// v7: Satzrhythmus — Satzlängen-Sequenz in Leserichtung (sentence_lens) und
//     Satzanfänge inkl. Nachbar-Wiederholungen (opener_counts).
// v8: HTML→Text dekodiert alle benannten Entities (lib/html-entities.js) —
//     `f&uuml;r` zählt als ein Wort, nicht als drei.
// v9: Satzerkennung kennt Abkürzungen, Ordinalzahlen und Dialog-Einschübe;
//     Stil-Wörter in allen Schriften (é, à, ø).
// v10: Stoppwörter der Wiederholung nach Buchsprache (de/en); Dialog kennt engl. ‘…’.
// v11: Nachrichten eines Verlaufs (div.msg-thread) zählen als Dialog; Satzmetriken ohne Verlauf.
// v12: `sentences` aus derselben Satzzerlegung wie die Satzlänge (zählte vorher an jedem Punkt).
// v13: Füllwörter, Adverbien, Passiv, Flesch und Pronomen nach Buchsprache (lib/style-lang.js).
// v14: Kontraktionen sind ein Wort („don't", „geht's"); lange Wörter (LIX) ohne Apostroph gezählt.
// v15: `repetition_data.words` = Wörter des Prosatexts (Nenner der Dichten pro 1000
//      Wörter, ohne Verlauf und Tabellen); Verlauf-Ende zählt verschachtelte <div>.
// v16: Namens-Stoppwörter nur aus Eigennamen (lib/proper-names.js), ohne Szenentitel.
// v17: Absatz-, Überschriften- und <br>-Grenzen beenden einen Satz (Prosatext je Block eine Zeile).
// v18: Wiederholung ohne Funktionswörter (sich, konnte, diese …) und ohne Genitiv der
//      Namen («Stefans»), gezählt je Grundform («Hauses» = Haus) — eine Regel mit
//      den Stilmarkierungen; Satzende nach Zahl nur ohne Ordinal-Kontext («war 17.
//      Dann») und Dialog nur innerhalb eines Absatzes (lib/dialog-quotes.js).
// v19: Adverbien nur Verstärker/Art und Weise (ohne Ort, Zeit, Häufigkeit, ohne -mals/-wärts);
//      DE-Passiv nur mit Partizip II im Teilsatz (Kopula und Futur zählen nicht).
// v20: «schliesslich» zeitlich ist kein Füllwort; das nackte «Weise»/«halber» kein Adverb;
//      Anrede direkt vor einem Namen («Herr Gisler») keine Wiederholung.
// v21: DE-Passiv: alle werden-Formen (wirst, würde …), Teilsatz endet an und/oder/aber/
//      sondern/denn/doch, Futur II und «bekannt» kein Passiv; EN-Passiv ohne
//      Grossgeschriebenes («was Fred»); -weise/-halber-Adverb nicht als Nomen
//      («Schreibweise»); Satzende nach Zahl vor schliessendem Anführungszeichen und
//      nach Satzzeichen («eins, 2, 3. Dann»); mehrdeutige Wortform als eigener
//      Wiederholungs-Schlüssel («weiß» ≠ «weiße»).
// v22: DE-Passiv ohne Adverb «bestimmt»/«erneut» und ohne gebeugtes Adjektiv («den
//      gesamten Tag»); Nomen «Halt» kein Füllwort.
// v23: Dialog auch über 500 Zeichen, und Absatzgrenzen gelten (Dialog-Erkennung liest den
//      Text mit einer Zeile je Block): Gedankenstrich-Rede je Absatz, ein vergessenes
//      Schlusszeichen greift nicht in den Folgeabsatz.
const METRICS_VERSION = 23;

// Deckel für die Satzlängen-Sequenz einer Seite. Der Rhythmus wird als Band gezeichnet;
// jenseits dieser Auflösung ist nichts mehr unterscheidbar, und page_stats soll pro Seite
// kein unbegrenztes Array tragen. Gestutzt wird nur die Sequenz — avg/p90 rechnen weiter
// über alle Sätze.
const MAX_SENTENCE_LENS = 2000;

// Maximale Anzahl Beispielsätze, die pro Seite und Metrik in style_samples gespeichert werden.
const MAX_SAMPLES_PER_METRIC = 5;
// Maximale Länge eines Sample-Satzes, damit style_samples nicht explodiert.
const SAMPLE_MAX_CHARS = 220;

// Pronomen-Gruppen der Buchsprache: lib/style-lang.js (Schlüssel sprachunabhängig).
// Export `PRONOUN_GROUPS` = deutsche Formen, für Konsumenten, die nur die Schlüssel lesen.
const PRONOUN_GROUPS = PRONOUN_GROUPS_DE;

// Regex: ein Wort (mit Umlauten). \b in JS-Regex kennt keine Umlaute,
// deshalb explizite Grenz-Klasse via Lookahead/Lookbehind.
const _WORD_RE = /(?<![A-Za-zÄÖÜäöüß])([A-Za-zÄÖÜäöüß]+)(?![A-Za-zÄÖÜäöüß])/g;

// Direkte Rede: eine Regel mit Finetune-Export und Live-Stilmarkierungen.
const { findDialogRanges } = require('../public/js/shared/dialog-ranges.js');

function _inRange(pos, ranges) {
  // Binärsuche — ranges ist sortiert und nicht-überlappend.
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = ranges[mid];
    if (pos < a) hi = mid - 1;
    else if (pos >= b) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Berechnet Pronomen-Counts (getrennt narr/dlg) + Dialog-Zeichen.
 *  `language` ('de' | 'en') wählt die Wortformen der Pronomen-Gruppen. */
function computePronounsAndDialog(text, extraRanges = [], language = 'de') {
  const { pronounGroups, wordToGroup } = styleProfile(language);
  const dialogRanges = findDialogRanges(text, extraRanges);
  const dialogChars = dialogRanges.reduce((s, [a, b]) => s + (b - a), 0);

  const counts = {};
  for (const grp of Object.keys(pronounGroups)) {
    counts[grp] = { narr: 0, dlg: 0 };
  }

  _WORD_RE.lastIndex = 0;
  let m;
  while ((m = _WORD_RE.exec(text)) !== null) {
    const word = m[1].toLowerCase();
    const grp = wordToGroup.get(word);
    if (!grp) continue;
    const bucket = _inRange(m.index, dialogRanges) ? 'dlg' : 'narr';
    counts[grp][bucket]++;
  }
  return { pronoun_counts: counts, dialog_chars: dialogChars };
}

// ── Stil-Statistiken (deterministisch, kein KI-Call) ──────────────────────────

// Füllwörter, Adverbien, Passiv, Silben + Flesch-Formel: je Buchsprache in lib/style-lang.js.

// Grundform-Schlüssel der Wiederholung (nur Deutsch), einmal je Prozess: das
// Lexikon lädt ~65 ms. Der Schlüssel-Cache füllt sich mit dem Wortschatz aller
// Bücher und wird darum ab REP_KEY_CACHE_MAX Einträgen geleert.
// Ohne Lexikon-Datei bleibt die Wiederholung bei Wortformen.
const REP_KEY_CACHE_MAX = 50_000;
let _repKeyDe;
function _repetitionKeyFor(language) {
  if (language === 'en') return null;
  if (_repKeyDe === undefined) _repKeyDe = makeRepetitionKey(createLemmatizer(), { maxEntries: REP_KEY_CACHE_MAX });
  return _repKeyDe;
}

// Stoppwörter der Wiederholungs-Analyse: Basisliste + volle Funktionswortliste
// je Buchsprache, eine Menge mit den Stilmarkierungen
// (public/js/shared/repetition-stopwords.js).

function _sentenceAt(pos, ranges) {
  // Lineare Suche reicht — in der Praxis <1000 Sätze pro Seite.
  for (const r of ranges) {
    if (pos >= r[0] && pos < r[1]) return r;
  }
  return null;
}

function _makeSample(text, pos, token, ranges) {
  const r = _sentenceAt(pos, ranges);
  if (!r) return null;
  let sentence = text.slice(r[0], r[1]).trim().replace(/\s+/g, ' ');
  if (sentence.length > SAMPLE_MAX_CHARS) sentence = sentence.slice(0, SAMPLE_MAX_CHARS - 1) + '…';
  return { token, sentence };
}

/** Satzanfänge einer Seite: Häufigkeit des ersten Wortes je Satz (kleingeschrieben)
 *  plus die Zahl der direkt aufeinanderfolgenden Sätze mit demselben Anfang.
 *
 *  `repeats` ist die eigentliche Stilaussage: „84× ‚Er…'" über ein ganzes Buch ist
 *  bei einem Er-Erzähler unauffällig, „‚Er…' viermal hintereinander" ist der
 *  Befund, den man beim Schreiben nicht sieht. Die Zahl zählt Nachbarpaare, eine
 *  Kette aus vier gleichen Anfängen liefert also 3.
 *
 *  Nachbarschaft über Seitengrenzen hinweg wird bewusst nicht betrachtet — der
 *  Index ist pro Seite, und der Effekt liegt im Promillebereich. */
function _computeOpeners(sentenceWords) {
  const counts = Object.create(null);
  let repeats = 0;
  let prev = null;
  for (const words of sentenceWords) {
    const opener = styleWordKey(words[0]);
    counts[opener] = (counts[opener] || 0) + 1;
    if (prev !== null && prev === opener) repeats++;
    prev = opener;
  }
  return { counts, repeats };
}

/** Berechnet deterministische Stil-Statistiken für eine Seite.
 *  Metriken sind absolute Zählungen + LIX/Flesch (Lesbarkeitsindizes).
 *  `language` ('de' | 'en') wählt die Stoppwortliste der Wiederholungs-Metrik und
 *  das Sprachprofil (lib/style-lang.js) für Füllwörter, Adverbien, Passiv und Flesch.
 *  `extraStopwords` (Set<string>, lowercase) wird zusätzlich zu ihr
 *  aus der Wiederholungs-Metrik ausgeschlossen — gedacht für Eigennamen
 *  (Figuren, Orte — lib/proper-names.js), die sonst die Top-Liste dominieren. */
function computeStyleStats(text, opts = {}) {
  const extraStopwords = opts.extraStopwords instanceof Set ? opts.extraStopwords : null;
  const repStopwords = repetitionStopwords(opts.language === 'en' ? 'en' : 'de');
  const lang = styleProfile(opts.language);
  if (!text || !text.trim()) {
    return {
      filler_count: 0, passive_count: 0, adverb_count: 0,
      sentences: 0, sentence_words: 0,
      avg_sentence_len: null, sentence_len_p90: null,
      repetition_data: JSON.stringify({ top: [], score: 0, words: 0 }),
      lix: null, flesch_de: null,
      style_samples: JSON.stringify({ filler: [], passive: [], adverb: [] }),
      sentence_lens: JSON.stringify([]),
      opener_counts: JSON.stringify({ counts: {}, repeats: 0 }),
    };
  }

  const sentRanges = _sentenceRanges(text);
  const fillerSamples = [];
  const passiveSamples = [];
  const adverbSamples = [];

  // Sätze aufteilen und Wörter pro Satz ermitteln (für Histogramm & avg/p90).
  // `sentenceWords` hält die Wortlisten, damit Länge und Satzanfang aus
  // derselben Zerlegung stammen — sonst zählen Band und Heatmap verschiedene
  // Satzmengen und die Summen widersprechen sich. Auch `sentences` (page_stats)
  // kommt von hier.
  const sentenceWords = sentRanges
    .map(([a, b]) => text.slice(a, b).match(_STYLE_WORD_RE) || [])
    .filter(w => w.length > 0);
  const sentenceLens = sentenceWords.map(w => w.length);
  const { counts: openerCounts, repeats: openerRepeats } = _computeOpeners(sentenceWords);
  const sortedLens = [...sentenceLens].sort((a, b) => a - b);
  const totalWords = sentenceLens.reduce((a, b) => a + b, 0);
  const totalSentences = sentenceLens.length;
  const avgSentenceLen = totalSentences > 0 ? Math.round((totalWords / totalSentences) * 10) / 10 : null;
  const p90 = percentileSorted(sortedLens, 0.9);

  // Einzel-Wort-Scan: Füllwörter, Adverbien, Wiederholungs-Fenster (Silben und
  // lange Wörter für LIX/Flesch zählt shared/readability.js).
  let fillerCount = 0;
  let adverbCount = 0;
  const lowerWords = [];
  const rawWords = [];
  const wordStarts = [];

  _STYLE_WORD_RE.lastIndex = 0;
  let m;
  while ((m = _STYLE_WORD_RE.exec(text)) !== null) {
    const raw = m[0];
    const w = styleWordKey(raw);
    lowerWords.push(w);
    rawWords.push(raw);
    wordStarts.push(m.index);
    if (lang.isFiller(w, text, m.index, m.index + raw.length)) {
      fillerCount++;
      if (fillerSamples.length < MAX_SAMPLES_PER_METRIC) {
        const s = _makeSample(text, m.index, raw, sentRanges);
        if (s) fillerSamples.push(s);
      }
    }
    if (lang.isAdverb(w, raw)) {
      adverbCount++;
      if (adverbSamples.length < MAX_SAMPLES_PER_METRIC) {
        const s = _makeSample(text, m.index, raw, sentRanges);
        if (s) adverbSamples.push(s);
      }
    }
  }

  const wordCountScan = lowerWords.length;

  // Passiv-Zählung (DE: werden-Formen, EN: be/get + Partizip).
  const passives = lang.findPassives(text);
  const passiveCount = passives.length;
  for (const pm of passives) {
    if (passiveSamples.length >= MAX_SAMPLES_PER_METRIC) break;
    const s = _makeSample(text, pm.index, pm.token, sentRanges);
    if (s) passiveSamples.push(s);
  }

  // Wiederholungs-Analyse: Top-Wörter ausserhalb Stoppwort-Liste, Mindestlänge REP_MIN_LEN.
  // Score = (Summe der Counts der Top-10 Wörter) / wordCount * 1000 → Dichte pro 1000 Wörter.
  // Gezählt wird je Grundform (shared/repetition-key.js, wie die Stilmarkierungen).
  const repKey = _repetitionKeyFor(opts.language);
  const sentStarts = repKey ? sentenceStartOffsets(text, sentRanges) : null;
  const repCounts = new Map();
  for (let i = 0; i < lowerWords.length; i++) {
    const w = lowerWords[i];
    if (w.length < REP_MIN_LEN) continue;
    if (isRepetitionStopword(repStopwords, w)) continue;
    if (extraStopwords && extraStopwords.has(w)) continue;
    if (isTitleBeforeName(text, w, wordStarts[i] + rawWords[i].length, extraStopwords)) continue;
    const k = repKey ? repKey(w, rawWords[i], sentStarts.has(wordStarts[i])) : w;
    repCounts.set(k, (repCounts.get(k) || 0) + 1);
  }
  const topRepetitions = [...repCounts.entries()]
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([word, count]) => ({ word, count }));
  const repScore = wordCountScan > 0
    ? Math.round((topRepetitions.reduce((s, r) => s + r.count, 0) / wordCountScan) * 1000 * 10) / 10
    : 0;

  // LIX + Flesch der Buchsprache aus derselben Satzzerlegung (Formel und
  // Zählregeln: public/js/shared/readability.js).
  const { lix, flesch } = textReadability(text, opts.language, { sentenceWords });

  return {
    sentences: totalSentences,
    sentence_words: totalWords, // nicht persistiert: Σ Wörter / Σ Sätze im Buch (syncBook)
    filler_count: fillerCount,
    passive_count: passiveCount,
    adverb_count: adverbCount,
    avg_sentence_len: avgSentenceLen,
    sentence_len_p90: p90,
    // `words`: Wörter des Prosatexts, auf dem auch Füllwörter, Adverbien und Passiv
    // gezählt sind — der Nenner jeder Dichte pro 1000 Wörter (lib/stil-heatmap.js,
    // lib/author-profile.js). `page_stats.words` zählt dagegen Verlauf und
    // Tabellen mit und verdünnte die Dichten.
    repetition_data: JSON.stringify({ top: topRepetitions, score: repScore, words: wordCountScan }),
    lix,
    flesch_de: flesch,
    style_samples: JSON.stringify({
      filler: fillerSamples,
      passive: passiveSamples,
      adverb: adverbSamples,
    }),
    sentence_lens: JSON.stringify(sentenceLens.slice(0, MAX_SENTENCE_LENS)),
    opener_counts: JSON.stringify({ counts: openerCounts, repeats: openerRepeats }),
  };
}

/** SHA1 über den reinen Textinhalt — identifiziert inhaltliche Änderungen
 *  unabhängig von `updated_at` (das auch bei Metadaten-Updates flippt). */
function computeContentSig(text) {
  return crypto.createHash('sha1').update(text, 'utf8').digest('hex');
}

/** UPSERT-Felder für page_stats (ohne Figuren-Mentions). `opts`: language + extraStopwords → computeStyleStats,
 *  lineText = `text` mit \n an Blockgrenzen (gleiche Offsets) für die Dialog-Erkennung,
 *  msgRanges = Nachrichten als Dialog, proseText = Text ohne Verlauf für die Satzmetriken. */
function computePageIndex(text, opts = {}) {
  const { pronoun_counts, dialog_chars } = computePronounsAndDialog(opts.lineText ?? text, opts.msgRanges || [], opts.language);
  const prose = opts.proseText ?? text;
  const style = computeStyleStats(prose, opts);
  return {
    pronoun_counts: JSON.stringify(pronoun_counts),
    dialog_chars,
    content_sig: computeContentSig(text),
    metrics_version: METRICS_VERSION,
    ...style,
  };
}

// ── Figuren-Matching ─────────────────────────────────────────────────────────

// Namensmuster einer Figur (Name, Kurzname, Tokens, weitere Rufnamen):
// lib/figure-name-patterns.js — geteilt mit Alters-Analyse, Idiolekt und den Vorschlags-Jobs.
const { escapeRegex: _escapeRegex, buildFigureNamePatterns: _buildNamePatterns, NAME_BEFORE, NAME_AFTER } = require('./figure-name-patterns');

// Erwähnungs-Zählung und -Index der Figuren: lib/figure-mentions.js (hier
// weiter exportiert, damit bestehende Aufrufer nicht wandern müssen).
const figureMentions = require('./figure-mentions');

// ── DB-Writer ─────────────────────────────────────────────────────────────────

const _upsertPageIndex = db.prepare(`
  UPDATE page_stats
     SET sentences = @sentences,
         dialog_chars = @dialog_chars,
         pronoun_counts = @pronoun_counts,
         content_sig = @content_sig,
         metrics_version = @metrics_version,
         filler_count = @filler_count,
         passive_count = @passive_count,
         adverb_count = @adverb_count,
         avg_sentence_len = @avg_sentence_len,
         sentence_len_p90 = @sentence_len_p90,
         repetition_data = @repetition_data,
         lix = @lix,
         flesch_de = @flesch_de,
         style_samples = @style_samples,
         sentence_lens = @sentence_lens,
         opener_counts = @opener_counts,
         metrics_at = @metrics_at,
         metrics_src = @metrics_src
   WHERE page_id = @page_id
`);

/** Schreibt das Index-Resultat in page_stats. Setzt voraus, dass
 *  der page_stats-Row bereits via upsertPageStats existiert.
 *  `stamp`: `at` = Zeitpunkt der Berechnung, `src` = `updated_at` des gemessenen
 *  Texts — daran erkennt lib/page-style-index.js#stalePageIds veraltete Werte. */
function writePageIndex(pageId, index, { at = null, src = null } = {}) {
  _upsertPageIndex.run({ page_id: pageId, ...index, metrics_at: at, metrics_src: src });
}

module.exports = {
  METRICS_VERSION,
  // SSoT „was zaehlt als Erwaehnung dieser Figur" — auch fuer lib/figure-age/scan.js.
  buildFigureNamePatterns: _buildNamePatterns,
  PRONOUN_GROUPS,
  computePageIndex,
  computePronounsAndDialog,
  findDialogRanges,
  computeContentSig,
  computeStyleStats,
  writePageIndex,
  computeFigureMentions: figureMentions.computeFigureMentions,
  writeFigureMentionsForPageAllUsers: figureMentions.writeFigureMentionsForPageAllUsers,
  loadBookFiguresForMentions: figureMentions.loadBookFiguresForMentions,
};
