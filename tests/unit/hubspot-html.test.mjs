import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hubspotToAppHtml, appToHubspotHtml, hubspotLossyParts, hubspotLockedParts } from '../../lib/hubspot-html.js';

test('hubspotToAppHtml strips images, scripts, iframes', () => {
  const input = `
    <p>Vor Bild</p>
    <img src="https://x.com/foo.png" alt="x">
    <script>alert(1)</script>
    <iframe src="https://e.com"></iframe>
    <p>Nach Bild</p>
  `;
  const out = hubspotToAppHtml(input);
  assert.match(out, /<p>Vor Bild<\/p>/);
  assert.match(out, /<p>Nach Bild<\/p>/);
  assert.doesNotMatch(out, /<img/);
  assert.doesNotMatch(out, /<script/);
  assert.doesNotMatch(out, /<iframe/);
});

test('hubspotToAppHtml maps h1 → h2, h5/h6 → h4, keeps h2–h4', () => {
  const out = hubspotToAppHtml('<h1>A</h1><h2>B</h2><h3>C</h3><h4>D</h4><h5>E</h5><h6>F</h6>');
  assert.match(out, /<h2>A<\/h2>/);
  assert.match(out, /<h2>B<\/h2>/);
  assert.match(out, /<h3>C<\/h3>/);
  assert.match(out, /<h4>D<\/h4>/);
  assert.match(out, /<h4>E<\/h4>/);
  assert.match(out, /<h4>F<\/h4>/);
});

