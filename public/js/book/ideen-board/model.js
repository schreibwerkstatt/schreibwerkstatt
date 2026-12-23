// Pure Rechnung des Ideen-Boards: aus dem Baum die Bahnen-Reihenfolge, aus den
// Ideen die belegten Bahnen und ihre Status-Spalten.
//
// Ohne Alpine, ohne fetch, ohne `this` — damit die Gruppierung testbar ist
// (tests/unit/ideen-board.test.mjs) und die Karte nur noch State haelt.

import { IDEE_STATUSES, ideeStatus, ideeLaneKey, LANE_BOOK, compareIdeeManual, soleChapterPages, isIdeeOverdue } from '../ideen-shared.js';
import { compareText } from '../../i18n.js';
import { searchFold } from '../tree/search.js';

export { compareIdeeManual };

export const LANE_UNKNOWN = 'unknown:0';

/**
 * Bahnen-Reihenfolge aus `$store.nav.tree`.
 *
 * Die ORDNUNG der Bahnen kommt aus dem Baum und nicht aus der Ideen-Abfrage:
 * der Baum ist die SSoT der Buch-Reihenfolge (book_order-Overlay), eine
 * `ORDER BY position` im Ideen-SQL waere eine zweite, stillschweigend
 * abweichende Sortierung.
 *
 * Pro Kapitel entsteht zuerst die Kapitel-Bahn (Ideen, die am Kapitel als
 * Ganzem haengen), danach die Bahnen seiner Seiten. Der Baum ist flach und
 * depth-first, Unterkapitel folgen also hinter den Seiten ihres Elternkapitels;
 * `parentId` haelt die Kette fest, an der Sichtbarkeit, Faltung und
 * Kapitel-Filter den ganzen Teilbaum erfassen. Solo-Seiten (Seiten ohne
 * Kapitel) stehen im Baum als Pseudo-Kapitel und ergeben nur ihre Seiten-Bahn —
 * eine Kapitel-Bahn dafuer waere eine Bahn fuer ein Kapitel, das es nicht gibt.
 *
 * Ganz oben steht die Buch-Bahn: Ideen ohne Anker, die noch auf ihre Zuordnung
 * warten. Sie erscheint wie eine Seiten-Bahn nur, wenn sie belegt ist; den
 * Anker loest ohne sie der Picker («Ganzes Buch»).
 *
 * Einabschnitts-Kapitel (genau ein Abschnitt, keine Unterkapitel) ergeben EINE
 * Bahn: Kapitel und Abschnitt sind derselbe Ort, eine Kapitelzeile mit einer
 * einzigen Abschnittszeile darunter waere Hierarchie ohne Inhalt. Die Bahn ist
 * die des Abschnitts (`page:<id>`, kanonischer Anker — Drop und Neuanlage
 * schreiben `page_id`, wie die Chat-Vorschlaege), traegt den Kapitelnamen und
 * fuehrt den Kapitel-Anker als Alias (`aliases`), damit Ideen am Kapitel in
 * derselben Bahn stehen. `merged` markiert sie fuer Filter und Picker.
 */
export function buildLaneOrder(tree) {
  const lanes = [{ key: LANE_BOOK, kind: 'book', id: 0, label: '', chapterId: null, chapterLabel: '', depth: 1 }];
  const sole = soleChapterPages(tree);
  for (const node of (tree || [])) {
    if (node.solo) {
      const p = (node.pages || [])[0];
      if (p) lanes.push({ key: `page:${p.id}`, kind: 'page', id: p.id, label: p.name || '', chapterId: null, chapterLabel: '', depth: 1 });
      continue;
    }
    if (sole.has(node.id)) {
      const p = node.pages[0];
      lanes.push({
        key: `page:${p.id}`, kind: 'page', id: p.id, label: node.name || p.name || '',
        chapterId: node.id, chapterLabel: node.name || '', depth: node.depth || 1,
        parentId: node.parent_id ?? null, merged: true, aliases: [`chapter:${node.id}`],
      });
      continue;
    }
    lanes.push({
      key: `chapter:${node.id}`, kind: 'chapter', id: node.id, label: node.name || '',
      chapterId: node.id, chapterLabel: node.name || '', depth: node.depth || 1,
      parentId: node.parent_id ?? null,
    });
    for (const p of (node.pages || [])) {
      lanes.push({
        key: `page:${p.id}`, kind: 'page', id: p.id, label: p.name || '',
        chapterId: node.id, chapterLabel: node.name || '', depth: (node.depth || 1) + 1,
      });
    }
  }
  return lanes;
}

