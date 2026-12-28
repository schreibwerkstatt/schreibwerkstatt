'use strict';
// CTA-Platzhalter des HubSpot-Syncs (lib/hubspot-html/cta.js, Markup
// lib/blog-embed.js): eine CTA mitten im Post reist als Platzhalter durch den
// Abschnitt und landet beim Push an derselben Stelle; der Rand am Ende wird
// nicht doppelt geschrieben; der Push schreibt nur echte CTAs zurueck; ein
// Abschnitt ohne Platzhalter sperrt (cta-missing); Ausgabewege ohne Blog
// entfernen den Platzhalter.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('hubspot-cta-embed');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

require('../../db/schema');
const {
  hubspotToAppHtml, appToHubspotHtml, hubspotLockedParts, hubspotPreservedTail,
} = require('../../lib/hubspot-html');
const { hubspotCtaKeys, isCtaOnlyHtml, ctaKey } = require('../../lib/hubspot-html/cta');
const { stripBlogEmbeds, stripBlogEmbedsInGroups } = require('../../lib/blog-embed');
const { cleanPageHtml, ensureBlockIds } = require('../../lib/html-clean');
const provider = require('../../lib/sync/providers/hubspot');

const HUBL = "{{ cta('a1b2c3d4-0000-1111-2222-333344445555') }}";
const WRAPPED = '<span class="hs-cta-wrapper" id="hs-cta-wrapper-9f8e7d6c-1111-2222-3333-444455556666">'
  + '<span class="hs-cta-node hs-cta-9f8e7d6c-1111-2222-3333-444455556666">'
  + '<a href="https://cta-redirect.hubspot.com/cta/redirect/1/9f8e7d6c"><img class="hs-cta-img" src="https://no-cache.hubspot.com/cta/default/1/9f8e7d6c.png" alt="Jetzt anmelden"></a>'
  + '</span><script charset="utf-8" src="https://js.hscta.net/cta/current.js"></script>'
  + "<script type=\"text/javascript\">hbspt.cta.load(1, '9f8e7d6c-1111-2222-3333-444455556666', {});</script></span>";

test('CTA mitten im Post: Zuruecklesen setzt Platzhalter, Push schreibt die CTA an dieselbe Stelle', () => {
  const post = `<p>Eins</p><p>${HUBL}</p><p>Zwei</p>`;
  const app = hubspotToAppHtml(post);
  assert.match(app, /^<p>Eins<\/p><hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="[^"]+"><p>Zwei<\/p>$/);
  assert.equal(hubspotLockedParts(post).length, 0, 'mitten im Post sperrt nichts mehr');
  const back = appToHubspotHtml(app);
  assert.equal(back, `<p>Eins</p><p>${HUBL}</p><p>Zwei</p>`);
});

