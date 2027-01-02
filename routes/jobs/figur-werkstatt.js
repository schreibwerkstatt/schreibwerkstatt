'use strict';
// Figuren-Werkstatt: Brainstorm + Consistency-Check als Job-Queue-Operationen.
// Beide Jobs operieren auf einer draft_figures-Zeile (Mindmap als JSON).

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, getBookPrompts,
  tps,
  createJob, enqueueJob, findActiveJobId,
  jsonBody, _modelName, jobAbortSignal } = require('./shared');
const { resolveProvider } = require('../../lib/ai');
const { db } = require('../../db/connection');
const { activeFigureSql } = require('../../db/figures');
const { appearanceCountSql } = require('../../db/figures/appearance-count');
const { listWorldFacts, worldFactsScanState } = require('../../db/world-facts');
const { getDraftFigure, insertWerkstattRun } = require('../../db/draft-figures');
const { scopedDraft } = require('../draft-figures-acl');
const { clampTopic } = require('../../lib/draft-mindmap-limits');
const plotDb = require('../../db/plot');
const motifsDb = require('../../db/motifs');
const { motifScoreFloor } = require('../../lib/motif-floor');
const embed = require('../../lib/embed');
const { semanticQuery } = require('../../lib/semantic-retrieval');
const contentStore = require('../../lib/content-store');
const { htmlToPlainText } = require('../../lib/html-text');
const { bestLivePassage } = require('../../lib/live-passage');
const { getUser } = require('../../db/app-users');
const { resolveI18n, resolveI18nTree } = require('../../lib/i18n-server');
const { nameKey } = require('../../public/js/shared/fold-sharp-s.js');

const figurWerkstattRouter = express.Router();

// Bewusste KOPIE von SEVERITY_ENUM aus public/js/prompts/figur-werkstatt.js:
// dieser Router ist CJS und kann das ESM-Prompt-Modul nicht importieren. Die
// Skala ist zugleich Persistenz-Konstante (werkstatt_runs.result_json) und
// CSS-Vertrag (.severity-tag--*), darum haelt tests/unit/figur-werkstatt-
// severity-drift.test.mjs beide Seiten deckungsgleich.
const SEVERITY_ENUM = ['kritisch', 'stark', 'mittel', 'schwach', 'niedrig'];
const SEVERITY_FALLBACK = 'mittel';

// ── Mindmap-Pfad-Hilfe ──────────────────────────────────────────────────────
// Findet einen Knoten anhand seiner ID im jsMind-Baum (data.children-Tree)
// und liefert den Pfad als "Wurzel > … > Knoten"-String.
function _findKnotenPfad(node, targetId, trail = []) {
  return _findKnoten(node, targetId, trail)?.pfad ?? null;
}

// Wie _findKnotenPfad, liefert zusätzlich den Knoten selbst (für Children-Listing).
function _findKnoten(node, targetId, trail = []) {
  if (!node) return null;
  const here = [...trail, node.topic || ''];
  if (node.id === targetId) return { pfad: here.join(' > '), node };
  for (const child of node.children || []) {
    const found = _findKnoten(child, targetId, here);
    if (found) return found;
  }
  return null;
}

