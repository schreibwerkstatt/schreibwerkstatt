'use strict';
// Orchestrator der Wortschatz-Analyse: nimmt die Seiten eines Buchs in Lese-
// richtung, liefert alle Kennzahlen + Ranglisten. Ohne DB und ohne Netz — die
// Persistenz liegt in db/lexicon.js, das Einreihen in routes/jobs/lexicon-scan.js.
//
// Warum die Seiten und nicht `page_stats`: MATTR, MTLD und Heaps sind Fenster- bzw.
// Präfix-Masse über die TOKEN-SEQUENZ. Sie lassen sich nicht aus Pro-Seiten-Zahlen
// aufsummieren — ein Fenster von 1000 Token liegt regelmässig quer über eine
// Seitengrenze. Darum ein buchweiter Pass in Leserichtung (book_order), nicht ein
// Aggregat über bestehende Seitenwerte.

const { htmlToPlainText, stripTableBlocks, hasMsgThread, msgThreadLines, msgUtterances, stripMsgThreads } = require('../html-text');
const { normalizeLanguage, stopwordsFor } = require('./function-words');
const { tokenizeSegments, frequencies, makeSurfaceCounter } = require('./tokenize');
const measures = require('./measures');
const ngrams = require('./ngrams');
const { keynessFor } = require('./keyness');
const { analyzeChapters } = require('./chapters');
const { analyzeIdiolect } = require('./idiolect');
const { createLemmatizer, lemmatizeSequence } = require('./lemma');

// Erhöhen, wenn sich Tokenisierung, Masse oder Auswahlregeln ändern — der Scan
// rechnet dann trotz unverändertem Text neu. Wird mit ins `content_sig` gehasht
// und im Lesepfad an das Frontend mitgeliefert (das Frontend hält KEINE Kopie
// dieser Zahl — genau daran driftet die Stil-Heatmap gegen page-index.js).
// v3: volle Funktionswortliste, Entity-Decode, NFC/unsichtbare Zeichen/Apostrophe
//     im Tokenizer, Genitiv der Namen, Pro-Buch-Schranke der Referenz.
// v4: Buchsprache (de/en) wählt die Funktionswortliste; Referenz und Vergleichs-
//     Mediane nur aus Büchern derselben Sprache.
// v5: Dialog-Erkennung des Figuren-Idiolekts kennt englische einfache ‘…’.
// v6: Figuren-Idiolekt ordnet Nachrichten eines Verlaufs über die Absenderzeile zu.
// v7: Kapitel-Delta bündelt kurze Nachbarkapitel zu Blöcken ab DELTA_MIN_TOKENS.
// v8: Hapax-Quote im 1000er-Fenster (längenrobust); englisch „I"/„a" sind Token;
//     Bigramme brauchen ein Inhaltswort; Namensliste ohne Szenentitel und
//     Beschreibungen, Genitiv auch bei dreibuchstabigen Namen.
// v9: Bindestrich-Komposita sind ein Token; URLs, Mail-Adressen, Dateinamen und
//     Auszeichnung im Text fallen weg; Zeilenumbrüche im HTML eines Absatzes
//     trennen ihn nicht mehr; Wortlisten zeigen die Schreibweise aus dem Text;
//     deutsche Wortlisten, Keyness-Referenz und lemma_* zählen Grundformen.
// v10: Wendungen trennen an verworfenen Einzelbuchstaben und Zahlen, nicht an
//     einem Abkürzungspunkt vor Kleinschreibung; typische Wörter des Idiolekts
//     zählen nach Grundform.
// v11: Idiolekt-Sprecher nach der gemeinsamen Namensregel (ganzes Wort, gross
//     geschrieben), mit weiteren Rufnamen und Aliassen der Figur.
// v12: Rede über 500 Zeichen zählt zum Idiolekt.
const LEXICON_VERSION = 12;

