'use strict';
// Exposé: Logline, Kurzinhalt, Synopse, Figurenliste und ein Klappentext-
// Vorschlag (Roman) bzw. Logline, Kurzbeschreibung, Alleinstellung, Gliederung
// und Klappentext-Vorschlag (Sachbuch). Liest nur, schreibt NIE in den Buchtext
// und nie in book_publication — der Klappentext-Vorschlag wird erst durch den
// User übernommen (Bucheinstellungen → Reiter Exposé). Doku: docs/expose.md.
//
// Drei Wege: passt der fertige Prompt ins Budget, bekommt das Modell den
// Volltext (basis 'single'). Sonst liest ein erzählendes Buch die Inhaltsangaben
// je Abschnitt (page_summaries, docs/inhaltsangaben.md), wenn sie vollständig und
// frisch sind; andernfalls entstehen Inhaltsangaben je Kapitel (gecacht nach
// gesendetem Prompt, nur intern). Beide Verdichtungen heissen basis 'multi'.
// Die Eckdaten (Titel, Autor, Genre, Umfang, Zielgruppe, Vergleichstitel) sind
// Fakten aus book_settings/book_publication und gehen nur als Rahmen in den Prompt.
const crypto = require('crypto');
const express = require('express');
const { getBookSettings } = require('../../db/schema');
const { getMeta: getPublication } = require('../../db/book-publication');
const {
  insertExpose, findExposeBySig, listExposeFiguren, bookChars, setExposeWarnungen,
  loadSynopsisCache, saveSynopsisCache, pruneSynopsisCache,
} = require('../../db/expose');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, contentHttpError,
  aiCall, getPrompts,
  loadOrderedBookContents, loadPageContents, groupByChapter, splitGroupsIntoChunks, buildSinglePassBookText,
  chunkLimitsFor, fitsSinglePass, BATCH_SIZE, settledAll,
  _modelName, tps, jsonBody, startBookJob, systemChars: _systemChars,
  bookTextOpts, bookResearchContext, jobAbortSignal } = require('./shared');
const { formatAbschnitte } = require('./shared/book-text-format');
const { narrativeLabels } = require('./narrative-labels');
const { werkstandFor } = require('./review-context');
const { normseiten } = require('../../lib/normseite');
const { buchtypLabel } = require('../../lib/buchtyp');
const { resolveProvider } = require('../../lib/ai');
const contentStore = require('../../lib/content-store');
const { sessionEmail } = require('../../lib/acl');
const { summaryMap } = require('../../db/page-summaries');

const exposeRouter = express.Router();

const FIGUREN_CAP = 40;
// Höchstens so viele Verdichtungsrunden, bis die Inhaltsangaben in den
// Exposé-Prompt passen; danach bricht der Job mit klarem Fehler ab.
const CONDENSE_ROUNDS = 3;

const _sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');

// Teil-Nummer eines zerlegten Kapitels (`<key>__subN`), sonst null.
function _teilOf(chunkKey, chunkOrder) {
  const base = chunkKey.replace(/__sub\d+$/, '');
  const parts = chunkOrder.filter(k => k.replace(/__sub\d+$/, '') === base);
  if (parts.length < 2) return null;
  return { nr: parts.indexOf(chunkKey) + 1, von: parts.length };
}

/** Inhaltsangaben je Abschnitt als Exposé-Grundlage. Jeder Abschnitt mit Text
 *  braucht eine frische Angabe — eine Lücke wäre im Exposé fehlende Handlung.
 *  Liefert { quelle } oder { quelle: null, missing, stale }. */
function _summaryQuelle(pageContents, summaries) {
  const items = [];
  let missing = 0, stale = 0;
  for (const p of pageContents) {
    const s = summaries.get(p.id);
    if (!s) { missing++; continue; }
    if (s.stale) { stale++; continue; }
    items.push({ page_id: p.id, page_name: p.title || '', path: p.chapter ? [p.chapter] : [], inhalt: s.inhalt, stale: false });
  }
  if (missing || stale || !items.length) return { quelle: null, missing, stale };
  return { quelle: { kind: 'abschnittsangaben', items } };
}

/** Prüft und bereinigt das Modell-Ergebnis. Pflicht-Textfelder müssen gefüllt
 *  sein (sonst Fehler statt halber Daten); Figuren-/Kapitel-IDs müssen aus der
 *  vorgelegten Liste stammen. Liefert { result, warnungen }. */
