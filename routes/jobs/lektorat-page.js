'use strict';
// Prüfung EINER Seite — gemeinsamer Kern von Seiten-Lektorat (runCheckJob) und
// Buch-Lektorat (runBatchCheckJob): Kontext laden → Cache-Signatur → Cache oder
// KI-Analyse → Nachbearbeitung → History-Eintrag. Beide Jobs teilen damit
// Signatur, Prompt und Cache: eine Seite, die das Buch-Lektorat gerade geprüft
// hat, ist für das Seiten-Lektorat ein Cache-Treffer und umgekehrt.

const crypto = require('crypto');
const {
  db, getBookLocale, getBookSettings, getChapterFigures, getChapterFigureRelations, getChapterLocations,
  getPageMotifs, listWorldFacts,
  loadLektoratCache, saveLektoratCache,
} = require('../../db/schema');
const { listFigureVoices } = require('../../db/figures');
const { selectPageWorldFacts } = require('../../lib/lektorat-weltfakten');
const { getPrompts, getBookPrompts, htmlToTextForPrompt, contentHttpError, loadOrderedBookContents, sigHash: _sigHash } = require('./shared');
const contentStore = require('../../lib/content-store');
const { resolveProvider, effectiveProviderClass } = require('../../lib/ai');
const { narrativeLabels } = require('./narrative-labels');
const { effectiveTextsorte } = require('../../db/textsorte');
const { lektoratAnalyze, applyLektoratAiOverrides } = require('./lektorat-split');
const { lastParagraph, firstParagraph, neighbourPages, isChapterChange, verlaufVorher } = require('./lektorat-context');
const { loadHandlungsverlauf } = require('../../lib/handlungsverlauf');
const { finalizeFehler, validateLektoratFehler, effectiveStylisticCap, _runSig, STYLISTIC_TYPEN } = require('./lektorat-filter');
const { dropSettledStyle } = require('../../lib/lektorat-style-guard');
const { markEchoes } = require('../../lib/lektorat-echo');
const { dropDashFindings } = require('../../lib/lektorat-dashes');
const { dropSpaceFindings } = require('../../lib/lektorat-spaces');
const { styleIndexContext } = require('../../lib/page-style-index');
const userDictionary = require('../../db/user-dictionary');
const { MAX_PROMPT_WORDS, dictionaryWordsOnPage, dropDictionaryFindings } = require('./lektorat-dictionary');
const { lektoratProgress, markPreviouslyRejected } = require('../../lib/lektorat-progress');
const { parseFindings } = require('../../lib/lektorat-findings');
const { anchorAmbiguous } = require('../../lib/lektorat-anchor');
const { hasMsgThread, pageWordCount } = require('../../lib/html-text');
const { textMatch } = require('../../lib/esm-bridge');
const { checkDialogformat, mergeRegelBefunde, ohneRegelBefunde } = require('../../lib/dialogformat-rules');

// Traegt die Seite Quellennachweise? Steuert den Beleg-Schutzblock im Prompt
// (siehe prompts/blocks.js#_buildBelegBlock). Indizierter Lookup auf dem
// abgeleiteten Fund-Index — in Buechern ohne Quellen kostenlos.
const _stmtHasCites = db.prepare('SELECT 1 AS x FROM source_citations WHERE page_id = ? LIMIT 1');
function _pageHasCitations(pageId) {
  try { return !!_stmtHasCites.get(parseInt(pageId, 10)); }
  catch { return false; }
}

