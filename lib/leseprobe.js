'use strict';
// Leseprobe: der Anfang des Buchs für eine Einreichung — «die ersten N Kapitel»
// oder «die ersten N Normseiten», geschnitten nur an Abschnittsgrenzen.
// Konsumenten: routes/jobs/shared/export-scope.js (Word- und PDF-Export-Job).
// Doku: docs/word-export.md#leseprobe.
//
// Arbeitet auf den Gruppen aus lib/load-contents.js (Buch-Scope, Lesereihenfolge,
// Vorfahren ohne eigenen Abschnitt als Überschriften-Gruppe).

const { htmlToPlainText } = require('./html-text');
const { NORMSEITE_CHARS } = require('./normseite');

const UNITS = ['chapters', 'normseiten'];
const MAX_N = 5000;

/**
 * Request-Wert normalisieren. `null`/`undefined` → keine Leseprobe (null);
 * ungültig → undefined (Aufrufer antwortet 400).
 * @returns {{ unit: 'chapters'|'normseiten', n: number } | null | undefined}
 */
function parseLeseprobe(raw) {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') return undefined;
  const unit = UNITS.includes(raw.unit) ? raw.unit : null;
  const n = Number(raw.n);
  if (!unit || !Number.isInteger(n) || n < 1 || n > MAX_N) return undefined;
  return { unit, n };
}

// Zeichen eines Abschnitts wie page_stats.chars (lib/page-style-index.js#computeStats),
// damit die Leseprobe dieselben Normseiten zählt wie Exposé und Statistik.
function _pageChars(entry) {
  return htmlToPlainText(entry?.pd?.html || '').length;
}

// Oberstes Kapitel einer Gruppe: Kette über parent_chapter_id, soweit die
// Eltern in den Gruppen vorkommen (Buch-Scope: alle Vorfahren sind dabei).
function _rootOf(chapter, byId) {
  let cur = chapter;
  const seen = new Set();
  while (cur.parent_chapter_id != null && byId.has(cur.parent_chapter_id) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parent_chapter_id);
  }
  return cur.id;
}

// Erste N oberste Kapitel samt Unterkapiteln; kapitellose Abschnitte davor
// (Prolog) kommen mit, alles nach dem N-ten Kapitel fällt weg. Ein Buch ohne
// Kapitel hat nichts zu zählen und bleibt ganz.
function _byChapters(groups, n) {
  const byId = new Map(groups.filter(g => g.chapter).map(g => [g.chapter.id, g.chapter]));
  if (!byId.size) return groups;
  const roots = [];
  let end = 0;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!g.chapter) {
      if (!roots.length) end = i + 1;
      continue;
    }
    const root = _rootOf(g.chapter, byId);
    if (!roots.includes(root)) {
      if (roots.length === n) break;
      roots.push(root);
    }
    end = i + 1;
  }
  return groups.slice(0, end);
}

// Ganze Abschnitte, solange die Summe N Normseiten nicht übersteigt; der erste
// Abschnitt kommt immer mit, auch wenn er allein länger ist. Überschriften-
// Gruppen (Kapitel ohne eigenen Abschnitt) kommen nur mit, wenn danach noch ein
// Abschnitt folgt — sonst stünde am Ende eine leere Kapitelüberschrift.
function _byNormseiten(groups, n) {
  const limit = n * NORMSEITE_CHARS;
  const out = [];
  const pendingHeads = [];
  let total = 0;
  let taken = 0;
  for (const g of groups) {
    if (!g.pages?.length) { pendingHeads.push(g); continue; }
    const pages = [];
    for (const entry of g.pages) {
      const chars = _pageChars(entry);
      if (taken > 0 && total + chars > limit) break;
      pages.push(entry);
      total += chars;
      taken++;
    }
    if (!pages.length) break;
    out.push(...pendingHeads.splice(0), { ...g, pages });
    if (pages.length < g.pages.length) break;
  }
  return { groups: out, chars: total };
}

/**
 * Gruppen auf die Leseprobe kürzen.
 * @param {Array} groups  Buch-Scope-Gruppen aus loadContents
 * @param {{ unit, n }} spec  aus parseLeseprobe
 * @returns {{ groups: Array, pages: number, chars: number }}
 */
function leseprobeGroups(groups, spec) {
  if (!Array.isArray(groups) || !spec) return { groups, pages: 0, chars: 0 };
  if (spec.unit === 'normseiten') {
    const r = _byNormseiten(groups, spec.n);
    return { groups: r.groups, pages: r.groups.reduce((s, g) => s + (g.pages?.length || 0), 0), chars: r.chars };
  }
  const out = _byChapters(groups, spec.n);
  let chars = 0;
  let pages = 0;
  for (const g of out) for (const e of g.pages || []) { chars += _pageChars(e); pages++; }
  return { groups: out, pages, chars };
}

// Word-Profil für die Leseprobe: kein Verzeichnis, keine Titelei-Bausteine
// ausser der Titelseite, kein Anhang (Vita/Impressum hinten) — die Probe ist der
// Textanfang, die Vita liegt der Einreichung separat bei.
function leseprobeDocxConfig(config) {
  const fm = { ...(config?.frontmatter || {}) };
  for (const k of ['dedication', 'imprint', 'copyright', 'frontMatter', 'authorBio']) {
    if (k in fm) fm[k] = false;
  }
  return { ...config, frontmatter: fm, toc: { ...(config?.toc || {}), mode: 'none' } };
}

module.exports = { parseLeseprobe, leseprobeGroups, leseprobeDocxConfig, LESEPROBE_UNITS: UNITS, LESEPROBE_MAX_N: MAX_N };
