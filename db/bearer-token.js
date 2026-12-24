'use strict';
// Gemeinsamer Kern der Bearer-Token-Tabellen (api_tokens, device_tokens): Format,
// Hash und die Lese-Regel «aktiv». In der DB steht nur der SHA-256-Hash; das
// Plain-Token gibt es einmal beim Anlegen. Jede Token-Art hat ihren eigenen
// Prefix, damit ein Auth-Pfad fremde Tokens früh abweisen kann.

const crypto = require('crypto');
const { db } = require('./connection');

function hashToken(plain) {
  return crypto.createHash('sha256').update(String(plain || ''), 'utf8').digest('hex');
}

/**
 * @param {object} spec
 * @param {string} spec.prefix   Token-Prefix (`sw_`, `swd_`)
 * @param {string} spec.table    Tabelle mit `token_hash`, `expires_at`, `revoked_at`
 * @param {string} spec.columns  zusätzlich gelesene Spalten der Zeile
 */
function makeBearerTokenKind({ prefix, table, columns }) {
  // Lazy: das Modul kann vor den Migrationen geladen werden.
  let findStmt = null;
  const find = (hash) => (findStmt ||= db.prepare(`
    SELECT ${columns}, expires_at, revoked_at
    FROM ${table}
    WHERE token_hash = ?
  `)).get(hash);

  function generatePlainToken() {
    return prefix + crypto.randomBytes(32).toString('hex');
  }

  // Zeile des Tokens, solange es weder widerrufen noch abgelaufen ist; sonst null.
  function findActiveTokenByPlain(plain) {
    if (!plain || typeof plain !== 'string') return null;
    if (!plain.startsWith(prefix)) return null;
    const row = find(hashToken(plain));
    if (!row) return null;
    if (row.revoked_at) return null;
    if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
    return row;
  }

  return { TOKEN_PREFIX: prefix, generatePlainToken, findActiveTokenByPlain };
}

module.exports = { hashToken, makeBearerTokenKind };
