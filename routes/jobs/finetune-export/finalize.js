'use strict';

const crypto = require('crypto');
const { estimateTokens, defaultCharsPerToken, renderMistralChat, renderChatML, percentile, recommendSeqLen } = require('./lib/tokens');
const { hashSplit } = require('./lib/names');
const { clipAtSentence } = require('./lib/text');
const { taskOf, familyOf, looksLikeCard } = require('./lib/tasks');
const { splitByUnits, valOverlap, normText } = require('./lib/split');
const { buildQualityStats } = require('./lib/export-stats');
const { makeCritiqueRegex } = require('./lib/critique');
const { capAnswerLengths } = require('./lib/answer-length');
const { applyParagraphBudget, paragraphTargetMax, buildParagraphIndex } = require('./lib/paragraph-budget');
const { mixByTokens, isProtected } = require('./lib/token-mix');
const { swissSpelling, hasEditorNote, lintAnswer, isTrivial, promptKey, ESZETT, personaThirdPerson, selfRepeat } = require('./lib/answer-lint');
const { applyBlockReuse, maxBlockReuse } = require('./lib/block-reuse');
const { tierIndex, tierMismatchOf, precedingAfterTarget } = require('./lib/consistency-check');

const { throwIfAborted } = require('../../../lib/abort');

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// Grösster Pro-Typ-Cap c, bei dem kein Typ nach dem Kappen mehr als `share`
// des verbleibenden Gesamts stellt: c ≤ share × Σ min(nₜ, c). Ein Cap gegen das
// Gesamt VOR dem Kappen hält den Anteil nicht — 900 Stil + 100 Chat bei 0.4
// ergäbe Cap 400 und damit 400/500 = 80 % Stil. Fixpunkt-Iteration von oben:
// die Abbildung ist monoton, also landet sie auf dem grössten Fixpunkt. 0 =
// unerfüllbar (weniger als 1/share Typen vorhanden) → kein Balancing.
function balanceCap(typeCounts, share) {
  const total = typeCounts.reduce((a, n) => a + n, 0);
  let cap = Math.floor(total * share);
  for (;;) {
    if (cap <= 0) return 0;
    const kept = typeCounts.reduce((a, n) => a + Math.min(n, cap), 0);
    const next = Math.floor(kept * share);
    if (next >= cap) return cap;
    cap = next;
  }
}

// Sortierschlüssel je Eintrag einmal berechnet: `hashSplit` (SHA-1) im
// Vergleicher liefe zweimal pro Vergleich, bei 30 000 Samples Sekunden.
const hashKeys = (entries, tag, seed) => new Map(entries.map(e => [e, hashSplit(tag + '|' + e.s.id, seed)]));

const answersOf = (s) => s.messages.filter(m => m.role === 'assistant').map(m => normText(m.content));
const answersRaw = (s) => s.messages.filter(m => m.role === 'assistant').map(m => m.content);

// Familien mit eigener Val-Datei — zusammen jede Familie (lib/tasks.js), damit
// `val` genau die Summe der Familien-Dateien ist.
const VAL_FAMILIES = ['facts', 'writing', 'persona', 'refusal', 'editor'];
const OPENING_TASKS = new Set(['chapterOpening', 'sceneBrief']);

