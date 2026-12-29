'use strict';
// Einzelnes Nachprüfen von Kontinuitäts-Befunden (Knopf «Nachprüfen» in der
// Kontinuitäts-Karte, docs/komplett.md → «Befund nachprüfen»).
//
// Das Modell liest den AKTUELLEN Text: Stelle A, Stelle B und die Abschnitte, die seit
// dem Prüflauf gespeichert wurden (die Korrektur steht oft an dritter Stelle). Kein
// ganzer Prüflauf, kein Katalog — darum Cent- statt Dollarbeträge.
//
// Befunde mit gemeinsamen Abschnitten teilen sich einen Aufruf (`planRecheckBatches`):
// der Buchtext ist fast der ganze Preis, und die geänderten Abschnitte gehören zu jedem
// Befund. Jeder Befund behält sein eigenes Urteil mit eigenem Beleg.
//
// «behoben» erledigt den Befund nur mit einem Beleg, der im mitgegebenen Text
// wörtlich steht (lib/quote-verify.js). Ohne auffindbaren Beleg wird daraus
// «unbelegt» und der Befund bleibt offen — ein Modell, das «passt jetzt» sagt,
// ohne die Stelle zeigen zu können, entscheidet nichts.

const contentStore = require('../../../../lib/content-store');
const { getContinuityIssueForRecheck, saveContinuityIssueRecheck } = require('../../../../db/continuity');
const { normalizeForQuoteMatch, quoteFoundIn } = require('../../../../lib/quote-verify');
const { birthCandidates, resolveBirth } = require('../../../../lib/figure-birth');
const { birthEventsForBook } = require('../../../../lib/figure-years');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, getPrompts, getBookPrompts, tps, htmlToTextForPrompt,
} = require('../../shared');
const { komplettTextOpts } = require('../book-text');

// Deckel des mitgegebenen Texts. A und B kommen immer mit (je bis PAGE_CAP), dann
// die zuletzt geänderten Abschnitte, solange das Gesamtbudget reicht.
const PAGE_CAP = 60000;
const TOTAL_CAP = 160000;
const MAX_CHANGED_PAGES = 4;
// Mehr Befunde je Aufruf sparen kaum noch Text, verdünnen aber die Prüfung je Befund.
const MAX_ISSUES_PER_CALL = 8;

// `textOpts`: dieselbe Sicht auf Nachrichtenverläufe wie der Prüflauf
// (komplett/book-text.js#komplettTextOpts — Zeilenart im Text, Buchsprache),
// sonst urteilte die Nachprüfung über einen Verlauf ohne Absender und Richtung.
async function _pageText(pageId, textOpts) {
  const pd = await contentStore.loadPage(pageId).catch(() => null);
  if (!pd) return null;
  return { id: pd.id, titel: pd.name || '', text: htmlToTextForPrompt(pd.html || '', textOpts).slice(0, PAGE_CAP) };
}

/** Abschnitte eines Befunds als [{ id, rolle }]: A, B, dann seit dem Prüflauf geänderte
 *  (neueste zuerst). `lengthOf(id)` → Zeichenzahl, 0 = leer oder nicht lesbar. */
async function _sectionRefs(issue, pageMetas, lengthOf) {
  const out = [];
  let used = 0;
  const add = async (id, rolle) => {
    if (!id || out.some(o => o.id === id)) return;
    const len = await lengthOf(id);
    if (!len || (used + len > TOTAL_CAP && out.length)) return;
    out.push({ id, rolle });
    used += len;
  };
  await add(issue.page_a_id, 'a');
  // Beide Stellen im selben Abschnitt: er trägt beide Rollen, sonst läse sich B als gestrichen.
  if (issue.page_b_id && issue.page_b_id === out[0]?.id) out.push({ id: issue.page_b_id, rolle: 'b' });
  else await add(issue.page_b_id, 'b');
  const changed = pageMetas
    .filter(m => m.updated_at && m.updated_at > issue.checked_at && m.id !== issue.page_a_id && m.id !== issue.page_b_id)
    .sort((x, y) => (y.updated_at > x.updated_at ? 1 : -1))
    .slice(0, MAX_CHANGED_PAGES);
  for (const m of changed) await add(m.id, 'geaendert');
  return out;
}

/** Befunde auf Aufrufe verteilen. Ein Befund kommt zu dem Aufruf, mit dem er am meisten
 *  Text teilt; ohne gemeinsamen Abschnitt oder über TOTAL_CAP bekommt er einen eigenen.
 *  @param {Array<{ issue, refs: Array<{id, rolle}> }>} entries
 *  @param {Map<number, number>} lengths  Zeichenzahl je Abschnitt */
function planRecheckBatches(entries, lengths) {
  const sum = (ids) => ids.reduce((n, id) => n + (lengths.get(id) || 0), 0);
  const batches = [];
  for (const entry of entries) {
    const ids = [...new Set(entry.refs.map(r => r.id))];
    let best = null, bestShared = 0;
    for (const b of batches) {
      const shared = sum(ids.filter(id => b.pageIds.has(id)));
      if (shared <= bestShared || b.entries.length >= MAX_ISSUES_PER_CALL) continue;
      if (sum([...new Set([...b.pageIds, ...ids])]) > TOTAL_CAP) continue;
      best = b;
      bestShared = shared;
    }
    if (!best) batches.push(best = { entries: [], pageIds: new Set() });
    best.entries.push(entry);
    for (const id of ids) best.pageIds.add(id);
  }
  return batches;
}

/** Abschnitte eines Aufrufs mit ihrer Rolle je Befund, Text frisch gelesen: zwischen
 *  Planung und Aufruf können andere Aufrufe liegen, in denen der Autor weiterschreibt. */