// Letzter History-Eintrag dieser Seite (für History-Insert-Dedup).
const _lastPageCheckStmt = db.prepare(`
  SELECT id, errors_json, szenen_json, stilanalyse, fazit, applied_errors_json FROM page_checks
   WHERE page_id = ? AND user_email IS ?
   ORDER BY checked_at DESC, id DESC
   LIMIT 1
`);
// Vorlauf eines History-Eintrags (für den Fortschritts-Vergleich): der jüngste
// Check derselben Seite und desselben Users VOR dem gegebenen. Bei History-Dedup
// ist der gegebene der wiederverwendete Eintrag — verglichen wird dann mit dem
// Lauf davor, nicht mit sich selbst. «Vor» = Ordnung (checked_at, id), dieselbe
// wie _lastPageCheckStmt und compareChecks: bei gleichem Zeitstempel zählt die id.
const _prevPageCheckStmt = db.prepare(`
  SELECT checked_at, errors_json, applied_errors_json FROM page_checks
   WHERE page_id = ? AND user_email IS ? AND id != ?
     AND (checked_at < (SELECT checked_at FROM page_checks WHERE id = ?)
          OR (checked_at = (SELECT checked_at FROM page_checks WHERE id = ?) AND id < ?))
   ORDER BY checked_at DESC, id DESC
   LIMIT 1
`);
// Frühere Läufe eines History-Eintrags mit Übernahmen (für «früher abgelehnt»):
// alle entschiedenen Checks derselben Seite und desselben Users vor dem gegebenen.
const _decidedPrevChecksStmt = db.prepare(`
  SELECT errors_json, applied_errors_json FROM page_checks
   WHERE page_id = ? AND user_email IS ? AND id != ?
     AND (checked_at < (SELECT checked_at FROM page_checks WHERE id = ?)
          OR (checked_at = (SELECT checked_at FROM page_checks WHERE id = ?) AND id < ?))
     AND applied_errors_json IS NOT NULL AND applied_errors_json != '[]'
   ORDER BY checked_at DESC, id DESC
   LIMIT 50
`);
// Entschiedene Läufe dieser Seite für den Stil-Schutz (lib/lektorat-style-guard.js):
// vor dem History-Eintrag des laufenden Checks gelesen, darum ohne Vorlauf-Grenze.
const _decidedChecksStmt = db.prepare(`
  SELECT errors_json, applied_errors_json FROM page_checks
   WHERE page_id = ? AND user_email IS ?
     AND applied_errors_json IS NOT NULL AND applied_errors_json != '[]'
   ORDER BY checked_at DESC, id DESC
   LIMIT 50
`);
const _insertPageCheckStmt = db.prepare(`INSERT INTO page_checks
  (page_id, book_id, chapter_id, checked_at, error_count, errors_json, szenen_json, stilanalyse, fazit, model, user_email, words)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
// History-Dedup: der wiederverwendete Eintrag bekommt die Wortzahl des jetzt
// geprüften Stands — gleiches Ergebnis heisst nicht gleicher Umfang.
const _setPageCheckWordsStmt = db.prepare('UPDATE page_checks SET words = ? WHERE id = ?');

// Lokale Provider (ollama/llama) bekommen einen deutlich abgespeckten Lektorat-Prompt:
// kein Nachbarseiten-Kontext (Seiten-Roundtrips gespart), keine Figuren-Beziehungen,
// kein POV-/Tempus-Block. Alle Einsparungen auch in public/js/prompts.js (_isLocal).
// Klassen-SSoT: lib/ai/config.js#effectiveProviderClass (openai-compat flippt via
// Cloud-Schalter auf 'cloud'). Am EFFEKTIVEN Provider dieses Users (KI-Profil vor
// globalem ai.provider) — an der Instanz-Einstellung gelesen bekaeme im
// Mischbetrieb der falsche User den abgemagerten Prompt.
const _isLocalProvider = (userEmail) => effectiveProviderClass(
  userEmail === undefined ? {} : { userEmail }
) === 'local';

// Lauf-Konstanten eines Jobs: alles, was für jede geprüfte Seite gleich ist.
async function prepareLektoratRun(bookId, userEmail, logger) {
  const prompts = await getPrompts(userEmail);
  const book = await getBookPrompts(bookId, userEmail);
  const effectiveProvider = resolveProvider({ userEmail });
  const { model, cacheSuffix } = applyLektoratAiOverrides(effectiveProvider, logger);
  const locale = bookId ? getBookLocale(bookId, userEmail) : 'de-CH';
  const local = _isLocalProvider(userEmail);
  // Handlungsverlauf (Inhaltsangaben je Abschnitt, docs/inhaltsangaben.md) einmal
  // je Lauf: Grundlage von «Bisher im Buch» in den bewertenden Pässen. Lokal ohne
  // Bewertungsfelder, also ungeladen. Fehlschlag = kein Verlauf, kein Abbruch.
  let verlauf = null;
  if (!local && bookId) {
    verlauf = await loadHandlungsverlauf(bookId).catch((e) => {
      logger?.warn?.(`Handlungsverlauf für das Lektorat nicht ladbar: ${e.message}`);
      return null;
    });
  }
  return {
    bookId, userEmail, prompts, effectiveProvider, model, locale, logger,
    langCode: (locale || 'de-CH').split('-')[0],
    cacheVersion: `${model}:${prompts.PROMPTS_VERSION || ''}${cacheSuffix}`,
    system: book.SYSTEM_LEKTORAT_BLOCKS,
    systemSig: _sigHash(book.SYSTEM_LEKTORAT_BLOCKS),
    stopwords: book.STOPWORDS,
    erklaerungRule: book.ERKLAERUNG_RULE,
    korrekturRegeln: book.KORREKTUR_REGELN,
    bookSettings: bookId ? getBookSettings(bookId, userEmail) : null,
    // Benutzer-Wörterbuch des prüfenden Users (Buch- + globale Einträge, passende
    // Locale) — dieselbe Menge, die den LanguageTool-Spellcheck filtert.
    dict: userDictionary.getCheckDict(userEmail, bookId, locale),
    local,
    verlauf,
    // Sprache und Eigennamen für den Echo-Hinweis (lib/lektorat-echo.js).
    echoCtx: bookId ? styleIndexContext(bookId) : null,
    // Welt-Fakten-Index (lazy, einmal je Lauf): Grundlage der Typen «weltfakt»/«soziolekt».
    _worldFacts: null,
    _figureVoices: null,   // Sprechweise der Figuren (lazy, wie _worldFacts)
  };
}

// Welt-Fakten dieses Abschnitts (lib/lektorat-weltfakten.js). Lokal leer — die Typen
// stehen nicht im lokalen Set.
function _pageWorldFacts(run, pd, text, pageId, pages) {
  if (run.local || !run.bookId) return { welt: [], soziolekte: [] };
  if (!run._worldFacts) run._worldFacts = listWorldFacts(run.bookId, run.userEmail, { withChapterIds: true, withManual: true });
  if (!run._figureVoices) run._figureVoices = listFigureVoices(run.bookId, run.userEmail);
  const out = selectPageWorldFacts({
    facts: run._worldFacts, figuren: run._figureVoices, chapterId: pd.chapter_id, text, pageName: pd.name, pageId, pages,
  });
  if (out.welt.length) {
    run.logger?.info(`Buchfakten: ${out.welt.length} geprüft, ${out.welt.filter(f => f.veraltet).length} mit älterem Stand (Seite #${pageId}).`);
  }
  if (out.soziolekte.length) {
    run.logger?.info(`Sprechweise: ${out.soziolekte.length} Figuren als Prüfgrundlage (Seite #${pageId}).`);
  }
  return out;
}