// Blockgrenzen aus dem Seiten-HTML. Nötig, weil eine Überschrift ohne Satzzeichen
// endet: ohne diesen Schritt klebt sie am folgenden Absatz und erzeugt eine
// Phantom-Wendung über die Grenze hinweg.
const BLOCK_END_RE = /<\/(?:p|h[1-6]|li|blockquote|pre|div|figcaption|td|th|tr|dd|dt)>|<br\s*\/?>|<hr\s*\/?>/gi;

// Mindestlänge eines Terms in der Lieblingswort-Liste. Gleiche Schwelle wie die
// Wiederholungs-Metrik in lib/page-index.js: kürzere Wörter sind im Deutschen wie
// im Englischen fast ausschliesslich Funktionswörter, und die stehen ohnehin in der
// Stoppwortliste.
const MIN_TERM_LEN = 4;
// Ein Wort, das zweimal im ganzen Buch steht, ist kein Lieblingswort.
const MIN_TERM_COUNT = 3;
const TERM_LIMIT = 200;
// Zusätzliche Plätze, die NICHT über die Häufigkeit vergeben werden, sondern über
// die Auffälligkeit gegen die übrigen Bücher desselben Autors. Ohne sie verfehlt
// die Liste genau die Wörter, die dieses Buch von den anderen unterscheiden: ein
// Wort, das hier zwölfmal steht und sonst nie, kommt über die Häufigkeit nie in
// die Top 200 — es ist ja nicht häufig, sondern eigen.
const KEY_TERM_LIMIT = 100;
// Einmalwörter (Hapax legomena). Der Deckel ist nötig, weil rund die Hälfte aller
// Types eines Buchs genau einmal vorkommt — das sind Zehntausende Zeilen und kein
// Befund. Welche 300 gezeigt werden, entscheidet `_selectHapax`.
const HAPAX_LIMIT = 300;
const NGRAM_LIMIT_PER_N = 60;

// Tabellen fallen VOR der Blockzerlegung raus (stripTableBlocks). Die
// Diversitaetsmasse dieses Moduls sind ueber laufenden Text definiert: eine
// Spalte mit 40 Jahreszahlen ist kein Vokabular, treibt aber die Hapax-Quote und
// liefert „2023" als Lieblingswort. Dieselbe Entscheidung wie beim Kopf am
// Beitrag (stripHeadBlocks) und beim Diagramm — die Begruendung steht in
// lib/html-text.js.
// Getrennt wird an einem eigenen Trennzeichen, nicht an `\n`: ein Zeilenumbruch im
// HTML-Quelltext MITTEN in einem Absatz (Importe, von Hand umbrochenes Markup) ist
// im gerenderten Text ein Leerzeichen. Als Blockgrenze zerschnitt er den Satz —
// die Wendungen über die Stelle gingen verloren, und der Figuren-Idiolekt sah
// Rede und Inquit („sagte Anna") als zwei Absätze. Auf Prod 262 Absätze.
const _BLOCK_SEP = '\u2029';
function blockTextsFromHtml(html) {
  const out = [];
  for (const part of stripTableBlocks(String(html == null ? '' : html)).replace(BLOCK_END_RE, _BLOCK_SEP).split(_BLOCK_SEP)) {
    const t = htmlToPlainText(part);
    if (t) out.push(t);
  }
  return out;
}

// Ein Token zählt als Inhaltswort (für die lexikalische Dichte), wenn es kein
// Funktionswort ist. Absichtlich OHNE Längenschwelle und ohne Namensfilter: für
// die Dichte ist ein Eigenname ein Inhaltswort.
// `stopwords`: Funktionswörter der Buchsprache (function-words.js#stopwordsFor).
function _isContentWord(t, stopwords) {
  return !stopwords.has(t);
}

