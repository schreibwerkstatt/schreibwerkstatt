'use strict';
// Verknüpfungen eines Fundstück-Vorschlags (Recherche-Chat) auflösen: aus dem, was
// das Modell nennt ({ art, id | name }), und aus Schlagworten, die genau wie eine
// Figur oder ein Schauplatz des Buchs heissen, werden Ziele in der Form von
// research_item_links ({ target_kind, target_id }). Nur Vorhandenes, nur Eindeutiges:
// ein Name, den zwei Einträge tragen, wird nicht geraten.
// Deep-Doc: docs/recherche-chat.md („Verknüpfungen im Vorschlag").

const { db } = require('./connection');
const { linkTarget, worldEntityStmt } = require('./research-items');

// «art» (Vokabular der Werkzeuge) → research_item_links.target_kind.
const ART_TO_KIND = Object.freeze(Object.assign(Object.create(null), {
  figur: 'figure', ort: 'location', szene: 'scene', beat: 'beat', strang: 'thread',
  kapitel: 'chapter', abschnitt: 'page',
}));
const MAX_LINKS = 12;

const _worldStmts = {
  figure: worldEntityStmt('figure', { extraCols: ['fig_id AS ref_id', 'kurzname'], activeOnly: true }),
  location: worldEntityStmt('location', { extraCols: ['loc_id AS ref_id'] }),
  scene: worldEntityStmt('scene'),
  beat: worldEntityStmt('beat'),
  thread: worldEntityStmt('thread'),
};

const _norm = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Auflöser für ein Buch und einen User; lädt jede Kategorie höchstens einmal. */
function _resolver(bookId, userEmail) {
  const cache = new Map();
  const rows = (kind) => {
    if (!cache.has(kind)) cache.set(kind, _worldStmts[kind].all(bookId, userEmail || null));
    return cache.get(kind);
  };
  const shape = (kind, r) => ({
    target_kind: kind, target_id: r.id, label: r.label || '', ...(r.ref_id ? { ref_id: r.ref_id } : {}),
  });
  const byName = (kind, name) => {
    const n = _norm(name);
    if (!n || !_worldStmts[kind]) return null;
    // Der volle Name geht vor: eine Kurzform darf ihm nicht die Eindeutigkeit nehmen.
    for (const field of ['label', 'kurzname']) {
      const hits = rows(kind).filter(r => _norm(r[field]) === n);
      if (hits.length) return hits.length === 1 ? shape(kind, hits[0]) : null;
    }
    return null;
  };
  const byId = (kind, id) => {
    const raw = String(id ?? '').trim();
    if (!raw) return null;
    if (_worldStmts[kind]) {
      // Figuren und Orte kennt das Modell nur unter ihrer öffentlichen Kennung
      // (fig_id/loc_id); eine nackte Zahl wäre dort geraten.
      const hit = rows(kind).find(r => String(r.ref_id ?? r.id) === raw);
      return hit ? shape(kind, hit) : null;
    }
    const t = linkTarget(kind);
    if (!/^\d+$/.test(raw)) return null;
    const r = db.prepare(`SELECT ${t.pk} AS id, ${t.nameCol} AS label FROM ${t.table} WHERE ${t.pk} = ? AND book_id = ?`)
      .get(Number(raw), bookId);
    return r ? shape(kind, r) : null;
  };
  return { byName, byId };
}

/**
 * @param {{ links?: unknown, tags?: string[] }} input  Modell-Angaben (tags normalisiert)
 * @param {{ bookId: number, userEmail?: string|null }} scope
 * @returns {{ links: Array<{target_kind,target_id,label,ref_id?}>, tags: string[], unresolved: string[] }}
 *   tags ohne die, die zur Verknüpfung wurden; unresolved = Angaben ohne (eindeutiges) Ziel
 */
function resolveProposalLinks({ links, tags = [] }, { bookId, userEmail }) {
  const { byName, byId } = _resolver(bookId, userEmail);
  const out = new Map();
  const unresolved = [];
  const add = (l) => {
    const key = `${l.target_kind}:${l.target_id}`;
    if (!out.has(key) && out.size < MAX_LINKS) out.set(key, l);
    return out.has(key);
  };
  for (const l of Array.isArray(links) ? links : []) {
    if (!l || typeof l !== 'object') continue;
    const kind = ART_TO_KIND[l.art];
    const hit = kind && (byId(kind, l.id) || byName(kind, l.name) || byName(kind, l.id));
    if (!hit || !add(hit)) unresolved.push(`${l.art || '?'} ${l.name || l.id || ''}`.trim().slice(0, 80));
  }
  const restTags = [];
  for (const tag of tags) {
    const fig = byName('figure', tag);
    const ort = byName('location', tag);
    // Heisst beides so, entscheidet nur eine ausdrückliche Verknüpfung des Modells.
    const hit = fig && ort ? [fig, ort].find(h => out.has(`${h.target_kind}:${h.target_id}`)) : (fig || ort);
    if (!hit || !add(hit)) restTags.push(tag);
  }
  return { links: [...out.values()], tags: restTags, unresolved };
}

/** Verknüpfungen des Vorschlags, die der User behält: `keep` = Teilmenge als
 *  `kind:id`-Schlüssel; kein Array → alle. Neue Ziele kommen so nie dazu. */
function keptLinks(links, keep) {
  const all = Array.isArray(links) ? links : [];
  if (!Array.isArray(keep)) return all;
  const want = new Set(keep.map(String));
  return all.filter(l => want.has(`${l.target_kind}:${l.target_id}`));
}

module.exports = { ART_TO_KIND, MAX_LINKS, resolveProposalLinks, keptLinks };
