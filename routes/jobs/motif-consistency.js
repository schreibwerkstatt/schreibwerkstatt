'use strict';
// Motiv-Werkstatt: Consistency-Job (KI-Schicht ueber der Messung).
//
// Zwei Schichten, deren Trennung der Sinn des Features ist:
//   1. lib/motif-consistency.js rechnet deterministisch, was rechenbar ist
//      (Kanten gegen Ist-Verteilung) — kein Modell, keine Kosten, laeuft mit
//      jedem Board-Load ueber GET /motifs/consistency.
//   2. Dieser Job urteilt ueber das, was sich NICHT messen laesst: traegt eine
//      behauptete Beziehung in den Belegstellen? Meinen zwei Motive dasselbe?
//      Greifen die trigger_terms daneben?
// Die Messbefunde gehen als VORBEFUND in den Prompt („verwenden, nicht
// wiederholen") — dieselbe Rahmung wie der Struktur-Check in der Buchbewertung.
//
// Rein rueckwaertsgewandt: liest Katalog + Ist-Index, schreibt NIE in den
// Buchtext und NIE in den Katalog. Ergebnis ist ein Befund fuer die Autorin.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, jsonBody, jobAbortControllers,
  aiCall, getPrompts, getBookPrompts,
  tps, _modelName,
  startBookJob,
} = require('./shared');
const motifsDb = require('../../db/motifs');
const { getBookSettings } = require('../../db/schema');
const { computeMotifFindings, chapterStructure, relFamily } = require('../../lib/motif-consistency');
const { loadMotifBeatLinks } = require('../../lib/motif-beat-links');
const contentStore = require('../../lib/content-store');
const { tServerParams, tnServer } = require('../../lib/i18n-server');
const { motifScoreFloor } = require('../../lib/motif-floor');
const { resolveProvider } = require('../../lib/ai');

// Output-Budget: adaptives Denken (Claude 4.7+/5) zählt gegen max_tokens. Der
// einzige Prod-Lauf (Opus 5.5, 28 Motive) brauchte 6952 von damals 8000 — ein
// etwas grösserer Katalog brach als aiTruncated ab. Gleicher Deckel wie der
// Plot-Check; gezahlt wird nur der echte Output.
const CONSISTENCY_MAX_TOKENS = 48000;

const SEVERITY = ['kritisch', 'stark', 'mittel', 'schwach', 'niedrig'];

// Belegstellen pro Motiv. Wenige und starke: listOccurrences liefert nach
// Cross-Encoder-Relevanz (Rerank) sortiert, die ersten sind die tragfaehigsten —
// der Cosinus allein misst «gleiches Thema», nicht «diese Stelle traegt das Motiv».
// Der Deckel haelt den Prompt klein — drei wortgetreue Stellen sagen ueber ein
// Motiv mehr als dreissig.
const BELEGE_PRO_MOTIV = 3;
const BELEG_MAX_CHARS = 240;

// Belegstellen + Sprungziel aus EINER Lesung je Motiv (listOccurrences liefert
// nach Rerank sortiert, die ersten sind die tragfaehigsten).
//   belege — die staerksten Auszuege fuer den Prompt, mit Rerank-Wert als
//            Konfidenz-Signal (niedrig = nur thematisch aehnlich)
//   ziele  — Sprungziel je Motiv: die staerkste Fundstelle mit einer Seite.
//            Deterministisch aus dem Index gebaut, NICHT aus dem Modelltext — ein
//            Befund soll an eine echte Stelle springen, und ein halluziniertes
//            Sprungziel faellt niemandem auf.
function _belegeUndZiele(motifs, floor) {
  const belege = {};
  const ziele = {};
  for (const m of motifs) {
    if (!m.occurrenceCount) continue;
    const rows = motifsDb.listOccurrences(m.id, floor);
    const clean = rows.slice(0, BELEGE_PRO_MOTIV)
      .map(r => ({
        kapitel: r.chapter_name || null,
        snippet: String(r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, BELEG_MAX_CHARS),
        rerank: r.rerank_score != null ? r.rerank_score : null,
      }))
      .filter(r => r.snippet);
    if (clean.length) belege[m.id] = clean;
    // Abschnitts-Treffer zuerst: nur deren Auszug steht wörtlich auf der Seite und
    // taugt als `snippet` für den Sprung an die Textstelle. Ein Szenen-Treffer
    // führt nur auf den Abschnitt der Szene.
    const pageRow = rows.find(r => r.page_id);
    const row = pageRow || rows.find(r => r.scene_page_id);
    if (row) {
      ziele[m.id] = {
        page_id: row.page_id || row.scene_page_id,
        page_name: row.page_name || null,
        snippet: pageRow ? String(pageRow.snippet || '').trim() || null : null,
      };
    }
  }
  return { belege, ziele };
}

