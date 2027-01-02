'use strict';
// Fensteraufteilung je Konto (app_users.layout_json). Felder und Regeln:
// public/js/shared/layout-fields.js.
const { db } = require('./connection');
const { esmSync } = require('../lib/esm-bridge');
const { parseJsonCol } = require('../lib/json-col');
const { normEmail } = require('../lib/email-norm');

const _fields = () => esmSync('public/js/shared/layout-fields.js');

const _stmtGet = db.prepare('SELECT layout_json FROM app_users WHERE email = ?');
const _stmtSet = db.prepare('UPDATE app_users SET layout_json = ? WHERE email = ?');

/** Gespeicherte Aufteilung, nur verstellte Felder ({} = alles Default). */
function layoutOf(email) {
  const e = normEmail(email);
  return _fields().mergeLayout(e ? parseJsonCol(_stmtGet.get(e)?.layout_json) : null, null);
}

/** Nur die genannten Felder ändern (null = zurück auf Default); `patch` null leert alles.
 *  Feldweise, damit ein zweites Gerät mit altem Stand nur überschreibt, was es verstellt. */
function patchLayout(email, patch) {
  const e = normEmail(email);
  if (!e) return;
  const next = patch === null ? {} : _fields().mergeLayout(layoutOf(e), patch);
  _stmtSet.run(Object.keys(next).length ? JSON.stringify(next) : null, e);
}

module.exports = { layoutOf, patchLayout };