// ── Buch-Kontext-Loader ─────────────────────────────────────────────────────
// Liefert Figuren (Name+Kurzname+Typ+Beschreibung) und Orte (Name+Typ) eines Buchs;
// per-User-skopiert. Genutzt für Brainstorm (Abgrenzungs-Kontext, damit KI
// keine Doppelung produziert) und Consistency-Check (Stimmigkeit gegen
// Buchwelt). Die Werkstatt-Figur selbst faellt raus — per source_figure_id UND
// per Namensvergleich; sonst lehnt die KI eigene Eigenschaften als „Doppelung
// mit Buchfigur" ab bzw. meldet jeden importierten Aspekt als Namenskonflikt.
//
// Nur AKTIVE Figuren (db/figures/active.js) — eine ausgemusterte steht nicht mehr
// im Text. Kein harter Deckel: die Namenskonflikt-Prüfung braucht ALLE Namen; der
// Prompt (prompts/figur-werkstatt.js#_figurenLines) zeigt die relevantesten mit
// Beschreibung und den Rest nur als Namen. Relevanz = Summe der Kapitel-Auftritte
// (figure_appearances), dann Katalog-Reihenfolge.
const _stmtBookFiguren = db.prepare(`
  SELECT f.name, f.kurzname, f.typ, f.beschreibung,
         COALESCE((SELECT SUM(${appearanceCountSql('fa')}) FROM figure_appearances fa WHERE fa.figure_id = f.id), 0) AS auftritte
    FROM figures f
   WHERE f.book_id = ? AND f.user_email = ? AND ${activeFigureSql('f')} AND (? IS NULL OR f.id != ?)
   ORDER BY auftritte DESC, f.sort_order, f.name
`);
function _loadBookFiguren(draft, userEmail) {
  const exclude = draft.source_figure_id != null ? parseInt(draft.source_figure_id) : null;
  // Zweiter Filter neben source_figure_id: Drafts ohne Import-Referenz haben
  // keine id zum Ausschliessen, und der User darf den Werkstatt-Namen aendern.
  // Beide Jobs brauchen beide Filter — darum hier, nicht je Job-Runner.
  const draftKey = nameKey(draft.name);
  return _stmtBookFiguren
    .all(parseInt(draft.book_id), userEmail, exclude, exclude)
    .filter(f => nameKey(f.name) !== draftKey)
    .map(({ auftritte, ...f }) => f);
}

function _loadBookOrte(bookId, userEmail) {
  return db.prepare(`
    SELECT name, typ, beschreibung
      FROM locations
     WHERE book_id = ? AND user_email = ?
     ORDER BY sort_order, name
     LIMIT 50
  `).all(parseInt(bookId), userEmail);
}

// Buch-weites Beziehungsgeflecht (from/to via INTEGER-FK auf figures.id → Namen).
// Gibt Konflikt-Erkennung ("Doppelung von Rolle/Funktion") + Brainstorm-
// Abgrenzung Substanz, die name/typ/beschreibung alleine nicht liefern.
function _loadBookBeziehungen(bookId, userEmail) {
  return db.prepare(`
    SELECT ff.name AS fromName, tf.name AS toName, r.typ, r.beschreibung
      FROM figure_relations r
      JOIN figures ff ON ff.id = r.from_fig_id
      JOIN figures tf ON tf.id = r.to_fig_id
     WHERE r.book_id = ? AND r.user_email IS ? AND ${activeFigureSql('ff')} AND ${activeFigureSql('tf')}
     ORDER BY ff.name, tf.name
     LIMIT 60
  `).all(parseInt(bookId), userEmail);
}

// „Geschriebene Realität" der Quell-Figur: Szenen (via scene_figures-Bridge) +
// Ereignisse (figure_events.figure_id direkt). Nur für Consistency: Abgleich
// des Mindmap-Plans gegen das, was im Buch bereits über die Figur steht.
// Leer, wenn der Draft keine source_figure_id hat (reiner Neu-Entwurf).
function _loadFigurAuftritte(figureId, bookId, userEmail) {
  if (!figureId) return { szenen: [], ereignisse: [] };
  const szenen = db.prepare(`
    SELECT fs.titel, fs.wertung, fs.kommentar
      FROM figure_scenes fs
      JOIN scene_figures sf ON sf.scene_id = fs.id
     WHERE sf.figure_id = ? AND fs.book_id = ? AND fs.user_email IS ?
     ORDER BY fs.sort_order
     LIMIT 40
  `).all(parseInt(figureId), parseInt(bookId), userEmail);
  const ereignisse = db.prepare(`
    SELECT datum_label, ereignis, bedeutung
      FROM figure_events
     WHERE figure_id = ?
     ORDER BY sort_order, datum
     LIMIT 40
  `).all(parseInt(figureId));
  return { szenen, ereignisse };
}