// Token-Stats berechnen, optional nach `maxSeqTokens` filtern, exakte Dubletten
// entfernen, Faktenkarten als Schreibziel und Lektorats-Sprache als Inhalt
// verwerfen, Antwortlängen pro Typ deckeln, jede Antwort auf `maxPerAnswer`
// Vorkommen deckeln, pro Absatz höchstens `maxTargetsPerParagraph` Ziele,
// die Familien nach Antwort-Tokens mischen (lib/token-mix.js), optional pro
// Aufgabentyp balancieren, train/val nach Einheiten aufteilen (lib/split.js),
// Überlappung prüfen, deterministisch shuffeln und JSONL serialisieren.
//
// Gibt `{ stats, trainJsonl, valJsonl, allJsonl, valFamilyJsonl, valUnits,
// trainPrompts }` zurück; `stats` geht in completeJob, die JSONL in den
// DB (db/finetune-exports.js). `allJsonl` ist train + val gemeinsam gemischt —
// für den zweiten Trainingslauf, der die Holdout-Kapitel mitlernt
// (docs/finetuning.md §3); leer ohne val. `valFamilyJsonl` sind die Val-
// Teilmengen je Familie (facts / writing / persona / refusal / editor). `valUnits` und
// `trainPrompts` braucht das Eval-Set (Holdout-Markierung, keine Frage
// wörtlich aus dem Train).
//
// Die Phasen stehen in einem Generator (`yield` zwischen ihnen): der Job
// ruft `finalizeFinetuneSamplesAsync`, das nach jeder Phase den Event-Loop
// freigibt und den Abbruch prüft; `finalizeFinetuneSamples` läuft am Stück.
function finalizeFinetuneSamples(ctx) {
  const it = finalizePhases(ctx);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

async function finalizeFinetuneSamplesAsync(ctx, { signal } = {}) {
  const it = finalizePhases(ctx);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    await new Promise(setImmediate);
    throwIfAborted(signal);
  }
}

