'use strict';
// Naechtlicher Abgleich beider Blog-Syncs (lib/cron.js). Reiht fuer jedes Buch
// mit Verbindung einen Abgleich-Job ein (routes/jobs/sync/reconcile.js): ein
// drueben veroeffentlichter, geplanter oder geloeschter Beitrag kommt so auch
// ohne manuellen Pull/Abgleich in der App an. HubSpot bekommt danach den
// Delta-Pull (`followUp`, routes/jobs/hubspot-sync.js#runHubspotPullJob): ein
// in HubSpot bearbeiteter Entwurf landet so ueber Nacht im Abschnitt, solange
// dort niemand weitergeschrieben hat (sonst Konflikt). Beide laufen in der
// Sync-Kette des Buchs nacheinander. Der Job laeuft unter dem
// Buch-Owner (job_runs braucht einen User; die Verbindung gehoert dem Buch).
// Uebersprungen: Buecher, die nicht (mehr) vom Typ Blog sind, und Buecher, fuer
// die beim Anbieter schon ein Sync laeuft oder wartet (routes.js#syncBusy).

const logger = require('../../../logger');
const { createJob, enqueueJob } = require('../shared');
const { syncBusy } = require('./routes');
const { getOwnerEmail } = require('../../../db/book-access');
const { getBookSettings } = require('../../../db/schema');
const { isBlogBook } = require('../../../lib/buchtyp');

function _providers() {
  // Lazy: blog-sync/hubspot-sync haengen beim Laden ihre Routen an und ziehen
  // den halben Job-Baum nach — der Cron-Import soll das nicht vorziehen.
  const blogs = require('../../../db/blogs');
  const hubspot = require('../../../db/hubspot');
  const { runBlogReconcileJob } = require('../blog-sync');
  const { runHubspotReconcileJob, runHubspotPullJob } = require('../hubspot-sync');
  const wordpress = require('../../../lib/sync/providers/wordpress');
  const hubspotProvider = require('../../../lib/sync/providers/hubspot');
  return [
    { provider: wordpress, type: 'blog-reconcile', label: 'job.label.blogReconcile', listBookIds: blogs.listConnectedBookIds, run: runBlogReconcileJob },
    {
      provider: hubspotProvider, type: 'hubspot-reconcile', label: 'job.label.hubspotReconcile', listBookIds: hubspot.listConnectedBookIds, run: runHubspotReconcileJob,
      // Pull nur nach einem Import: vorher gibt es nichts zu vergleichen.
      followUp: { type: 'hubspot-pull', label: 'job.label.hubspotPull', run: runHubspotPullJob, when: (bookId) => !!hubspot.getConnectionPublic(bookId)?.initialImportDoneAt },
    },
  ];
}

function reconcileAllConnections() {
  let enqueued = 0;
  let skipped = 0;
  for (const p of _providers()) {
    for (const bookId of p.listBookIds()) {
      const owner = getOwnerEmail(bookId);
      if (!owner || !isBlogBook(getBookSettings(bookId, owner)) || syncBusy(p.provider, bookId)) {
        skipped++;
        continue;
      }
      const jobId = createJob(p.type, bookId, owner, p.label, null, bookId);
      enqueueJob(jobId, () => p.run(jobId, bookId, owner));
      enqueued++;
      if (p.followUp && p.followUp.when(bookId)) {
        const pullId = createJob(p.followUp.type, bookId, owner, p.followUp.label, null, bookId);
        enqueueJob(pullId, () => p.followUp.run(pullId, bookId, owner));
        enqueued++;
      }
    }
  }
  logger.info(`Blog-Abgleich (Cron): ${enqueued} Lauf/Läufe eingereiht, ${skipped} übersprungen (kein Owner / kein Blog-Buch / Sync läuft).`);
  return { enqueued, skipped };
}

module.exports = { reconcileAllConnections };