// Absatz-Lader für Nachbarseiten mit Cache pro page_id ({ first, last }), damit
// das Buch-Lektorat dieselbe Seite nicht mehrfach lädt. Fehlschlag → null (kein
// Kontext, nicht kritisch). `htmlToTextForPrompt` ist Pflicht, nicht Geschmack:
// die Absatz-Helfer splitten auf `\n{2,}` – aus der einzeiligen Variante können
// sie keinen Absatz schneiden und liefern stattdessen 600 Zeichen Rohtext.
// Leere Abschnitte (angelegt, noch ungeschrieben) liefern keinen Auszug; so viele
// werden in jeder Richtung höchstens übersprungen.
const NEIGHBOUR_SCAN = 5;

// Nächster Nachbar mit Text in Richtung `offset`: { page, paras } oder null.
async function _nearestWithText(pages, pageId, offset, neighbourParas) {
  for (const p of neighbourPages(pages, pageId, offset, NEIGHBOUR_SCAN)) {
    const paras = await neighbourParas(p);
    if (paras && (offset < 0 ? paras.last : paras.first)) return { page: p, paras };
  }
  return null;
}

// Seitenliste fürs Lektorat: Buchreihenfolge (inkl. ausgeschlossener Kapitel —
// geprüft wird jede Seite) und je Seite der Name ihres Kapitels für die
// Kennzeichnung eines Kapitelwechsels im Nachbarkontext.
async function loadLektoratPageList(bookId) {
  const { chMap, pages } = await loadOrderedBookContents(bookId, { includeExcluded: true });
  return pages.map(p => ({
    ...p,
    chapter_name: p.chapter_id ? (String(chMap[p.chapter_id] || '').split(' › ').pop() || null) : null,
  }));
}

// `langCode`: Sprache der Verlauf-Marken wie im geprueften Abschnitt (run.langCode).
function makeNeighbourLoader({ langCode = 'de' } = {}) {
  const cache = new Map();
  const load = async (page) => {
    if (!page) return null;
    if (cache.has(page.id)) return cache.get(page.id);
    try {
      const t = htmlToTextForPrompt((await contentStore.loadPage(page.id)).html, { langCode });
      const paras = { first: firstParagraph(t), last: lastParagraph(t) };
      cache.set(page.id, paras);
      return paras;
    } catch { return null; }
  };
  load.remember = (pageId, text) => cache.set(pageId, { first: firstParagraph(text), last: lastParagraph(text) });
  return load;
}

// Befunde, deren `original` im geprüften Text mehrfach vorkommt, tragen
// `mehrdeutig: true`: «Übernehmen» ersetzt das erste Vorkommen, das nicht das
// gemeinte sein muss. Das Frontend wählt sie darum nicht vor und zeigt ein Tag.
// Gezählt wird in der Normalform der Fundstellen-Suche (`countInText`), damit
// Server und Ersetzungs-Kern dieselben Stellen für „gleich" halten. Läuft auch
// auf dem Cache-Pfad; ein veraltetes Flag wird entfernt.
function markAmbiguous(fehler, text, countInText) {
  if (!Array.isArray(fehler)) return fehler;
  return fehler.map(f => {
    const { mehrdeutig, ...rest } = f;
    return f.original && countInText(text, f.original) > 1 ? { ...rest, mehrdeutig: true } : rest;
  });
}

