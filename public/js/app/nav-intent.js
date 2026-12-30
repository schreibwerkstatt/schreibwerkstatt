// Navigation der Hauptansicht: die jüngste Absicht gewinnt, und die URL wartet.
//
// Karten-, Abschnitts- und Buchwechsel warten auf Partials und Daten. Wer in
// dieser Zeit etwas anderes wählt, soll dort landen, nicht beim langsameren
// ersten Klick. Jeder Wechsel zieht darum zu Beginn eine Nummer und prüft sie
// nach jedem `await`, bevor er umschaltet.

import { afterViewSwitch, isViewSwitchActive } from './view-switch.js';

// Antwort auf «noch der jüngste?». Wer unter der URL-Sperre überholt wurde,
// vermerkt es: die Adresse steht dann evtl. auf einem Ziel, das nicht offen ist.
// `_navOvertaken` trägt die Nummer, ab der überholt wurde (0 = niemand), damit ein
// Hash-Sprung sich selbst vom älteren Klick unterscheidet, den er überholt hat.
const asker = (app, nr) => () => {
  if (app._navSeq === nr) return true;
  if (app._applyingHash) app._navOvertaken = Math.max(app._navOvertaken || 0, nr + 1);
  return false;
};

/** Neuer Wechsel. Rückgabe: () => bool — ist er noch der jüngste? */
export function claimNav(app) {
  const nr = app._navSeq = (app._navSeq || 0) + 1;
  app._navPageId = null; // der Abschnitt, der gerade aufging, ist überholt
  return asker(app, nr);
}

/** Nur beobachten: () => bool — hat seither niemand einen Wechsel begonnen? */
export function watchNav(app) {
  return asker(app, app._navSeq);
}

/** Sprung zu einer Karte: öffnen, oder (sie steht schon da) nur den Wechsel
 *  überholen, der gerade noch woandershin lädt. */
export function openOrClaim(app, flag, open) {
  if (!app[flag]) return open();
  claimNav(app);
  return null;
}

// `_applyingHash` zählt, wer gerade navigiert, ohne dass Zwischenstände in die
// Adresse dürfen (Hash-Anwendung, zusammengesetzte Sprünge, Start). Ein Zähler,
// kein Schalter: überlappen sich zwei, gäbe der erste sonst die Sperre des
// zweiten frei, oder der zweite stellte einen veralteten Wert wieder her.
export function lockHash(app) {
  if (!app._applyingHash) app._navOvertaken = 0;
  app._applyingHash = (Number(app._applyingHash) || 0) + 1;
}

export function unlockHash(app) {
  app._applyingHash = Math.max(0, (Number(app._applyingHash) || 0) - 1);
  settleOvertaken(app);
}

// Adresse nach einem überholten Wechsel abgleichen. Während eines Zurück/Vorwärts
// schreibt niemand die URL: dann ruft der Router es an dessen Ende auf.
export function settleOvertaken(app) {
  if (app._applyingHash || app._hashJumps > 0 || !app._navOvertaken) return;
  // Lädt der jüngere Wechsel noch, erst danach: gelingt er, steht die Adresse schon
  // richtig, scheitert er, bliebe sie sonst auf dem überholten Ziel.
  if (isViewSwitchActive()) { afterViewSwitch(() => settleOvertaken(app)); return; }
  app._navOvertaken = 0;
  // Überlappende Hash-Sprünge gleicht der Router ab (setup.js#_onHashChange).
  if (!app._hashOverlap) app._updateHash?.();
}
