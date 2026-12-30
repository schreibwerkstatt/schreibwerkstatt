// Ereignis bearbeiten: Datum und Wortlaut sind zwei Felder. Ein aus dem Kontext
// abgeleitetes Jahr («auf dem Heimweg vom Sommerfest» → ca. 07.2023) steht im
// Formular und übersteht eine Änderung am Wortlaut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('ereignisse-datum-wortlaut');
delete process.env.ADMIN_EMAIL;
const require = createRequire(import.meta.url);
require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveZeitstrahlEvents, listZeitstrahlEvents } = require('../../db/zeitstrahl');
const { validateEventPatch, patchZeitstrahlEvent } = require('../../db/zeitstrahl-patch');
const { parseEventDateInput } = require('../../lib/event-date-input');
const { eventDateInput, eventWording } = await import('../../public/js/cards/ereignisse/date.js');
const { eventEditDiff, eventEditDraft } = await import('../../public/js/cards/ereignisse/edit.js');
const { eventGroupKey, normalizeEvent } = await import('../../public/js/cards/ereignisse/model.js');

const T = {
  de: (k, p) => (k === 'events.storyDay' ? `Tag ${p.n}` : k),
  en: (k, p) => (k === 'events.storyDay' ? `Day ${p.n}` : k),
};
const BOOK = 5301, USER = 'datum@x.ch';
const now = new Date().toISOString();
db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(BOOK, 'B', now, now, USER);

function seed(ev) {
  db.prepare('DELETE FROM zeitstrahl_events').run();
  saveZeitstrahlEvents(BOOK, USER, [{ ereignis: 'E', ...ev }], {}, null, { groupKey: eventGroupKey });
  return row();
}
const row = () => normalizeEvent(listZeitstrahlEvents(BOOK, USER)[0]);
// Derselbe Weg wie im Formular: Entwurf → geänderte Felder → PATCH.
function edit(ev, change) {
  const fields = eventEditDiff(ev, { ...eventEditDraft(ev, T.de), ...change }, T.de);
  const v = validateEventPatch({ fields });
  if (v.error) return v;
  return patchZeitstrahlEvent(BOOK, USER, ev.id, v.fields, eventGroupKey);
}

test('Formular zeigt das abgeleitete Datum und getrennt den Wortlaut', () => {
  const ev = seed({ datum_label: 'auf dem Heimweg vom Sommerfest', datum_year: 2023, datum_month: 7, datum_unsicher: true });
  const d = eventEditDraft(ev, T.de);
  assert.equal(d.datum, 'ca. 07.2023');
  assert.equal(d.datum_label, 'auf dem Heimweg vom Sommerfest');
  assert.deepEqual(eventEditDiff(ev, d, T.de), {}, 'unverändert speichert nichts');
});

test('Wortlaut ändern lässt Jahr und Monat stehen', () => {
  const ev = seed({ datum_label: 'auf dem Heimweg vom Sommerfest', datum_year: 2023, datum_month: 7, datum_unsicher: true });
  edit(ev, { datum_label: 'auf dem Rückweg vom Sommerfest' });
  const r = row();
  assert.deepEqual([r.datum_label, r.datum_year, r.datum_month, r.datum_unsicher], ['auf dem Rückweg vom Sommerfest', 2023, 7, 1]);
});

test('Datum ändern lässt den Wortlaut stehen; ohne «ca.» gilt es als sicher', () => {
  const ev = seed({ datum_label: 'Cuxhaven', datum_year: 2005, datum_month: 8, datum_unsicher: true });
  edit(ev, { datum: '09.2005' });
  const r = row();
  assert.deepEqual([r.datum_label, r.datum_year, r.datum_month, r.datum_unsicher], ['Cuxhaven', 2005, 9, 0]);
});

test('Label, das nur das Datum wiederholt, zieht mit', () => {
  const ev = seed({ datum_label: 'Mai 1985' });
  assert.equal(eventEditDraft(ev, T.de).datum_label, '');
  edit(ev, { datum: '1986' });
  const r = row();
  assert.deepEqual([r.datum_label, r.datum_year, r.datum_month], ['1986', 1986, null]);
});

