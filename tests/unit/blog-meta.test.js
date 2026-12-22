'use strict';
// Blog-Daten je Abschnitt (db/blog-meta.js) + HubSpot-Abbildung
// (lib/sync/providers/hubspot/meta.js, cta-default.js) + WordPress-Felder.
const test = require('node:test');
const assert = require('node:assert');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('blog-meta');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const schema = require('../../db/schema');
const contentStore = require('../../lib/content-store');
const { getBlogMeta, setBlogMeta, blogMetaUpdatedAt, normalizeSlug, normalizeTags } = require('../../db/blog-meta');
const { insertPageImage, listPageImages } = require('../../db/page-images');
const { hubspotContentHash, metaFields, resolveTagIds } = require('../../lib/sync/providers/hubspot/meta');
const { normalizeDefaultCta, withDefaultCta } = require('../../lib/sync/providers/hubspot/cta-default');
const wordpress = require('../../lib/sync/providers/wordpress');

async function page(name = 'P') {
  schema.upsertBookByName(8181, 'Blog-Meta-Buch');
  return contentStore.createPage({ book_id: 8181, name, html: '<p>x</p>' }, null);
}

test('normalizeSlug/normalizeTags: Leerraum, Sonderzeichen, Dubletten, Deckel', () => {
  assert.equal(normalizeSlug('  /blog/Mein Titel!? /  '), 'blog/Mein-Titel');
  assert.equal(normalizeSlug('   '), null);
  assert.deepEqual(normalizeTags([' Agil ', 'agil', 'Führung', '', null]), ['Agil', 'Führung']);
  assert.equal(normalizeTags(Array.from({ length: 50 }, (_, i) => `t${i}`)).length, 30);
});

test('setBlogMeta: Teil-Update, kein Schreiben ohne Änderung, Bild nur vom Abschnitt', async () => {
  const p = await page('A');
  const other = await page('B');
  assert.equal(getBlogMeta(p.id), null);
  const m1 = setBlogMeta(p.id, 8181, { seoTitle: '  SEO  Titel ', tags: ['x', 'X', 'y'] }, null);
  assert.equal(m1.seoTitle, 'SEO Titel');
  assert.deepEqual(m1.tags, ['x', 'y']);
  const stamp = blogMetaUpdatedAt(p.id);
  assert.ok(stamp);

  // Gleiche Werte: kein neuer Stempel (sonst Schein-Edit im Sync-Status).
  setBlogMeta(p.id, 8181, { seoTitle: 'SEO Titel' }, null);
  assert.equal(blogMetaUpdatedAt(p.id), stamp);

  // Nicht mitgegebene Felder bleiben.
  const m2 = setBlogMeta(p.id, 8181, { slug: 'neu' }, null);
  assert.equal(m2.seoTitle, 'SEO Titel');
  assert.equal(m2.slug, 'neu');

  const imgOther = insertPageImage({ pageId: other.id, mime: 'image/png', width: 1, height: 1, image: Buffer.from([1]) });
  assert.throws(() => setBlogMeta(p.id, 8181, { featuredImageId: imgOther }, null), { code: 'BLOG_META_IMAGE_INVALID' });

  const img = insertPageImage({ pageId: p.id, mime: 'image/png', width: 1, height: 1, image: Buffer.from([1]) });
  const m3 = setBlogMeta(p.id, 8181, { featuredImageId: img, featuredImageAlt: 'Alt' }, null);
  assert.equal(m3.featuredImageId, img);
  assert.deepEqual(listPageImages(p.id).map(i => i.id), [img]);
});

test('hubspotContentHash: Veröffentlichen ändert ihn nicht, Blog-Daten schon', () => {
  const base = { postBody: '<p>a</p>', name: 'T', metaDescription: 'd', tagIds: [2, 1], state: 'DRAFT', updated: '1' };
  const h = hubspotContentHash(base);
  assert.ok(h);
  assert.equal(hubspotContentHash({ ...base, state: 'PUBLISHED', updated: '2', tagIds: [1, 2] }), h);
  assert.notEqual(hubspotContentHash({ ...base, slug: 'x' }), h);
  assert.notEqual(hubspotContentHash({ ...base, featuredImage: 'https://x/y.png' }), h);
  assert.equal(hubspotContentHash({ name: 'ohne Body' }), '');
});

test('metaFields: SEO-Titel vor Titel, Beitragsbild oder ausdrücklich ohne', () => {
  assert.deepEqual(metaFields({ title: 'T' }), { htmlTitle: 'T' });
  const f = metaFields({
    meta: { seoTitle: 'S', featuredImageAlt: 'A' }, title: 'T', metaDescription: ' D ',
    featured: { src: 'https://cdn/x.png' }, tagIds: ['7'],
  });
  assert.deepEqual(f, {
    htmlTitle: 'S', metaDescription: 'D', tagIds: ['7'],
    featuredImage: 'https://cdn/x.png', featuredImageAltText: 'A', useFeaturedImage: true,
  });
  assert.equal(metaFields({ meta: { featuredImageOff: true }, title: 'T' }).useFeaturedImage, false);
});

test('resolveTagIds: vorhandene per Name (Gross/Klein egal), fehlende angelegt, Index einmal je Job', async () => {
  let listed = 0;
  const created = [];
  const client = {
    async listTags() { listed++; return [{ id: 1, name: 'Agil' }, { id: 2, name: 'Alt', deletedAt: 'x' }]; },
    async createTag(name) { created.push(name); return { id: 10 + created.length, name }; },
  };
  const state = {};
  assert.deepEqual(await resolveTagIds(client, state, ['agil', 'Neu', 'neu']), ['1', '11']);
  assert.deepEqual(await resolveTagIds(client, state, ['Neu']), ['11']);
  assert.deepEqual(created, ['Neu']);
  assert.equal(listed, 1);
  await assert.rejects(
    resolveTagIds({ listTags: async () => [], createTag: async () => ({}) }, {}, ['x']),
    { code: 'HUBSPOT_TAG_FAILED' },
  );
});

test('Standard-CTA: nur CTA-Markup, HubL bekommt einen Absatz, keine Doppelung', () => {
  assert.equal(normalizeDefaultCta(''), '');
  assert.equal(normalizeDefaultCta("{{ cta('abc-123') }}"), "<p>{{ cta('abc-123') }}</p>");
  assert.equal(normalizeDefaultCta('<b>x</b>'), null);
  assert.equal(normalizeDefaultCta(`{{ cta('${'a'.repeat(5000)}') }}`), null);
  const cta = "{{ cta('abc-123') }}";
  assert.equal(withDefaultCta('<p>Text</p>', cta), "<p>Text</p><p>{{ cta('abc-123') }}</p>");
  const once = withDefaultCta('<p>Text</p>', cta);
  assert.equal(withDefaultCta(once, cta), once);
  assert.equal(withDefaultCta('<p>Text</p>', '<b>x</b>'), '<p>Text</p>');
});

test('WordPress: Blog-Daten als Tags und Beitragsbild', () => {
  assert.deepEqual(wordpress._metaFields(null), {});
  assert.deepEqual(wordpress._metaFields({ tagIds: [3], featuredMediaId: 9 }), { tags: [3], featured_media: 9 });
  assert.deepEqual(wordpress._metaFields({ tagIds: [], featuredOff: true }), { featured_media: 0 });
});
