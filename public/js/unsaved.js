// Ungespeicherte Eingaben: EIN Verzeichnis für alle Formulare (DESIGN.md
// «Ungespeicherte Eingaben»). Ein Formular meldet sich mit `x-unsaved` an
// seinem Container an, eine Karte mit eigenem Zustand über `registerUnsaved`.
// Aus dem Verzeichnis lesen:
//   - der eine `beforeunload` (Neuladen, Tab zu, Zurück auf eine fremde Seite),
//   - die Update-Politik (app/boot/update-policy.js): kein automatisches
//     Neuladen über Eingaben hinweg,
//   - `settleUnsaved` vor jedem Wechsel INNERHALB der App (Browser-Zurück,
//     Karte, Abschnitt, Buch).
//
// x-unsaved="{ … }":
//   dirty   () => bool — oder stattdessen
//   draft   () => Entwurf, verglichen mit dem Stand beim Öffnen; dazu
//   key     () => was gerade offen ist (null/false = zu). Wechselt er, gilt der
//           Entwurf dieses Moments als neuer Ausgangsstand. `dirty` daneben
//           zählt zusätzlich (z.B. eine gewählte Datei).
//   save    () => speichert. Erfolg heisst: danach nicht mehr dirty.
//   cancel  () => verwirft (Pflicht ausser bei `own`).
//   busy    () => ein Speichern läuft schon — wird abgewartet.
//   ask     true | () => bool: vor dem Speichern fragen (Neuanlage,
//           Einstellungen). Ohne `ask` speichert ein Wechsel still (Inline-Edit,
//           wie der Klick daneben).
//   message i18n-Key der Frage (Default `unsaved.ask`).
//   keep    true: die Eingabe überlebt Karten- und Abschnittswechsel im
//           Karten-State; gefragt wird erst, wenn der Wechsel sie löscht
//           (`reset`: anderes Buch, Ansicht zurückgesetzt).
//   own     true: die Karte behandelt den Wechsel innerhalb der App selbst.

import { registerBusySource } from './app/boot/update-policy.js';

const BUSY_WAIT_MS = 10_000;
const BUSY_TICK_MS = 50;

// Normalform für den Vergleich: Formularfelder wechseln je nach Komponente
// zwischen Zahl und String (numInput, x-model), Checkboxen zwischen Boolean
// und 0/1, leere Felder zwischen null und ''. Ohne Normalisierung meldete
// schon das blosse Laden «ungespeichert».
function _norm(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (Array.isArray(v)) return v.map(_norm);
  if (typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = _norm(v[k]);
    return o;
  }
  return String(v);
}

export const snapshotKey = (v) => JSON.stringify(_norm(v));

const sources = new Set();
let inflight = null;

/** Quelle anmelden; Rückgabe: Abmelde-Funktion. */
export function registerUnsaved(source) {
  sources.add(source);
  return () => sources.delete(source);
}

// Eine Quelle, deren Karte gerade abgebaut wird, darf den Wechsel nicht sperren.
function _call(fn) {
  try { return !!fn?.(); } catch { return false; }
}

export function hasUnsaved() {
  for (const s of sources) if (_call(s.dirty)) return true;
  return false;
}

function _blocking(reset) {
  return [...sources].filter(s => !s.own && (reset || !s.keep) && _call(s.dirty));
}

/** Steht vor einem Wechsel etwas an? Synchron, damit ein Wechsel ohne offene
 *  Eingaben ohne Verzögerung läuft: `if (unsavedBlocks() && !(await settleUnsaved())) return;` */
export function unsavedBlocks({ reset = false } = {}) {
  return !!inflight || _blocking(reset).length > 0;
}

async function _waitIdle(s) {
  const until = Date.now() + BUSY_WAIT_MS;
  while (_call(s.busy) && Date.now() < until) await new Promise(r => setTimeout(r, BUSY_TICK_MS));
}

async function _settleOne(s) {
  // Der Klick, der wegführt, hat ein Inline-Edit oft schon gespeichert.
  await _waitIdle(s);
  if (!_call(s.dirty)) return true;
  const app = window.__app;
  let failed = false;
  if (s.save) {
    if (typeof s.ask === 'function' ? _call(s.ask) : s.ask) {
      const answer = await app.appConfirm({
        message: app.t(s.message || 'unsaved.ask'),
        confirmLabel: app.t('common.save'),
        cancelLabel: app.t('edit.discardEdit'),
      });
      if (answer == null) return false; // Esc/Klick daneben: hier bleiben
      if (!answer) { await s.cancel?.(); return true; }
    }
    try { await s.save(); } catch (e) { console.error('[unsaved] Speichern vor dem Wechsel:', e); }
    await _waitIdle(s);
    if (!_call(s.dirty)) return true;
    failed = true;
  }
  const discard = await app.appConfirm({
    message: app.t(failed ? 'unsaved.saveFailed' : 'unsaved.leave'),
    confirmLabel: app.t('edit.discardEdit'),
    cancelLabel: app.t('unsaved.stay'),
    danger: true,
  });
  if (!discard) return false;
  await s.cancel?.();
  return true;
}

/** Offene Eingaben vor einem Wechsel innerhalb der App klären: speichern,
 *  fragen oder bleiben. false = der Wechsel findet nicht statt. */
export async function settleUnsaved({ reset = false } = {}) {
  while (inflight) if (!(await inflight)) return false;
  inflight = (async () => {
    for (const s of _blocking(reset)) if (!(await _settleOne(s))) return false;
    return true;
  })();
  try { return await inflight; } finally { inflight = null; }
}

/** Eine Aktion, die ein offenes Formular derselben Karte ersetzt (andere Zeile
 *  bearbeiten, «Neu», anderes Profil): erst klären, dann ausführen. Ohne offene
 *  Eingaben läuft sie synchron. */
export function afterUnsaved(fn) {
  if (!unsavedBlocks()) return fn();
  return settleUnsaved().then(ok => (ok ? fn() : undefined));
}

/** Ausgangsstand eines `draft`-Formulars. `sync()` läuft als Alpine-Effect. */
export function draftTracker(cfg) {
  let last;
  let base = null;
  const key = () => (cfg.key ? cfg.key() : true);
  const open = (k) => k != null && k !== false;
  return {
    sync() {
      const k = key();
      if (k === last) return;
      last = k;
      base = open(k) ? snapshotKey(cfg.draft()) : null;
    },
    dirty() {
      const k = key();
      return open(k) && k === last && snapshotKey(cfg.draft()) !== base;
    },
  };
}

export function registerUnsavedDirective() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  registerBusySource(hasUnsaved);
  // Der einzige beforeunload der Formulare. Den Dialogtext setzt der Browser;
  // eigene Dialoge sind hier nicht möglich.
  window.addEventListener('beforeunload', (e) => {
    if (!hasUnsaved()) return;
    e.preventDefault();
    e.returnValue = '';
  });
  window.Alpine.directive('unsaved', (el, { expression }, { evaluate, effect, cleanup }) => {
    const cfg = evaluate(expression);
    let dirty = cfg.dirty;
    if (cfg.draft) {
      const tracker = draftTracker(cfg);
      effect(() => tracker.sync());
      dirty = () => tracker.dirty() || _call(cfg.dirty);
    }
    cleanup(registerUnsaved({ ...cfg, dirty }));
  });
}
