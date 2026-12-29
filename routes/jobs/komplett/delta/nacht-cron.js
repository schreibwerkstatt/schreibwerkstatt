'use strict';
// Nacht-Cron: Delta-Lauf «Nur Änderungen» für jedes Buch × jeden User, der es bearbeiten darf
// und schon analysiert hat. ABGESCHALTET: lib/cron.js registriert ihn nicht
// (docs/komplett.md «Nacht-Cron»).
//
// Der Lauf hat keinen Auftraggeber, der Kosten oder Fehler sähe. Darum gelten hier alle
// Bedingungen des Dialogs, und ohne Arbeit entsteht kein Job.
const logger = require('../../../../logger');
const appUsers = require('../../../../db/app-users');
const bookAccess = require('../../../../db/book-access');
const contentStore = require('../../../../lib/content-store');
const { effectiveProviderClass } = require('../../../../lib/ai');
const { aiConfigured } = require('../../../../lib/ai/availability');
const { DELTA_FULL_RUN_RATIO } = require('../../../../lib/komplett-scope');
const { loadPageStates, stateBaselineRun } = require('../../../../db/komplett-page-state');
const { timelineOpen } = require('../../../../db/komplett-zeitstrahl-stand');
const { createJob, enqueueJob, findOccupyingKatalogJobId } = require('../../shared');
const { activeStepJob } = require('../scope');
const { detectTextChanges } = require('../textstand');
const { runKomplettDeltaJob } = require('./job');

/** Warum dieses Buch für diesen User heute Nacht nicht läuft; null = einreihen.
 *  Billigstes zuerst: das Buch wird nur gelesen, wenn alles andere passt. */
async function _skipReason(bookId, email) {
  if (!bookAccess.hasBookRole(bookId, email, 'editor')) return 'ohne Schreibrecht';
  if (!loadPageStates(bookId, email).size && !stateBaselineRun(bookId, email)) return 'nie analysiert';
  if (findOccupyingKatalogJobId(bookId, email) || activeStepJob(bookId, email)) return 'Analyse oder Prüfung läuft';
  const c = await detectTextChanges(bookId, email);
  if (!c.changed.length && !c.removedIds.length && !timelineOpen(bookId, email)) return 'unverändert';
  // Ein grosser Umbau kostet fast einen Volllauf: das entscheidet der User im Dialog.
  if (c.changedRatio >= DELTA_FULL_RUN_RATIO) return 'zu viel geändert';
  return null;
}

async function runKomplettDeltaAll() {
  const users = appUsers.listUsers().filter(u => u.status === 'active');
  // Der Abgleich braucht die Cloud-Klasse, je User über sein KI-Profil aufgelöst.
  const ready = users.filter(u => effectiveProviderClass({ userEmail: u.email }) === 'cloud'
    && aiConfigured({ userEmail: u.email }));
  const books = new Map((await contentStore.listBooks(null)).map(b => [b.id, b]));
  const skipped = {};
  let queued = 0;
  for (const { email } of ready) {
    for (const { book_id: bookId } of bookAccess.listBookIdsForUser(email)) {
      const book = books.get(bookId);
      if (!book) continue;
      try {
        const reason = await _skipReason(bookId, email);
        if (reason) { skipped[reason] = (skipped[reason] || 0) + 1; continue; }
        const jobId = createJob('komplett-delta', bookId, email, 'job.label.komplettDeltaBook', { name: book.name });
        // Ohne `scope`: die Prüfungen danach lesen das ganze Buch und bleiben aus.
        enqueueJob(jobId, () => runKomplettDeltaJob(jobId, bookId, book.name, email));
        queued++;
      } catch (e) {
        skipped.Fehler = (skipped.Fehler || 0) + 1;
        logger.error(`Delta-Lauf (Cron): Buch ${bookId} / ${email} nicht eingereiht: ${e.message}`);
      }
    }
  }
  logger.info(`Delta-Lauf (Cron): ${queued} Lauf/Läufe eingereiht, ${users.length - ready.length} User ohne Cloud-Modell oder Key, `
    + `übersprungen: ${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(', ') || 'keine'}.`);
}

module.exports = { runKomplettDeltaAll };
