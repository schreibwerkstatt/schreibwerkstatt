// Nutzungs-Event `filter.use` (docs/usage-events.md): welche Filter und
// Ansichts-Schalter benutzt werden. Gemeldet werden nur Leiste, Feld und ob das
// Feld gesetzt oder geleert wurde — nie der Wert, der Suchtext oder eine ID.
//
// Gemerkte Filterleisten (filter-persist.js#watchFilterScopes) sind von selbst
// dabei. Was nicht gemerkt wird, meldet die Karte über `filterUsage` in
// `setupCardLifecycle` an — gleiche Spec-Form { scope, key?, defaults }.
// `usageSkip`: Felder der Spec, die kein Filter sind (Klappung) oder nur eine
// Ableitung eines anderen Felds.
//
// GEZÄHLT WIRD NUR DER USER. Verglichen wird gegen eine Grundlinie, nicht gegen
// den letzten Watch-Lauf: Restaurieren, Reset und Sprung-Filter ziehen sie mit
// `syncFilterUsage` nach, Buchwechsel und unsichtbare Karte tun es im Watch.
// Eine Eingabe zählt erst nach SETTLE_MS Ruhe — Tippen ist ein Event, kurz an
// und wieder aus ist keines.

import { trackUsageEvent } from './usage-event.js';

export const SETTLE_MS = 1500;

// `${scope}|${Felder}` → Zähler. Ein neuer Mount derselben Karte ersetzt seinen.
const _meters = new Map();

const _bookId = () => globalThis.window?.Alpine?.store?.('nav')?.selectedBookId || null;

// Für Leisten mit einer einzigen Setter-Methode statt eines Watch.
export function trackFilterUse(filter, field, isDefault, bookId = undefined) {
  trackUsageEvent('filter.use', { filter, field, action: isDefault ? 'clear' : 'set' }, bookId);
}

function readFields(meter) {
  const host = typeof meter.host === 'function' ? meter.host() : meter.host;
  const src = meter.spec.key ? host?.[meter.spec.key] : host;
  const out = {};
  if (src) for (const f of meter.fields) out[f] = JSON.stringify(src[f] ?? '');
  return out;
}

function rebase(meter) {
  meter.base = readFields(meter);
  meter.book = _bookId();
}

function flush(meter) {
  clearTimeout(meter.timer);
  meter.timer = null;
  const next = meter.pending;
  meter.pending = null;
  if (!next) return;
  const base = meter.base;
  meter.base = next;
  for (const f of meter.fields) {
    if (next[f] === base[f]) continue;
    const isDefault = next[f] === JSON.stringify(meter.spec.defaults[f] ?? '');
    trackFilterUse(meter.spec.scope, f, isDefault, meter.book);
  }
}

function note(meter) {
  if (!meter.base) return; // Karte baut sich noch auf
  if (_bookId() !== meter.book || (meter.flag && !globalThis.window?.__app?.[meter.flag])) {
    flush(meter);
    rebase(meter);
    return;
  }
  meter.pending = readFields(meter);
  clearTimeout(meter.timer);
  meter.timer = setTimeout(() => flush(meter), SETTLE_MS);
}

// Zähler für eine Spec anlegen; liefert die Funktion, die der Watch ruft.
export function meterFilterUsage(host, spec, flag = null) {
  const fields = Object.keys(spec.defaults).filter(f => !(spec.usageSkip || []).includes(f));
  const id = `${spec.scope}|${fields.join(',')}`;
  const old = _meters.get(id);
  if (old) flush(old);
  const meter = { spec, host, fields, flag: spec.flag || flag, base: null, book: null, pending: null, timer: null };
  _meters.set(id, meter);
  // Erst nach dem init() der Karte: es setzt noch gemerkte Vorlieben.
  queueMicrotask(() => { if (!meter.base) rebase(meter); });
  return () => note(meter);
}

// Der jetzige Stand kommt aus dem Code, nicht vom User (nach der Zuweisung
// aufrufen): neue Grundlinie für die Leiste und alle Leisten derselben Karte.
export function syncFilterUsage(scope) {
  const flags = new Set();
  for (const m of _meters.values()) if (m.spec.scope === scope && m.flag) flags.add(m.flag);
  for (const m of _meters.values()) {
    if (m.spec.scope !== scope && !flags.has(m.flag)) continue;
    flush(m);
    rebase(m);
  }
}

// Nicht gemerkte Filterfelder beobachten (setupCardLifecycle `filterUsage`).
export function watchFilterUsage(ctx, host, specs, { flag = null } = {}) {
  for (const spec of specs || []) {
    const run = meterFilterUsage(host, spec, flag);
    const src = () => (typeof host === 'function' ? host() : host);
    if (spec.key) ctx.$watch(() => src()[spec.key], run);
    else for (const f of Object.keys(spec.defaults)) ctx.$watch(() => src()[f], run);
  }
}
