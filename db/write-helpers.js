'use strict';
// Kleine Normalisierer, die sich mehrere Schreibpfade teilen. Bewusst ein
// eigenes Modul: sie werden von Zeitstrahl, Orten, Welt-Fakten, Songs,
// Kontinuitaet und allen Delta-Caches gebraucht — als Kopie pro Domaenen-Modul
// wuerden sie auseinanderdriften, im Facade-Modul waeren sie ein Grund, es am
// Leben zu halten.


// Schreib-Guard für user_email auf den Tabellen mit FK auf app_users(email)
// (job_checkpoints, zeitstrahl_events und die Delta-Caches für Extract, Review,
// Makro-Review, Lektorat, Synonyme, Finetune-Augmentation). Die Spalten tragen
// dort ein NOT NULL DEFAULT '' — ein Leerstring ist aber keine app_users-Zeile,
// der Write liefe also in einen FK-Constraint-Fehler aus dem Prepared Statement,
// der nicht verrät, welcher Aufrufer ohne User-Kontext lief. Deshalb hier hart
// abbrechen statt auf '' zu coalescen. Lese- und Löschpfade behalten das
// Coalescing: dort ist der Effekt ein Cache-Miss bzw. ein No-Op.
function requireUserEmail(userEmail, what) {
  const e = userEmail == null ? '' : String(userEmail).trim();
  if (!e) throw new Error(`${what}: user_email fehlt — Schreibzugriff ohne User-Kontext.`);
  return e;
}

// KI liefert in Listenfeldern (figuren/kapitel/seiten) gelegentlich Objekte
// statt blanker Strings — z.B. `{name: 'Renate', id: 'fig-3'}` oder
// `{name: 'Olten', haeufigkeit: 2}`. Vor dem Persistieren auf String reduzieren,
// damit Renderer nicht "[object Object]" ausgeben.
function toRefString(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const s = v.name || v.titel || v.label || v.fig_id || v.loc_id || v.id;
    return s ? String(s).trim() || null : null;
  }
  return null;
}

// Kapitelname → chapter_id für die Auflösung von KI-Namen. Ein Name, den zwei
// Kapitel tragen, fehlt in der Map: ein Eintrag ohne Kapitel ist sichtbar
// unzugeordnet, ein geratenes Kapitel dagegen still falsch (Filter, Präsenz,
// Kapitelbewertung). `rows` = [{ chapter_id, chapter_name }].
function chapterNameMap(rows) {
  const map = {};
  const ambiguous = new Set();
  for (const r of rows || []) {
    const name = r?.chapter_name;
    if (!name || ambiguous.has(name)) continue;
    if (Object.prototype.hasOwnProperty.call(map, name) && map[name] !== r.chapter_id) {
      delete map[name];
      ambiguous.add(name);
      continue;
    }
    map[name] = r.chapter_id;
  }
  return map;
}

// Prädikat «Eintrag kommt nur in den Kapiteln `keepIds` vor», gebaut aus Bridge-Zeilen
// `{ id, chapter_id }` (figure_appearances, location_chapters). Für den Reconcile der
// Komplettanalyse: ein Eintrag, der nur in ausgefallenen Kapiteln steht, fehlt im Lauf
// ohne Aussage. Ohne Kapitel-Bezug oder ohne ausgefallene Kapitel: false.
function onlyInChapters(rows, keepIds) {
  if (!keepIds?.size) return () => false;
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, []);
    byId.get(r.id).push(r.chapter_id);
  }
  return (id) => {
    const chs = byId.get(id);
    return !!chs?.length && chs.every(c => keepIds.has(c));
  };
}

