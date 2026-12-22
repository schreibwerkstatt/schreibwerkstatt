'use strict';
// Log-Spur je Log-Kontext für das Fehler-Tracking: die letzten Log-Zeilen eines
// Requests, Jobs oder Cron-Laufs, die ein Fehler-Event (lib/sentry.js) als
// Breadcrumbs mitnimmt. So zeigt GlitchTip, was vor dem Fehler geschah, ohne
// dass jemand im Prod-Log sucht.
//
// Schlüssel ist das Store-Objekt des ALS-Kontexts (lib/log-context.js): jeder
// `runWithContext` legt eines an (Request in server.js, Job in queue.js, Cron).
// Eine WeakMap räumt die Spur mit dem Kontext selbst ab; ausserhalb eines
// Kontexts wird nichts gepuffert.
//
// Datenschutz: Breadcrumbs verlassen den Server. Darum nur die Meldung, nie der
// Kontext-Slot (E-Mail); E-Mails in der Meldung, Titel in «…» und Suchbegriffe
// werden maskiert (`scrubTrailMessage`). Titel und Namen sind User-Inhalt, wie
// bei `numericParams` in lib/sentry.js.

const MAX_ENTRIES = 30;
const MAX_MESSAGE_LEN = 300;

const _trails = new WeakMap();

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const GUILLEMET_RE = /«[^»]*»/g;
// routes/search.js loggt den Suchtext als JSON-String hinter «Volltext».
const SEARCH_RE = /(Volltext (?:gewählt )?)"(?:[^"\\]|\\.)*"/g;

/** Maskiert User-Inhalt in einer Log-Meldung (pure, testbar). */
function scrubTrailMessage(msg) {
  const s = String(msg ?? '')
    .replace(EMAIL_RE, '[email]')
    .replace(GUILLEMET_RE, '«…»')
    .replace(SEARCH_RE, '$1"…"');
  return s.length > MAX_MESSAGE_LEN ? s.slice(0, MAX_MESSAGE_LEN) + '…' : s;
}

/** Hängt eine Log-Zeile an die Spur des Kontexts `store` (no-op ohne Kontext). */
function record(store, { level, message, scope }) {
  if (!store || typeof store !== 'object') return;
  let arr = _trails.get(store);
  if (!arr) { arr = []; _trails.set(store, arr); }
  arr.push({
    timestamp: Date.now() / 1000,
    level: String(level || 'info'),
    scope: String(scope || 'app'),
    message: scrubTrailMessage(message),
  });
  if (arr.length > MAX_ENTRIES) arr.splice(0, arr.length - MAX_ENTRIES);
}

/** Kopie der Spur des Kontexts `store` (älteste zuerst), leer ohne Kontext. */
function snapshot(store) {
  if (!store || typeof store !== 'object') return [];
  return (_trails.get(store) || []).slice();
}

module.exports = { record, snapshot, scrubTrailMessage, MAX_ENTRIES, MAX_MESSAGE_LEN };