// Befunde, deren `original` im geprüften Text gar nicht vorkommt (die KI hat
// falsch zitiert), fallen hier weg. Das Frontend fände sie ohnehin nicht
// (`sortByPosition` verwirft sie still) — gezählt in `page_checks.error_count`,
// Log und Heatmap ergäben sie sonst mehr Befunde, als in der Liste stehen.
// Befunde ohne `original` bleiben unangetastet. Liefert { fehler, dropped }.
function dropUnlocatable(fehler, text, countInText) {
  if (!Array.isArray(fehler)) return { fehler, dropped: 0 };
  const kept = fehler.filter(f => !f.original || countInText(text, f.original) > 0);
  return { fehler: kept, dropped: fehler.length - kept.length };
}

// Nachbearbeitung der Befunde einer Seite, frischer wie Cache-Pfad: Typ-Validierung,
// Stil-Schutz (dropSettledStyle), Nachbar-Backstop, Dedup und Stil-Obergrenze (finalizeFehler), Wörterbuch-Backstop,
// Regelbefunde zur direkten Rede, nicht auffindbare verwerfen, mehrdeutige verankern
// oder markieren, Doppelungen durch Stil-Vorschläge kennzeichnen (markEchoes).
// Liefert { fehler, dropped, anchored, settled, striche, leerzeichen } (striche = reine Gedankenstrich-Befunde, lib/lektorat-dashes.js; leerzeichen = reine Leerzeichen-Befunde, lib/lektorat-spaces.js; settled = vom Stil-Schutz zurückgehalten; dropped = verworfen, weil `original` nicht im Text
// steht; anchored = mehrdeutige über die Stück-Position verankert).
function postProcessFehler(fehler, {
  text, locale, validTypen, neighbour, local = false, provider = 'claude',
  woerterbuch = [], regelBefunde = [], countInText,
  prevRuns = [], stilprofil = '', normText = null, echoCtx = null, language = null, region = null,
}) {
  // Nicht auffindbare zuerst verwerfen: die Stil-Obergrenze in finalizeFehler
  // soll ihre Plätze an Befunde vergeben, die der User auch sehen kann.
  const vorab = dropUnlocatable(
    validateLektoratFehler(ohneRegelBefunde(fehler), locale, validTypen), text, countInText);
  // Reine Gedankenstrich-Befunde: die setzt das Übernehmen selbst (lib/lektorat-dashes.js).
  const striche = dropDashFindings(vorab.fehler, { text, language, region });
  // Reine Leerzeichen-Befunde ebenso (lib/lektorat-spaces.js).
  const leerzeichen = dropSpaceFindings(striche.fehler);
  // Ebenfalls vor der Obergrenze: erledigte Stil-Stellen sollen keinen Platz belegen.
  const offen = normText
    ? dropSettledStyle(leerzeichen.fehler, { prevRuns, stilprofil, text, countInText, norm: normText, isStyle: (t) => STYLISTIC_TYPEN.has(t) })
    : { fehler: leerzeichen.fehler, dropped: [] };
  const located = dropUnlocatable(
    mergeRegelBefunde(
      dropDictionaryFindings(finalizeFehler(offen.fehler, locale, validTypen, neighbour, { local, provider }), woerterbuch),
      regelBefunde, text),
    text, countInText);
  // Erst verankern, wo die Stelle bekannt ist (lib/lektorat-anchor.js), dann den Rest markieren.
  const vorher = located.fehler.map(f => f?.original);
  const verankert = anchorAmbiguous(located.fehler, text, countInText);
  const anchored = verankert.filter((f, i) => f?.original !== vorher[i]).length;
  const markiert = markAmbiguous(verankert, text, countInText);
  const mitEcho = normText
    ? markEchoes(markiert, text, {
      isStyle: (t) => STYLISTIC_TYPEN.has(t), norm: normText, countInText,
      language: echoCtx?.language, names: echoCtx?.extraStopwords,
    })
    : markiert;
  return { fehler: mitEcho, dropped: vorab.dropped + located.dropped, anchored, settled: offen.dropped, striche: striche.dropped, leerzeichen: leerzeichen.dropped };
}

