// Per-Buch-Persistenz der Filterleisten (localStorage via local-prefs.js).
//
// Ein Filter-Scope beschreibt EINE Filterleiste:
//   { scope, key?, defaults }
//     scope    — Namensteil des localStorage-Schluessels
//                (`sw:filters:<email>:<bookId>:<scope>`). Persistenz-Konstante:
//                aendert er sich, verlieren gespeicherte Filter ihren Anker.
//     key      — Feldname des Filter-OBJEKTS auf dem Host (z.B. 'plotFilters').
//                Fehlt er, liegen die Filterfelder FLACH auf dem Host
//                (z.B. `filterKind` der Recherche-Karte).
//     defaults — Default je Feld; zugleich SSoT der Feldliste. Nur genannte
//                Keys werden gespeichert, restauriert und zurueckgesetzt — ein
//                Feld, das hier fehlt, ist stillschweigend nicht persistent.
//     usageSkip — Felder, die das Nutzungs-Event `filter.use` nicht zählt
//                (filter-usage.js).
//     keepOnViewReset — true: view:reset («Startseite») laesst den Filter und
//                seinen gespeicherten Stand stehen.
//
// Host ist `Alpine.store('catalogUi')` fuer die Katalog-Karten (Figuren, Orte,
// Szenen, Songs, Ereignisse, Kontinuitaet) und die Karten-Komponente selbst fuer
// alle uebrigen Filterleisten (Plot, Weltfakten, Recherche, Quellen, Titel).
//
// Drei Vorgaenge, ueberall dieselben:
//   restore — Defaults setzen, gespeicherte Werte darueberlegen (Buchwechsel,
//             Karten-Mount).
//   reset   — nur Defaults (view:reset); der Watcher schreibt sie danach zurueck,
//             ein Reset raeumt also auch den gespeicherten Stand.
//   persist — bei jeder Mutation, gegen das AKTUELL gewaehlte Buch.
//
// SPRUNG-FILTER: setzt ein Sprung den Filter (Indikator-Plakette, Präsenz-Raster,
// Sprung auf einen Eintrag), markiert er ihn danach mit `markJumpFilter(scope,
// host)`. Solange der Filter unverändert so steht, schreibt persist nichts;
// ändert der User ihn in der Leiste, fällt die Marke und es wird normal
// gespeichert. Schliesst der User die Karte oder klickt er sie erneut an
// (Kachel, Pill, Palette), holt `dropJumpFiltersOf(flag)` den gespeicherten Stand
// zurück. **Why:** sonst stand ein Sprung-Filter beim nächsten normalen Öffnen
// der Karte wieder da — unsichtbar gesetzt, oft mit leerer Liste —, und der
// Klick auf «Recherche» zeigte weiter nur die Einträge eines Abschnitts.

import { getFilters, setFilters } from './local-prefs.js';
import { meterFilterUsage, syncFilterUsage } from './filter-usage.js';

// Scope → { spec, host, email, bookId, flag } (von watchFilterScopes registriert;
// `flag` = Show-Flag der Karte, der die Leiste gehört) und Scope → Marker des
// Sprung-Filters. Scope-Namen sind app-weit eindeutig (Speicherschlüssel).
const _scopes = new Map();
const _jumpMarks = new Map();
const _hostOf = (host) => (typeof host === 'function' ? host() : host);

// Top-Level-Felder des Hosts, die dieser Scope besitzt. Karten-Reset-Payloads
// werden darum bereinigt (siehe card-lifecycle.js) — sonst ueberschriebe der
// Karten-Reset den gerade restaurierten Filterstand mit seinen Defaults.
export function filterScopeKeys(spec) {
  return spec.key ? [spec.key] : Object.keys(spec.defaults);
}

export function ownedFilterKeys(specs) {
  const keys = new Set();
  for (const spec of specs || []) {
    for (const k of filterScopeKeys(spec)) keys.add(k);
  }
  return keys;
}

// Zielobjekt der Filterfelder: das benannte Filter-Objekt oder der Host selbst.
function target(host, spec) {
  return spec.key ? host[spec.key] : host;
}

// Nur die deklarierten Felder auslesen — ein fremdes Feld auf dem Host (bei
// flachen Scopes ist das die ganze Karte) gehoert nicht in den Speicher.
export function readFilterScope(host, spec) {
  const src = target(host, spec);
  const out = {};
  if (!src) return out;
  for (const k of Object.keys(spec.defaults)) out[k] = src[k];
  return out;
}