/**
 * Bahn-Key einer Idee: der Key ihres Ankers, ausser er ist Alias einer
 * zusammengelegten Bahn (Einabschnitts-Kapitel) — dann deren Key. Liefert
 * `(idee) => key`; ohne `laneOrder` gilt der rohe Anker.
 */
export function laneKeyResolver(laneOrder) {
  const alias = new Map();
  for (const l of (laneOrder || [])) for (const a of (l.aliases || [])) alias.set(a, l.key);
  return (ideeOrKey) => {
    const k = typeof ideeOrKey === 'string' ? ideeOrKey : ideeLaneKey(ideeOrKey);
    return alias.get(k) || k;
  };
}

/** Alle Anker-Keys, die eine Bahn im Baum haben — eigene Keys und Aliasse. */
export function laneKeySet(laneOrder) {
  const out = new Set();
  for (const l of (laneOrder || [])) {
    out.add(l.key);
    for (const a of (l.aliases || [])) out.add(a);
  }
  return out;
}

// Kapitel-Id → Bahn, die dieses Kapitel vertritt: die Kapitel-Bahn oder die
// zusammengelegte Bahn eines Einabschnitts-Kapitels (traegt dessen parentId).
function chapterLaneMap(laneOrder) {
  const out = new Map();
  for (const l of (laneOrder || [])) {
    if (l.kind === 'chapter') out.set(l.id, l);
    else if (l.merged) out.set(l.chapterId, l);
  }
  return out;
}

// Kapitel-Id einer Bahn aus chapterLaneMap.
const chapterIdOf = (l) => (l.kind === 'chapter' ? l.id : l.chapterId);

/**
 * Reihenfolge der Karten INNERHALB einer Zelle — gewaehlt PRO SPALTE
 * (`columnSort`, Map Stufe → `{ by, dir }`). Fehlt eine Stufe in der Map, gilt
 * die urspruengliche Position (`manual`: `sort_order`, compareIdeeManual) — der
 * Reset einer Spalte entfernt ihren Eintrag, statt `manual` hineinzuschreiben,
 * damit „nie umsortiert" und „zurueckgesetzt" derselbe Zustand sind.
 * `created` sortiert nach Erstellzeit, `title` nach dem Text (Ideen haben
 * keinen eigenen Titel), `due` nach der Fälligkeit, alle mit umkehrbarer
 * Richtung; `manual` kennt keine. Ideen ohne Termin stehen bei `due` in BEIDEN
 * Richtungen hinten — «ohne Termin» ist kein besonders früher oder später Tag.
 * Gleichstand faellt auf die id, damit die Reihenfolge stabil bleibt.
 */
export const IDEE_SORT_KEYS = ['created', 'title', 'due'];
export const IDEE_SORT_MANUAL = 'manual';

/** Sortierung einer Spalte; ohne gueltigen Eintrag die manuelle Position. */
export function columnSortOf(columnSort, status) {
  const e = columnSort?.[status];
  if (!e || !IDEE_SORT_KEYS.includes(e.by)) return { by: IDEE_SORT_MANUAL, dir: 'asc' };
  return { by: e.by, dir: e.dir === 'desc' ? 'desc' : 'asc' };
}

/**
 * Klick auf ein Sortier-Kriterium einer Spalte: dasselbe Kriterium noch einmal
 * kehrt die Richtung um, ein anderes beginnt aufsteigend. `null` als Kriterium
 * setzt die Spalte auf ihre urspruengliche Position zurueck. Liefert immer eine
 * NEUE Map (der Board-Memo vergleicht per Identitaet, und die Scope-Defaults
 * sind ein geteiltes Objekt).
 */
export function nextColumnSort(columnSort, status, by) {
  const next = { ...(columnSort || {}) };
  if (!IDEE_SORT_KEYS.includes(by)) { delete next[status]; return next; }
  const cur = columnSortOf(columnSort, status);
  next[status] = { by, dir: cur.by === by && cur.dir === 'asc' ? 'desc' : 'asc' };
  return next;
}


