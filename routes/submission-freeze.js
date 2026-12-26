'use strict';
// Textstand einer Einreichung einfrieren — geteilt von Anlegen/Ändern
// (routes/submissions.js) und dem Verlaufs-Eintrag «nachgereicht»
// (routes/submission-events.js). Doku: docs/einreichungen.md#textstand-einfrieren.
//
// Hält die Baseline-Fassung schon genau diesen Text, verweist die Einreichung auf
// sie statt eine Kopie anzulegen — zehn Agenturen am selben Tag ergeben eine
// Fassung, nicht zehn.
const { sessionEmail } = require('../lib/acl');
const { emitBookMeta } = require('../lib/book-events');
const subs = require('../db/book-submissions');
const snapshots = require('../db/book-snapshots');
const { buildSnapshotPayload, insertPayload, sameAsBaseline } = require('./snapshots/payload');
const logger = require('../logger');

/** Payload der einzufrierenden Fassung — async, darum VOR der Transaktion
 *  gebaut. null = nichts einzufrieren (nicht gewünscht oder leeres Buch). */
async function freezePayload(req, bookId, wanted) {
  if (!wanted) return null;
  try {
    return await buildSnapshotPayload(bookId, req);
  } catch (e) {
    if (e.code === 'BOOK_EMPTY') return null;
    throw e;
  }
}

/** Synchron, innerhalb der Transaktion: Fassung verknüpfen oder neu anlegen.
 *  → { snapshotId, created } (created = eine neue Fassung entstand). */
function linkSnapshot(req, bookId, submission, payload) {
  let snapshotId;
  let created = false;
  if (sameAsBaseline(bookId, payload, { scope: 'tree' })) {
    snapshotId = snapshots.getBaselineSnapshot(bookId).id;
    logger.info(`Einreichung ${submission.id}: Text unverändert seit Fassung ${snapshotId}, verknüpft statt neu eingefroren.`);
  } else {
    snapshotId = insertPayload(bookId, payload, {
      kind: 'manual', label: submission.recipient.slice(0, 120), userEmail: sessionEmail(req),
    }).id;
    created = true;
    logger.info(`Einreichung ${submission.id}: Fassung ${snapshotId} eingefroren.`);
  }
  subs.setSubmissionSnapshot(bookId, submission.id, snapshotId);
  return { snapshotId, created };
}

/** Neue Fassung auch der Fassungen-Karte anderer Tabs/Geräte melden (der
 *  Request selbst meldet nur den Bereich `submissions`, lib/live-writes.js). */
function announceSnapshot(bookId) {
  try { emitBookMeta(bookId, 'fassungen'); } catch { /* Komfort, nie Fehlerquelle */ }
}

module.exports = { freezePayload, linkSnapshot, announceSnapshot };
