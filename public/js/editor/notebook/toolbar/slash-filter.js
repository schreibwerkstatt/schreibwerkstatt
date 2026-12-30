// Slash-Menü des Notebook-Editors: Trefferliste ohne DOM und ohne Alpine —
// Ranking nach Suchtext und die Gruppe «Zuletzt». Konsument: toolbar/slash.js.

import { normalizeName } from '../../utils.js';

// Rang eines Eintrags zur Query; kleiner = besser, `null` = kein Treffer.
//   0  Key exakt («zeit», «h2») oder Label beginnt mit der Query
//   1  ein Wort des Labels oder der Key beginnt mit der Query
//   2  ein Suchbegriff (editor.slash.alias.*) beginnt mit der Query
//   3  Teilstring im Label oder im Key
// Suchbegriffe zählen nur am Wortanfang: als Teilstring träfe «x» schon «text»,
// und ein Filter ohne Treffer (der den Schrägstrich als Text stehen lässt)
// käme kaum noch zustande.
//
// Umlaute zählen auch als Grundbuchstabe und als ae/oe/ue («/uberschrift»,
// «/ueber» → Überschrift). Gefaltet wird nur der Eintrag, nie die Query: ein
// getipptes «ü» meint «ü», nicht «Uhrzeit».
const UMLAUT = { ä: 'ae', ö: 'oe', ü: 'ue' };
const FOLDS = [
  (s) => s.toLowerCase(),
  (s) => normalizeName(s),
  (s) => s.toLowerCase().replace(/[äöü]/g, (c) => UMLAUT[c]),
];

function rankOf(it, q) {
  let best = null;
  for (const fold of FOLDS) {
    const r = rankIn({ label: fold(it.label), key: it.key.toLowerCase(), aliases: it.aliases.map(fold) }, q);
    if (r !== null && (best === null || r < best)) best = r;
  }
  return best;
}

function rankIn({ label, key, aliases }, q) {
  if (key === q || label.startsWith(q)) return 0;
  if (key.startsWith(q) || label.split(/[\s/()+-]+/).some((w) => w.startsWith(q))) return 1;
  if (aliases.some((a) => a.startsWith(q))) return 2;
  if (label.includes(q) || key.includes(q)) return 3;
  return null;
}

/**
 * Gefilterte, sortierte Trefferliste. Gruppen bleiben zusammenhängend (die
 * Listbox besteht aus `role="group"`-Blöcken): zuerst die Gruppe mit dem
 * besten Treffer, darin die Einträge nach Rang, bei Gleichstand in der
 * Reihenfolge von SLASH_ITEMS. Ein führendes Leerzeichen ist kein Treffer —
 * «/ » war Text, kein Befehl.
 */
export function rankSlashItems(items, query) {
  const raw = String(query || '');
  if (/^\s/.test(raw)) return [];
  const q = raw.trimEnd().toLowerCase();
  if (!q) return items.slice();
  const hits = [];
  items.forEach((it, order) => {
    const rank = rankOf(it, q);
    if (rank !== null) hits.push({ it, rank, order });
  });
  const groupBest = new Map();
  const groupFirst = new Map();
  for (const h of hits) {
    const g = h.it.group;
    groupBest.set(g, Math.min(groupBest.get(g) ?? Infinity, h.rank));
    if (!groupFirst.has(g)) groupFirst.set(g, h.order);
  }
  hits.sort((a, b) => {
    const ga = a.it.group, gb = b.it.group;
    if (ga !== gb) {
      return (groupBest.get(ga) - groupBest.get(gb)) || (groupFirst.get(ga) - groupFirst.get(gb));
    }
    return (a.rank - b.rank) || (a.order - b.order);
  });
  return hits.map((h) => h.it);
}

// ── Zuletzt benutzt ─────────────────────────────────────────────────────────
// Pro Browser (localStorage), nicht pro Buch: es geht um die Handgriffe des
// Schreibenden, nicht um den Text.
export const SLASH_RECENT_KEY = 'slash:recent';
export const SLASH_RECENT_MAX = 3;

export function readSlashRecent() {
  try {
    const v = JSON.parse(localStorage.getItem(SLASH_RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((k) => typeof k === 'string') : [];
  } catch { return []; }
}

export function rememberSlashRecent(key) {
  try {
    const next = [key, ...readSlashRecent().filter((k) => k !== key)].slice(0, SLASH_RECENT_MAX);
    localStorage.setItem(SLASH_RECENT_KEY, JSON.stringify(next));
  } catch { /* gesperrt/voll: ohne «Zuletzt» */ }
}

/** Kopien der zuletzt gewählten (und hier verfügbaren) Einträge als Gruppe
 *  `recent` vor der vollen Liste. Nur ohne Filtertext. */
export function withRecent(items, recentKeys, groupLabel) {
  const byKey = new Map(items.map((it) => [it.key, it]));
  const recent = recentKeys.map((k) => byKey.get(k)).filter(Boolean)
    .map((it) => ({ ...it, group: 'recent', groupLabel }));
  return recent.length ? [...recent, ...items] : items;
}