// Abschnittsname aus einer KI-Antwort → page_id. Die Namen kommen aus dem Prompt-Text
// zurück, aber nicht immer zeichengleich: typografische Anführungszeichen/Apostrophe
// werden gerade (Prod: «I’d dance …» kam als «I'd dance …»), Leerraum und Gross-
// schreibung variieren, mitunter hängt der Markdown-Header davor. Darum erst exakt, dann
// über die Normalform — dort nur bei eindeutigem Treffer.
function normPageRef(v) {
  return String(v ?? '')
    .normalize('NFKC')
    .replace(/^#{1,6}\s+/, '')
    .replace(/[’‘‚‛`´]/g, "'")
    .replace(/[“”„‟«»‹›]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Normalform-Index je Kapitel-Map (Name → page_id, mehrdeutig → null). Gecacht am
// Map-Objekt; wächst die Map danach, wird neu gebaut.
const _normIdx = new WeakMap();
function _normIndex(m) {
  const n = Object.keys(m).length;
  const hit = _normIdx.get(m);
  if (hit && hit.n === n) return hit.idx;
  const idx = new Map();
  for (const [name, id] of Object.entries(m)) {
    const k = normPageRef(name);
    if (!k) continue;
    idx.set(k, idx.has(k) && idx.get(k) !== id ? null : id);
  }
  _normIdx.set(m, { n, idx });
  return idx;
}

// page_id eines Abschnitts namens `name` im Kapitel `chapterId` (null = ohne Kapitel,
// Schlüssel 0 der Map aus routes/jobs/shared/loader.js#idMapsFromContents).
function pageIdInChapter(pageNameToIdByChapter, chapterId, name) {
  const m = pageNameToIdByChapter?.[chapterId ?? 0];
  if (!m || !name) return null;
  if (Object.hasOwn(m, name)) return m[name];
  return _normIndex(m).get(normPageRef(name)) ?? null;
}

// page_id eines Abschnitts namens `name` irgendwo im Buch — nur wenn eindeutig. Ein
// exakter Treffer geht der Normalform vor; ist der exakte Name mehrdeutig, bleibt es dabei.
function pageIdAnywhere(pageNameToIdByChapter, name) {
  if (!pageNameToIdByChapter || !name) return null;
  const maps = Object.values(pageNameToIdByChapter);
  const exact = maps.filter(m => Object.hasOwn(m, name)).map(m => m[name]);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const k = normPageRef(name);
  const norm = [];
  for (const m of maps) {
    const idx = _normIndex(m);
    if (!idx.has(k)) continue;
    const id = idx.get(k);
    if (id == null) return null;
    norm.push(id);
  }
  return norm.length === 1 ? norm[0] : null;
}

// chapter_id eines Kapitelnamens aus einer KI-Antwort (`name`: String oder { name }).
// Ein exakter Treffer geht vor, sonst die Normalform von normPageRef (Apostroph-/
// Anführungszeichen-Varianten, ##-Präfix, Leerraum, Gross/Klein). Zwei Kapitel mit
// derselben Normalform lösen nicht auf — ein geratenes Kapitel wäre still falsch.
function chapterIdByName(chNameToId, name) {
  if (!chNameToId) return null;
  const s = toRefString(name);
  if (!s) return null;
  if (Object.hasOwn(chNameToId, s)) return chNameToId[s] ?? null;
  return _normIndex(chNameToId).get(normPageRef(s)) ?? null;
}

// «Erste Erwähnung» (Songs, Schauplätze, Figuren): der Name ist laut Schema ein Abschnitt
// ODER ein Kapitel. Ein Abschnitt zählt zuerst in den Kapiteln des Eintrags, sonst buchweit
// eindeutig. Heisst auch ein Kapitel so, ist das Kapitel gemeint — ausser der gleichnamige
// Abschnitt liegt darin oder der Eintrag kommt nur in dessen Kapitel vor.
// → { pageId, chapterId }: `chapterId` ist das gemeinte Kapitel, wenn kein Abschnitt passt.
function firstMentionTarget(name, chapterIds, chNameToId, pageNameToIdByChapter) {
  const none = { pageId: null, chapterId: null };
  const n = toRefString(name)?.replace(/^#{1,6}\s+/, '').trim();
  if (!n || !pageNameToIdByChapter) return none;
  const chapterId = chapterIdByName(chNameToId, n);
  if (chapterId != null) {
    const own = pageIdInChapter(pageNameToIdByChapter, chapterId, n);
    if (own) return { pageId: own, chapterId: null };
    if (chapterIds.includes(chapterId)) return { pageId: null, chapterId };
  }
  for (const c of chapterIds) {
    const pageId = pageIdInChapter(pageNameToIdByChapter, c, n);
    if (pageId) return { pageId, chapterId: null };
  }
  if (chapterId != null) return { pageId: null, chapterId };
  return { pageId: pageIdAnywhere(pageNameToIdByChapter, n), chapterId: null };
}

/** page_id der «ersten Erwähnung» oder null. `kapitelRefs`: Namen oder { name }. */
function resolveFirstMentionPageId(name, kapitelRefs, chNameToId, pageNameToIdByChapter) {
  const chapterIds = (kapitelRefs || [])
    .map(k => chapterIdByName(chNameToId, typeof k === 'object' && k ? (k.name ?? k) : k))
    .filter(c => c != null);
  return firstMentionTarget(name, chapterIds, chNameToId, pageNameToIdByChapter).pageId;
}

/** Vergleichsform eines Namens oder Titels: Unicode-Normalform, einfache Leerzeichen, klein. */
function normText(v) {
  return String(v || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

module.exports = {
  normText,
  normPageRef,
  pageIdInChapter,
  pageIdAnywhere,
  firstMentionTarget,
  resolveFirstMentionPageId,
  chapterIdByName,
  onlyInChapters,
  requireUserEmail,
  toRefString,
  chapterNameMap,
};