// Kandidat für die Lieblingswort-Liste: Inhaltswort, lang genug, kein Eigenname.
// Eigennamen fliegen raus, weil die Figur, die auf jeder Seite vorkommt, sonst jede
// Rangliste anführt — sie ist kein Stilbefund. Gleiche Begründung wie
// `extraStopwords` in routes/sync.js.
// Grundformen tragen die Schreibweise des Lexikons („Weg" ist kein Funktionswort,
// „weg" schon) — die Namensliste ist klein, darum dort klein verglichen.
function _isTermCandidate(t, stopwords, nameStopwords) {
  if (t.length < MIN_TERM_LEN) return false;
  if (stopwords.has(t)) return false;
  if (nameStopwords && nameStopwords.has(t.toLowerCase())) return false;
  return true;
}

// Auswahl unter den Einmalwörtern. Alle haben dieselbe Häufigkeit (1), die
// Rangfolge muss also von etwas anderem kommen — und sie muss deterministisch
// sein, sonst zeigt derselbe Text nach jedem Scan eine andere Liste.
//
// Erstes Kriterium: das Wort kommt in den übrigen Büchern desselben Autors nicht
// vor. „Einmal hier UND sonst nie" ist die eigentliche Frage; ein Wort, das der
// Autor anderswo regelmässig benutzt, ist hier nur zufällig selten. Die Referenz
// ist gedeckelt, kennt also nur die häufigeren Wörter der anderen Bücher — genau
// die will man aussortieren, für das Kriterium reicht das.
// Zweites Kriterium: Länge. Im Deutschen sind das die Zusammensetzungen und
// Eigenprägungen, also die Wörter, wegen denen man diese Liste öffnet.
function _selectHapax(candidates, reference, limit = HAPAX_LIMIT) {
  const refFreq = reference ? reference.freq : null;
  const rows = candidates.map(term => ({
    term,
    novel: refFreq && refFreq.has(term) ? 0 : 1,
  }));
  rows.sort((a, b) => b.novel - a.novel
    || b.term.length - a.term.length
    || a.term.localeCompare(b.term));
  // `novel` geht mit hinaus (und in die DB): es ist das erste Auswahlkriterium,
  // und die Karte muss die Reihenfolge zeigen können, nach der ausgewählt wurde.
  // Ohne Referenz gibt es kein „sonst nie" — dann bleibt das Feld leer.
  return rows.slice(0, limit).map(r => ({ term: r.term, novel: refFreq ? r.novel : null }));
}

// Obere Schranke der Referenzhäufigkeit eines Terms (siehe keyness.js#keynessFor).
// `reference.upper` liefert db/lexicon.js#loadReferenceCorpus — pro Buch summiert.
// `reference.floor` ist die einfache Form für Aufrufer ohne Pro-Buch-Wissen: ein
// fehlender Term kommt höchstens `floor`-mal vor.
function _refUpper(reference) {
  if (typeof reference.upper === 'function') return reference.upper;
  if (reference.floor) return (t) => Math.max(reference.freq.get(t) || 0, reference.floor);
  return null;
}

async function _noYield() {}