test('Datum leeren → ohne Datum', () => {
  const ev = seed({ datum_label: 'Cuxhaven', datum_year: 2005, datum_unsicher: true });
  edit(ev, { datum: '' });
  const r = row();
  assert.deepEqual([r.datum_label, r.datum_year, r.datum_unsicher], ['Cuxhaven', null, 0]);
});

test('Nicht lesbares Datum wird abgelehnt statt still verworfen', () => {
  const ev = seed({ datum_label: '1985' });
  assert.equal(edit(ev, { datum: 'auf dem Heimweg' }).error?.error_code, 'EVENT_DATE_UNREADABLE');
  assert.equal(row().datum_year, 1985);
});

test('Vorbelegung und Server-Zerlegung sind Umkehrungen', () => {
  const COLS = ['datum_year', 'datum_month', 'datum_day', 'datum_ende_year', 'datum_ende_month', 'datum_ende_day', 'story_tag'];
  const cases = [
    { datum_year: 1985 }, { datum_year: 1985, datum_month: 7 }, { datum_year: 1985, datum_month: 7, datum_day: 3 },
    { datum_year: 1985, datum_month: 7, datum_unsicher: 1 }, { datum_year: 1985, datum_month: 7, datum_day: 3, datum_unsicher: 1 },
    { datum_year: 1939, datum_ende_year: 1945 }, { datum_year: 1939, datum_month: 9, datum_ende_year: 1945, datum_ende_month: 5, datum_unsicher: 1 },
    { datum_year: -44, datum_month: 3 }, { datum_year: 479 }, { datum_month: 10, datum_day: 17 }, { datum_month: 10 }, { story_tag: 3 },
  ];
  for (const lang of ['de', 'en']) for (const c of cases) {
    const text = eventDateInput(c, T[lang]);
    const p = parseEventDateInput(text);
    assert.ok(p, `${lang} «${text}» lesbar`);
    for (const k of COLS) assert.equal(p[k] ?? null, c[k] ?? null, `${lang} «${text}» ${k}`);
    assert.equal(!!p.datum_unsicher, !!c.datum_unsicher, `${lang} «${text}» unsicher`);
  }
  for (const [s, y, m] of [['Mai 1985', 1985, 5], ['ca. 1985', 1985, null], ['um 1900', 1900, null], ['approx. 1985', 1985, null]]) {
    const p = parseEventDateInput(s);
    assert.deepEqual([p.datum_year, p.datum_month], [y, m], s);
  }
  assert.equal(parseEventDateInput('13.2005'), null, 'Monat 13 gibt es nicht');
});

test('Wortlaut: nur was mehr sagt als das Datum', () => {
  const dated = (datum_label) => eventWording({ datum_label, datum_year: 2005 });
  for (const l of ['2005', 'ca. 2005', 'Juli 2005', '12. März 2005', '1.–3. August 2005', 'May 2005', 'unbekannt', '']) assert.equal(dated(l), '', l);
  for (const l of ['Cuxhaven', 'Sommer 2005', 'vor 2005', 'Zwei Monate später']) assert.equal(dated(l), l, l);
  assert.equal(eventWording({ datum_label: 'Samstagabend' }), 'Samstagabend');
});

test('Nur das Datum geändert: die nächste Analyse überschreibt es nicht', () => {
  const ki = { ereignis: 'E', datum_label: 'Cuxhaven', datum_year: 2005, datum_month: 8, datum_unsicher: true };
  // Erst der Text, dann nur das Datum: ab dann gibt es eine Feldliste, und das
  // Datum muss darin stehen (eine leere Liste schützte ohnehin alles).
  edit(seed(ki), { ereignis: 'Ankunft' });
  edit(row(), { datum: '09.2005' });
  assert.deepEqual(row().manual_fields, ['ereignis', 'datum_label']);
  saveZeitstrahlEvents(BOOK, USER, [ki], {}, null, { groupKey: eventGroupKey });
  const rows = listZeitstrahlEvents(BOOK, USER);
  assert.deepEqual(rows.map(r => [r.datum_year, r.datum_month, r.datum_unsicher]), [[2005, 9, 0]]);
});