function* finalizePhases(ctx) {
  const { samples, opts, langIsEn } = ctx;
  const { valSplit, valSeed, maxSeqTokens, emitText, truncateLong } = opts;
  const maxTypeShare = Math.max(0, Math.min(0.95, Number(opts.maxTypeShare) || 0));
  // 0 = aus. Ohne Angabe gelten die Standardwerte der Karte.
  const maxPerAnswer = Math.max(0, Math.min(50, Math.floor(opts.maxPerAnswer ?? 2)));

  // ── Token-Budget pro Sample (für Stats + Filter) ──────────────────────
  // Pro Sample: Summe aller Nachrichten + fester Template-Overhead. Mistral-
  // Tekken (Ministral 3 / Mistral-Small-3.2) encoded die Marker als atomare Single-
  // Tokens: <s>=1, [SYSTEM_PROMPT]=1, [/SYSTEM_PROMPT]=1, [INST]=1,
  // [/INST]=1, </s>=1 → real ~6 Tokens. 20 ist 3× konservativ und deckt
  // Newlines/Whitespace-Variationen mit ab.
  const TEMPLATE_OVERHEAD = 20;
  // Zeichen pro Token des Profil-Tokenizers (Tekken, Qwen …), lib/tokens.js.
  const rate = Number(opts.charsPerToken) || null;
  const retoken = (sample) => sample.messages.reduce((a, m) => a + estimateTokens(m.content, langIsEn, rate), 0) + TEMPLATE_OVERHEAD;
  const withTokens = samples.map(s => {
    const sum = s.messages.reduce((a, m) => a + estimateTokens(m.content, langIsEn, rate), 0);
    s.task = taskOf(s);
    return { s, tokens: sum + TEMPLATE_OVERHEAD, family: familyOf(s.task) };
  });

  // ── Seq-Filter / Cap (optional) ──────────────────────────────────────
  // Samples, die bei `maxSeqTokens` zu stiller Truncation führen würden,
  // werden behandelt: entweder gedroppt (default) oder per `truncateLong`
  // an einer Satzgrenze gekappt (Assistant-Content wird gekürzt). Samples mit
  // `noTruncate` (Voll-Kapitel-/Wörtlich-Slices) werden nie gekappt, nur gedroppt.
  let kept;
  let droppedCount = 0;
  let cappedCount = 0;
  if (maxSeqTokens > 0) {
    if (truncateLong) {
      kept = [];
      const perToken = rate || defaultCharsPerToken(langIsEn);
      for (const e of withTokens) {
        if (e.tokens <= maxSeqTokens) { kept.push(e); continue; }
        const assistantMsg = e.s.messages[e.s.messages.length - 1];
        if (e.s.noTruncate || !assistantMsg || assistantMsg.role !== 'assistant') {
          droppedCount++;
          continue;
        }
        const otherTokens = e.s.messages.slice(0, -1)
          .reduce((a, m) => a + estimateTokens(m.content, langIsEn, rate), 0);
        const assistantBudget = maxSeqTokens - otherTokens - TEMPLATE_OVERHEAD;
        if (assistantBudget < 30) { droppedCount++; continue; }
        const charBudget = Math.floor(assistantBudget * perToken);
        const orig = assistantMsg.content;
        if (charBudget >= orig.length) { kept.push(e); continue; }
        // Höchstens `charBudget` Zeichen, an der letzten Satz-/Absatzgrenze davor.
        const head = clipAtSentence(orig, charBudget);
        if (head.length < 60) { droppedCount++; continue; }
        const tokens = retoken({ messages: [...e.s.messages.slice(0, -1), { ...assistantMsg, content: head }] });
        // Nachgezählt: was nach dem Kappen nicht passt, fällt weg.
        if (tokens > maxSeqTokens) { droppedCount++; continue; }
        assistantMsg.content = head;
        e.tokens = tokens;
        cappedCount++;
        kept.push(e);
      }
    } else {
      kept = withTokens.filter(e => e.tokens <= maxSeqTokens);
      droppedCount = withTokens.length - kept.length;
    }
  } else {
    kept = withTokens;
  }

  yield;
  // ── Exakt-Dedup (identische messages) ─────────────────────────────────
  // Kurze Seiten/Kapitel erzeugen über mehrere Sampler bit-identische Samples
  // (z.B. ein 1-Seiten-Kapitel: page-Sample == chapter-Sample). Verschiedene
  // Framings (scene vs. verbatim) bleiben erhalten — nur exakte Dubletten
  // fallen raus. Erstes Vorkommen gewinnt.
  let dedupedCount = 0;
  {
    const seenMsg = new Set();
    const out = [];
    for (const e of kept) {
      const key = sha1(JSON.stringify(e.s.messages));
      if (seenMsg.has(key)) { dedupedCount++; continue; }
      seenMsg.add(key);
      out.push(e);
    }
    kept = out;
  }

  yield;
  // ── Schreibung, Notizen, Lint, Trivial-Antworten (lib/answer-lint.js) ──
  // Schweizer Schreibung gilt, wenn der Buchtext selbst kein «ß» kennt.
  const swiss = !langIsEn && !(ctx.pageContents || []).some(p => ESZETT.test(p.text || ''));
  let noteDropped = 0, lintDropped = 0, trivialDropped = 0;
  const lintReasons = {};
  kept = kept.filter(e => {
    // Fragen auch: KI-Fragevarianten schreiben «groß», «weiß» — ein Buch ohne
    // «ß» soll dem Modell keines zeigen, auch nicht im Prompt. Buchtext-Ziele
    // bleiben, wie sie sind.
    if (swiss) {
      for (const m of e.s.messages) {
        if (m.role === 'user' || (m.role === 'assistant' && e.family !== 'writing')) m.content = swissSpelling(m.content);
      }
    }
    if (e.s.messages.some(m => m.role !== 'system' && hasEditorNote(m.content))) { noteDropped++; return false; }
    if (e.family === 'writing') return true;
    const reason = answersRaw(e.s).map(a => lintAnswer(a, swiss)).find(Boolean) || personaLint(e.s);
    if (reason) {
      lintDropped++;
      lintReasons[reason] = (lintReasons[reason] || 0) + 1;
      return false;
    }
    const [, user, answer] = e.s.messages;
    if (e.s.messages.length === 3 && isTrivial(user.content, answer.content)) { trivialDropped++; return false; }
    return true;
  });

  yield;
  // ── Stufen der Figuren einheitlich (lib/consistency-check.js) ─────────
  let tierMismatch = 0;
  const tierMismatches = [];
  {
    const index = tierIndex(ctx.figRows || [], langIsEn, (f) => ctx.figNameInfo?.get(f.fig_id)?.name || f.name);
    if (index.length) {
      kept = kept.filter(e => {
        if (e.family === 'writing') return true;
        const hit = tierMismatchOf(e.s, index);
        if (!hit) return true;
        tierMismatch++;
        if (tierMismatches.length < 20) tierMismatches.push({ ...hit, id: e.s.id });
        return false;
      });
    }
  }

  yield;
  // ── Prompt-Dedup ──────────────────────────────────────────────────────
  // Dieselbe Frage (alle Nutzer-Turns) nur einmal: zwei Antworten auf
  // dieselbe Frage lehren Beliebigkeit, und eine Frage in Train und Val wäre
  // ein Leck. Geschütztes Kernwissen gewinnt, sonst der Hash.
  let promptDeduped = 0;
  {
    const rank = (e) => (isProtected(e.s) ? 0 : e.s.core ? 1 : 2);
    const h = hashKeys(kept, 'pd', valSeed);
    const order = [...kept].sort((a, b) => rank(a) - rank(b) || h.get(a) - h.get(b));
    const seen = new Set();
    const keep = new Set();
    for (const e of order) {
      const k = promptKey(e.s);
      if (seen.has(k)) { promptDeduped++; continue; }
      seen.add(k);
      keep.add(e);
    }
    kept = kept.filter(e => keep.has(e));
  }

  yield;
  // ── Keine Faktenkarte als Schreibziel ─────────────────────────────────
  // Schutznetz hinter den Samplern: eine Erzähl-/Schreibaufgabe, deren Antwort
  // wie eine Karte aussieht («Zeitpunkt: … Art: …»), fliegt raus.
  let cardDropped = 0;
  kept = kept.filter(e => {
    if (e.family !== 'writing') return true;
    if (!looksLikeCard(e.s.messages[e.s.messages.length - 1].content)) return true;
    cardDropped++;
    return false;
  });

  yield;
  // ── Keine Lektorats-Sprache als Inhalt ───────────────────────────────
  // Schutznetz hinter den Samplern, die Bewertungsfelder gar nicht erst als
  // Inhalt nehmen (lib/critique.js). Geprüft wird jede Antwort, die kein
  // Buchtext ist: Schreibaufgaben zielen auf echten Text, der «wirkt wie»
  // legitim enthalten darf; Lektorats-Feedback (`editorFeedback`, opt-in)
  // ist ausdrücklich Kritik.
  let critiqueDropped = 0;
  {
    const re = makeCritiqueRegex(opts.critiquePatterns);
    kept = kept.filter(e => {
      if (e.family === 'writing' || e.family === 'editor') return true;
      if (!answersRaw(e.s).some(a => re.test(a))) return true;
      critiqueDropped++;
      return false;
    });
  }

  yield;
  // ── Antwortlänge pro Typ (`maxAnswerChars`) ───────────────────────────
  const lengthCap = capAnswerLengths(kept, opts.maxAnswerChars, retoken);
  kept = lengthCap.kept;

  yield;
  // ── Antwort-Budget (`maxPerAnswer`) ──────────────────────────────────
  // Jede Antwort höchstens N-mal, damit Umformulierungen derselben Frage und
  // Kreuzprodukte (Figur × Ort × Ereignis) nicht dieselbe Antwort vervielfachen.
  // Bevorzugt: Schreibaufgaben, Fragen zu einer Entität, dann verschiedene
  // Aufgabentypen (erster Durchgang je Antwort nur einmal pro Typ).
  // Kernfakten der Hauptfiguren (`coreFact`) sind ausgenommen: dort trägt
  // jede Antwort denselben Fakt mit anderer Frage, und core-set.js deckelt
  // ihre Wiederholung selbst. Die übrige Faktenfamilie hat ein eigenes, höheres
  // Budget (`maxPerFactAnswer`): Wiederholung mit anderer Frage ist dort der
  // Zweck — ein 8B-LoRA ohne Nachschlagen lernt einen Fakt nur so.
  let answerCapped = 0;
  const maxPerFactAnswer = Math.max(maxPerAnswer, Math.min(50, Math.floor(Number(opts.maxPerFactAnswer) || 0)));
  const limitOf = (e) => (e.family === 'facts' ? maxPerFactAnswer : maxPerAnswer);
  if (maxPerAnswer > 0) {
    const exempt = kept.filter(e => e.s.coreFact);
    // Anfänge und Szenen aus Figurensicht vor den übrigen Schreibaufgaben: sie
    // teilen ihr Ziel oft mit «Szene schreiben» und «Erzähle aus Sicht von …».
    const rank = (e) => (e.family === 'writing' ? (OPENING_TASKS.has(e.s.task) ? -1 : 0) : 2) + (e.s.unit ? 0 : 1);
    const h = hashKeys(kept, 'ans', valSeed);
    const order = [...kept].filter(e => !e.s.coreFact).sort((a, b) => rank(a) - rank(b) || h.get(a) - h.get(b));
    const used = new Map();
    const tasksPerAnswer = new Map();
    const keep = new Set();
    const answers = new Map(order.map(e => [e, answersOf(e.s)]));
    const fits = (e, distinctTask) => answers.get(e).every(a => (used.get(a) || 0) < limitOf(e)
      && (!distinctTask || !tasksPerAnswer.get(a)?.has(e.s.task)));
    const take = (e) => {
      keep.add(e);
      for (const a of answers.get(e)) {
        used.set(a, (used.get(a) || 0) + 1);
        if (!tasksPerAnswer.has(a)) tasksPerAnswer.set(a, new Set());
        tasksPerAnswer.get(a).add(e.s.task);
      }
    };
    for (const e of order) if (fits(e, true)) take(e);
    for (const e of order) if (!keep.has(e) && fits(e, false)) take(e);
    for (const e of exempt) keep.add(e);
    answerCapped = kept.length - keep.size;
    kept = kept.filter(e => keep.has(e));
  }

  yield;
  // ── Wörtliche Blöcke (`blockReuse`, lib/block-reuse.js) ───────────────
  const blocks = applyBlockReuse(kept, { isProtected, seed: valSeed });
  kept = blocks.kept;
  for (const e of kept) if (e.s.messages.some(m => m.role === 'assistant')) e.tokens = retoken(e.s);

  yield;
  // ── Absatz-Budget (`maxTargetsPerParagraph`) ─────────────────────────
  // Ein Absatz-Index für Budget und Statistik (`paragraphTargetMax`).
  const paraIndex = buildParagraphIndex(ctx.pageContents);
  const paraBudget = applyParagraphBudget(kept, {
    pageContents: ctx.pageContents, maxTargets: Number(opts.maxTargetsPerParagraph) || 0, seed: valSeed, index: paraIndex,
  });
  kept = paraBudget.kept;

  yield;
  // ── Mischung nach Antwort-Tokens (lib/token-mix.js) ───────────────────
  const mix = mixByTokens(kept, {
    langIsEn, seed: valSeed, charsPerToken: rate,
    familyTokenShares: opts.familyTokenShares,
    refusalShare: opts.refusalShare,
    refusalMix: opts.refusalMix,
    refusalMin: opts.refusalMin,
    verbatimMaxTokenShare: opts.verbatimMaxTokenShare,
    tierByFig: ctx.tierByFig,
    unitTier: eventUnitTiers(ctx),
  });
  kept = mix.kept;

  yield;
  // ── Typ-Balance-Cap (optional, `maxTypeShare`) ────────────────────────
  // Deckelt jeden Aufgabentyp auf diesen Anteil am Gesamt. Der Cap gilt
  // gegen das Gesamt NACH dem Kappen (siehe `balanceCap`); die Auswahl ist
  // deterministisch (Hash über die Sample-id), also bei gleichem Seed
  // reproduzierbar.
  let balancedCount = 0;
  if (maxTypeShare > 0 && maxTypeShare < 1 && kept.length) {
    const byType = new Map();
    for (const e of kept) {
      if (!byType.has(e.s.task)) byType.set(e.s.task, []);
      byType.get(e.s.task).push(e);
    }
    const cap = balanceCap([...byType.values()].map(a => a.length), maxTypeShare);
    if (cap > 0) {
      const keepSet = new Set();
      for (const [, arr] of byType) {
        if (arr.length <= cap) { for (const e of arr) keepSet.add(e); continue; }
        const h = hashKeys(arr, 'bal', valSeed);
        const ranked = [...arr].sort((a, b) => h.get(a) - h.get(b));
        for (let i = 0; i < cap; i++) keepSet.add(ranked[i]);
        balancedCount += arr.length - cap;
      }
      kept = kept.filter(e => keepSet.has(e));
    } else {
      ctx.logger?.warn(`Typ-Balance ${maxTypeShare} unerfüllbar bei ${byType.size} Typen — übersprungen.`);
    }
  }

  yield;
  // ── Train/Val-Split nach Einheiten ────────────────────────────────────
  // Abschnitte für Buchtext, Entitäten für Fakten (lib/split.js). Ein Sample,
  // das Abschnitte aus beiden Splits berührt, fällt weg.
  const parts = splitByUnits(kept, { pageContents: ctx.pageContents, opts });
  const valUnits = parts.valUnits;
  const splitMixed = parts.mixed.length;
  let trainArr = parts.train.map(e => e.s);
  let valArr = parts.val.map(e => e.s);

  yield;
  // Echte Wiederholungen im Buch (Refrain, wiederholte Formel) und Fakten mit
  // gleicher Kurzantwort teilen trotz getrennter Einheiten Text mit Train:
  // solche Val-Samples werden entfernt (gezählt), nie Train-Samples. Die
  // Überlappung wird einmal gemessen; Train bleibt danach unverändert und
  // jede Val-Datei ist eine Teilmenge des bereinigten Val — die Zahlen je
  // Datei folgen aus dieser einen Messung.
  const flagged = new Map(); // Val-Sample → Arten der Überlappung
  {
    const ov = valOverlap(trainArr, valArr);
    for (const kind of ['prompt', 'answer', 'shingle']) {
      for (const i of ov[kind]) {
        const s = valArr[i];
        if (!flagged.has(s)) flagged.set(s, new Set());
        flagged.get(s).add(kind);
      }
    }
  }
  const valPurged = flagged.size;
  if (valPurged) valArr = valArr.filter(s => !flagged.has(s));
  const overlapOf = (arr) => {
    const n = { prompt: 0, answer: 0, shingle: 0 };
    for (const s of arr) for (const k of flagged.get(s) || []) n[k]++;
    return n;
  };
  // Abbruch-Check: nach der Bereinigung darf kein markiertes Val-Sample
  // bleiben. Schlägt er an, ist der Split fehlerhaft — ein geschönter
  // Eval-Loss ist schlimmer als kein Export.
  {
    const n = overlapOf(valArr);
    if (n.prompt || n.answer || n.shingle) {
      // i18n-Key + Params wie `i18nError` (routes/jobs/shared), ohne die
      // Job-Infrastruktur in dieses reine Modul zu ziehen.
      throw Object.assign(new Error('finetune.error.splitLeak'), { i18nParams: n });
    }
  }

  yield;
  // ── Token-Histogramm (p50/p95/max) ────────────────────────────────────
  const exportedSet = new Set([...trainArr, ...valArr]);
  const tokenCounts = kept.filter(e => exportedSet.has(e.s)).map(e => e.tokens).sort((a, b) => a - b);
  const tokensP50 = percentile(tokenCounts, 0.50);
  const tokensP95 = percentile(tokenCounts, 0.95);
  const tokensMax = tokenCounts.length ? tokenCounts[tokenCounts.length - 1] : 0;
  const recommendedSeqLen = recommendSeqLen(tokensP95);
  // Beispiele über der empfohlenen Länge schneidet der Trainer ab
  // (`max_seq_length` der Studio-Config = `recommendedSeqLen`).
  const overRecommendedSeq = tokenCounts.filter(n => n > recommendedSeqLen).length;

  // Deterministisches Shuffle pro Split, damit Tools ohne eigenes Shuffle
  // (oder Streaming-Loader) keine Sampler-Block-Reihenfolge sehen. Seed-stabil.
  const shuffle = (arr) => arr
    .map(s => [hashSplit('shuf|' + s.id, valSeed), s])
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => s);
  const trainOut = shuffle(trainArr);
  const valOut = shuffle(valArr);
  const allOut = valOut.length ? shuffle([...trainArr, ...valArr]) : [];

  // Per-Typ-Zählung aus dem FINALEN Set (nach Filter/Dedup/Deckel/Split) — das
  // spiegelt, was tatsächlich exportiert wird, nicht die Build-Rohzahlen.
  const exported = { style: 0, scene: 0, verbatim: 0, dialog: 0, authorChat: 0, aiAugment: 0, reader: 0, core: 0 };
  for (const s of [...trainOut, ...valOut]) if (s.type in exported) exported[s.type]++;

  // JSONL-Line: immer `messages`-Feld. Mit `emitText=true` zusätzlich ein
  // vorgerendertes `text`-Feld (Mistral-Tekken-Template, Ministral-3-
  // konform), damit Unsloth-Userinnen `SFTTrainer(dataset_text_field="text")`
  // ohne `formatting_func` nutzen können. `messages` bleibt erhalten — manche
  // Tools (TRL ChatML-Loader) wollen das.
  const serialize = (sample) => {
    const obj = { messages: sample.messages };
    if (emitText) obj.text = opts.chatTemplate === 'chatml' ? renderChatML(sample.messages) : renderMistralChat(sample.messages);
    return JSON.stringify(obj);
  };
  const toJsonl = (arr) => arr.length
    ? arr.map(serialize).join('\n') + '\n'
    : '';

  const trainJsonl = toJsonl(trainOut);
  const valJsonl   = toJsonl(valOut);
  const allJsonl   = toJsonl(allOut);
  // Val je Familie: `val-facts` misst Faktenwissen (empfohlene Eval-Datei in
  // Studio), `val-writing` Prosa, `val-persona` das Leser-Gespräch,
  // `val-refusal` das Ablehnen, `val-editor` Lektorats-Feedback (nur mit
  // `editorFeedback`). Zusammen ergeben sie genau `val` — sonst Abbruch.
  const valByFamily = Object.fromEntries(VAL_FAMILIES.map(f => [f, valOut.filter(s => familyOf(s.task) === f)]));
  const famSum = VAL_FAMILIES.reduce((a, f) => a + valByFamily[f].length, 0);
  if (famSum !== valOut.length) {
    throw Object.assign(new Error('finetune.error.valFamilies'), { i18nParams: { val: valOut.length, families: famSum } });
  }
  const valFamilyJsonl = Object.fromEntries(VAL_FAMILIES.map(f => [f, toJsonl(valByFamily[f])]));
  const overlapByVal = { val: overlapOf(valOut) };
  for (const f of VAL_FAMILIES) overlapByVal['val-' + f] = overlapOf(valByFamily[f]);
  yield;
  const stats = {
    total: trainOut.length + valOut.length,
    dropped: droppedCount,
    capped: cappedCount,
    deduped: dedupedCount,
    balanced: balancedCount,
    cardDropped,
    critiqueDropped,
    noteDropped,
    lintDropped,
    lintReasons,
    trivialDropped,
    promptDeduped,
    lengthClipped: lengthCap.clipped,
    lengthDropped: lengthCap.dropped,
    answerCapped,
    paragraphCapped: paraBudget.dropped,
    paragraphTargetMax: paragraphTargetMax(trainOut, ctx.pageContents, paraIndex),
    mixDropped: mix.dropped,
    splitMixed,
    valPurged,
    maxPerAnswer: maxPerAnswer || null,
    maxPerFactAnswer: maxPerFactAnswer || null,
    quality: buildQualityStats(trainOut, valOut, { langIsEn, overlapByVal, overlap: overlapByVal.val, charsPerToken: rate }),
    blockReuseTrimmed: blocks.trimmed,
    blockReuseDropped: blocks.dropped,
    maxBlockReuse: maxBlockReuse([...trainOut, ...valOut], (s) => familyOf(s.task) === 'writing'),
    tierMismatch,
    tierMismatches,
    precedingAfterTarget: precedingAfterTarget([...trainOut, ...valOut], ctx.events).length,
    ...writingChecks([...trainOut, ...valOut], swiss),
    valFacts: valByFamily.facts.length,
    valWriting: valByFamily.writing.length,
    valPersona: valByFamily.persona.length,
    valRefusal: valByFamily.refusal.length,
    valEditor: valByFamily.editor.length,
    valFactsBytes: Buffer.byteLength(valFamilyJsonl.facts, 'utf8'),
    valWritingBytes: Buffer.byteLength(valFamilyJsonl.writing, 'utf8'),
    valPersonaBytes: Buffer.byteLength(valFamilyJsonl.persona, 'utf8'),
    valRefusalBytes: Buffer.byteLength(valFamilyJsonl.refusal, 'utf8'),
    valEditorBytes: Buffer.byteLength(valFamilyJsonl.editor, 'utf8'),
    train: trainOut.length,
    val: valOut.length,
    styleCount: exported.style,
    sceneCount: exported.scene,
    verbatimCount: exported.verbatim,
    dialogCount: exported.dialog,
    authorChatCount: exported.authorChat,
    aiAugmentCount: exported.aiAugment,
    readerCount: exported.reader,
    coreCount: exported.core,
    trainBytes: Buffer.byteLength(trainJsonl, 'utf8'),
    valBytes:   Buffer.byteLength(valJsonl,   'utf8'),
    allBytes:   Buffer.byteLength(allJsonl,   'utf8'),
    tokensP50, tokensP95, tokensMax,
    recommendedSeqLen,
    overRecommendedSeq,
    maxSeqTokens: maxSeqTokens || null,
    maxTypeShare: maxTypeShare || null,
    emitText,
  };

  const trainPrompts = new Set(trainOut.flatMap(s => s.messages.filter(m => m.role === 'user').map(m => m.content.trim())));
  return { stats, trainJsonl, valJsonl, allJsonl, valFamilyJsonl, valUnits, trainPrompts, trainOut, valOut };
}