// Erlaubte Fehlertypen. SSoT ist das Buchtyp-Profil in
// public/js/prompts/lektorat-typen.js – dieselbe Funktion, die das Typ-Enum des
// Prompts baut. Damit kann der Server nie mehr Typen akzeptieren, als der Prompt
// überhaupt angefragt hat.
function _validTypen(run, textsorte) {
  return new Set(run.prompts.lektoratTypen(run.bookSettings?.buchtyp || null, { local: run.local, textsorte }));
}

// Prüft eine Seite. `pages` = Seitenliste des Buchs in Buchreihenfolge mit
// `chapter_name` (für Nachbarseiten, siehe loadLektoratPageList), null ohne
// Buchkontext. `neighbourParas` aus makeNeighbourLoader(). `chapterNameOf`
// liefert den Kapitelnamen zu einer chapter_id. `fromPct`/`toPct` nur beim
// Seiten-Lektorat (feiner Fortschritt über die Teil-Calls); der Batch steuert den
// Balken über den Seitenzähler. `callLimit` (nur Batch): Semaphore über alle
// KI-Calls des Laufs, siehe lektoratAnalyze.
// Rückgabe: { empty: true } oder { pd, html, fehler, szenen, stilanalyse, fazit,
//   checkId, historyDedup, cached }.
async function checkOnePage(run, {
  jobId, tok, pageId, pages = null, neighbourParas = null, chapterNameOf = () => null,
  fromPct = null, toPct = null, onCacheHit = null, callLimit = null,
}) {
  const { bookId, userEmail, local, bookSettings, locale, langCode } = run;
  const pd = await contentStore.loadPage(pageId).catch(e => { throw contentHttpError(e); });
  const html = pd.html;
  // Absatz-erhaltende Variante statt des kompakten `htmlToText`:
  // die Dialogformat-Regel „Sprecherwechsel → neuer Absatz" prüft gegen
  // Absatzgrenzen, die hier als `\n\n` sichtbar bleiben — die kompakte
  // Variante ebnet jede Grenze ein, so dass jeder Sprecherwechsel als
  // fehlender Umbruch gemeldet wird. Frontend findInHtml/replaceInHtml
  // normalisieren `\s+` → ' ' beim Match, so dass `\n\n` in `original`
  // sicher ist (und cross-block-Ersetzungen schon durch die Block-Grenze
  // des Merge-Guards abgewiesen werden).
  const text = htmlToTextForPrompt(html, { langCode }).trim();
  if (!text) return { empty: true, pd };

  // Kapitelkontext: Figuren, Beziehungen, Schauplätze (falls Komplettanalyse
  // gelaufen ist), geplante Soll-Motive. Lokale Provider: Beziehungen und Motive
  // weglassen – die Prompt-Blöcke werden für _isLocal ohnehin gedroppt.
  const figuren            = bookId ? getChapterFigures(bookId, pd.chapter_id, userEmail) : [];
  const figurenBeziehungen = (!local && bookId) ? getChapterFigureRelations(bookId, pd.chapter_id, userEmail) : [];
  const orte               = bookId ? getChapterLocations(bookId, pd.chapter_id, userEmail) : [];
  const motive             = (!local && bookId) ? getPageMotifs(bookId, pd.chapter_id, pageId, userEmail) : [];
  // Quellennachweise: auch lokal relevant (kleine Modelle korrigieren
  // Klammer-Einschuebe besonders gern weg).
  const hatBelege          = _pageHasCitations(pageId);
  const hatNachrichten     = hasMsgThread(html);
  const chapterName        = pd.chapter_id ? (chapterNameOf(pd.chapter_id) || null) : null;
  // Wörterbuch-Wörter dieser Seite: Prompt-Liste + Backstop (lektorat-dictionary.js).
  const woerterbuch        = dictionaryWordsOnPage(run.dict, text);

  // Nachbarseiten: letzter Absatz der Vorseite, erster der Folgeseite als
  // Lesekontext. Lokale Provider: komplett überspringen – der Block wird für
  // _isLocal im Prompt ohnehin gedroppt.
  // Über Kapitelgrenzen hinweg; ein Nachbar aus einem anderen Kapitel trägt
  // dessen Namen als `previousChapter`/`nextChapter` (Prompt: Kapitelwechsel).
  let previousExcerpt = null;
  let nextExcerpt = null;
  let previousChapter = null;
  let nextChapter = null;
  // Schreibfront: im nicht abgeschlossenen Werk folgt auf diesen Abschnitt kein
  // Text mehr. Nur feststellbar, wenn die Seitenliste geladen ist.
  let schreibfront = false;
  if (!local && pages && neighbourParas) {
    neighbourParas.remember?.(pageId, text);
    const self = { chapter_id: pd.chapter_id };
    const [prev, next] = await Promise.all([
      _nearestWithText(pages, pageId, -1, neighbourParas),
      _nearestWithText(pages, pageId, +1, neighbourParas),
    ]);
    previousExcerpt = prev?.paras.last || null;
    nextExcerpt = next?.paras.first || null;
    if (isChapterChange(self, prev?.page)) previousChapter = prev.page.chapter_name || '';
    if (isChapterChange(self, next?.page)) nextChapter = next.page.chapter_name || '';
    schreibfront = !bookSettings?.is_finished && !nextExcerpt;
  }
  const neighbour = { text, excerpts: [previousExcerpt, nextExcerpt] };
  // «Bisher im Buch»: Inhaltsangaben der Abschnitte davor (nur Cloud, siehe prepareLektoratRun).
  const bisher = verlaufVorher(run.verlauf, pageId);
  const bisherSig = bisher ? run.prompts.bisherSignatur(bisher) : null;

  // Geltende Textsorte der Seite (Override vor Buch-Default). Ausserhalb des
  // journalistischen Profils bleibt sie null und aendert nichts.
  const textsorte = effectiveTextsorte(pageId, bookSettings);
  // Welt-Fakten + Soziolekte als Prüfgrundlage. Ohne passenden Fakt fallen die beiden
  // Typen aus der Validierung — ein Befund ohne Grundlage wäre geraten.
  const { welt: weltfakten, soziolekte } = _pageWorldFacts(run, pd, text, pageId, pages);
  const validTypen = _validTypen(run, textsorte);
  if (!weltfakten.length) validTypen.delete('weltfakt');
  if (!soziolekte.length) validTypen.delete('soziolekt');
  // Regelbefunde zur direkten Rede: am Profil OHNE lokale Reduktion gemessen —
  // gerade lokale Modelle prüfen `dialogformat` nicht, die Regeln schon. Deterministisch
  // aus dem Text, darum ausserhalb des Caches und nicht in der Signatur.
  const buchtyp = bookSettings?.buchtyp || null;
  const profil = run.prompts.lektoratProfil(buchtyp);
  const regelBefunde = run.prompts.lektoratTypen(buchtyp, { textsorte }).includes('dialogformat')
    ? checkDialogformat(text, langCode, { locale, sachtext: profil !== 'narrativ' })
    : [];

  // Cache nur mit bookId (FK auf books). Die Signatur deckt alle Inputs ab, die
  // den Output formen: Seitentext, Kapitelkontext, Erzähl-/Buchtyp-Labels (der
  // Buchtyp wählt das Fehlertyp-Profil), Textsorte (schneidet das Typ-Set im
  // journalistischen Profil), Stil-/Regel-Strings, Nachbarauszüge, Modell/Prompt-
  // Version und die Lauf-Parameter aus _runSig.
  const ctxSig = bookId ? _sigHash({
    upd: pd.updated_at || '',
    text_sha: crypto.createHash('sha1').update(text).digest('hex').slice(0, 16),
    fig: figuren, ort: orte, bez: figurenBeziehungen, mot: motive,
    nar: narrativeLabels(bookSettings),
    ts: textsorte,
    sw: run.stopwords, er: run.erklaerungRule, kr: run.korrekturRegeln,
    stp: bookSettings?.stilprofil || '',
    pe: previousExcerpt, ne: nextExcerpt, cn: chapterName, pn: pd.name, cv: run.cacheVersion, lc: langCode,
    // Verlauf: genau die Angaben, die der Prompt zeigt (bisherSignatur); nur wenn
    // vorhanden — Bücher ohne Angaben behalten ihre Signaturform.
    ...(bisherSig ? { hv: bisherSig } : {}),
    // System-Prompt als Ganzes: trägt Buch-Kontext («Vorrangige Angaben»),
    // Hauptland, reale Zeitlinie, «Werk abgeschlossen», Stilprofil und die
    // Regeln der vollen Locale (de-CH ≠ de-DE) — nichts davon steht sonst
    // vollständig in der Signatur.
    sys: run.systemSig,
    // Nur gesetzt, wenn zutreffend: Seiten mitten im Kapitel behalten ihren Cache.
    ...(previousChapter != null ? { pc: previousChapter } : {}),
    ...(nextChapter != null ? { nc: nextChapter } : {}),
    ...(schreibfront ? { sf: 1 } : {}),
    bl: hatBelege,
    // Nur gesetzt, wenn zutreffend: Seiten ohne Verlauf behalten ihren Cache.
    // Zahl erhöhen, wenn sich der Regelblock ändert (_buildNachrichtenBlock).
    ...(hatNachrichten ? { nv: 2 } : {}),
    // Nur gesetzt, wenn die Seite Wörterbuch-Wörter trägt: ein leeres `wb` würde
    // jede bestehende Cache-Zeile ohne Grund invalidieren.
    ...(woerterbuch.length ? { wb: woerterbuch } : {}),
    // Nur gesetzt, wenn Fakten anliegen: Seiten ohne Welt-Bezug behalten ihren Cache.
    ...(weltfakten.length ? { wf: weltfakten } : {}),
    ...(soziolekte.length ? { sz: soziolekte } : {}),
    ..._runSig(local, text, run.effectiveProvider),
  }) : null;
  // Nachbearbeitung für frische und gecachte Ergebnisse, plus Wörterbuch-Backstop
  // (greift auch für Wörter jenseits von MAX_PROMPT_WORDS, die der Prompt nicht sah).
  const { countInText, normalizeMatchText } = await textMatch();
  const prevRuns = _decidedChecksStmt.all(parseInt(pageId, 10), userEmail || null);
  let settled = [];
  let unlocatable = 0;
  let anchored = 0;
  let striche = 0;
  let leerzeichen = 0;
  const finalize = (fehler) => {
    const out = postProcessFehler(fehler, {
      text, locale, validTypen, neighbour, local, provider: run.effectiveProvider,
      woerterbuch, regelBefunde, countInText,
      prevRuns, stilprofil: bookSettings?.stilprofil || '', normText: normalizeMatchText, echoCtx: run.echoCtx,
      language: bookSettings?.language, region: bookSettings?.region,
    });
    settled = out.settled;
    unlocatable = out.dropped;
    anchored = out.anchored;
    striche = out.striche;
    leerzeichen = out.leerzeichen;
    return out.fehler;
  };
  const cached = ctxSig ? loadLektoratCache(bookId, userEmail, pageId, ctxSig, run.effectiveProvider) : null;

  let result;
  if (cached) {
    onCacheHit?.();
    result = cached;
    // Re-Validate + Dedup auf dem Cache-Pfad: ältere Cache-Rows können Duplikate,
    // das tote `kontext`-Feld oder 1:1-Vorschläge (== Original) enthalten.
    // Zurückgehaltene Stil-Befunde liegen daneben (`settled`) und laufen erneut durch den
    // Stil-Schutz: ohne sie fehlte beim zweiten Prüfen der Hinweis auf die Stellen.
    if (Array.isArray(result?.fehler)) result.fehler = finalize([...result.fehler, ...(result.settled || [])]);
  } else {
    result = await lektoratAnalyze({
      jobId, tok, text, local, prompts: run.prompts, system: run.system,
      buchtyp: bookSettings?.buchtyp || null,
      fromPct, toPct, callLimit,
      // Prompt-Caching ist eine Fähigkeit der Anthropic-API, keine der Provider-Klasse.
      cacheBlocks: run.effectiveProvider === 'claude',
      // Der Split ebenso (splitApplies): andere Provider der Cloud-Klasse fahren Kombi.
      provider: run.effectiveProvider,
      promptOpts: {
        stopwords: run.stopwords,
        erklaerungRule: run.erklaerungRule,
        korrekturRegeln: run.korrekturRegeln,
        figuren, figurenBeziehungen, orte, motive, hatBelege, hatNachrichten, weltfakten, soziolekte,
        woerterbuch: woerterbuch.slice(0, MAX_PROMPT_WORDS),
        // Wirksame Obergrenze skaliert mit der Textlänge – derselbe Wert wie im Backstop.
        stylisticCap: effectiveStylisticCap(text.length),
        pageName: pd.name, chapterName,
        ...narrativeLabels(bookSettings),
        textsorte,
        previousExcerpt, nextExcerpt, previousChapter, nextChapter, schreibfront,
        bisher,
        langCode, locale,
      },
    });
    result.fehler = finalize(result.fehler);
    if (ctxSig) saveLektoratCache(bookId, userEmail, pageId, ctxSig, { ...result, settled }, run.effectiveProvider);
  }

  const fehler = result.fehler || [];
  if (unlocatable) run.logger?.info(`${unlocatable} Befund(e) ohne Fundstelle im Text verworfen (Seite #${pageId}).`);
  if (striche) run.logger?.info(`${striche} Gedankenstrich-Befund(e) ausgelassen, das Übernehmen setzt sie selbst (Seite #${pageId}).`);
  if (leerzeichen) run.logger?.info(`${leerzeichen} Leerzeichen-Befund(e) ausgelassen, das Übernehmen fasst sie selbst zusammen (Seite #${pageId}).`);
  if (settled.length) run.logger?.info(`Stil-Schutz: ${settled.length} Stil-Befund(e) an entschiedenen Stellen zurückgehalten (Seite #${pageId}; ${settled.map(f => f.typ).join(', ')}).`);
  if (anchored) run.logger?.info(`${anchored} mehrdeutige Fundstelle(n) über die Stück-Position verankert (Seite #${pageId}).`);
  const echos = fehler.filter(f => f.echo);
  if (echos.length) run.logger?.info(`Echo-Hinweis: ${echos.length} Stil-Vorschlag/-Vorschläge doppeln ein Wort im Umfeld (Seite #${pageId}; ${echos.map(f => `${f.typ} ${f.echo.abstand}W`).join(', ')}).`);
  const szenen = Array.isArray(result?.szenen) ? result.szenen : [];
  const errorsJson = JSON.stringify(fehler);

  // History-Insert-Dedup: identisches Ergebnis wie der jüngste Eintrag → kein
  // neuer Row. Verhindert wiederholte "Prüfen"-Klicks ohne Page-Edit (typisch bei
  // Cache-HIT). Nicht, wenn aus dem jüngsten Eintrag schon übernommen wurde: dann
  // ist ein erneut gemeldetes `original` ein weiteres Vorkommen und muss offen
  // zählen (lib/lektorat-findings.js) — am alten Eintrag verrechnete es die
  // Heatmap gegen die Annahme. `applied_errors_json = '[]'` (entschieden, nichts
  // übernommen) zählt wie unentschieden.
  const szenenJson = szenen.length > 0 ? JSON.stringify(szenen) : null;
  const lastCheck = _lastPageCheckStmt.get(parseInt(pageId, 10), userEmail || null);
  const historyDedup = !!(lastCheck
    && (lastCheck.applied_errors_json == null || lastCheck.applied_errors_json === '[]')
    && lastCheck.errors_json === errorsJson
    && lastCheck.szenen_json === szenenJson
    && (lastCheck.stilanalyse || null) === (result.stilanalyse || null)
    && (lastCheck.fazit || null) === (result.fazit || null));
  // Wortzahl des geprüften Stands: Nenner der Fehlerdichte (lib/lektorat-metrics.js#checkedWords).
  const words = pageWordCount(html);
  let checkId;
  if (historyDedup) {
    checkId = lastCheck.id;
    _setPageCheckWordsStmt.run(words, checkId);
  } else {
    checkId = _insertPageCheckStmt.run(parseInt(pageId, 10), parseInt(bookId, 10) || null, pd.chapter_id || null,
      new Date().toISOString(), fehler.length, errorsJson,
      szenenJson,
      result.stilanalyse || null, result.fazit || null, run.model, userEmail || null, words).lastInsertRowid;
  }

  return {
    pd, html, fehler, szenen,
    stilanalyse: result.stilanalyse || null,
    fazit: result.fazit || null,
    checkId, historyDedup, cached: !!cached,
    text, settled,
  };
}

