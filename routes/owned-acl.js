'use strict';
// Vorspann für :id-Handler auf user-eigenen Werkstatt-Einträgen (Plot, Motive):
// Entity laden, Besitz (user_email) prüfen, Buch-ACL über guardBook. Gibt die
// Entity zurück oder null — die Fehler-Response ist dann bereits gesendet.
// Pendant zu routes/research-acl.js (bookScope/scopedItem) für die Besitz-Achse.
//
// Der Login-Check steht VOR dem Guard, weil der Besitz über die E-Mail geprüft
// wird, bevor die Buch-ID feststeht — ohne ihn erschiene „nicht angemeldet" als
// 404. Gleicher Code wie der Guard (NOT_LOGGED_IN), kein zweiter error_code.
//
// minRole: `editor` für Mutationen; Lesungen mit der Rolle, die auch die Liste bzw.
// den Job-Start erlaubt.

const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');

function loadOwned(req, res, getFn, notFoundCode, minRole = 'editor') {
  const userEmail = sessionEmail(req);
  if (!userEmail) { res.status(401).json({ error_code: 'NOT_LOGGED_IN' }); return null; }
  const id = toIntId(req.params.id);
  if (!id) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
  const row = getFn(id);
  if (!row || row.user_email !== userEmail) { res.status(404).json({ error_code: notFoundCode }); return null; }
  if (!guardBook(req, res, row.book_id, minRole)) return null;
  return row;
}

module.exports = { loadOwned };