// pages: [{ page_id, chapter_id, html }] in Leserichtung.
// language: Buchsprache ('de' | 'en', Default 'de') — wählt die Funktionswörter.
// nameStopwords: Set<string> (gefaltet/lowercased) — Figuren- und Ortsnamen (lib/proper-names.js).
// reference: { freq: Map<term,count>, total: number, upper?: fn, floor?: number }
//            | null — Referenzkorpus für die Keyness (Phase 1: die übrigen Bücher
//            desselben Autors). `upper(term)` bzw. `floor` beschreiben die Kappung
//            der gespeicherten Frequenztabellen (siehe _refUpper). Wird nur für
//            die Auswahl gebraucht, nicht für die Anzeige.
// idiolect: optional { figures: [{id,name,kurzname}], deps: { findDialogRanges,
//           buildFigureNamePatterns } } — ohne bleibt der Figuren-Idiolekt leer.
// lemmatizer: optional (lemma.js#createLemmatizer) — ohne Angabe für Deutsch das
//           gebündelte Formenlexikon, für andere Sprachen keiner; `null` schaltet
//           die Grundformen ab.
// onYield: optionaler async Hook, um zwischen den Phasen an den Event-Loop
//          zurückzugeben (der Nacht-Cron läuft im selben Prozess wie die App).
async function analyzeBook(pages, opts = {}) {
  const nameStopwords = opts.nameStopwords || null;
  const language = normalizeLanguage(opts.language);
  const stopwords = stopwordsFor(language);
  const isContentWord = (t) => _isContentWord(t, stopwords);
  const isTermCandidate = (t) => _isTermCandidate(t, stopwords, nameStopwords);
  const reference = opts.reference || null;
  const onYield = opts.onYield || _noYield;

  // --- Phase 1: Segmentierung + Token-Sequenz ----------------------------------
  const segments = [];   // Token-Gruppen (Satz/Block) in Leserichtung
  const segPage = [];    // parallel: page_id des Segments
  const segChapter = []; // parallel: chapter_id (oder null)
  const tokens = [];
  const cases = []; // Schreibweisen-Code je Token (makeSurfaceCounter#add)
  // Token-Sequenz je Kapitel (Leserichtung) für das Kapitel-Band. Seiten ohne
  // Kapitel haben kein Kapitel-Band — sie zählen nur buchweit.
  const chapterTokens = new Map();
  // Absatztexte für den Figuren-Idiolekt (Sprecherzuordnung pro Absatz) und
  // die Nachrichten der Verläufe (Sprecher aus der Absenderzeile).
  const blocks = [];
  const utterances = [];
  // Schreibweise im Text je Token — nur für die Anzeige der Listen.
  const surfaces = makeSurfaceCounter();
  const onSurface = (t, raw, internal) => { cases.push(surfaces.add(t, raw, internal)); };
  let pageCount = 0;

  for (const p of pages || []) {
    const chId = p.chapter_id == null ? null : p.chapter_id;
    let chToks = null;
    if (chId != null) {
      chToks = chapterTokens.get(chId);
      if (!chToks) { chToks = []; chapterTokens.set(chId, chToks); }
    }
    const pageBlocks = blockTextsFromHtml(p.html);
    if (hasMsgThread(p.html)) {
      blocks.push(...blockTextsFromHtml(stripMsgThreads(p.html)));
      utterances.push(...msgUtterances(msgThreadLines(p.html)));
    } else {
      blocks.push(...pageBlocks);
    }
    for (const blockText of pageBlocks) {
      for (const seg of tokenizeSegments(blockText, language, onSurface)) {
        segments.push(seg);
        segPage.push(p.page_id);
        segChapter.push(chId);
        for (const t of seg) { tokens.push(t); if (chToks) chToks.push(t); }
      }
    }
    pageCount++;
    if (pageCount % 25 === 0) await onYield();
  }

  const freq = frequencies(tokens);
  const tokenCount = tokens.length;

  // --- Phase 1b: Grundformen ------------------------------------------------------
  // Die Wortlisten zählen Grundformen („ging" zählt bei „gehen"), die Kennzahlen
  // bleiben auf den Wortformen und bekommen die Grundform-Werte dazu (lemma_*).
  // Funktionswörter und Namen bleiben Formen (lemma.js#lemmatizeSequence).
  await onYield();
  const lemmatizer = opts.lemmatizer !== undefined
    ? opts.lemmatizer
    : (language === 'de' ? createLemmatizer() : null);
  const lem = lemmatizer
    ? await lemmatizeSequence(lemmatizer, tokens, cases, {
      hintFor: (t) => surfaces.hint(t),
      keep: (t) => stopwords.has(t) || !!(nameStopwords && nameStopwords.has(t)),
      surfaceOf: (t) => surfaces.display(t),
      onYield,
    })
    : null;
  const termSeq = lem ? lem.seq : tokens;
  const termFreq = lem ? frequencies(termSeq) : freq;

  // --- Phase 2: Kennzahlen ------------------------------------------------------
  await onYield();
  const hx = measures.hapaxStats(freq);
  // Hapax-Quote im selben Fenster wie MATTR — `mattr_window` beschreibt beide.
  const hapaxRes = measures.hapaxRatio(tokens);
  const mattrRes = measures.mattr(tokens);
  const heapsRes = measures.heaps(tokens);
  const stats = {
    version: LEXICON_VERSION,
    language,
    pages: pageCount,
    segments: segments.length,
    tokens: tokenCount,
    types: hx.types,
    hapax: hx.hapax,
    dislegomena: hx.dislegomena,
    hapax_ratio: hapaxRes.value,
    mattr: mattrRes.value,
    mattr_window: mattrRes.window,
    mattr_windows: mattrRes.windows,
    mtld: measures.mtld(tokens),
    yule_k: measures.yuleK(freq, tokenCount),
    heaps_beta: heapsRes.beta,
    heaps_k: heapsRes.k,
    lex_density: measures.lexicalDensity(tokens, isContentWord),
    lemma_types: lem ? termFreq.size : null,
    lemma_mattr: lem ? measures.mattr(termSeq).value : null,
    lemma_mtld: lem ? measures.mtld(termSeq) : null,
  };

  // --- Phase 3: Wortlisten (Häufigkeit, Auffälligkeit, Einmalwörter) ------------
  // Drei Sorten Zeile, eine Tabelle — `kind` trennt sie:
  //   'freq'  Lieblingswörter, ausgewählt über die Häufigkeit
  //   'key'   auffällige Wörter, ausgewählt über die Keyness gegen die anderen Bücher
  //   'hapax' Einmalwörter (genau ein Vorkommen im ganzen Buch)
  await onYield();
  const candidates = [];
  const hapaxCandidates = [];
  for (const [term, count] of termFreq) {
    if (!isTermCandidate(term)) continue;
    if (count === 1) { hapaxCandidates.push(term); continue; }
    if (count < MIN_TERM_COUNT) continue;
    candidates.push({ term, count });
  }
  candidates.sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));

  const picked = candidates.slice(0, TERM_LIMIT).map(r => ({ ...r, kind: 'freq' }));
  const taken = new Set(picked.map(r => r.term));

  // Zweite Auswahlachse: Auffälligkeit. Gemessen wird hier mit der VORSICHTIGEN
  // Keyness (`refUpper`) — die Referenztabelle ist gedeckelt, und ohne diese
  // Schranke stünden bevorzugt Wörter in der Liste, deren hoher Wert allein daher
  // rührt, dass die Referenz sie nicht kennt. Angezeigt wird weiter unten
  // trotzdem der schlichte Wert; das Vorsichtsmass entscheidet nur, wer reinkommt.
  if (reference) {
    const gate = keynessFor(
      candidates.map(r => r.term), termFreq, reference.freq, tokenCount, reference.total,
      { refUpper: _refUpper(reference) },
    );
    const keyPicks = candidates
      .filter(r => !taken.has(r.term) && (gate.get(r.term) || 0) > 0)
      .sort((a, b) => gate.get(b.term) - gate.get(a.term)
        || b.count - a.count
        || a.term.localeCompare(b.term))
      .slice(0, KEY_TERM_LIMIT);
    for (const r of keyPicks) { picked.push({ ...r, kind: 'key' }); taken.add(r.term); }
  }

  // Wie viele Einmalwörter es INSGESAMT gibt (nach denselben Filtern wie die
  // Liste), damit die Karte den Deckel offenlegen kann. `stats.hapax` ist eine
  // andere Zahl: dort zählen Stoppwörter, Eigennamen und kurze Wörter mit.
  stats.hapax_listed = hapaxCandidates.length;
  const terms = picked.concat(
    _selectHapax(hapaxCandidates, reference).map((h, i) => ({
      term: h.term, count: 1, kind: 'hapax', novel: h.novel, sort_rank: i + 1,
    })),
  );

  // Wortlisten mit Grundformen zeigen die Schreibweise des Lexikons („Haus",
  // „gehen"); was das Lexikon nicht kennt, die aus dem Text.
  const display = (t) => surfaces.display(t);
  const termDisplay = lem ? (k) => lem.display.get(k) || display(k) : display;

  // Streuung + erste Fundstelle in einem Durchlauf über die Segmente.
  const wantedTerms = new Map(terms.map(t => [t.term, t]));
  const termChapters = new Map();
  for (const t of terms) termChapters.set(t.term, new Set());
  // `termSeq` läuft parallel zu den Segmenten (dieselbe Token-Folge).
  let ti = 0;
  for (let si = 0; si < segments.length; si++) {
    for (const form of segments[si]) {
      const key = termSeq[ti++];
      const row = wantedTerms.get(key);
      if (!row) continue;
      if (row.first_page_id == null) {
        row.first_page_id = segPage[si];
        // Das Sprungziel sucht den Text — dort steht „ging", nicht „gehen".
        row.first_form = surfaces.display(form);
      }
      termChapters.get(key).add(segChapter[si]);
    }
  }
  for (const t of terms) {
    t.chapter_spread = termChapters.get(t.term).size;
    if (t.first_page_id === undefined) t.first_page_id = null;
    if (t.first_form === undefined) t.first_form = null;
    t.forms = lem ? _topForms(lem.forms.get(t.term), _formShown(termDisplay(t.term), surfaces)) : null;
  }

  // Angezeigte Keyness: schlichte Variante ohne `refUpper`. Einmalwörter bekommen
  // dabei von selbst `null` — bei einem einzigen Vorkommen schlägt Log-Likelihood
  // schon bei Zufallsschwankungen an, darum die Mindesthäufigkeit in keyness.js.
  const keyMap = reference
    ? keynessFor(terms.map(t => t.term), termFreq, reference.freq, tokenCount, reference.total)
    : null;
  for (const t of terms) t.keyness = keyMap ? (keyMap.get(t.term) ?? null) : null;

  // --- Phase 4: Wendungen -------------------------------------------------------
  await onYield();
  const counted = ngrams.countNgrams(segments, { maxN: ngrams.DEFAULT_MAX_N });
  await onYield();
  const selected = ngrams.selectTop(counted, { limitPerN: NGRAM_LIMIT_PER_N, isContentWord });
  const hits = ngrams.locate(segments, selected.map(r => r.phrase), { maxN: ngrams.DEFAULT_MAX_N });
  const phrases = selected.map(r => {
    const segIdx = hits.get(r.phrase) || [];
    const chapters = new Set();
    for (const si of segIdx) chapters.add(segChapter[si]);
    return {
      phrase: r.phrase,
      n: r.n,
      count: r.count,
      log_dice: r.log_dice,
      chapter_spread: chapters.size,
      first_page_id: segIdx.length ? segPage[segIdx[0]] : null,
    };
  });
  phrases.sort((a, b) => b.count - a.count || a.n - b.n || a.phrase.localeCompare(b.phrase));

  // --- Phase 5: Kapitel-Band ----------------------------------------------------
  await onYield();
  const chapters = analyzeChapters(chapterTokens, freq, { isContentWord });

  // --- Phase 6: Figuren-Idiolekt ------------------------------------------------
  await onYield();
  let idiolect = { rows: [], coverage: null, dialogTokens: 0 };
  if (opts.idiolect && opts.idiolect.figures && opts.idiolect.figures.length) {
    idiolect = analyzeIdiolect(blocks, opts.idiolect.figures, opts.idiolect.deps, {
      isTermCandidate, utterances, language, termOf: lem ? _formToTerm(lem.forms) : null,
    });
  }
  stats.idiolect_coverage = idiolect.coverage;

  // --- Anzeigeform -------------------------------------------------------------
  // Erst ganz am Ende: alle Auswahl, Keyness und die Referenz (`freq`) rechnen mit
  // der Vergleichsform. Nach aussen geht die Schreibweise aus dem Text („Haus",
  // „E-Mail"); der Sprung zur Fundstelle sucht ohne Gross/Klein.
  _applyDisplayForms({ terms, phrases, chapters, idiolect: idiolect.rows }, display, termDisplay);

  // `freq` = Wortformen (Kapitel-Delta, Kennzahlen), `termFreq` = Einheit der
  // Wortlisten (Grundformen, sonst dieselbe Tabelle) — die Referenz der Keyness
  // für die anderen Bücher muss in derselben Einheit zählen wie ihre Listen.
  return { stats, terms, phrases, freq, termFreq, chapters, idiolect: idiolect.rows };
}