test('gerenderte CTA (Wrapper samt Lade-Skript) kommt woertlich zurueck', () => {
  const post = `<p>Eins</p><p>${WRAPPED}</p><p>Zwei</p>`;
  const app = hubspotToAppHtml(post, { images: true });
  assert.doesNotMatch(app.replace(/data-embed-raw="[^"]*"/, ''), /Jetzt anmelden|hbspt|<img|<script/);
  assert.equal(appToHubspotHtml(app, { images: true }), `<p>Eins</p><p>${WRAPPED}</p><p>Zwei</p>`);
  assert.equal(ctaKey(WRAPPED), 'cta:9f8e7d6c-1111-2222-3333-444455556666');
});

test('Platzhalter uebersteht den Schreibweg (Reinigung + Block-IDs)', () => {
  const app = hubspotToAppHtml(`<p>Eins</p><p>${WRAPPED}</p><p>Zwei</p>`);
  const stored = ensureBlockIds(cleanPageHtml(app));
  assert.match(stored, /<hr data-bid="[0-9a-f]{16}" class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="/);
  assert.equal(appToHubspotHtml(stored), `<p>Eins</p><p>${WRAPPED}</p><p>Zwei</p>`);
  // Gespeicherte Form (data-bid vorn, < und > roh im Attribut) faellt im Export weg.
  assert.equal(stripBlogEmbeds(stored).replace(/ data-bid="[0-9a-f]+"/g, ''), '<p>Eins</p><p>Zwei</p>');
});

test('Push schreibt nur echte CTAs zurueck: ein Platzhalter mit anderem Markup faellt weg', () => {
  const forged = (raw) => `<p>A</p><hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="${raw}"><p>B</p>`;
  assert.equal(appToHubspotHtml(forged('&lt;script&gt;alert(1)&lt;/script&gt;')), '<p>A</p><p>B</p>');
  assert.equal(appToHubspotHtml(forged('&lt;p&gt;Text {{ cta(\'x\') }}&lt;/p&gt;')), '<p>A</p><p>B</p>');
  assert.equal(appToHubspotHtml(forged("{% module 'm' %}")), '<p>A</p><p>B</p>');
  assert.equal(appToHubspotHtml('<p>A</p><hr class="blog-embed" data-embed-kind="other" data-embed-raw="x"><p>B</p>'), '<p>A</p><p>B</p>');
  // Gewoehnliche Trennlinie bleibt Trennlinie.
  assert.equal(appToHubspotHtml('<p>A</p><hr><p>B</p>'), '<p>A</p><hr><p>B</p>');
  assert.equal(isCtaOnlyHtml(`<p>${HUBL}</p>`), true);
  assert.equal(isCtaOnlyHtml('<p>x</p>'), false);
});

test('Rand am Ende: eine CTA, die der Body schon als Platzhalter schreibt, steht nicht doppelt', () => {
  const draft = `<p>Text</p><p>${HUBL}</p><p>{% form "kontakt" %}</p>`;
  // Alter Abschnitt ohne Platzhalter: der ganze Rand bleibt.
  assert.equal(hubspotPreservedTail(draft, { skipKeys: hubspotCtaKeys('<p>Text</p>') }),
    `<p>${HUBL}</p><p>{% form "kontakt" %}</p>`);
  // Body traegt die CTA: nur das Formular bleibt.
  const body = appToHubspotHtml(hubspotToAppHtml(draft));
  assert.ok(body.includes(HUBL));
  assert.equal(hubspotPreservedTail(draft, { skipKeys: hubspotCtaKeys(body) }), '<p>{% form "kontakt" %}</p>');
  // Nur CTAs im Rand, alle im Body: kein Rand.
  const draft2 = `<p>Text</p><p>${HUBL}</p>`;
  assert.equal(hubspotPreservedTail(draft2, { skipKeys: hubspotCtaKeys(appToHubspotHtml(hubspotToAppHtml(draft2))) }), '');
});

test('Adapter: CTA mitten im Entwurf, die der Abschnitt nicht traegt, sperrt (cta-missing)', async () => {
  const draft = { postBody: `<p>Eins</p><p>${HUBL}</p><p>Zwei</p>` };
  const old = '<p>Eins</p><p>Zwei</p>';
  assert.equal(await provider.missingCtaCount(draft.postBody, { html: old }), 1);
  assert.deepEqual(await provider.lossyParts(draft, { html: old }), [provider.CTA_MISSING]);
  const withEmbed = hubspotToAppHtml(draft.postBody);
  assert.equal(await provider.missingCtaCount(draft.postBody, { html: withEmbed }), 0);
  assert.deepEqual(await provider.lossyParts(draft, { html: withEmbed }), []);
  // CTA nur im Rand: erhaelt update ohnehin, keine Sperre.
  assert.equal(await provider.missingCtaCount(`<p>Eins</p><p>${HUBL}</p>`, { html: '<p>Eins</p>' }), 0);
});

test('Ausgabewege ohne Blog entfernen den Platzhalter, sonst nichts', () => {
  // Browser serialisiert < und > in Attributen unescapet.
  const html = `<p>A</p><hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="<p>${HUBL}</p>" data-bid="aa"><hr class="pagebreak"><hr><p>B</p>`;
  assert.equal(stripBlogEmbeds(html), '<p>A</p><hr class="pagebreak"><hr><p>B</p>');
  assert.equal(stripBlogEmbeds('<p>ohne</p>'), '<p>ohne</p>');
  const groups = [{ pages: [{ pd: { html } }, { pd: { html: '<p>x</p>' } }] }];
  const out = stripBlogEmbedsInGroups(groups);
  assert.equal(out[0].pages[0].pd.html, '<p>A</p><hr class="pagebreak"><hr><p>B</p>');
  assert.equal(out[0].pages[1], groups[0].pages[1], 'unveraenderte Seite bleibt dasselbe Objekt');
});
