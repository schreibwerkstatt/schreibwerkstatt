// Abschnitt ohne Kapitel (Vorwort, Nachwort): HTML, Markdown, Text und Substack
// drucken seinen Titel auf der Ebene eines Hauptkapitels — wie PDF, EPUB und Word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from '../_helpers/tmp-db.js';

useTmpDb('loose-section-title');
await import('../../../db/schema.js');
const require = createRequire(import.meta.url);
const builders = {
  html: require('../../../lib/export-builders/html').buildHtml,
  md: require('../../../lib/export-builders/md').buildMd,
  txt: require('../../../lib/export-builders/txt').buildTxt,
  substack: require('../../../lib/export-builders/substack').buildSubstack,
};

const loose = (name, html, extra = {}) => ({ chapter: null, pages: [{ p: { id: 1, name, ...extra }, pd: { html } }] });
const chapter = { chapter: { id: 5, name: 'Erstes', parent_chapter_id: null }, pages: [{ p: { id: 2, name: 'Erstes' }, pd: { html: '<p>Kapiteltext.</p>' } }] };
async function run(fmt, groups, over = {}) {
  const r = await builders[fmt]({ scope: 'book', book: { id: 1, name: 'Buch' }, groups, ...over }, { lang: 'de' });
  const v = r && typeof r === 'object' && !Buffer.isBuffer(r) ? (r.body ?? r.content ?? r.html ?? r.buffer ?? JSON.stringify(r)) : r;
  return Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
}
const count = (s, needle) => s.split(needle).length - 1;

for (const fmt of Object.keys(builders)) {
  test(`${fmt}: Titel des Vorworts auf Kapitelebene, vor seinem Text`, async () => {
    const out = await run(fmt, [loose('Vorwort & Dank', '<p>Lieber Leser.</p>'), chapter]);
    const expected = { html: '<h2>Vorwort &amp; Dank</h2>', md: '## Vorwort & Dank', txt: 'Vorwort & Dank', substack: 'Vorwort &amp; Dank</h2>' }[fmt];
    assert.equal(count(out, expected), 1, out.slice(-900));
    assert.ok(out.indexOf(expected) < out.indexOf('Lieber Leser'));
  });

  test(`${fmt}: kein zweiter Titel bei eigener Überschrift, Schlagzeile oder Einzel-Export`, async () => {
    const own = await run(fmt, [loose('Ordnungsname', '<p></p><h2>Zum Geleit</h2><p>Text.</p>')]);
    assert.equal(count(own, 'Ordnungsname'), 0);
    const head = await run(fmt, [loose('Ordnungsname', '<p>Text.</p>', { hl: { titel: 'Schlagzeile' } })]);
    assert.equal(count(head, 'Schlagzeile'), 1);
    assert.equal(count(head, 'Ordnungsname'), 0);
    const g = loose('Einzeln', '<p>Text.</p>');
    const alone = await run(fmt, [g], { scope: 'page', page: g.pages[0].p });
    const ref = await run(fmt, [loose('Einzeln', '<h2>X</h2><p>Text.</p>')], { scope: 'page', page: g.pages[0].p });
    assert.equal(count(alone, 'Einzeln'), count(ref, 'Einzeln'));
  });
}