// Wortform → Grundform-Schlüssel, wie die Wortlisten zählen. Eine Form steht im
// Buch fast immer unter genau einer Grundform; wo die Kontexte verschieden
// entschieden haben („Sucht"/„sucht" teilen die Vergleichsform), gilt die
// häufigste Zuordnung. Was nicht in `forms` steht (Funktionswörter, Namen),
// bleibt die Form selbst — wie in lemma.js#lemmatizeSequence.
function _formToTerm(forms) {
  const best = new Map(); // form → [key, n]
  for (const [key, fm] of forms) {
    for (const [f, n] of fm) {
      const cur = best.get(f);
      if (!cur || n > cur[1] || (n === cur[1] && key < cur[0])) best.set(f, [key, n]);
    }
  }
  return (f) => { const b = best.get(f); return b ? b[0] : f; };
}

// Schreibweise der Formen unter einer Grundform. Die Schreibweise im Text gilt
// buchweit — „liebe" steht dort meist als „Liebe" —, unter dem Verb „lieben" ist
// die Form aber das kleingeschriebene „liebe". Darum folgt die Form der Wortart
// der Grundform: unter einem Nomen gross, sonst klein; Grossbuchstaben im
// Wortinneren („SAFe") bleiben.
function _formShown(lemmaShown, surfaces) {
  const noun = !!lemmaShown && /^\p{Lu}/u.test(lemmaShown);
  return (f) => {
    const s = surfaces.display(f);
    if (/.\p{Lu}/u.test(s)) return s;
    return noun ? s.charAt(0).toUpperCase() + s.slice(1) : f;
  };
}

