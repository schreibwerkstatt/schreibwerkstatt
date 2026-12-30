// Zeitliche Ordnung der Ereignisse für die beiden Grafiken der Karte (spuren.js,
// erzaehlt.js). Reine Funktionen ohne Alpine und DOM
// (tests/unit/ereignisse-grafik.test.mjs).
import { validYear, validMonth, validDay } from './date.js';
import { POINT_SUBTYPES } from './subtyp.js';

const _frac = (month, day) => (month - 1 + ((day ?? 15) - 0.5) / 31) / 12;

/** Zeitpunkt als Dezimaljahr (`1999.5`). `monat` sagt, ob mehr als das Jahr bekannt
 *  ist; ohne Monat steht `t` am Jahresanfang. null ohne Kalenderjahr. */
export function eventZeit(ev) {
  const year = validYear(ev?.datum_year);
  if (year === null) return null;
  const month = validMonth(ev.datum_month);
  return { year, month, monat: month !== null, t: month === null ? year : year + _frac(month, validDay(ev.datum_day)) };
}

/** Ende einer Spanne als Dezimaljahr, sonst null: Momente (Geburt, Tod …) haben keine
 *  Dauer, auch wenn die Daten ein Ende tragen. Ein Ende ohne Monat reicht bis Jahresende. */
export function eventEnde(ev) {
  const zeit = eventZeit(ev);
  const year = validYear(ev?.datum_ende_year);
  if (!zeit || year === null || POINT_SUBTYPES.has(ev.subtyp || 'sonstiges')) return null;
  const month = validMonth(ev.datum_ende_month);
  if (month === null) return year > zeit.year ? year + 0.999 : null;
  const t = year + _frac(month, validDay(ev.datum_ende_day));
  return t > zeit.t ? t : null;
}

// Jahreszeit im Wortlaut («Herbst 1999», «Weihnachten 1999»), wenn der Monat fehlt.
// Vorfrühling vor Frühling: der erste Treffer gilt.
const SAISON = [
  [/neujahr|new year/, 1],
  [/vorfrühling|early spring/, 2], [/frühling|frühjahr|spring|ostern|easter/, 4],
  [/sommer|summer/, 7], [/herbst|autumn|\bfall\b/, 10], [/winter|weihnacht|christmas|silvester|advent/, 12],
];
function _saison(label) {
  const s = String(label || '').toLowerCase();
  return SAISON.find(([re]) => re.test(s))?.[1] ?? null;
}

const storyTag = (ev) => (Number.isFinite(ev?.story_tag) && ev.story_tag >= 1 ? Math.trunc(ev.story_tag) : null);

/**
 * Alle Ereignisse in zeitlicher Reihenfolge, zu Gruppen gebündelt:
 * `[{ kind: 'year'|'tag'|'none', value, ids }]`, `ids` = Positionen in `events`.
 * Erst die Kalenderjahre, dann die Tage der Handlung («Tag 3»), zuletzt alles ohne
 * Zeitangabe in Textreihenfolge.
 *
 * Fehlt innerhalb eines Jahres der Monat, wird der Platz geschätzt: Jahreszeit im
 * Wortlaut, sonst der letzte bekannte Monat davor im selben Kapitel, sonst Jahresmitte.
 * `posOf(ev)` = Stelle im Buch, `chapterOf(ev)` = Kapitel.
 */
export function zeitGruppen(events, { posOf = () => 0, chapterOf = () => null } = {}) {
  const years = new Map(), tags = new Map(), none = [];
  const add = (map, key, item) => { if (!map.has(key)) map.set(key, []); map.get(key).push(item); };
  (events || []).forEach((ev, id) => {
    const item = { id, ev, pos: posOf(ev), zeit: eventZeit(ev) };
    if (item.zeit) add(years, item.zeit.year, item);
    else if (storyTag(ev) !== null) add(tags, storyTag(ev), item);
    else none.push(item);
  });
  const byText = (a, b) => (a.pos === b.pos ? 0 : a.pos - b.pos) || a.id - b.id;
  const groups = [];
  for (const year of [...years.keys()].sort((a, b) => a - b)) {
    const items = years.get(year).sort(byText);
    const lastInChapter = new Map();
    for (const it of items) {
      const chapter = chapterOf(it.ev);
      const saison = it.zeit.monat ? null : _saison(it.ev.datum_label);
      it.rank = it.zeit.monat ? it.zeit.t - year
        : saison ? _frac(saison)
          : lastInChapter.get(chapter) ?? 0.5;
      lastInChapter.set(chapter, it.rank);
    }
    items.sort((a, b) => a.rank - b.rank || byText(a, b));
    groups.push({ kind: 'year', value: year, ids: items.map(i => i.id) });
  }
  for (const tag of [...tags.keys()].sort((a, b) => a - b)) {
    groups.push({ kind: 'tag', value: tag, ids: tags.get(tag).sort(byText).map(i => i.id) });
  }
  if (none.length) groups.push({ kind: 'none', value: null, ids: none.sort(byText).map(i => i.id) });
  return groups;
}