// Fortschritt gegenüber dem Vorlauf der Seite (lib/lektorat-progress.js); null
// ohne Vorlauf. Nur das Abschnitts-Lektorat zeigt ihn, darum nicht in checkOnePage.
// Abgleich in der Normalform der Fundstellen-Suche (Anführungszeichen gefaltet):
// was das Frontend als dieselbe Stelle findet, gilt hier nicht als „behoben".
async function progressSincePrevious(pageId, userEmail, r) {
  const id = Number(r.checkId);
  if (!id) return null;
  const prev = _prevPageCheckStmt.get(parseInt(pageId, 10), userEmail || null, id, id, id, id);
  const { normalizeMatchText } = await textMatch();
  const p = lektoratProgress(prev, r.fehler, r.text, normalizeMatchText);
  // Zurückgehaltene Stil-Befunde hat das Modell sehr wohl gemeldet: keine Streuung.
  if (p && r.settled?.length) {
    const vorher = new Set(parseFindings(prev.errors_json).map(e => normalizeMatchText(e?.original)));
    const n = r.settled.filter(f => vorher.has(normalizeMatchText(f.original))).length;
    p.notReported = Math.max(0, p.notReported - n);
  }
  return p;
}

// Befunde dieses Laufs an Stellen, die der Autor in einem früheren Lauf bewusst
// stehen liess (lib/lektorat-progress.js#markPreviouslyRejected) — gleiche Normalform.
async function markRejectedSincePrevious(pageId, userEmail, r) {
  const id = Number(r.checkId);
  if (!id) return r.fehler;
  const prevRuns = _decidedPrevChecksStmt.all(parseInt(pageId, 10), userEmail || null, id, id, id, id);
  const { normalizeMatchText } = await textMatch();
  return markPreviouslyRejected(prevRuns, r.fehler, r.text, normalizeMatchText);
}

module.exports = { prepareLektoratRun, makeNeighbourLoader, loadLektoratPageList, checkOnePage, progressSincePrevious, markRejectedSincePrevious, markAmbiguous, dropUnlocatable, postProcessFehler };