// Defaults setzen, dann `saved` darueberlegen. In-Place-Mutation: bestehende
// Objekt-Referenzen (Memo-Deps, Template-Bindings) bleiben gueltig.
export function applyFilterScope(host, spec, saved) {
  const dst = target(host, spec);
  if (!dst) return;
  for (const [k, def] of Object.entries(spec.defaults)) {
    dst[k] = (saved && Object.prototype.hasOwnProperty.call(saved, k)) ? saved[k] : def;
  }
}

export function resetFilterScopes(host, specs) {
  for (const spec of specs || []) {
    if (spec.keepOnViewReset) continue;
    _jumpMarks.delete(spec.scope); applyFilterScope(host, spec, null); syncFilterUsage(spec.scope);
  }
}

export function restoreFilterScopes(host, specs, email, bookId) {
  for (const spec of specs || []) {
    _jumpMarks.delete(spec.scope);
    applyFilterScope(host, spec, bookId ? getFilters(email, bookId, spec.scope) : null);
    syncFilterUsage(spec.scope);
  }
}

const _sig = (host, spec) => JSON.stringify(readFilterScope(host, spec));

export function persistFilterScope(host, spec, email, bookId) {
  if (!bookId) return;
  if (_jumpMarks.has(spec.scope)) {
    if (_jumpMarks.get(spec.scope).sig === _sig(host, spec)) return;
    _jumpMarks.delete(spec.scope);
  }
  setFilters(email, bookId, spec.scope, readFilterScope(host, spec));
}

// Den eben von einem Sprung gesetzten Filterstand als vorübergehend markieren
// (nach der Mutation aufrufen). `host` wie beim Watch: Store bzw. Karte. Das
// zurückgegebene Token gehört genau diesem Sprung.
export function markJumpFilter(scope, host) {
  const reg = _scopes.get(scope);
  if (!reg || !host) return null;
  const mark = { scope, sig: _sig(host, reg.spec) };
  _jumpMarks.set(scope, mark);
  syncFilterUsage(scope);
  return mark;
}

function _dropScope(scope, reg) {
  _jumpMarks.delete(scope);
  const bookId = reg.bookId();
  applyFilterScope(_hostOf(reg.host), reg.spec, bookId ? getFilters(reg.email(), bookId, scope) : null);
  syncFilterUsage(scope);
}

// Nur den Marker dieses Sprungs zurücknehmen. Hat inzwischen ein neuerer Sprung
// oder der User den Filter geändert, ist das Token nicht mehr aktuell.
export function dropJumpFilterMark(mark) {
  if (!mark || _jumpMarks.get(mark.scope) !== mark) return false;
  const reg = _scopes.get(mark.scope);
  if (!reg) return false;
  _dropScope(mark.scope, reg);
  return true;
}

// Karte geschlossen oder erneut angeklickt: steht in einer ihrer Leisten noch
// ein Sprung-Filter, den gespeicherten Stand zurückholen (der folgende Watch
// schreibt ihn unverändert zurück). Liefert true, wenn etwas zurückgenommen wurde.
export function dropJumpFiltersOf(flag) {
  let dropped = false;
  for (const [scope, reg] of _scopes) {
    if (reg.flag !== flag || !_jumpMarks.has(scope)) continue;
    _dropScope(scope, reg);
    dropped = true;
  }
  return dropped;
}

// `$watch` je Scope. Objekt-Scopes werden ueber einen Getter gewatcht (Alpine
// vergleicht JSON-serialisiert → deep, also feuert auch eine verschachtelte
// Mutation); flache Scopes pro Feld, weil es dort kein umschliessendes Objekt
// gibt. `ctx` ist die Alpine-Komponente, die `$watch` bereitstellt. `flag`:
// Show-Flag der Karte (Karten-State); Katalog-Scopes tragen es als `spec.flag`.
export function watchFilterScopes(ctx, host, specs, { email, bookId, flag = null }) {
  for (const spec of specs || []) {
    _scopes.set(spec.scope, { spec, host, email, bookId, flag: spec.flag || flag });
    const noteUsage = meterFilterUsage(host, spec, flag);
    const save = () => { persistFilterScope(_hostOf(host), spec, email(), bookId()); noteUsage(); };
    if (spec.key) {
      const get = () => (typeof host === 'function' ? host() : host)[spec.key];
      ctx.$watch(get, save);
    } else {
      for (const field of Object.keys(spec.defaults)) {
        ctx.$watch(() => (typeof host === 'function' ? host() : host)[field], save);
      }
    }
  }
}