// Die häufigsten Wortformen einer Grundform: [[Anzeigeform, Anzahl], …].
const FORMS_LIMIT = 6;
function _topForms(forms, display) {
  if (!forms) return null;
  return [...forms]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, FORMS_LIMIT)
    .map(([f, n]) => [display(f), n]);
}

function _applyDisplayForms({ terms, phrases, chapters, idiolect }, display, termDisplay = display) {
  for (const t of terms) t.term = termDisplay(t.term);
  for (const p of phrases) p.phrase = p.phrase.split(' ').map(display).join(' ');
  for (const c of chapters || []) {
    for (const d of c.delta_top || []) d.term = display(d.term);
  }
  // Kapitel eines Delta-Blocks teilen sich ihre Liste; ein zweiter Durchlauf
  // schadet dort nicht, `display` ist idempotent (eine Anzeigeform ist entweder
  // die Vergleichsform selbst oder hat keine Varianten).
  // Figuren derselben Gruppe teilen sich ihr `terms`-Array — einmal umschreiben:
  // die typischen Wörter zählen in der Einheit der Wortlisten (Grundformen),
  // `termDisplay` ist darum dieselbe Anzeige wie dort.
  const seen = new Set();
  for (const r of idiolect || []) {
    if (!r.terms || seen.has(r.terms)) continue;
    seen.add(r.terms);
    for (const t of r.terms) t.term = termDisplay(t.term);
  }
}

module.exports = {
  LEXICON_VERSION, MIN_TERM_LEN, MIN_TERM_COUNT, TERM_LIMIT, KEY_TERM_LIMIT,
  HAPAX_LIMIT, NGRAM_LIMIT_PER_N,
  BLOCK_END_RE, blockTextsFromHtml, analyzeBook,
  _isContentWord, _isTermCandidate, _selectHapax,
};