/**
 * Neue manuelle Reihenfolge einer Zelle nach einem Drop.
 *
 * `cellIds` ist der GANZE Zellbestand in manueller Reihenfolge — auch die Ideen,
 * die der Textfilter gerade ausblendet. `domIds` ist, was die Zelle nach dem
 * Drop zeigt. Ein Drag verschiebt genau eine Karte; die anderen behalten ihre
 * relative Lage. Darum wird die gezogene Idee nur vor ihren sichtbaren
 * Nachfolger gesetzt (ohne Nachfolger hinter ihren Vorgaenger, sonst ans Ende) —
 * eine ausgeblendete Idee wandert so nie mit und verliert ihren Platz nicht.
 */
export function cellOrderAfterDrop(cellIds, domIds, draggedId) {
  const rest = (cellIds || []).filter(id => id !== draggedId);
  const at = (domIds || []).indexOf(draggedId);
  if (at < 0) return rest;
  const next = domIds[at + 1];
  const prev = domIds[at - 1];
  let pos = next != null ? rest.indexOf(next) : -1;
  if (pos < 0) {
    const p = prev != null ? rest.indexOf(prev) : -1;
    pos = p >= 0 ? p + 1 : (next != null ? 0 : rest.length);
  }
  rest.splice(pos, 0, draggedId);
  return rest;
}

export function compareIdeen(sortBy = IDEE_SORT_MANUAL, sortDir = 'asc') {
  if (!IDEE_SORT_KEYS.includes(sortBy)) return compareIdeeManual;
  const dir = sortDir === 'desc' ? -1 : 1;
  const byId = (a, b) => (a.id || 0) - (b.id || 0);
  if (sortBy === 'title') {
    return (a, b) => dir * (compareText(a.content, b.content)
      || byId(a, b));
  }
  if (sortBy === 'due') {
    return (a, b) => {
      const da = a.due_date || '', db = b.due_date || '';
      if (!da !== !db) return da ? -1 : 1;
      if (!da) return byId(a, b); // beide ohne Termin: feste Reihenfolge, nicht umkehren
      return dir * ((da < db ? -1 : da > db ? 1 : 0) || byId(a, b));
    };
  }
  return (a, b) => {
    const ca = a.created_at || '';
    const cb = b.created_at || '';
    return dir * ((ca < cb ? -1 : ca > cb ? 1 : 0) || byId(a, b));
  };
}

/**
 * Kapitel-Bahnen ab `chapterId` nach aussen: das Kapitel selbst und seine
 * Vorfahren. Ein
 * Zyklus im Baum (darf nicht vorkommen) bricht am Deckel ab, statt zu haengen.
 */
function chapterChain(chapterId, chapterLanes) {
  const out = [];
  let id = chapterId;
  for (let guard = 0; id != null && guard < 64; guard++) {
    const l = chapterLanes.get(id);
    if (!l) break;
    out.push(l);
    id = l.parentId;
  }
  return out;
}

// Die Suche findet eine Pendenz auch ueber ihren ORT und ihre Verknuepfungen:
// wer „Bahnhof" sucht, meint ebenso die Ideen im Abschnitt „Am Bahnhof" wie die
// mit dem Wort im Text. Gelesen werden die Namen aus der Zeile (Server-JOIN),
// nicht aus dem Baum — die Zeile ist, was die Karte auch anzeigt.
// Gefaltet wie die Sidebar-Suche (tree/search.js#searchFold): «zurich» findet
// «Zürich», «strasse» findet «Straße». `q` kommt schon gefaltet (foldQuery).
function matchesQuery(idee, q) {
  if (!q) return true;
  const hay = [
    idee.content, idee.page_name, idee.chapter_name, idee.lane_chapter_name,
    ...(idee.links || []).map(l => l.label),
  ];
  return hay.some(v => searchFold(v).includes(q));
}
const foldQuery = (query) => searchFold((query || '').trim());

/**
 * Der Filter des Boards als EIN Praedikat — Raster und Liste blenden dieselben
 * Ideen aus, sonst behauptete der Zaehler in der einen Ansicht etwas anderes
 * als in der anderen.
 */
