// Zwei Katalog-Einträge derselben Gattung zusammenführen (Figuren · Szenen ·
// Schauplätze) — der eine Client-Weg für alle Stellen, die eine Quelle in ein Ziel
// aufgehen lassen: die Danger-Zone der Bucheinstellungen (book-settings/merge.js)
// und «Zusammenführen mit …» der Katalog-Karten (book/entity-merge-picker.js, aus
// dem Aktionsmenü jeder Zeile). Das Redundanz-Radar führt Figuren über
// figur-merge.js zusammen (es kennt nur die Zeilen-ID, nicht die fig_id).
//
// Server: POST <url>/merge, Merge-Kern db/entity-merge.js. Die Quelle wird gelöscht,
// ihre Verknüpfungen wandern aufs Ziel. Figuren und Schauplätze bekommen einen
// dauerhaften Alias, Szenen nicht.

import { figurMergeMessage } from './figur-merge.js';
import { sendJson } from '../utils/net.js';
import { tFetchError, tLive } from '../i18n.js';

// Texte über den Root (`window.__app.t`) — wie figur-merge.js.

// Figuren über die Zeilen-ID, wenn beide bekannt sind: eine neue Komplettanalyse
// vergibt die fig_id neu, und unter der alten kann danach eine andere Figur stehen.
function figurMergeBody(s, t, { source, target } = {}) {
  return source?.row_id != null && target?.row_id != null
    ? { source_id: source.row_id, target_id: target.row_id }
    : { source: s, target: t };
}

// Pro Gattung: Endpunkt-Basis, Listen-Feld der GET-Antwort, Namensfeld, Body-
// Schlüssel des POST und das Feld in `Alpine.store('catalog')`. Die `id` ist bei
// Figuren/Schauplätzen die öffentliche TEXT-Kennung (fig_id/loc_id), bei Szenen
// die INTEGER-PK — jeweils genau so, wie der zugehörige GET sie ausliefert.
export const MERGE_KIND_CFG = {
  figur: { list: 'figuren', catalog: 'figuren', nameKey: 'name',  url: (b) => `/figures/${b}`,        body: figurMergeBody },
  szene: { list: 'szenen',  catalog: 'szenen',  nameKey: 'titel', url: (b) => `/figures/scenes/${b}`, body: (s, t) => ({ source_id: Number(s), target_id: Number(t) }) },
  ort:   { list: 'orte',    catalog: 'orte',    nameKey: 'name',  url: (b) => `/locations/${b}`,      body: (s, t, rows) => ({ source: s, target: t, expect_source: rows.source?.row_id, expect_target: rows.target?.row_id }) },
};

export const MERGE_KINDS = Object.keys(MERGE_KIND_CFG);

/** Anzeigename eines Katalog-Eintrags der Gattung. */
export function mergeEntryName(kind, entry) {
  return entry?.[MERGE_KIND_CFG[kind]?.nameKey] || '';
}

/** Rückfrage (appConfirm). `true` = weiter. */
export function confirmEntityMerge(sourceName, targetName) {
  return window.__app.appConfirm({
    message: tLive('merge.confirm', { source: sourceName, target: targetName }),
    confirmLabel: tLive('merge.button'),
    danger: true,
  });
}

/** POST des Merges. Rückgabe = Server-Antwort. Wirft den `sendJson`-Fehler
 *  (status/code/body), dessen `message` schon übersetzt ist (tFetchError). `rows` =
 *  { source, target }: die Katalog-Einträge, wie der User sie sah — Schauplätze schicken
 *  ihre `row_id` als Vorbedingung mit (409 LOCATION_CHANGED), Figuren gehen über sie. */
export async function postEntityMerge(kind, bookId, sourceId, targetId, rows = {}) {
  const cfg = MERGE_KIND_CFG[kind];
  try {
    return await sendJson(`${cfg.url(bookId)}/merge`, 'POST', cfg.body(sourceId, targetId, rows));
  } catch (e) {
    e.message = tFetchError(e);
    throw e;
  }
}

/** Erfolgsmeldung; `src`/`tgt` tragen `name`. */
export function entityMergeMessage(kind, data, src, tgt) {
  if (kind === 'figur') return figurMergeMessage(data, src, tgt);
  // `moved` zählt die umgehängten Zeilen pro Brücke — für den User genügt die Summe.
  const moved = Object.values(data?.moved || {}).reduce((a, n) => a + (Number(n) || 0), 0);
  return tLive('merge.done', { source: src.name, target: tgt.name, n: moved });
}

/** Kataloge nachziehen, damit die gelöschte Quelle aus den Karten verschwindet.
 *  Alle drei: ein Merge hängt Querverweise um (Szenen tragen Figuren und Orte). */
export function reloadCatalogsAfterMerge(bookId) {
  const app = window.__app;
  return Promise.all([app.loadFiguren?.(bookId), app.loadOrte?.(bookId), app.loadSzenen?.(bookId)]);
}