// Cross-Feature: geplante Handlung dieser Figur aus der Plot-Werkstatt (Beats, an
// denen sie beteiligt ist — direkt verlinkt oder als Strang-Hauptfigur). Erdet den
// Brainstorm (Bogen/Konflikt-Knoten passend zur geplanten Handlung) und den
// Consistency-Check (Figurenbogen vs. tatsächlich geplante Beats). Best-effort:
// Plot ist eine optionale Nebenquelle — ein Fehler hier darf den Werkstatt-Job
// (Kern = Mindmap) nicht failen, also leeres Ergebnis statt Wurf.
function _loadFigurPlotBeats(draft, userEmail, logger) {
  try {
    return plotDb.figurePlotUsage(draft.book_id, userEmail, {
      draftFigureId: draft.id,
      sourceFigureId: draft.source_figure_id,
    }).beats;
  } catch (e) {
    logger?.warn?.(`Plot-Beats-Kontext fehlgeschlagen draft=${draft.id}: ${e.message}`);
    return [];
  }
}

// Cross-Feature: die Motive, die laut Plan an dieser Figur hängen (Motiv-
// Werkstatt). Die Gegenrichtung zum Figuren-Layer der Konstellation: ohne sie
// weiss der Werkstatt-Job nichts von der Bedeutungsebene über der Figur.
//
// Die Ist-Zahl (`occurrenceCount`) geht nur mit in den Prompt, wenn der Motiv-
// Scan überhaupt gelaufen ist — ein leerer Ist-Index heisst UNGEPRÜFT, nicht
// abwesend, und „0 Fundstellen" wäre dort eine Falschaussage (gleiche Regel wie
// `anchorMap === null` im Plot-Check und `scanned: false` in lib/motif-consistency.js).
//
// Best-effort wie die Plot-Beats: eine optionale Nebenquelle darf den Kern-Job
// (Mindmap) nicht failen.
function _loadFigurMotive(draft, userEmail, logger) {
  try {
    const { motifs } = motifsDb.figureMotifUsage(draft.book_id, userEmail, {
      draftFigureId: draft.id,
      sourceFigureId: draft.source_figure_id,
      // Derselbe Score-Floor wie Konstellation und Figuren-Badge.
      minScore: motifScoreFloor(),
    });
    if (!motifs.length) return [];
    const scanned = motifsDb.hasOccurrences(draft.book_id, userEmail);
    return motifs.map(m => ({
      name: m.name,
      occurrenceCount: scanned ? (m.occurrenceCount || 0) : null,
    }));
  } catch (e) {
    logger?.warn?.(`Motiv-Kontext fehlgeschlagen draft=${draft.id}: ${e.message}`);
    return [];
  }
}