function validateExposeResult(r, { profil, fields, figurenIds, kapitelIds }) {
  if (!r || typeof r !== 'object') throw i18nError('job.error.exposeIncomplete');
  const out = {};
  for (const f of fields.text) {
    const v = typeof r[f] === 'string' ? r[f].trim() : '';
    if (!v) throw i18nError('job.error.exposeIncomplete');
    out[f] = v;
  }
  const warnungen = [];
  const raw = Array.isArray(r[fields.list]) ? r[fields.list] : [];
  const idKey = profil === 'sachlich' ? 'chapter_id' : 'fig_id';
  const valid = profil === 'sachlich' ? kapitelIds : figurenIds;
  const seen = new Set();
  let dropped = 0;
  out[fields.list] = [];
  for (const item of raw) {
    // Figuren tragen die TEXT-fig_id, Kapitel die numerische chapter_id.
    const id = profil === 'sachlich' ? Number(item?.[idKey]) : String(item?.[idKey] ?? '').trim();
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    if (!valid.has(id) || seen.has(id) || !text) { dropped++; continue; }
    seen.add(id);
    out[fields.list].push({ [idKey]: id, text });
  }
  // Ohne Figurenkatalog gibt es keine gültige ID: keine «verworfen»-Meldung,
  // sondern der Hinweis, woher die Figurenliste kommt.
  if (profil !== 'sachlich' && valid.size === 0) warnungen.push({ key: 'expose.warn.keineFiguren' });
  else if (dropped) warnungen.push({ key: profil === 'sachlich' ? 'expose.warn.kapitelDropped' : 'expose.warn.figurenDropped', params: { n: dropped } });
  return { result: out, warnungen };
}

/** Hinweise zum Stand des Buchs (nicht zum KI-Ergebnis) — bei jedem Lauf neu
 *  berechnet, auch wenn die Eingabe unverändert ist: Zielumfang und «fertig»
 *  stehen nicht vollständig in der Signatur. */
function standWarnungen(settings, chars) {
  const out = [];
  if (settings?.is_finished) return out;
  out.push({ key: 'expose.warn.unfertig' });
  const werkstand = werkstandFor(settings, chars, {});
  if (werkstand?.zielProzent != null) out.push({ key: 'expose.warn.zielumfang', params: { pct: werkstand.zielProzent } });
  return out;
}

const STAND_KEYS = new Set(['expose.warn.unfertig', 'expose.warn.zielumfang']);

/** Ersetzt die Stand-Hinweise einer Warnliste, die Ergebnis-Hinweise bleiben. */
function mergeStandWarnungen(warnungen, stand) {
  return [...stand.filter(w => w.key === 'expose.warn.unfertig'),
    ...(warnungen || []).filter(w => !STAND_KEYS.has(w.key)),
    ...stand.filter(w => w.key !== 'expose.warn.unfertig')];
}

/** Teilt Inhaltsangaben in aufeinanderfolgende Gruppen, deren Text zusammen
 *  höchstens `limit` Zeichen hat (mindestens eine Angabe je Gruppe). Pure. */