const { textKey: _norm } = require('../../lib/esm-bridge').textKeyUtil();

async function runMotifConsistencyJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  const prompts = await getPrompts(userEmail);
  const { buildMotivConsistencySystemPrompt, buildMotivConsistencyPrompt, SCHEMA_MOTIV_CONSISTENCY } = prompts;
  try {
    const provider = resolveProvider({ userEmail });

    // Score-Floor wie die Konstellation (routes/motifs.js#_motifFloor): die KI muss
    // ueber DIESELBEN Zahlen urteilen, die die Autorin im Graph sieht — sonst meldet
    // sie eine Luecke, die auf dem Bildschirm keine ist.
    const floor = motifScoreFloor();

    updateJob(jobId, { statusText: 'job.phase.motivConsistencyCollect', progress: 5 });
    const graph = motifsDb.getGraph(bookId, userEmail, floor);
    if (!graph.motifs.length) throw i18nError('job.error.motivKatalogLeer');

    // Kapitel-Struktur des ganzen Baums (ueber die Content-Store-Facade) — DIESELBE
    // wie GET /motifs/consistency, inkl. Unterkapitel und ausgeschlossener Kapitel.
    // Sonst waeren die Vorbefunde im Prompt nicht die, die die Autorin sieht, und
    // die K-Nummern im Kapitel-Verlauf verschoben sich.
    const structure = chapterStructure(await contentStore.bookTree(bookId));
    const kapitel = structure.order.map(id => ({ id, name: structure.names.get(id) }));

    // Ist der Index ueberhaupt befuellt? Ungescannt heisst ungeprueft, nicht
    // abwesend — der Prompt bekommt das ausdruecklich gesagt, sonst meldet das
    // Modell fuer jedes Motiv „kommt im Text nicht vor".
    const scanned = motifsDb.hasOccurrences(bookId, userEmail);

    // Deterministische Vorbefunde, in der Buchsprache gerendert. Der Server
    // uebersetzt hier ausnahmsweise selbst: der Text geht in den Prompt, nicht an
    // einen Betrachter — die Locale ist die des Buchs, nicht die des Browsers.
    const settings = getBookSettings(bookId, userEmail);
    const locale = settings?.language || 'de';
    const messbefunde = computeMotifFindings({
      motifs: graph.motifs, relations: graph.relations,
      structure, scanned,
      beatLinks: scanned ? loadMotifBeatLinks(bookId, userEmail, floor) : [],
    });
    // Freitext-Typen (geistNachbar gilt fuer jeden Typ) haben kein Label — dann
    // der Typ selbst statt eines rohen i18n-Keys im Prompt.
    const typLabel = (typ) => (relFamily(typ) ? tServerParams(`motiv.relation.type.${typ}`, null, locale) : typ);
    // Zahlen mit Einheit (f.plural) als gezählter Baustein `{<param>Text}`.
    const countTexts = (f) => Object.fromEntries(Object.entries(f.plural || {})
      .map(([p, unit]) => [`${p}Text`, tnServer(`motiv.check.unit.${unit}`, f.params?.[p], locale)]));
    const vorbefunde = messbefunde.map(f => tServerParams(`motiv.check.${f.code}`, {
      motiv: f.motiv || '', partner: f.partner || '',
      typ: f.typ ? typLabel(f.typ) : '',
      ...(f.params || {}),
      ...countTexts(f),
    }, locale));

    const { belege, ziele } = _belegeUndZiele(graph.motifs, floor);
    const { BUCH_KONTEXT } = await getBookPrompts(bookId, userEmail);

    logger.info(`Motiv-Consistency Start: book=${bookId} motive=${graph.motifs.length} themen=${graph.themes.length} kanten=${graph.relations.length} kapitel=${kapitel.length} belege=${Object.keys(belege).length} vorbefunde=${vorbefunde.length} gescannt=${scanned}`);
    updateJob(jobId, { statusText: 'job.phase.motivConsistencyAi', progress: 12 });

    const tok = { in: 0, out: 0, ms: 0 };
    const result = await aiCall(jobId, tok,
      buildMotivConsistencyPrompt(
        graph.themes, graph.motifs, graph.relations, kapitel, belege,
        vorbefunde, BUCH_KONTEXT, { scanned },
      ),
      buildMotivConsistencySystemPrompt(),
      12, 95, 4000, 0.3, CONSISTENCY_MAX_TOKENS, undefined, SCHEMA_MOTIV_CONSISTENCY,
    );

    if (!Array.isArray(result?.konflikte)) throw i18nError('job.error.motivKonflikteMissing');
    if (typeof result.fazit !== 'string') throw i18nError('job.error.motivFazitMissing');

    // Modell-Output aufs eigene Motiv-Subset validieren: die ID aus dem [#…]-Marker
    // gilt nur, wenn es sie in diesem Buch gibt; sonst ueber den Namen aufloesen
    // (Modelle, die den Marker nicht zurueckgeben) — und sonst uebergreifend.
    const validIds = new Set(graph.motifs.map(m => m.id));
    const idByName = new Map(graph.motifs.map(m => [_norm(m.name), m.id]));

    const konflikte = result.konflikte
      .filter(k => k && typeof k.problem === 'string' && k.problem.trim())
      .map(k => {
        const motiv = typeof k.motiv === 'string' && k.motiv.trim() ? k.motiv.trim() : '—';
        const rawId = k.motiv_id != null ? parseInt(k.motiv_id) : null;
        let motivId = Number.isInteger(rawId) && validIds.has(rawId) ? rawId : null;
        if (motivId == null && motiv !== '—') {
          const byName = idByName.get(_norm(motiv));
          if (byName != null) motivId = byName;
        }
        return {
          motiv,
          motiv_id: motivId,
          quelle: 'ki',
          schwere: SEVERITY.includes(k.schwere) ? k.schwere : 'mittel',
          problem: k.problem.trim(),
          vorschlag: typeof k.vorschlag === 'string' ? k.vorschlag.trim() : '',
          fundstelle: (motivId != null ? ziele[motivId] : null) || null,
        };
      });
    const fazit = result.fazit.trim();

    // Lauf historisieren (best-effort — ein DB-Fehler darf das Ergebnis nicht
    // verschlucken). runId geht in den Payload, damit das Frontend den frischen
    // Lauf ohne Round-Trip als ausgewaehlt markieren kann.
    let runId = null;
    try {
      runId = motifsDb.insertConsistencyRun({
        bookId, userEmail, konfliktCount: konflikte.length,
        result: { konflikte, fazit, scanned }, model: _modelName(provider),
      });
    } catch (e) {
      logger.warn(`Motiv-Consistency-Run-Insert fehlgeschlagen book=${bookId}: ${e.message}`);
    }

    completeJob(jobId, { konflikte, fazit, scanned, runId, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${konflikte.length} Befunde`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Motiv-Consistency Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

const motifConsistencyRouter = express.Router();

motifConsistencyRouter.post('/motif-consistency', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'motif-consistency',
  minRole: 'lektor',
  label: 'job.label.motivConsistency',
  run: (jobId, { bookId, userEmail }) => runMotifConsistencyJob(jobId, bookId, userEmail),
}));

module.exports = { motifConsistencyRouter, runMotifConsistencyJob };
