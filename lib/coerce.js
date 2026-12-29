'use strict';
// Coercion-Atome: Export-Profil-Validierung (PDF und Word) und Zahlfelder der
// DB-Schreibpfade.
//
// Geteilt zwischen lib/pdf-export-defaults.js samt Themen-Untermodulen
// (pdf-export-defaults/*.js) und lib/docx-export-defaults.js. Sie liegen hier
// und nicht dort, weil eine Kopie je Modul genau die Drift erzeugt, gegen die
// die strikte Validierung antritt: ein `num`, das in einem Modul einen leeren
// Wert auf den Default legt und im anderen auf die Untergrenze, ist an der
// Profil-Antwort nicht zu sehen.

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

// Ein geleertes Zahlenfeld (null, '', nur Leerzeichen) ist «nicht gesetzt» und
// faellt auf den Default — Number('') und Number(null) waeren 0 und landeten
// geclampt auf der Untergrenze (gleiche Regel wie lib/heading-style.js).
function num(v, lo, hi, fallback) {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

// Ganzzahl-Felder (Seitenzaehler, dpi): geclampt UND gerundet — eine «2.5» als
// Startnummer ist kein Wert, den der Renderer sinnvoll drucken kann.
function int(v, lo, hi, fallback) {
  return Math.round(num(v, lo, hi, fallback));
}

// Fehlt der Key (undefined) oder ist er kein String, gilt der Default — sonst
// leert eine Teilkonfiguration (Vorlage, Import, alter Client) still Slots wie
// footerCenter '{page}'. Ein explizites '' bleibt '' (bewusst leerer Slot).
function str(v, max = 200, def = '') {
  if (typeof v !== 'string') return def;
  return v.slice(0, max);
}

function enumOf(v, allowed, fallback) {
  return allowed.includes(v) ? v : fallback;
}

function bool(v, fallback) {
  if (typeof v === 'boolean') return v;
  return fallback;
}

function hex(v, fallback) {
  if (typeof v !== 'string') return fallback;
  const s = v.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const r = s[1], g = s[2], b = s[3];
    return ('#' + r + r + g + g + b + b).toLowerCase();
  }
  return fallback;
}

// Optionale Zahl: null/undefined/'' → null (nicht 0), sonst endliche Zahl oder
// null. Für nullable Spalten, in denen «nicht angegeben» und 0 verschieden sind.
function numOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Positive Ganzzahl (Zahl oder Ziffern-String) → Number, sonst null. Strenger als
// parseInt: «3abc», 2.5, true, Objekte fallen durch (Payload-Typprüfung von
// Chat-Vorschlägen und Plot-Order).
function posInt(v) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Wie numOrNull, gerundet auf eine ganze Zahl.
function intOrNull(v) {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
}

// Ländercode ISO 3166-1 alpha-2, klein; alles andere → null.
function landCode(v) {
  const s = String(v || '').trim();
  return /^[A-Za-z]{2}$/.test(s) ? s.toLowerCase() : null;
}

module.exports = { landCode, isObj, num, int, str, enumOf, bool, hex, numOrNull, intOrNull, posInt };