// Ich-Antworten einer Figur (`persona`): kein Satz in der 3. Person, keine
// Anrede des Lesers als Bekannten. Nach der Rückkehr zum Buch («… wieder mit
// dem Buch sprechen») spricht das Buch, nicht mehr die Figur.
function personaLint(s) {
  if (!s.persona) return null;
  for (let i = 1; i < s.messages.length; i++) {
    const m = s.messages[i];
    if (m.role === 'user' && /wieder mit dem Buch|talk to the book again/i.test(m.content)) return null;
    if (m.role === 'assistant') {
      const r = personaThirdPerson(m.content, s.persona);
      if (r) return r;
    }
  }
  return null;
}

// Prosa-Kennzahlen: Buchtext-Antworten mit Wiederholungsmuster (Stilmittel des
// Autors, nur gezählt), «ß» in Prosa-Antworten und in Prompts — ein Buch in
// Schweizer Schreibung ohne «ß» im Ziel, aber mit «ß» im Vorlauf, gäbe dem
// Modell ein gemischtes Signal.
function writingChecks(samples, swiss) {
  let selfRepeatBook = 0, ssAnswers = 0, ssPrompts = 0;
  for (const s of samples) {
    const writing = familyOf(s.task) === 'writing';
    for (const m of s.messages) {
      if (m.role === 'user' && ESZETT.test(m.content)) ssPrompts++;
      if (m.role !== 'assistant' || !writing) continue;
      if (selfRepeat(m.content)) selfRepeatBook++;
      if (ESZETT.test(m.content)) ssAnswers++;
    }
  }
  return { selfRepeatBook, ssCount: { writingAnswers: ssAnswers, prompts: ssPrompts, swiss } };
}

// Bedeutung je Ereignis-Einheit (`evt:<i>`): die wichtigste beteiligte Figur.
// Ereignisfragen ohne Hauptfigur kürzt die Mischung zuerst (lib/token-mix.js).
function eventUnitTiers(ctx) {
  const rank = { main: 0, side: 1, minor: 2 };
  const out = new Map();
  for (const e of ctx.events || []) {
    let best = 'minor';
    for (const f of e.figs || []) {
      const t = f.fig_id && ctx.tierByFig?.get(f.fig_id);
      if (t && rank[t] < rank[best]) best = t;
    }
    out.set('evt:' + e.i, best);
  }
  return out;
}

module.exports = { finalizeFinetuneSamples, finalizeFinetuneSamplesAsync, balanceCap };