async function _loadSections(batch, textOpts) {
  const out = [];
  for (const id of batch.pageIds) {
    const p = await _pageText(id, textOpts);
    if (!p?.text) continue;
    const rollen = batch.entries.flatMap(({ refs }, i) =>
      refs.filter(r => r.id === id).map(r => ({ befund: i + 1, rolle: r.rolle })));
    out.push({ ...p, rollen });
  }
  return out;
}

function _figurenInfo(bookId, userEmail, figuren) {
  const births = birthEventsForBook(bookId, userEmail);
  return figuren.map(f => {
    const { birth } = resolveBirth(birthCandidates(bookId, userEmail, f, null, births));
    if (!birth) return `${f.name}: Geburtsdatum unbekannt`;
    const datum = [birth.d, birth.m, birth.y].filter(x => x != null).join('.');
    return `${f.name}: geboren ${datum}`;
  });
}

/** Urteil des Modells → gespeichertes Urteil. Pure, damit testbar. */
function judgeRecheck(raw, haystackNorm) {
  const urteil = raw?.urteil;
  if (!['behoben', 'teilweise', 'weiterhin'].includes(urteil)) return null;
  const beleg = String(raw.beleg || '').trim();
  const found = !!beleg && quoteFoundIn(beleg, haystackNorm);
  if (urteil === 'behoben' && !found) {
    return { verdict: 'unbelegt', reason: String(raw.begruendung || ''), beleg, resolve: false };
  }
  return { verdict: urteil, reason: String(raw.begruendung || ''), beleg: found ? beleg : '', resolve: urteil === 'behoben' };
}

async function runKontinuitaetRecheckJob(jobId, bookId, bookName, userEmail, issueIds) {
  const log = makeJobLogger(jobId);
  const prompts = await getPrompts(userEmail);
  const { SYSTEM_KONTINUITAET } = await getBookPrompts(bookId, userEmail);
  const tok = { in: 0, out: 0, ms: 0 };
  const results = new Map(); // issueId → Ergebnis
  try {
    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 2 });
    const pageMetas = await contentStore.listPages(bookId);
    const textOpts = komplettTextOpts(bookId, userEmail);
    const lengths = new Map();
    const lengthOf = async (id) => {
      if (!lengths.has(id)) lengths.set(id, (await _pageText(id, textOpts))?.text.length || 0);
      return lengths.get(id);
    };
    const entries = [];
    for (const id of issueIds) {
      const issue = getContinuityIssueForRecheck(id);
      if (issue) entries.push({ issue, refs: await _sectionRefs(issue, pageMetas, lengthOf) });
    }
    const batches = planRecheckBatches(entries, lengths);
    log.info(`Kontinuität nachprüfen: ${entries.length} Befunde in ${batches.length} Aufrufen (${batches.map(b => b.entries.length).join('+')}).`);
    // Die Liste wächst während des Laufs: ein Befund ohne Urteil wird einzeln nachgefragt.
    for (const batch of batches) {
      const n = batch.entries.length;
      const from = 5 + Math.round((results.size / entries.length) * 90);
      const to = Math.min(95, 5 + Math.round(((results.size + n) / entries.length) * 90));
      updateJob(jobId, {
        statusText: n > 1 ? 'job.phase.kontinuitaetRecheckBatch' : 'job.phase.kontinuitaetRecheck',
        statusParams: { n: results.size + 1, to: results.size + n, total: entries.length },
        progress: from,
      });
      const sections = await _loadSections(batch, textOpts);
      const figuren = new Map(batch.entries.flatMap(e => e.issue.figuren.map(f => [f.id, f])));
      const raw = await aiCall(jobId, tok,
        prompts.buildKontinuitaetRecheckPrompt(bookName, batch.entries.map(e => e.issue), sections,
          _figurenInfo(bookId, userEmail, [...figuren.values()])),
        SYSTEM_KONTINUITAET,
        from, to, 1500 * n, 0.2, 2000 * n, undefined, prompts.buildKontinuitaetRecheckSchema(),
        undefined, null, `Nachprüfen Befund ${batch.entries.map(e => e.issue.id).join(', ')}`,
      );
      if (!Array.isArray(raw?.urteile)) throw i18nError('job.error.recheckVerdictMissing');
      const hay = normalizeForQuoteMatch(sections.map(s => s.text).join('\n'));
      for (const [i, entry] of batch.entries.entries()) {
        const { issue } = entry;
        const v = judgeRecheck(raw.urteile.find(u => Number(u?.befund) === i + 1), hay);
        if (!v) {
          if (n === 1) throw i18nError('job.error.recheckVerdictMissing');
          log.warn(`Befund ${issue.id}: kein Urteil im gemeinsamen Aufruf, wird einzeln nachgefragt.`);
          batches.push({ entries: [entry], pageIds: new Set(entry.refs.map(r => r.id)) });
          continue;
        }
        saveContinuityIssueRecheck(issue.id, v);
        results.set(issue.id, { id: issue.id, verdict: v.verdict, resolved: v.resolve });
        log.info(`Befund ${issue.id} (${issue.typ || '–'}): ${v.verdict}${v.beleg ? '' : ', ohne Beleg'}.`);
      }
    }
    const list = entries.map(e => results.get(e.issue.id));
    const behoben = list.filter(r => r.resolved).length;
    log.info(`Kontinuität nachgeprüft: ${list.length} Befunde, ${behoben} behoben.`);
    completeJob(jobId, { results: list, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `Kontinuität nachgeprüft: ${behoben}/${list.length} behoben`);
  } catch (e) {
    if (e.name !== 'AbortError') log.error(`Fehler Kontinuität nachprüfen: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

module.exports = { runKontinuitaetRecheckJob, judgeRecheck, planRecheckBatches };