// „Wie ist die Figur im Manuskript tatsächlich geschrieben?" — Textstellen aus der
// semantischen Suche über den echten Buchtext (nur Seiten). Anders als
// _loadFigurAuftritte (Szenen-Titel/Ereignis-Labels = strukturierte Extrakte) liefert
// das die tatsächliche PROSA → der Consistency-Check erdet Mindmap-Behauptungen an
// der geschriebenen Realität. Darum keine Szenen-Treffer: deren Index-Text ist eine
// Zusammenfassung, kein Manuskriptsatz, und stünde im Prompt als „Prosa" da.
// Query = Name + Archetyp (identifizierend, NICHT die zu prüfenden Eigenschaften —
// sonst zöge man nur bestätigende Stellen an; die Hybrid-Fusion trägt den Namen
// wörtlich, die Semantik findet auch namenlose Erwähnungen).
//
// Der Chunk ist nur Wegweiser: der Beleg wird aus dem LIVE-Seitentext geschnitten
// (lib/live-passage.js) — der Index kann hinter dem Seitenstand zurückliegen, und ein
// Satz, der so nicht mehr im Buch steht, wäre ein falscher Beleg. Steht die Stelle
// nicht mehr auf der Seite, fällt der Treffer weg.
// Nur bei aktivem Embedding-Backend; ohne Treffer (Figur evtl. noch nicht geschrieben)
// leer. Best-effort: ein Fehler hier failt den Job (Kern = Mindmap) nicht.
const _TB_TAG = /<\/?[^>]+>/g;
// Beleg-Umfang: topK Treffer, je ein Ausschnitt um den aussagekräftigsten Satz
// (der mit dem Figurennamen), dazu ein Gesamtdeckel. 240 Zeichen waren meist nur
// ein Halbsatz — zu wenig, um eine Mindmap-Behauptung zu stützen oder zu kippen.
const TB_TOP_K = 8;
// So viele Belege sieht die KI (prompts/figur-werkstatt.js#_textbelegeSeg) —
// und genau die werden gespeichert und als „geprüft gegen" angezeigt. TB_TOP_K
// liegt darüber, weil die Seiten-Dedupe Treffer schluckt.
const TB_MAX_BELEGE = 6;
const TB_SNIPPET_MAX = 600;
const TB_TOTAL_MAX = 4000;
// Live-Passage um den Treffer (Chunk ~1500 Zeichen), aus der _tbSnippet den
// Ausschnitt um den Namen schneidet.
const TB_LIVE_MAX = 2000;
function _tbSnippet(s, name = '') {
  const text = String(s || '').replace(_TB_TAG, ' ').replace(/\s+/g, ' ').trim();
  if (text.length <= TB_SNIPPET_MAX) return text;
  // Ankersatz: erster Satz mit dem Namen (Vorname reicht), sonst der Anfang.
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const idx = first.length >= 2 ? text.toLowerCase().indexOf(first.toLowerCase()) : -1;
  if (idx < 0) return text.slice(0, TB_SNIPPET_MAX).replace(/\s+\S*$/, '') + ' …';
  const sStart = Math.max(text.lastIndexOf('. ', idx), text.lastIndexOf('! ', idx), text.lastIndexOf('? ', idx)) + 1;
  let from = Math.max(0, Math.min(sStart, idx - Math.floor(TB_SNIPPET_MAX / 3)));
  let to = Math.min(text.length, from + TB_SNIPPET_MAX);
  from = Math.max(0, to - TB_SNIPPET_MAX);
  let out = text.slice(from, to).trim();
  if (from > 0) out = '… ' + out.replace(/^\S*\s+/, '');
  if (to < text.length) out = out.replace(/\s+\S*$/, '') + ' …';
  return out;
}
async function _loadFigurTextbelege(draft, userEmail, logger, signal) {
  try {
    if (!embed.isEnabled()) return [];
    const query = [draft.name, draft.archetype].map(s => String(s || '').trim()).filter(Boolean).join('. ');
    if (!query) return [];
    const bookId = parseInt(draft.book_id);
    const hits = await semanticQuery(bookId, query, { kinds: ['page'], topK: TB_TOP_K, signal, user: userEmail });
    const out = [];
    const seenPages = new Set();
    let total = 0;
    for (const h of hits) {
      if (h.kind !== 'page') continue;
      const pageId = h.entity_id;
      if (out.length >= TB_MAX_BELEGE) break;
      if (pageId == null || seenPages.has(pageId)) continue; // ein Ort einmal (Dichte, nicht Wiederholung)
      const page = await contentStore.loadPage(pageId).catch(() => null);
      if (!page || Number(page.book_id) !== bookId) continue;
      const live = bestLivePassage(htmlToPlainText(page.html || ''), h.text || '', { maxChars: TB_LIVE_MAX });
      if (!live || !live.text) continue;
      seenPages.add(pageId);
      const snippet = _tbSnippet(live.text, draft.name);
      if (!snippet) continue;
      if (total + snippet.length > TB_TOTAL_MAX) break;
      total += snippet.length;
      out.push({ page_id: pageId, snippet });
    }
    return out;
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    logger?.warn?.(`Textbeleg-Kontext fehlgeschlagen draft=${draft.id}: ${e.message}`);
    return [];
  }
}

// ── Brainstorm-Job ──────────────────────────────────────────────────────────