test('hubspotToAppHtml strips Jinja markers', () => {
  const out = hubspotToAppHtml('<p>Hi {{ name }} und {# note #}!</p>');
  assert.match(out, /<p>Hi/);
  assert.doesNotMatch(out, /\{\{/);
  assert.doesNotMatch(out, /\{#/);
});

test('hubspotToAppHtml unwraps unknown tags but keeps text', () => {
  const out = hubspotToAppHtml('<section><p>Inner</p></section>');
  assert.match(out, /<p>Inner<\/p>/);
});

test('hubspotToAppHtml drops relative/javascript links but keeps inner text', () => {
  const out = hubspotToAppHtml('<p><a href="/rel">rel</a> <a href="javascript:alert(1)">js</a> <a href="https://x.com">ok</a></p>');
  assert.match(out, /rel/);
  assert.match(out, /js/);
  assert.match(out, /<a href="https:\/\/x\.com">ok<\/a>/);
  assert.doesNotMatch(out, /href="\/rel"/);
  assert.doesNotMatch(out, /href="javascript:/);
});

test('hubspotToAppHtml wraps plain text in single <p>', () => {
  const out = hubspotToAppHtml('Plain  text   no   tags');
  assert.equal(out, '<p>Plain text no tags</p>');
});

test('hubspotToAppHtml escapes HTML entities in text content', () => {
  const out = hubspotToAppHtml('<p>5 < 6 & 7 > 4</p>');
  assert.match(out, /5 &lt; 6 &amp; 7 &gt; 4/);
});

test('appToHubspotHtml is defensive — also strips images', () => {
  const out = appToHubspotHtml('<p>x</p><img src="https://x/y.png"><p>y</p>');
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /<p>x<\/p>/);
  assert.match(out, /<p>y<\/p>/);
});

test('hubspotToAppHtml empty/null input returns empty string', () => {
  assert.equal(hubspotToAppHtml(''), '');
  assert.equal(hubspotToAppHtml(null), '');
  assert.equal(hubspotToAppHtml(undefined), '');
});

test('hubspotToAppHtml preserves ul/ol/li structure', () => {
  const out = hubspotToAppHtml('<ul><li>A</li><li>B</li></ul>');
  assert.match(out, /<ul><li>A<\/li><li>B<\/li><\/ul>/);
});

test('hubspotToAppHtml strips CMS-Wrapper classes', () => {
  const out = hubspotToAppHtml('<div class="hs-cta-wrapper">CTA</div><p>real</p>');
  // Die CTA reist als Platzhalter (Rohmarkup im Attribut), nie als Text.
  assert.doesNotMatch(out.replace(/<hr class="blog-embed"[^>]*>/, ''), /CTA/);
  assert.match(out, /^<hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="[^"]*CTA[^"]*">/);
  assert.match(out, /<p>real<\/p>/);
});

test('hubspotToAppHtml preserves <hr>', () => {
  const out = hubspotToAppHtml('<p>A</p><hr><p>B</p>');
  assert.match(out, /<p>A<\/p><hr><p>B<\/p>/);
});

test('hubspotToAppHtml preserves <pre> incl. whitespace + escapes inner', () => {
  const out = hubspotToAppHtml('<pre>line 1\n  line 2 < & ></pre>');
  assert.match(out, /<pre>line 1\n  line 2 &lt; &amp; &gt;<\/pre>/);
});

test('hubspotToAppHtml converts font-weight:bold style to <strong>', () => {
  const out = hubspotToAppHtml('<p style="font-weight: bold">Fett</p>');
  assert.match(out, /<p><strong>Fett<\/strong><\/p>/);
});

test('hubspotToAppHtml converts numeric font-weight >=600 to <strong>', () => {
  const out = hubspotToAppHtml('<p style="font-weight:700">Sieben</p><p style="font-weight: 500">Fünf</p>');
  assert.match(out, /<p><strong>Sieben<\/strong><\/p>/);
  assert.match(out, /<p>Fünf<\/p>/);
  assert.doesNotMatch(out, /<strong>Fünf/);
});

test('hubspotToAppHtml converts bold span (unknown tag) to <strong>', () => {
  const out = hubspotToAppHtml('<p>vor <span style="font-weight:bold">fett</span> nach</p>');
  assert.match(out, /<p>vor <strong>fett<\/strong> nach<\/p>/);
});

test('hubspotToAppHtml: bold on <strong> stays single <strong>', () => {
  const out = hubspotToAppHtml('<p><strong style="font-weight:bold">x</strong></p>');
  assert.match(out, /<p><strong>x<\/strong><\/p>/);
  assert.doesNotMatch(out, /<strong><strong>/);
});

test('appToHubspotHtml round-trips hr + pre from editor', () => {
  const out = appToHubspotHtml('<p>x</p><hr><pre>code\n  indent</pre><p>y</p>');
  assert.match(out, /<p>x<\/p>/);
  assert.match(out, /<hr>/);
  assert.match(out, /<pre>code\n  indent<\/pre>/);
  assert.match(out, /<p>y<\/p>/);
});

// ── Quellenangaben + Verzeichnis ────────────────────────────────────────────
//
// Der Chip ueberlebt die Allowlist nicht (`span` steht in keiner Map) und wird
// zu Klartext — ein Verweis auf `sources.id` waere im HubSpot-Post toter
// Ballast. Das Verzeichnis traegt im Push die Marker-Klasse (siehe unten
// „Push-Zusaetze"), damit „HubSpot uebernehmen" es wieder herausschneidet.

const { buildCiteHtml } = await import('../../public/js/sources/cite-html.js');
const { bibliographySectionHtml } = await import('../../lib/bibliography.js');

const HUB_BIB = {
  enabled: true, inBlog: true, style: 'apa7',
  title: 'Quellenverzeichnis', titleHtml: 'Quellenverzeichnis',
  entries: [
    { id: 1, num: 1, text: 'Kafka, F. (1915). Die Verwandlung.', html: 'Kafka, F. (1915). <em>Die Verwandlung</em>.' },
  ],
};

test('appToHubspotHtml: Quellen-Chip wird zu Klartext, Zeiger fliegt raus', () => {
  const chip = buildCiteHtml({ id: 7, loc: '44', text: '(Kafka, 1915, S. 44)' });
  const out = appToHubspotHtml(`<p>Ein Satz ${chip} mit Beleg.</p>`);
  assert.match(out, /<p>Ein Satz \(Kafka, 1915, S\. 44\) mit Beleg\.<\/p>/);
  assert.doesNotMatch(out, /<span/);
  assert.doesNotMatch(out, /data-src/);
  assert.doesNotMatch(out, /class=/);
});

test('appToHubspotHtml: angehaengtes Verzeichnis ueberlebt als h2 + Liste', () => {
  // So baut der Push-Job den Body: Seiten-HTML + Verzeichnis-Abschnitt, dann
  // einmal durch den Serializer (routes/jobs/hubspot-sync.js).
  const section = bibliographySectionHtml(HUB_BIB, { list: true });
  const out = appToHubspotHtml(`<p>Text.</p>${section}`);
  assert.match(out, /<p>Text\.<\/p>/);
  assert.match(out, /<h2>Quellenverzeichnis<\/h2>/);
  assert.match(out, /<li>Kafka, F\. \(1915\)\. <em>Die Verwandlung<\/em>\.<\/li>/);
  // Ohne Marker-Wrapper bleibt das Verzeichnis klassenlos; einen <div> gibt
  // die Allowlist nie aus.
  assert.doesNotMatch(out, /<div/);
  assert.ok(out.indexOf('Text.') < out.indexOf('Quellenverzeichnis'));
});

test('bibliographySectionHtml: numerischer Stil bleibt bei Absaetzen mit [n]', () => {
  const numeric = { ...HUB_BIB, style: 'numeric', entries: [
    { id: 1, num: 1, text: 'A.', html: 'A.' },
    { id: 2, num: 2, text: 'B.', html: 'B.' },
  ] };
  const out = appToHubspotHtml(`<p>x</p>${bibliographySectionHtml(numeric, { list: true })}`);
  assert.doesNotMatch(out, /<ul>/);
  assert.match(out, /<p>\[1\] A\.<\/p>/);
  assert.match(out, /<p>\[2\] B\.<\/p>/);
});

test('bibliographySectionHtml: leer, wenn abgeschaltet oder ohne Eintraege', () => {
  assert.equal(bibliographySectionHtml(null), '');
  assert.equal(bibliographySectionHtml({ ...HUB_BIB, enabled: false }), '');
  assert.equal(bibliographySectionHtml({ ...HUB_BIB, entries: [] }), '');
});

test('bibliographySectionHtml: Marker-Wrapper nur auf Verlangen', () => {
  assert.doesNotMatch(bibliographySectionHtml(HUB_BIB), /sw-bibliography/);
  assert.match(bibliographySectionHtml(HUB_BIB, { marker: true }), /^<div class="sw-bibliography">/);
});

test('bibliographySectionHtml: Titel ist escapet (User-Eingabe in HTML-Senke)', () => {
  const evil = { ...HUB_BIB, title: '<script>x</script>', titleHtml: '&lt;script&gt;x&lt;/script&gt;' };
  const out = bibliographySectionHtml(evil);
  assert.match(out, /<h2>&lt;script&gt;x&lt;\/script&gt;<\/h2>/);
  assert.doesNotMatch(out, /<script>/);
});

// ── Tabellen, Block-Laeufe, Bilder ─────────────────────────────────────────

test('appToHubspotHtml: Tabelle bleibt Tabelle (Caption, Kopfzeile, Ausrichtung)', () => {
  const out = appToHubspotHtml('<p>Intro</p><table><caption>Preise</caption><thead><tr><th scope="col">A</th><th data-align="right">B</th></tr></thead><tbody><tr><td>1</td><td data-align="right">2</td></tr></tbody></table><p>Ende</p>');
  assert.equal(out, '<p>Intro</p><table><caption>Preise</caption><thead><tr><th scope="col">A</th><th scope="col" style="text-align: right">B</th></tr></thead><tbody><tr><td>1</td><td style="text-align: right">2</td></tr></tbody></table><p>Ende</p>');
});

test('hubspotToAppHtml: Tabellen-Ausrichtung kommt als data-align zurueck', () => {
  const out = hubspotToAppHtml('<table><thead><tr><th style="text-align:center">A</th></tr></thead><tbody><tr><td style="text-align: right">1</td></tr></tbody></table>');
  assert.match(out, /<th scope="col" data-align="center">A<\/th>/);
  assert.match(out, /<td data-align="right">1<\/td>/);
});

test('Tabelle am Anfang zieht den Rest nicht zu einem Absatz zusammen', () => {
  const out = appToHubspotHtml('<table><tr><td>x</td><td>y</td></tr></table><h2>Titel</h2><p>Absatz</p>');
  assert.match(out, /^<table>/);
  assert.match(out, /<h2>Titel<\/h2><p>Absatz<\/p>$/);
});

test('loser Text auf Block-Ebene wird zu eigenen Absaetzen, Struktur bleibt', () => {
  const out = hubspotToAppHtml('Vorlauf <b>fett</b><h2>T</h2>Nachlauf');
  assert.equal(out, '<p>Vorlauf <strong>fett</strong></p><h2>T</h2><p>Nachlauf</p>');
});

test('appToHubspotHtml({ images: true }): Bilder mit https-src bleiben, Figure mit Beschriftung', () => {
  const out = appToHubspotHtml('<figure><img src="https://x.hubspotusercontent-eu1.net/a.png" alt="A" class="wp-image-3"><figcaption>Cap</figcaption></figure><p>t<img src="data:image/png;base64,AA"></p>', { images: true });
  assert.match(out, /<figure><img src="https:\/\/x\.hubspotusercontent-eu1\.net\/a\.png" alt="A"><figcaption>Cap<\/figcaption><\/figure>/);
  assert.doesNotMatch(out, /data:image/);
  assert.doesNotMatch(out, /wp-image/);
});

test('belegtes Blockzitat mit Absaetzen bleibt mehrteilig', () => {
  const out = appToHubspotHtml('<blockquote data-src="4"><p>a</p><p>b</p></blockquote>');
  assert.equal(out, '<blockquote><p>a</p><p>b</p></blockquote>');
});

// ── Push-Zusaetze (Lead, Verzeichnis) wandern nie in den Abschnitt zurueck ──

test('Push markiert Lead und Verzeichnis, Zuruecklesen schneidet beides heraus', () => {
  const section = bibliographySectionHtml(HUB_BIB, { list: true, marker: true });
  const pushed = appToHubspotHtml(`<p class="ms-head__lead"><em>Der Lead.</em></p><p>Text.</p>${section}`);
  assert.match(pushed, /^<p class="ms-head__lead"><em>Der Lead\.<\/em><\/p><p>Text\.<\/p>/);
  assert.match(pushed, /<h2 class="sw-bibliography">Quellenverzeichnis<\/h2><ul class="sw-bibliography">/);
  assert.doesNotMatch(pushed, /<div/);
  const stats = {};
  const back = hubspotToAppHtml(pushed, { stats });
  assert.equal(back, '<p>Text.</p>');
  assert.equal(stats.lead, 'Der Lead.');
  assert.equal(stats.bibliographyRemoved, true);
  // Zweiter Zyklus: nichts akkumuliert.
  const again = appToHubspotHtml(`<p class="ms-head__lead"><em>Der Lead.</em></p>${back}${section}`);
  assert.equal(again.match(/Der Lead/g).length, 1);
  assert.equal(again.match(/Quellenverzeichnis/g).length, 1);
});

test('Zuruecklesen ohne Marker-Klassen: Rueckfall ueber Lead-Text und Verzeichnis-Titel', () => {
  const stats = {};
  const out = hubspotToAppHtml('<p><em>Der Lead.</em></p><p>Text.</p><h2>Fazit</h2><p>Ende.</p><h2>Quellenverzeichnis</h2><ul><li>Kafka</li></ul>',
    { lead: 'Der Lead.', bibTitle: 'Quellenverzeichnis', stats });
  assert.equal(out, '<p>Text.</p><h2>Fazit</h2><p>Ende.</p>');
  assert.equal(stats.lead, undefined, 'unmarkierter Lead aendert die Titel-Werkstatt nicht');
});

test('Rueckfall greift nicht, wenn der erste Absatz nicht der Lead ist', () => {
  const out = hubspotToAppHtml('<p>Anderer Anfang.</p><p>Text.</p>', { lead: 'Der Lead.' });
  assert.equal(out, '<p>Anderer Anfang.</p><p>Text.</p>');
});

test('App-Klassen bleiben draussen, nur Marker-Klassen gehen mit', () => {
  const out = appToHubspotHtml('<p class="todo x">a</p><p class="ms-head__kicker"><strong>K</strong></p>');
  assert.equal(out, '<p>a</p><p><strong>K</strong></p>');
});

// ── Listen und Zellen ────────────────────────────────────────────────────────

test('verschachtelte Listen bleiben verschachtelt (beide Richtungen)', () => {
  const html = '<ul><li>A<ul><li>B</li><li>C</li></ul></li><li>D</li></ul>';
  assert.equal(appToHubspotHtml(html), html);
  assert.equal(hubspotToAppHtml(html), html);
  assert.equal(hubspotToAppHtml('<ol><li>A</li><ol><li>B</li></ol></ol>'), '<ol><li>A<ol><li>B</li></ol></li></ol>');
});

test('mehrere Absaetze in li/td bleiben durch <br> getrennt', () => {
  assert.equal(appToHubspotHtml('<ul><li><p>eins</p><p>zwei</p></li></ul>'), '<ul><li>eins<br>zwei</li></ul>');
  assert.equal(hubspotToAppHtml('<ul><li><p>eins</p><p>zwei</p></li></ul>'), '<ul><li>eins<br>zwei</li></ul>');
  assert.equal(appToHubspotHtml('<table><tr><td><p>a</p><p>b</p></td></tr></table>'),
    '<table><tbody><tr><td>a<br>b</td></tr></tbody></table>');
});

// ── Jinja nur im Import, nur innerhalb eines Textstuecks ─────────────────────

test('Jinja-Filter loescht nie ueber Absatzgrenzen', () => {
  assert.equal(hubspotToAppHtml('<p>Preis {{</p><p>Mitte</p><p>}} Ende {% x %}</p>'),
    '<p>Preis {{</p><p>Mitte</p><p>}} Ende</p>');
});

test('Push laesst geschweifte Klammern stehen (als Entity, kein HubL) und der Import auch', () => {
  const pushed = appToHubspotHtml('<p>Template {{ name }} und {% raw %}</p>');
  assert.equal(pushed, '<p>Template &#123;{ name }} und &#123;% raw %}</p>');
  assert.equal(hubspotToAppHtml(pushed), '<p>Template {{ name }} und {% raw %}</p>');
});

// ── Inline-Auszeichnung, Listenstart, Codebloecke ───────────────────────────

test('sup, sub, s/del/strike, code und ol[start] bleiben erhalten', () => {
  const out = appToHubspotHtml('<p>H<sub>2</sub>O x<sup>2</sup> <s>a</s> <del>b</del> <strike>c</strike> <code>x=1</code></p><ol start="5"><li>x</li></ol><ol start="1"><li>y</li></ol>');
  assert.equal(out, '<p>H<sub>2</sub>O x<sup>2</sup> <s>a</s> <s>b</s> <s>c</s> <code>x=1</code></p><ol start="5"><li>x</li></ol><ol><li>y</li></ol>');
  assert.match(hubspotToAppHtml('<p><sup>1</sup><code>c</code></p>'), /<sup>1<\/sup><code>c<\/code>/);
});

test('<pre> mit <br> behaelt die Zeilenumbrueche', () => {
  assert.equal(hubspotToAppHtml('<pre>line1<br>line2<br>  line3</pre>'), '<pre>line1\nline2\n  line3</pre>');
  assert.equal(hubspotToAppHtml('<pre><div>a</div><div>b</div></pre>'), '<pre>a\nb\n</pre>');
});

test('Bildnachweis (p.figure-credit) uebersteht Push und Zuruecklesen ueber drei Zyklen', () => {
  const app = '<figure><img src="https://x.org/a.png" alt="A"><figcaption>Cap</figcaption><p class="figure-credit">Foto: Keystone</p></figure><p>Text</p>';
  const pushed = appToHubspotHtml(app, { images: true });
  // Push: Nachweis als eigener Absatz direkt nach der Figur (kein <p> in der Figur).
  assert.equal(pushed, '<figure><img src="https://x.org/a.png" alt="A"><figcaption>Cap</figcaption></figure><p class="figure-credit">Foto: Keystone</p><p>Text</p>');
  // Der eigene Push-Output sperrt nichts.
  assert.deepEqual(hubspotLossyParts(pushed), []);
  assert.deepEqual(hubspotLockedParts(pushed), []);
  let html = app;
  for (let i = 0; i < 3; i++) {
    html = hubspotToAppHtml(appToHubspotHtml(html, { images: true }), { images: true });
    assert.equal(html, app, `Zyklus ${i + 1}`);
  }
});

test('Bildnachweis: ohne Bilder faellt er mit der Figur, ein freistehender Absatz bleibt', () => {
  const pushed = '<figure><img src="https://x.org/a.png" alt="A"></figure><p class="figure-credit">Foto: K</p><p>Text</p>';
  assert.equal(hubspotToAppHtml(pushed), '<p>Text</p>');
  // Ohne Marker-Klasse (HubSpot strich sie): normaler Absatz, nicht eingehaengt.
  assert.equal(
    hubspotToAppHtml('<figure><img src="https://x.org/a.png" alt="A"></figure><p>Foto: K</p>', { images: true }),
    '<figure><img src="https://x.org/a.png" alt="A"></figure><p>Foto: K</p>',
  );
  // Freistehender Absatz mit Klasse (keine Figur davor): Text bleibt.
  assert.equal(hubspotToAppHtml('<p>A</p><p class="figure-credit">Foto: K</p>', { images: true }), '<p>A</p><p>Foto: K</p>');
});

test('geschuetzte Leerzeichen (U+00A0, U+202F) bleiben in Push und Import erhalten', () => {
  const app = '<p>z.\u00a0B. 10\u202f%  und <em>S.\u00a03</em></p><ul><li>a\u00a0b</li></ul><table><tbody><tr><td>c\u00a0d</td></tr></tbody></table>';
  const pushed = appToHubspotHtml(app);
  assert.match(pushed, /<p>z\.\u00a0B\. 10\u202f% und <em>S\.\u00a03<\/em><\/p>/);
  assert.match(pushed, /<li>a\u00a0b<\/li>/);
  assert.match(pushed, /<td>c\u00a0d<\/td>/);
  const back = hubspotToAppHtml('<p>z.&nbsp;B.\n  10&#8239;%</p><div>lose&nbsp;Zeile</div>');
  assert.equal(back, '<p>z.\u00a0B. 10\u202f%</p><p>lose\u00a0Zeile</p>');
  // Leerer HubSpot-Abstandshalter bleibt weg.
  assert.equal(hubspotToAppHtml('<p>&nbsp;</p><p>A</p>'), '<p>A</p>');
});

test('FIGURE_CREDIT_CLASS deckt sich mit der Markup-SSoT', async () => {
  const { _internals } = (await import('../../lib/hubspot-html.js')).default;
  const { FIGURE_CREDIT_CLASS } = await import('../../public/js/figure/figure-html.js');
  assert.equal(_internals.FIGURE_CREDIT_CLASS, FIGURE_CREDIT_CLASS);
});

test('Links: mailto:, tel: und #anker gehen beidseitig durch, javascript: und relative nur als Text', () => {
  const raw = '<p><a href="mailto:a@b.ch">M</a> <a href="tel:+41441234567">T</a> <a href="#kap-2">A</a> '
    + '<a href="javascript:alert(1)">J</a> <a href="/ueber-uns">R</a> <a href="#">L</a></p>';
  const want = '<p><a href="mailto:a@b.ch">M</a> <a href="tel:+41441234567">T</a> <a href="#kap-2">A</a> J R L</p>';
  assert.equal(hubspotToAppHtml(raw), want);
  assert.equal(appToHubspotHtml(want), want);
});

test('id-Anker an Ueberschriften bleiben beidseitig, unsichere ids fallen', () => {
  const raw = '<h1 id="einleitung">E</h1><h3 id="teil.2">T</h3><h5 id="x&quot;y">U</h5><p id="p1">P</p>';
  const want = '<h2 id="einleitung">E</h2><h3 id="teil.2">T</h3><h4>U</h4><p>P</p>';
  assert.equal(hubspotToAppHtml(raw), want);
  assert.equal(appToHubspotHtml(want), want);
});

test('figure ohne Bild wird entpackt (Bloecke bleiben), mit Bild wie bisher', () => {
  const raw = '<figure><blockquote><p>Zitat</p></blockquote><figcaption>Quelle</figcaption></figure><p>Nach</p>';
  assert.equal(hubspotToAppHtml(raw), '<blockquote><p>Zitat</p></blockquote><p>Quelle</p><p>Nach</p>');
  assert.equal(hubspotToAppHtml(raw, { images: true }), '<blockquote><p>Zitat</p></blockquote><p>Quelle</p><p>Nach</p>');
  // App-Tabelle in einer Figur geht beim Push nicht verloren.
  const pushed = appToHubspotHtml('<figure><table><tbody><tr><td>a</td></tr></tbody></table></figure>', { images: true });
  assert.equal(pushed, '<table><tbody><tr><td>a</td></tr></tbody></table>');
  // Bild-Figur ohne images faellt weiterhin samt Legende.
  assert.equal(hubspotToAppHtml('<figure><img src="https://x/a.png"><figcaption>C</figcaption></figure><p>N</p>'), '<p>N</p>');
});

test('<dl>: Begriff und Erklaerung werden eigene Absaetze', () => {
  assert.equal(hubspotToAppHtml('<dl><dt>Begriff</dt><dd>Erklaerung</dd><dt>Zwei</dt><dd>Mehr</dd></dl>'),
    '<p>Begriff</p><p>Erklaerung</p><p>Zwei</p><p>Mehr</p>');
});

test('eigener Push-Output mit Links, Ankern, entpackter Figur sperrt nie', () => {
  const app = '<h2 id="a1">A</h2><p><a href="mailto:x@y.z">m</a> <a href="#a1">s</a></p>'
    + '<figure><table><tbody><tr><td>1</td></tr></tbody></table></figure>'
    + '<figure><img src="https://x.org/a.png" alt=""><p class="figure-credit">F</p></figure>';
  const pushed = appToHubspotHtml(app, { images: true });
  assert.deepEqual(hubspotLossyParts(pushed), []);
  assert.deepEqual(hubspotLockedParts(pushed), []);
});