export function makeIdeeFilter({
  laneOrder, filterChapterId = '', showErledigt = true, showVerworfen = true, query = '', onlyHints = false,
  onlyStale = false, isStale = null, onlyOverdue = false, today = '',
}) {
  const q = foldQuery(query);
  const chapterFilter = filterChapterId === '' || filterChapterId == null ? null : Number(filterChapterId);
  const chapterLanes = chapterLaneMap(laneOrder);
  // Der Kapitel-Filter erfasst den TEILBAUM: „Kapitel 3" zeigt auch die Ideen
  // seiner Unterkapitel und deren Abschnitte.
  const inFilter = (cid) => cid != null && chapterChain(cid, chapterLanes).some(l => chapterIdOf(l) === chapterFilter);
  return (idee) => {
    const status = ideeStatus(idee);
    // Kapitel-Filter misst die Bahn, nicht den Anker: eine Seiten-Idee gehoert
    // zum Kapitel IHRER Seite (`lane_chapter_id` vom Server), sonst faende der
    // Filter „Kapitel 3" nur die Ideen, die direkt am Kapitel haengen.
    const laneChapterId = idee.lane_chapter_id ?? idee.chapter_id ?? null;
    if (chapterFilter != null && laneChapterId !== chapterFilter && !inFilter(laneChapterId)) return false;
    if (!showErledigt && status === 'erledigt') return false;
    if (!showVerworfen && status === 'verworfen') return false;
    // «Scheint eingelöst»: nur Ideen mit Hinweis des Auto-Erledigt-Checks
    // (`check_hint`, docs/ideen-board.md § 3b) — der Arbeitsvorrat zum Abhaken.
    if (onlyHints && !idee.check_hint) return false;
    // «Potenziell veraltet»: offen und liegengeblieben ODER Abschnitt seither
    // stark umgeschrieben — das Prädikat liefert die Karte (`isOutdatedIdee`),
    // weil Alter (App-Zeitzone) und Umschreib-Signal (Server) dort liegen.
    if (onlyStale && !isStale?.(idee)) return false;
    // «Überfällig»: offen, Fälligkeit vor `today` (localIsoDate der Karte).
    if (onlyOverdue && !isIdeeOverdue(idee, today)) return false;
    return matchesQuery(idee, q);
  };
}

/**
 * Was am Board-Zustand zu ändern ist, damit eine bestimmte Idee sichtbar wird
 * (z.B. gerade aus dem Ideen-Chat übernommen): blendet der Filter sie aus,
 * fällt genau die Bedingung, die sie trifft; ist ihre Bahn eingeklappt oder in
 * ein eingeklapptes Kapitel gefaltet, klappt die Kette auf. Liefert nur die
 * geänderten Felder (leeres Objekt = sie ist schon sichtbar) — immer neue
 * Listen, der Board-Memo vergleicht per Identität.
 */
export function ideeRevealPatch(idee, {
  laneOrder, filterChapterId = '', showErledigt = true, showVerworfen = true, query = '', onlyHints = false,
  onlyStale = false, isStale = null, onlyOverdue = false, today = '',
  collapsedLanes = [], collapsedChapters = [],
}) {
  const patch = {};
  if (!idee) return patch;
  const filter = { laneOrder, filterChapterId, showErledigt, showVerworfen, query, onlyHints, onlyStale, isStale, onlyOverdue, today };
  if (onlyHints && !idee.check_hint) patch.onlyHints = filter.onlyHints = false;
  if (onlyStale && !isStale?.(idee)) patch.onlyStale = filter.onlyStale = false;
  if (onlyOverdue && !isIdeeOverdue(idee, today)) patch.onlyOverdue = filter.onlyOverdue = false;
  const status = ideeStatus(idee);
  if (!showErledigt && status === 'erledigt') patch.showErledigt = filter.showErledigt = true;
  if (!showVerworfen && status === 'verworfen') patch.showVerworfen = filter.showVerworfen = true;
  if (query && !matchesQuery(idee, foldQuery(query))) patch.query = filter.query = '';
  if (!makeIdeeFilter(filter)(idee)) patch.filterChapterId = '';

  const laneKey = laneKeyResolver(laneOrder)(idee);
  const chain = chapterChain(idee.lane_chapter_id ?? idee.chapter_id ?? null, chapterLaneMap(laneOrder)).map(l => l.key);
  const unfoldLanes = new Set([laneKey, ...chain]);
  if ((collapsedLanes || []).some(k => unfoldLanes.has(k))) {
    patch.collapsedLanes = collapsedLanes.filter(k => !unfoldLanes.has(k));
  }
  const unfoldChapters = new Set(chain);
  if ((collapsedChapters || []).some(k => unfoldChapters.has(k))) {
    patch.collapsedChapters = collapsedChapters.filter(k => !unfoldChapters.has(k));
  }
  return patch;
}