function condenseGroups(items, limit) {
  const groups = [];
  let cur = [], len = 0;
  for (const it of items) {
    const l = it.inhalt.length;
    if (cur.length && len + l > limit) { groups.push(cur); cur = []; len = 0; }
    cur.push(it); len += l;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function _kapitelSpanne(group) {
  return group.length === 1 ? group[0].kapitel : `${group[0].kapitel} – ${group[group.length - 1].kapitel}`;
}

async function runExposeJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  const bookIdInt = parseInt(bookId);
  try {
    const prompts = await getPrompts(userEmail);
    const {
      exposeProfil, buildExposeSystem, buildExposeSynopsisPrompt, buildExposeCondensePrompt, SCHEMA_EXPOSE_SYNOPSIS,
      buildExposePrompt, buildExposeSchema, EXPOSE_FIELDS,
    } = prompts;
    const settings = getBookSettings(bookIdInt, userEmail);
    const profil = exposeProfil(settings?.buchtyp || null);
    if (!profil) throw i18nError('job.error.exposeBuchtyp');
    const fields = EXPOSE_FIELDS[profil];
    // Sprachnorm + Buch-Kontext (Buchtyp-Zusatz, Angaben des Autors, Hauptland,
    // Handlungsjahr, reale Schauplätze)
    // ohne Lektorats-Persona und Stilprofil: das Exposé beschreibt, es korrigiert nicht.
    const system = buildExposeSystem(bookResearchContext(prompts, settings));

    const provider = resolveProvider({ userEmail });
    const model = _modelName(provider);
    const limits = chunkLimitsFor(provider);
    const { perChunk: PER_CHUNK_LIMIT, inputBudget: INPUT_BUDGET } = limits;

    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0 });
    const book = await contentStore.loadBook(bookIdInt).catch(e => { throw contentHttpError(e); });
    const { chMap, chaptersFlat, pages } = await loadOrderedBookContents(bookIdInt)
      .catch(e => { throw contentHttpError(e); });
    if (!pages.length) { completeJob(jobId, { empty: true }); return; }

    const pageContents = await loadPageContents(pages, chMap, 50, (i, total) => {
      updateJob(jobId, {
        progress: Math.round((i / total) * 30),
        statusText: 'job.phase.readingPages',
        statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
      });
    }, jobAbortSignal(jobId), bookTextOpts(bookId, userEmail));
    if (!pageContents.length) { completeJob(jobId, { empty: true }); return; }

    const totalChars = pageContents.reduce((s, p) => s + p.text.length, 0);
    // Umfang wie im Reiter und im Word-Export: page_stats (docs/expose.md) —
    // sonst nennt der Prompt eine andere Normseitenzahl, als der User sieht.
    const statChars = bookChars(bookIdInt);
    const { groupOrder, groups } = groupByChapter(pageContents);

    // Eckdaten: Fakten des Autors, live gelesen (nichts davon wird gespeichert).
    const pub = getPublication(bookIdInt);
    const labels = narrativeLabels(settings);
    const unfertig = !settings?.is_finished;
    const eckdaten = {
      titel: book.name,
      untertitel: pub.subtitle,
      autor: pub.author_name,
      genre: buchtypLabel(settings?.buchtyp, settings?.language),
      erzaehlperspektive: profil === 'narrativ' ? labels.erzaehlperspektive : null,
      erzaehlzeit: profil === 'narrativ' ? labels.erzaehlzeit : null,
      normseiten: normseiten(statChars),
      zielgruppe: pub.zielgruppe,
      vergleichstitel: pub.vergleichstitel,
      unfertig,
    };

    const figurenAll = profil === 'narrativ' ? listExposeFiguren(bookIdInt, userEmail) : [];
    if (figurenAll.length > FIGUREN_CAP) logger.info(`Figurenkatalog: ${figurenAll.length - FIGUREN_CAP} von ${figurenAll.length} Figuren abgeschnitten (Cap ${FIGUREN_CAP}).`);
    const figuren = figurenAll.slice(0, FIGUREN_CAP);
    const textChapterIds = new Set(groupOrder.filter(k => k !== '__ungrouped__').map(Number));
    const kapitel = profil === 'sachlich'
      ? chaptersFlat.filter(c => textChapterIds.has(Number(c.id))).map(c => ({ id: Number(c.id), name: c.name }))
      : [];

    const tok = { in: 0, out: 0, ms: 0 };
    let quelle = null;
    let basis = 'single';
    const volltext = { kind: 'volltext', text: buildSinglePassBookText(groups, groupOrder) };
    const promptChars = buildExposePrompt({ profil, eckdaten, figuren, kapitel, quelle: volltext }).length + _systemChars(system);
    if (fitsSinglePass(provider, limits, { textChars: totalChars, promptChars })) quelle = volltext;
    logger.info(`Exposé «${book.name}»: ${quelle ? 'Volltext' : 'Inhaltsangaben'}, Text ${totalChars} Zeichen (Schwelle ${limits.singlePass}), Prompt ${promptChars} von ${INPUT_BUDGET} Zeichen.`);

    // Erzählend + zu lang: zuerst die Inhaltsangaben je Abschnitt (page_summaries,
    // nachts aktuell gehalten) — kein Zusammenfassungs-Call je Kapitel. Nur bei
    // voller, frischer Abdeckung und wenn der Prompt ins Budget passt; sonst der
    // Weg über Kapitel-Zusammenfassungen. Sachbuch bleibt dort: die neutrale
    // Angabe trägt die Argumentation eines Kapitels nicht.
    if (!quelle && profil === 'narrativ') {
      const sq = _summaryQuelle(pageContents, summaryMap(bookIdInt));
      if (sq.quelle) {
        const probe = buildExposePrompt({ profil, eckdaten, figuren, kapitel, quelle: sq.quelle });
        if (probe.length + _systemChars(system) <= INPUT_BUDGET) {
          quelle = sq.quelle;
          basis = 'multi';
          logger.info(`Exposé «${book.name}»: Grundlage Inhaltsangaben je Abschnitt (${sq.quelle.items.length} Abschnitte, ${probe.length} Zeichen Prompt).`);
        } else {
          logger.info(`Exposé «${book.name}»: Inhaltsangaben-Prompt ${probe.length} Zeichen > Budget ${INPUT_BUDGET} – Kapitel-Zusammenfassungen.`);
        }
      } else {
        logger.info(`Exposé «${book.name}»: Inhaltsangaben unvollständig (${sq.missing} fehlen, ${sq.stale} veraltet) – Kapitel-Zusammenfassungen.`);
      }
    }

    if (!quelle) {
      basis = 'multi';
      const { chunkOrder, chunks } = splitGroupsIntoChunks(groups, groupOrder, PER_CHUNK_LIMIT);
      logger.info(`Exposé «${book.name}»: ${totalChars} Zeichen → Inhaltsangaben über ${chunkOrder.length} Kapitel(-Teile).`);
      const usedSigs = [];
      let hits = 0, done = 0;
      const settled = await settledAll(chunkOrder.map((key) => async () => {
        const chunk = chunks.get(key);
        const prompt = buildExposeSynopsisPrompt({
          bookName: book.name, kapitel: chunk.name, teil: _teilOf(key, chunkOrder), profil,
          text: formatAbschnitte(chunk.pages),
        });
        const sig = _sha(`${model}\n${system}\n${prompt}`);
        usedSigs.push(sig);
        let inhalt = loadSynopsisCache(bookIdInt, userEmail, provider, sig);
        if (inhalt) { hits++; } else {
          const r = await aiCall(jobId, tok, prompt, system, null, null, 2500, 0.1, null, provider, SCHEMA_EXPOSE_SYNOPSIS);
          inhalt = typeof r?.inhalt === 'string' ? r.inhalt.trim() : '';
          if (!inhalt) throw i18nError('job.error.exposeIncomplete');
          saveSynopsisCache(bookIdInt, userEmail, provider, sig, inhalt);
        }
        done++;
        updateJob(jobId, {
          progress: 30 + Math.round((done / chunkOrder.length) * 50),
          statusText: 'job.phase.exposeSynopsis', statusParams: { current: done, total: chunkOrder.length },
        });
        const teil = _teilOf(key, chunkOrder);
        return { kapitel: teil ? `${chunk.name} (Teil ${teil.nr}/${teil.von})` : chunk.name, inhalt };
      }));
      let items = settled.map(r => { if (r.status === 'rejected') throw r.reason; return r.value; });
      if (hits) logger.info(`Inhaltsangaben: ${hits}/${chunkOrder.length} aus Cache.`);

      // Passen alle Angaben zusammen nicht ins Budget (viele Kapitel, kleines
      // Kontextfenster), werden aufeinanderfolgende Angaben zusammengezogen —
      // bevor der Exposé-Call erst im Preflight scheitert.
      const fits = (its) => buildExposePrompt({ profil, eckdaten, figuren, kapitel, quelle: { kind: 'inhaltsangaben', items: its } }).length
        + _systemChars(system) <= INPUT_BUDGET;
      for (let round = 1; !fits(items); round++) {
        if (round > CONDENSE_ROUNDS || (round > 1 && items.length < 2)) {
          logger.warn(`Exposé «${book.name}»: Inhaltsangaben passen auch nach ${CONDENSE_ROUNDS} Verdichtungen nicht ins Budget ${INPUT_BUDGET}.`);
          throw i18nError('job.error.exposeTooLong');
        }
        const condGroups = condenseGroups(items, PER_CHUNK_LIMIT);
        logger.info(`Exposé «${book.name}»: Inhaltsangaben > Budget ${INPUT_BUDGET} – Verdichtung ${round}: ${items.length} → ${condGroups.length}.`);
        updateJob(jobId, { progress: 80, statusText: 'job.phase.exposeCondense', statusParams: { round } });
        const condensed = await settledAll(condGroups.map((group) => async () => {
          const prompt = buildExposeCondensePrompt({ bookName: book.name, profil, items: group });
          const sig = _sha(`${model}\n${system}\n${prompt}`);
          usedSigs.push(sig);
          let inhalt = loadSynopsisCache(bookIdInt, userEmail, provider, sig);
          if (!inhalt) {
            const r = await aiCall(jobId, tok, prompt, system, null, null, 2500, 0.1, null, provider, SCHEMA_EXPOSE_SYNOPSIS);
            inhalt = typeof r?.inhalt === 'string' ? r.inhalt.trim() : '';
            if (!inhalt) throw i18nError('job.error.exposeIncomplete');
            saveSynopsisCache(bookIdInt, userEmail, provider, sig, inhalt);
          }
          return { kapitel: _kapitelSpanne(group), inhalt };
        }));
        items = condensed.map(r => { if (r.status === 'rejected') throw r.reason; return r.value; });
      }

      pruneSynopsisCache(bookIdInt, userEmail, provider, usedSigs);
      quelle = { kind: 'inhaltsangaben', items };
    } else if (quelle.kind === 'volltext') {
      // Das Buch passt in einen Durchgang: die Inhaltsangaben je Kapitel eines
      // früheren, längeren Stands braucht kein Lauf mehr. (Beim Weg über die
      // Angaben je Abschnitt bleiben sie — der fällt zurück, sobald eine Angabe
      // veraltet.)
      const n = pruneSynopsisCache(bookIdInt, userEmail, provider, []);
      if (n) logger.info(`Exposé «${book.name}»: ${n} nicht mehr benötigte Inhaltsangaben verworfen.`);
    }

    const prompt = buildExposePrompt({ profil, eckdaten, figuren, kapitel, quelle });
    const sig = _sha(`${model}\n${profil}\n${system}\n${prompt}`);
    const figurenIds = new Set(figuren.map(f => String(f.id)));
    const kapitelIds = new Set(kapitel.map(k => k.id));

    // Unveränderte Eingabe → derselbe Lauf, kein neuer KI-Call, keine zweite Zeile.
    const cached = findExposeBySig(bookIdInt, userEmail, sig);
    const stand = standWarnungen(settings, statChars);
    let result, warnungen, unchanged = false;
    if (cached) {
      logger.info('Exposé – unveränderte Eingabe, jüngster Lauf wird wiederverwendet.');
      result = cached.result;
      warnungen = mergeStandWarnungen(cached.warnungen, stand);
      // Stand-Hinweise (z.B. Zielumfang nach geändertem Ziel) am bestehenden Lauf auffrischen.
      if (JSON.stringify(warnungen) !== JSON.stringify(cached.warnungen)) setExposeWarnungen(bookIdInt, userEmail, cached.id, warnungen);
      unchanged = true;
    } else {
      updateJob(jobId, { progress: 82, statusText: 'job.phase.exposeWriting' });
      const raw = await aiCall(jobId, tok, prompt, system, 82, 97, 9000, 0.3, null, provider, buildExposeSchema(profil));
      ({ result, warnungen } = validateExposeResult(raw, { profil, fields, figurenIds, kapitelIds }));
      warnungen = mergeStandWarnungen(warnungen, stand);
    }
    const ins = insertExpose({ bookId: bookIdInt, userEmail, profil, basis, sig, result, warnungen, model });

    completeJob(jobId, { exposeId: ins.id, unchanged: unchanged || ins.unchanged, basis, tokensIn: tok.in, tokensOut: tok.out },
      unchanged ? null : tps(tok), `«${book.name}» ${profil}/${basis}${unchanged ? ' (unverändert)' : ''}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// ── Route ─────────────────────────────────────────────────────────────────────
// Buchtypen ohne Exposé (Gegenstück zu exposeProfil() → null). Drift gegated
// durch tests/unit/expose-prompt.test.mjs.
const EXPOSE_BUCHTYP_EXCLUDED = new Set(['lyrik', 'tagebuch', 'journalismus']);

exposeRouter.post('/expose', jsonBody, (req, res) => {
  startBookJob(req, res, {
    type: 'expose', minRole: 'editor', label: 'job.label.expose',
    precheck: (bookId) => {
      const settings = getBookSettings(bookId, sessionEmail(req));
      // Gleiche Profil-Regel wie der Job, synchron über den Buchtyp
      // (exposeProfil liegt im ESM-Prompt-Modul).
      return EXPOSE_BUCHTYP_EXCLUDED.has(settings?.buchtyp) ? 'EXPOSE_BUCHTYP' : null;
    },
    run: (jobId, { bookId, userEmail }) => runExposeJob(jobId, bookId, userEmail),
  });
});

module.exports = {
  exposeRouter, runExposeJob, validateExposeResult, EXPOSE_BUCHTYP_EXCLUDED, _summaryQuelle,
  condenseGroups, standWarnungen, mergeStandWarnungen,
};
