// Save-Payload-Aufbau. Reine Funktionen ohne DOM-Zugriff und ohne Side-Effects,
// damit beide Editoren (Normal + Focus) bit-identisch denselben PUT-Body
// erzeugen und das Verhalten isoliert testbar bleibt.
//
// Trennung von der Save-API-Schicht (shared/page-api.js) ist Absicht: hier
// wird beschrieben, *was* gesendet wird, dort *wie* es übertragen wird
// (Offline-Queue, Retry, Conflict-Handling).

import { normalizeForCompare, serverEquivalentForm } from './html-clean.js';

// Vergleicht zwei HTML-Strings nach Anwendung der Vergleichs-Normalform.
// Liefert true, wenn die normalisierten Fassungen byte-identisch sind —
// also keine semantische Änderung vorliegt. Bricht früh bei identischer
// roher Form (häufiger Pfad: User öffnet Edit, klickt Save sofort).
//
// Zweite Stufe: was der Server-Cleaner beim Write noch ändert, ohne den Inhalt
// zu ändern (Rand-NBSP, nackte URL → Link), gleicht `serverEquivalentForm` auf
// beiden Seiten an — sonst gälte der Editor direkt nach einem Save als
// geändert. Vorab ein billiger String-Vergleich ohne Leerraum und `<a>`-Tags:
// weichen schon die ab, ist es eine echte Änderung, und der Pfad parst nichts.
const COARSE_STRIP_RE = /<\/?a\b[^>]*>|&nbsp;|&#160;|[\s\u00a0]+/gi;

export function isNoChange(currentHtml, originalHtml) {
  if (currentHtml === originalHtml) return true;
  const original = normalizeForCompare(originalHtml || '');
  const current = currentHtml || '';
  if (current === original) return true;
  if (current.replace(COARSE_STRIP_RE, '') !== original.replace(COARSE_STRIP_RE, '')) return false;
  return serverEquivalentForm(current) === serverEquivalentForm(original);
}

// Liefert den PUT-Body für /content/pages/:id. Inputs sind reine Strings/
// Werte; kein `this`, kein DOM. `source` muss vom Aufrufer entschieden
// werden — die Lib wählt das nicht selbst, weil sie modus-agnostisch ist.
//
// Erlaubte Quellen (Spiegel von db/page-revisions.js#VALID_SOURCES, ohne
// die nur-Server-Quellen import/conflict):
//   'main'          — Notebook-Editor
//   'focus'         — Focus-Editor
//   'book'          — Buch-Editor (mehrere Pages am Stück)
//   'lektorat-apply'— Lektorat-Korrekturen übernehmen
//   'chat-apply'    — Chat-Vorschlag in Seite einsetzen
//   'review'        — Änderungsvorschlag eines Reviewers übernehmen (Share-Link)
//
// Wirft, wenn html, pageName oder source fehlen/ungültig — Aufrufer dürfen
// sich auf die Pflichtfelder verlassen.
//
// `keepName: true` (Bucheditor): reiner Text-Save, das Feld `name` fehlt im
// Body und der Server lässt `page_name` stehen. Der Bucheditor benennt nicht
// um; ein mitgeschickter Name wäre ein Stand vom Laden und schriebe eine
// Umbenennung von anderswo still zurück (der Stempel-Schutz deckt den Namen
// nicht ab). Ohne `keepName` bleibt `pageName` Pflicht.
const VALID_SOURCES = new Set(['main', 'focus', 'book', 'lektorat-apply', 'chat-apply', 'review']);

// `reason` (optional): welcher Weg den Save ausgelöst hat (autosave, retry,
// outbox …) — nur Diagnose, der Server schreibt es in die PAGE_CONFLICT-Zeile.
export function buildSavePayload({ html, pageName, keepName = false, source, expectedUpdatedAt, reason }) {
  if (typeof html !== 'string') throw new Error('buildSavePayload: html required');
  if (!keepName && !pageName) throw new Error('buildSavePayload: pageName required');
  if (!VALID_SOURCES.has(source)) {
    throw new Error(`buildSavePayload: invalid source ${JSON.stringify(source)}`);
  }
  const payload = {
    html,
    ...(keepName ? {} : { name: pageName }),
    source,
    expected_updated_at: expectedUpdatedAt || null,
  };
  if (reason) payload.save_reason = reason;
  return payload;
}