/**
 * Listenansicht: dieselben Ideen wie das Raster nach demselben Filter, flach —
 * jede mit ihrer Bahn (fuer Ort-Spalte und Buch-Reihenfolge). `laneIndex` ist
 * die Position der Bahn im Baum; eine unbekannte Bahn steht hinten, wie die
 * Sammelbahn im Raster. Sortiert wird die Liste von der Tabelle, nicht hier.
 */
export function buildIdeenList({ ideen, laneOrder, ...filter }) {
  const keep = makeIdeeFilter({ laneOrder, ...filter });
  const laneKeyOf = laneKeyResolver(laneOrder);
  const idx = new Map((laneOrder || []).map((l, i) => [l.key, i]));
  const byKey = new Map((laneOrder || []).map(l => [l.key, l]));
  const rows = [];
  for (const idee of (ideen || [])) {
    if (!keep(idee)) continue;
    const key = laneKeyOf(idee);
    rows.push({
      idee,
      lane: byKey.get(key) || null,
      laneIndex: idx.has(key) ? idx.get(key) : Number.MAX_SAFE_INTEGER,
    });
  }
  return rows;
}

// Ab wie vielen Tagen eine offene Pendenz als liegengeblieben markiert wird.
// Auf Prod lag die Zeit bis «erledigt» im Mittel bei rund drei Wochen — das
// Doppelte davon ist kein Arbeitsrhythmus mehr, sondern Vergessen.
export const IDEE_STALE_DAYS = 60;

// Höchstzahl Quellen je Zusammenführung — muss MAX_MERGE in routes/ideen.js
// entsprechen (gegated: tests/unit/ideen-board-bulk.test.mjs). Die Liste weist
// eine grössere Auswahl schon vor der Rückfrage ab, statt erst nach dem Tippen.
export const IDEE_MERGE_MAX_SOURCES = 20;

/**
 * Das ganze Board in einem Pass.
 *
 * `hiddenByFilter` ist kein Beiwerk: der Filter blendet aus, er loescht nicht —
 * und eine ausgeblendete Idee, die nirgends mehr gezaehlt wird, ist von einer
 * verlorenen nicht zu unterscheiden. Darum faellt die Zahl hier mit an.
 *
 * Eine Idee, deren Bahn der Baum (noch) nicht kennt — Seite gerade angelegt,
 * Baum noch nicht nachgezogen —, landet in der Sammelbahn LANE_UNKNOWN statt
 * aus dem Board zu fallen. Das Board ist eine Pendenzenliste; still verschwinden
 * darf dort nichts.
 *
 * KLAPPEN ist Ansicht, nicht Filter — darum zaehlt es weder in `hiddenByFilter`
 * noch aus `visible` heraus. Zwei Achsen, unabhaengig voneinander:
 *   `collapsedLanes`    — Bahn-Keys, deren KARTEN eingeklappt sind.
 *   `collapsedChapters` — Kapitel-Bahn-Keys, deren TEILBAUM (Unterkapitel samt
 *                         Abschnitts-Bahnen) in die Kapitelzeile gefaltet ist.
 * Was dabei verschwindet, steht je Zeile und Stufe in `hidden` — dieselbe
 * Ueberlegung wie bei `hiddenByFilter`: eine eingeklappte Pendenz ist sonst von
 * einer verlorenen nicht zu unterscheiden.
 *
 * `pinnedLanes` — Bahn-Keys, die auch LEER erscheinen: das Kapitel, das gerade
 * im Board angelegt wurde. Ohne die Ausnahme bliebe es bis zur ersten Idee
 * unsichtbar, und der Klick auf «+ Kapitel» haette keine sichtbare Folge.
 */
