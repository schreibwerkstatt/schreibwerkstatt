'use strict';
// Der Vorspann jedes buch-skopierten Job-POSTs an EINER Stelle:
//
//   1. book_id validieren            → 400 BOOK_ID_REQUIRED
//   2. Buch-ACL (guardBook)          → 401/403, setzt den Log-Context
//   3. optionale Vorbedingung        → 400 <error_code> (z.B. EMBED_DISABLED)
//   4. Dedup: laufender Job desselben (type, dedupId, User) → { jobId, existing: true }
//   5. createJob + enqueueJob        → { jobId }
//
// Die Dedup-ID ist immer ein String (default: die book_id) — `findActiveJobId`
// und `createJob` sehen denselben Wert, eine Route kann nicht mit Zahl prüfen
// und mit String anlegen.
//
// Routen mit Sonderlogik (Buch aus Seite/Kapitel ableiten, Namen nachladen,
// Mehrbuch-Scope) bleiben handgeschrieben — der Helfer deckt nur das Muster ab,
// das er wörtlich ersetzt.

const { requireBook, sessionEmail } = require('../../../lib/acl');
const { findActiveJobId, findOccupyingKatalogJobId, createJob } = require('./jobs');
const { enqueueJob } = require('./queue');

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {object} opts
 * @param {string} opts.type                 Job-Typ
 * @param {string} opts.minRole              Buch-Mindestrolle für guardBook
 * @param {*}      [opts.bookId]             Roh-ID (Default: req.body.book_id)
 * @param {string} [opts.missingCode]        error_code bei fehlender/ungültiger ID —
 *        Client-Vertrag je Route (docs/clients.md), daher nicht vereinheitlicht
 * @param {(bookId:number)=>string|number} [opts.dedupId]  Default: die book_id
 * @param {string} opts.label                i18n-Key des Job-Labels
 * @param {object|null} [opts.labelParams]
 * @param {(bookId:number, userEmail:string|null)=>string|{status:number,error_code:string}|null} [opts.precheck]
 *        liefert einen error_code (400), eine fertige Fehlerantwort `{ status, error_code, …rest }`
 *        (z.B. 409 mit der ID des blockierenden Jobs) oder null
 * @param {(jobId:string, ctx:{bookId:number,userEmail:string})=>any} opts.run
 */
function startBookJob(req, res, {
  type, minRole, bookId = req.body?.book_id, missingCode = 'BOOK_ID_REQUIRED', dedupId = null,
  label, labelParams = null, precheck = null, run,
}) {
  const id = requireBook(req, res, bookId, minRole, missingCode);
  if (!id) return;
  const userEmail = sessionEmail(req);
  if (precheck) {
    const code = precheck(id, userEmail);
    if (typeof code === 'string') return res.status(400).json({ error_code: code });
    if (code) {
      const { status = 400, ...body } = code;
      return res.status(status).json(body);
    }
  }
  const dedup = String(dedupId ? dedupId(id) : id);
  const existing = findActiveJobId(type, dedup, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });
  const jobId = createJob(type, id, userEmail, label, labelParams, dedup);
  enqueueJob(jobId, () => run(jobId, { bookId: id, userEmail }));
  res.json({ jobId });
}

/** Vorbedingung der Jobs, die den Katalog der Komplettanalyse lesen (Alters-Analyse,
 *  Schulweg-, Berufsweg-Vorschlag): läuft für Buch + User eine Komplettanalyse (voll oder nur Änderungen), schreibt
 *  sie Figurenstamm und Zeitstrahl gerade neu → 409 mit ihrer Job-ID statt eines Laufs
 *  auf halbem Stand. Steht der Schritt in ihrem Umfang, reiht sie den Job danach selbst
 *  ein (komplett/pruef-jobs.js). Dieselbe Antwort wie komplett/index.js#_komplettDedup. */
function komplettRunningPrecheck(bookId, userEmail) {
  const komplettId = findOccupyingKatalogJobId(bookId, userEmail);
  return komplettId
    ? { status: 409, error_code: 'KOMPLETT_ANALYSIS_RUNNING', jobId: komplettId, params: { jobId: komplettId } }
    : null;
}

module.exports = { startBookJob, komplettRunningPrecheck };