async function runBrainstormJob(jobId, draftId, knotenId, userEmail) {
  const logger = makeJobLogger(jobId);
  const { buildBrainstormPrompt, SCHEMA_BRAINSTORM } = await getPrompts(userEmail);

  try {
    const draft = getDraftFigure(draftId);
    if (!draft) throw i18nError('job.error.werkstatt.draftMissing');
    if (draft.user_email !== userEmail) throw i18nError('job.error.forbidden');

    const locale = getUser(userEmail)?.language || 'de';
    const found = _findKnoten(draft.mindmap?.data, knotenId);
    if (!found) throw i18nError('job.error.werkstatt.knotenMissing');
    const { pfad: rawPfad, node: zielKnoten } = found;
    const knotenPfad = resolveI18n(rawPfad, locale);
    const existingChildren = (zielKnoten.children || [])
      .map(c => resolveI18n((c.topic || '').trim(), locale))
      .filter(Boolean);
    const mindmapResolved = resolveI18nTree(draft.mindmap, locale);

    const { SYSTEM_FIGUREN_BLOCKS: SYSTEM_FIGUREN, BUCH_KONTEXT } = await getBookPrompts(draft.book_id, userEmail);
    const figuren = _loadBookFiguren(draft, userEmail);
    const orte = _loadBookOrte(draft.book_id, userEmail);
    const beziehungen = _loadBookBeziehungen(draft.book_id, userEmail);
    const plotBeats = _loadFigurPlotBeats(draft, userEmail, logger);
    const motive = _loadFigurMotive(draft, userEmail, logger);

    logger.info(`Brainstorm Start: draft=${draftId} knoten="${knotenPfad}" figuren=${figuren.length} orte=${orte.length} beziehungen=${beziehungen.length} kinder=${existingChildren.length} plotBeats=${plotBeats.length}`);
    updateJob(jobId, { statusText: 'job.werkstatt.brainstorm.aiReply', progress: 10 });

    const tok = { in: 0, out: 0, ms: 0 };
    const result = await aiCall(jobId, tok,
      buildBrainstormPrompt(draft.name, draft.archetype, knotenPfad, mindmapResolved, BUCH_KONTEXT, figuren, orte, existingChildren, beziehungen, plotBeats, motive),
      SYSTEM_FIGUREN,
      10, 95, 1500, 0.3, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_BRAINSTORM,
    );

    if (!Array.isArray(result?.vorschlaege)) throw i18nError('job.error.werkstatt.vorschlaegeMissing');
    const vorschlaege = result.vorschlaege
      .filter(v => v && typeof v.label === 'string' && v.label.trim())
      // Gekappt auf die Topic-Grenze der Draft-Route: das Label wird beim
      // Übernehmen zum Knoten, ein überlanges machte die Figur unspeicherbar.
      .map(v => ({
        label: clampTopic(v.label),
        begruendung: typeof v.begruendung === 'string' ? clampTopic(v.begruendung) : '',
      }));
    // Kein brauchbarer Vorschlag: Fehler statt eines leeren Laufs in der Historie.
    if (!vorschlaege.length) throw i18nError('job.error.werkstatt.vorschlaegeMissing');

    // Wurde die Figur waehrend des Laufs geloescht, scheiterte der Insert am
    // FK mit einer rohen SQLite-Meldung — stattdessen dieselbe Meldung wie beim Start.
    if (!getDraftFigure(draftId)) throw i18nError('job.error.werkstatt.draftMissing');
    // Run-Historisierung: Frontend listet alle Läufe pro Draft (klappbare
    // Sektion); Re-Open lädt result_json, applyBrainstormVorschlag arbeitet
    // weiter — Apply prüft client-seitig, ob knoten_id noch existiert.
    const runId = insertWerkstattRun({
      draftId, bookId: draft.book_id, userEmail,
      kind: 'brainstorm', knotenId, knotenPfad,
      result: { vorschlaege }, model: _modelName(resolveProvider({ userEmail })),
    });
    completeJob(jobId, { vorschlaege, knotenId, knotenPfad, runId, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${vorschlaege.length} Vorschläge für "${knotenPfad}"`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Brainstorm-Fehler draft=${draftId}: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Weltgesetze der Buchwelt (world_facts, Kategorien regel/technik) als Pruefstein
// fuer den Consistency-Check: eine geplante Figur kann Eigenschaften tragen, die in
// dieser Welt nicht moeglich sind (magische Faehigkeit gegen die Magie-Regel, Beruf
// gegen den Technik-Stand). Weder Buchkontext noch Textbelege deckten das ab —
// Buchkontext ist Freitext der Autorin, Textbelege zeigen nur die Prosa der Figur.
//
// Leerer Index heisst „nie analysiert", nicht „regelfreie Welt": ohne Fakten faellt
// der Block im Prompt weg, statt Regelfreiheit zu behaupten. Best-effort.
function _loadWeltgesetze(bookId, userEmail, logger) {
  try {
    if (!worldFactsScanState(bookId, userEmail).scanned) return [];
    // Kein Deckel hier: der Prompt kappt und weist „N von M" aus.
    return listWorldFacts(bookId, userEmail, { kategorien: ['regel', 'technik'] });
  } catch (e) {
    logger?.warn?.(`Weltgesetz-Kontext fehlgeschlagen book=${bookId}: ${e.message}`);
    return [];
  }
}

// ── Consistency-Job ─────────────────────────────────────────────────────────

function _konfliktAktion(k, aktionEnum) {
  const neu = typeof k.neu === 'string' ? clampTopic(k.neu) : '';
  const aktion = aktionEnum.includes(k.aktion) && k.aktion !== 'keine' && neu ? k.aktion : 'keine';
  return { aktion, neu: aktion === 'keine' ? null : neu };
}

async function runConsistencyJob(jobId, draftId, userEmail) {
  const logger = makeJobLogger(jobId);
  const { buildConsistencyPrompt, SCHEMA_CONSISTENCY, CONSISTENCY_AKTION_ENUM } = await getPrompts(userEmail);

  try {
    const draft = getDraftFigure(draftId);
    if (!draft) throw i18nError('job.error.werkstatt.draftMissing');
    if (draft.user_email !== userEmail) throw i18nError('job.error.forbidden');

    const locale = getUser(userEmail)?.language || 'de';
    const mindmapResolved = resolveI18nTree(draft.mindmap, locale);

    const { SYSTEM_FIGUREN_BLOCKS: SYSTEM_FIGUREN, BUCH_KONTEXT } = await getBookPrompts(draft.book_id, userEmail);
    const figuren = _loadBookFiguren(draft, userEmail);
    const orte    = _loadBookOrte(draft.book_id, userEmail);
    const beziehungen = _loadBookBeziehungen(draft.book_id, userEmail);
    // Abgleich gegen die geschriebene Realität der Quell-Figur (nur wenn importiert).
    const eigeneAuftritte = _loadFigurAuftritte(draft.source_figure_id, draft.book_id, userEmail);
    // Cross-Feature: geplante Handlung der Figur (Plot-Beats) für den Bogen-Abgleich.
    const plotBeats = _loadFigurPlotBeats(draft, userEmail, logger);
    const motive = _loadFigurMotive(draft, userEmail, logger);
    // Textbeleg-Erdung: wie die Figur im Manuskript tatsächlich geschrieben ist
    // (semantische Suche über den echten Buchtext). Grundiert den Abgleich
    // „Mindmap-Plan vs. geschriebene Figur".
    const textbelege = await _loadFigurTextbelege(draft, userEmail, logger, jobAbortSignal(jobId));
    // Weltgesetze: was in dieser Welt GILT — der Pruefstein gegen unmoegliche
    // Figureneigenschaften, den Prosa-Belege nicht liefern koennen.
    const weltgesetze = _loadWeltgesetze(draft.book_id, userEmail, logger);

    logger.info(`Consistency Start: draft=${draftId} figuren=${figuren.length} orte=${orte.length} beziehungen=${beziehungen.length} szenen=${eigeneAuftritte.szenen.length} ereignisse=${eigeneAuftritte.ereignisse.length} plotBeats=${plotBeats.length} textbelege=${textbelege.length} weltgesetze=${weltgesetze.length}`);
    updateJob(jobId, { statusText: 'job.werkstatt.consistency.aiReply', progress: 10 });

    const tok = { in: 0, out: 0, ms: 0 };
    const result = await aiCall(jobId, tok,
      buildConsistencyPrompt(draft.name, draft.archetype, mindmapResolved, BUCH_KONTEXT, figuren, orte, beziehungen, eigeneAuftritte, plotBeats, textbelege, weltgesetze, motive),
      SYSTEM_FIGUREN,
      10, 95, 2500, 0.3, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_CONSISTENCY,
    );

    if (!Array.isArray(result?.konflikte)) throw i18nError('job.error.werkstatt.konflikteMissing');
    if (typeof result.fazit !== 'string') throw i18nError('job.error.werkstatt.fazitMissing');

    const konflikte = result.konflikte
      .filter(k => k && typeof k.feld === 'string' && typeof k.problem === 'string')
      // Texte gekappt wie beim Brainstorm: `neu` wird beim Übernehmen zum
      // Topic (lib/draft-mindmap-limits.js), die übrigen bleiben im selben Rahmen.
      .map(k => ({
        feld: clampTopic(k.feld),
        schwere: SEVERITY_ENUM.includes(k.schwere) ? k.schwere : SEVERITY_FALLBACK,
        problem: clampTopic(k.problem),
        vorschlag: typeof k.vorschlag === 'string' ? clampTopic(k.vorschlag) : '',
        // Übernehmbare Mindmap-Änderung: nur mit bekannter Aktion UND Text,
        // sonst 'keine' (die Vorschlagskarte bietet dann kein Übernehmen an).
        ..._konfliktAktion(k, CONSISTENCY_AKTION_ENUM),
      }));

    const fazit = result.fazit.trim();
    if (!getDraftFigure(draftId)) throw i18nError('job.error.werkstatt.draftMissing');
    const runId = insertWerkstattRun({
      draftId, bookId: draft.book_id, userEmail,
      kind: 'consistency',
      // textbelege mitpersistieren → Re-Open eines Laufs zeigt die Belegstellen,
      // gegen die geprüft wurde (klickbar im Panel). Alt-Läufe ohne Feld: leer.
      result: { konflikte, fazit, textbelege },
      model: _modelName(resolveProvider({ userEmail })),
    });
    completeJob(jobId, { konflikte, fazit, textbelege, runId, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${konflikte.length} Konflikte`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Consistency-Fehler draft=${draftId}: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

figurWerkstattRouter.post('/werkstatt-brainstorm', jsonBody, (req, res) => {
  const knotenId = req.body?.knotenId;
  if (req.body?.draftId == null) return res.status(400).json({ error_code: 'DRAFT_ID_REQUIRED' });
  if (!knotenId || typeof knotenId !== 'string') return res.status(400).json({ error_code: 'KNOTEN_ID_REQUIRED' });
  // Besitz + Buch-ACL („editor", weil der Lauf Kosten auf dem Buch verursacht)
  // in einem Vorspann; er antwortet selbst und setzt den Logging-Context.
  const draft = scopedDraft(req, res, req.body.draftId, { minBookRole: 'editor' });
  if (!draft) return;
  const draftId = draft.id;
  const userEmail = draft.user_email; // == sessionEmail(req), von scopedDraft geprueft

  const entityKey = `${draftId}|${knotenId}`;
  const existing = findActiveJobId('werkstatt-brainstorm', entityKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const label = 'job.label.werkstattBrainstormFigur';
  const labelParams = { figur: draft.name };
  const jobId = createJob('werkstatt-brainstorm', draft.book_id, userEmail, label, labelParams, entityKey);
  enqueueJob(jobId, () => runBrainstormJob(jobId, draftId, knotenId, userEmail));
  res.json({ jobId });
});

figurWerkstattRouter.post('/werkstatt-consistency', jsonBody, (req, res) => {
  if (req.body?.draftId == null) return res.status(400).json({ error_code: 'DRAFT_ID_REQUIRED' });
  const draft = scopedDraft(req, res, req.body.draftId, { minBookRole: 'editor' });
  if (!draft) return;
  const draftId = draft.id;
  const userEmail = draft.user_email; // == sessionEmail(req), von scopedDraft geprueft

  const existing = findActiveJobId('werkstatt-consistency', draftId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const label = 'job.label.werkstattConsistencyFigur';
  const labelParams = { figur: draft.name };
  const jobId = createJob('werkstatt-consistency', draft.book_id, userEmail, label, labelParams, draftId);
  enqueueJob(jobId, () => runConsistencyJob(jobId, draftId, userEmail));
  res.json({ jobId });
});

module.exports = {
  _tbSnippet, _loadFigurTextbelege, figurWerkstattRouter, runBrainstormJob, runConsistencyJob, _findKnotenPfad };