export function buildBoard({
  ideen, laneOrder, filterChapterId = '', showErledigt = true, showVerworfen = true, query = '', onlyHints = false,
  onlyStale = false, isStale = null, onlyOverdue = false, today = '',
  collapsedLanes = [], collapsedChapters = [], columnSort = {}, pinnedLanes = [],
}) {
  const pinned = new Set(pinnedLanes || []);
  const keep = makeIdeeFilter({ laneOrder, filterChapterId, showErledigt, showVerworfen, query, onlyHints, onlyStale, isStale, onlyOverdue, today });
  const laneByKey = new Map((laneOrder || []).map(l => [l.key, l]));
  const laneKeyOf = laneKeyResolver(laneOrder);
  const chapterLanes = chapterLaneMap(laneOrder);
  const buckets = new Map();   // laneKey → { lane, columns }
  let total = 0;
  let hiddenByFilter = 0;

  const ensure = (key, lane) => {
    if (!buckets.has(key)) {
      const columns = {};
      for (const s of IDEE_STATUSES) columns[s] = [];
      buckets.set(key, { lane, columns, count: 0 });
    }
    return buckets.get(key);
  };

  for (const idee of (ideen || [])) {
    total++;
    if (!keep(idee)) { hiddenByFilter++; continue; }
    const status = ideeStatus(idee);
    const laneChapterId = idee.lane_chapter_id ?? idee.chapter_id ?? null;

    const key = laneKeyOf(idee);
    const lane = laneByKey.get(key) || {
      key: LANE_UNKNOWN, kind: 'unknown', id: 0, label: '',
      chapterId: laneChapterId, chapterLabel: idee.lane_chapter_name || '', depth: 1,
    };
    const bucket = ensure(lane.key, lane);
    bucket.columns[status].push(idee);
    bucket.count++;
  }

  // `visible` misst den FILTER, nicht die Klappung — es wird darum hier gezaehlt,
  // bevor gefaltet wird. Sonst zaehlte die Filterleiste das Einklappen als
  // Ausblenden und behauptete, der Filter verstecke etwas, das er nicht meint.
  let visible = 0;
  const cmps = {};
  for (const s of IDEE_STATUSES) {
    const { by, dir } = columnSortOf(columnSort, s);
    cmps[s] = compareIdeen(by, dir);
  }
  for (const b of buckets.values()) {
    visible += b.count;
    for (const s of IDEE_STATUSES) b.columns[s].sort(cmps[s]);
  }

  // Kapitel-Kette je Bahn, von aussen nach innen (Vorfahren zuerst).
  // Die zusammengelegte Bahn steht fuer ihr Kapitel: ihre Kette beginnt wie die
  // einer Kapitel-Bahn beim Elternkapitel.
  const chainOf = (lane) => chapterChain(lane.kind === 'chapter' || lane.merged ? lane.parentId : lane.chapterId, chapterLanes).map(l => l.key).reverse();

  // Erster Durchgang: welche Kapitel tragen irgendwo darunter Ideen, und wie
  // viele belegte Abschnitts-Bahnen haengen in ihrem Teilbaum? Eine Kapitelzeile
  // bleibt auch ohne eigene Ideen stehen, sobald ihr Teilbaum welche traegt: sie
  // ist die Gruppen-Ueberschrift und der Griff, an dem das Kapitel zuklappt.
  // Ohne sie waere genau das Kapitel nicht klappbar, dessen Pendenzen alle auf
  // Abschnitten haengen — also fast jedes. Das gilt ueber jede Tiefe: ein
  // Oberkapitel, dessen Ideen nur in Unterkapiteln stehen, ordnet diese trotzdem.
  const occupied = new Set();
  const childLanes = new Map();
  for (const lane of (laneOrder || [])) {
    const bucket = buckets.get(lane.key);
    if (!bucket && !pinned.has(lane.key)) continue;
    const chain = chainOf(lane);
    for (const k of chain) occupied.add(k);
    if (lane.kind === 'chapter') occupied.add(lane.key);
    if (lane.kind === 'page' && bucket) for (const k of chain) childLanes.set(k, (childLanes.get(k) || 0) + 1);
  }

  const rows = [];
  const rowByKey = new Map();
  const foldedLanes = new Set(collapsedLanes || []);
  const foldedChapters = new Set(collapsedChapters || []);

  // Zweiter Durchgang: Bahnen in Baum-Reihenfolge, die Sammelbahn zuletzt. Ist
  // ein Vorfahr gefaltet, zaehlt die Bahn in die Zeile des AEUSSERSTEN
  // gefalteten Vorfahren — der steht als einziger noch da.
  for (const lane of (laneOrder || [])) {
    const bucket = buckets.get(lane.key);
    // Nur belegte Bahnen erscheinen — ein Board mit einer leeren Zeile je
    // Abschnitt des Buches waere unlesbar.
    if (lane.kind === 'chapter' ? !occupied.has(lane.key) : !bucket && !pinned.has(lane.key)) continue;
    const hostKey = chainOf(lane).find(k => foldedChapters.has(k));
    const host = hostKey ? rowByKey.get(hostKey) : null;
    if (host) {
      if (bucket) {
        for (const s of IDEE_STATUSES) host.folded[s] += bucket.columns[s].length;
        host.foldedCount += bucket.count;
      }
      continue;
    }
    const row = newRow(lane, bucket, foldedLanes.has(lane.key));
    if (lane.kind === 'chapter') {
      row.childCollapsed = foldedChapters.has(lane.key);
      row.childLanes = childLanes.get(lane.key) || 0;
      rowByKey.set(lane.key, row);
    }
    rows.push(row);
  }
  const unknown = buckets.get(LANE_UNKNOWN);
  if (unknown) rows.push(newRow(unknown.lane, unknown, foldedLanes.has(LANE_UNKNOWN)));

  for (const row of rows) {
    for (const s of IDEE_STATUSES) {
      row.hidden[s] = (row.collapsed ? row.columns[s].length : 0) + row.folded[s];
    }
  }

  return { lanes: rows, total, visible, hiddenByFilter };
}

// Eine Board-Zeile. `folded`/`hidden` sind immer gesetzt (auch als Nullen),
// damit das Template sie ohne Existenz-Pruefung lesen kann.
function newRow(lane, bucket, collapsed) {
  const columns = {};
  const folded = {};
  const hidden = {};
  for (const s of IDEE_STATUSES) { columns[s] = bucket ? bucket.columns[s] : []; folded[s] = 0; hidden[s] = 0; }
  return {
    lane,
    columns,
    count: bucket ? bucket.count : 0,
    collapsed: !!collapsed,   // eigene Karten eingeklappt
    childCollapsed: false,    // Teilbaum (Unterkapitel + Abschnitte) in diese Zeile gefaltet
    childLanes: 0,            // Zahl der belegten Abschnitts-Bahnen im Teilbaum
    folded,                   // gefaltete Ideen je Stufe
    foldedCount: 0,
    hidden,                   // je Stufe: gefaltet + eigene eingeklappte
  };
}

/**
 * Kapitel-Optionen der Filterleiste: nur Kapitel, deren Teilbaum Ideen traegt —
 * und zwar unabhaengig von Status- und Textfilter, sonst verschwaende die eigene
 * Auswahl unter der Hand, sobald man `verworfen` ausblendet.
 */
export function chapterFilterOptions(ideen, laneOrder) {
  // Ein Oberkapitel ist waehlbar, sobald sein Teilbaum Ideen traegt — der
  // Filter erfasst den Teilbaum (buildBoard).
  const chapterLanes = chapterLaneMap(laneOrder);
  const withIdeen = new Set();
  for (const idee of (ideen || [])) {
    const cid = idee.lane_chapter_id ?? idee.chapter_id ?? null;
    if (cid == null) continue;
    withIdeen.add(cid);
    for (const l of chapterChain(cid, chapterLanes)) withIdeen.add(chapterIdOf(l));
  }
  const seen = new Set();
  const out = [];
  for (const lane of (laneOrder || [])) {
    if (lane.kind !== 'chapter' && !lane.merged) continue;
    const id = chapterIdOf(lane);
    if (!withIdeen.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ value: String(id), label: lane.kind === 'chapter' ? lane.label : lane.chapterLabel });
  }
  return out;
}

/** Zahl der Ideen je Status ueber den GESAMTEN Bestand (Spaltenkopf-Zaehler). */
export function statusTotals(ideen) {
  const out = {};
  for (const s of IDEE_STATUSES) out[s] = 0;
  for (const idee of (ideen || [])) out[ideeStatus(idee)]++;
  return out;
}

/**
 * Die Spalten des Boards: die aktiven Stufen des Buches (`stages`) — plus jede
 * ABGESCHALTETE Stufe, in der noch Ideen stehen. Abschalten heisst „nicht mehr
 * anbieten", nicht „ausblenden": eine Pendenz in `in_arbeit` verschwaende sonst
 * still, sobald das Buch die Stufe abschaltet. Die Spalte geht, wenn sie leer
 * ist. Reihenfolge immer die kanonische aus IDEE_STATUSES.
 *
 * Gezaehlt wird ueber den GESAMTEN Bestand, nicht ueber die gefilterte Sicht —
 * sonst verschwaende die Spalte samt ihren Karten, sobald der Filter sie leert.
 */
export function boardColumns(stages, ideen) {
  const active = new Set(stages || IDEE_STATUSES);
  const occupied = new Set((ideen || []).map(ideeStatus));
  return IDEE_STATUSES.filter(s => active.has(s) || occupied.has(s));
}
