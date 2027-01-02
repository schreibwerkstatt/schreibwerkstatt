// Push-Sperre + Bild-Vergleich des HubSpot-Syncs:
//   lib/hubspot-html.js#hubspotLossyParts — was der Rundweg verliert
//   lib/sync/image-mirror.js#remoteImageKey — dieselbe HubSpot-Datei unter
//   CDN-, Blog- und Skalier-Adresse ist ein Bild
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

const hubspotHtml = (await import('../../lib/hubspot-html.js')).default;
const { hubspotLossyParts, hubspotToAppHtml } = hubspotHtml;
const { remoteImageKey } = (await import('../../lib/sync/image-mirror.js')).default;

test('hubspotLossyParts: schlichter Post mit Bild, Tabelle, Liste sperrt nicht', () => {
  const body = '<h2>T</h2><p>Text <strong>fett</strong> <span style="color:#f00">rot</span></p>'
    + '<p><img src="https://x.hubspotusercontent-eu1.net/hubfs/1/a.png" alt="a"></p>'
    + '<ul><li>a</li></ul><table><tr><td>1</td></tr></table>';
  assert.deepEqual(hubspotLossyParts(body), []);
});

test('hubspotLossyParts: CTA (Wrapper und HubL), Formular, Modul, Embed, Medien', () => {
  assert.deepEqual(hubspotLossyParts('<span class="hs-cta-wrapper"><a href="https://x">Go</a></span>'), ['hs-cta']);
  assert.deepEqual(hubspotLossyParts('<p>{{ cta(\'abc-123\') }}</p>'), ['hs-cta']);
  assert.deepEqual(hubspotLossyParts('<p>{% form "kontakt" form_to_use="x" %}</p>'), ['hs-form']);
  assert.deepEqual(hubspotLossyParts('<div class="hs-form"></div>'), ['hs-form']);
  assert.deepEqual(hubspotLossyParts('<p>{% module "m" path="@hubspot/rich_text" %}</p>'), ['hs-module']);
  assert.deepEqual(hubspotLossyParts('<div class="hs-embed-wrapper"><iframe src="https://y"></iframe></div>').sort(), ['hs-embed', 'iframe']);
  assert.deepEqual(hubspotLossyParts('<video src="https://v"></video>'), ['video']);
  assert.deepEqual(hubspotLossyParts('<p><img src="http://alt.example/a.png"></p>'), ['image-unsupported']);
});

test('hubspotLossyParts: wörtliche Klammer als Entity (so schreibt der Push sie) ist kein Modul', () => {
  assert.deepEqual(hubspotLossyParts('<p>&#123;{ keine Vorlage }}</p>'), []);
});

test('hubspotToAppHtml: Bilder nur mit images: true', () => {
  const raw = '<p>a</p><p><img src="https://h/x.png" alt="b"></p>';
  assert.doesNotMatch(hubspotToAppHtml(raw), /<img/);
  assert.match(hubspotToAppHtml(raw, { images: true }), /<img src="https:\/\/h\/x\.png" alt="b">/);
});

test('remoteImageKey: CDN, Blog-Domain und Skalier-Adresse sind dieselbe Datei', () => {
  const a = remoteImageKey('https://123.fs1.hubspotusercontent-eu1.net/hubfs/4242/Bilder/Team%20A.png');
  const b = remoteImageKey('https://blog.dotag.example/hubfs/Bilder/Team A.png');
  const c = remoteImageKey('https://blog.dotag.example/hs-fs/hubfs/Bilder/team%20a.png?width=600&name=team.png');
  assert.equal(a, b);
  assert.equal(a, c);
  assert.notEqual(a, remoteImageKey('https://blog.dotag.example/hubfs/Bilder/anderes.png'));
  assert.equal(remoteImageKey('https://fremd.example/a/b.jpg'), 'fremd.example/a/b.jpg');
  assert.equal(remoteImageKey('kein url'), '');
});

// ── Rand am Ende: CTA/Modul nach dem letzten Text bleibt beim Push erhalten ──

const html = (await import('../../lib/hubspot-html.js')).default;

test('hubspotLockedParts: CTA-Block sperrt nirgends (Platzhalter), CTA im Satz schon', () => {
  const tail = '<p>Text</p><h2>Mehr</h2><p>Schluss</p><p>{{ cta(\'abc-1\') }}</p><p>&nbsp;</p>';
  assert.deepEqual(html.hubspotLockedParts(tail), []);
  assert.deepEqual(html.hubspotLossyParts(tail), ['hs-cta'], 'der Verlust selbst bleibt sichtbar');
  // Mitten im Post: reist als Platzhalter im Abschnitt; ob der ihn traegt,
  // prueft der Adapter (cta-missing).
  const middle = '<p>Text</p><p>{{ cta(\'abc-1\') }}</p><p>Schluss</p>';
  assert.deepEqual(html.hubspotLockedParts(middle), []);
  assert.deepEqual(html.hubspotEmbeddableCtaKeys(middle), ['cta:abc-1']);
  assert.deepEqual(html.hubspotEmbeddableCtaKeys(tail), [], 'der Rand am Ende zaehlt nicht');
  // Neben Text im selben Absatz: bleibt ein Verlust.
  assert.deepEqual(html.hubspotLockedParts('<p>Text {{ cta(\'abc-1\') }} mehr</p><p>Schluss</p>'), ['hs-cta']);
  // Gemischt: Ende frei, Mitte sperrt.
  assert.deepEqual(html.hubspotLockedParts('<p>A</p><div class="hs-embed-wrapper"><iframe src="https://y"></iframe></div><p>B</p><p>{{ cta(\'x\') }}</p>').sort(),
    ['hs-embed', 'iframe']);
  // Bild nach dem CTA: der CTA steht mitten — als Platzhalter kein Verlust.
  assert.deepEqual(html.hubspotLockedParts('<p>A</p><p>{{ cta(\'x\') }}</p><p><img src="https://x.hubspotusercontent-eu1.net/hubfs/1/a.png"></p>'), []);
});

test('hubspotPreservedTail: liefert den Rand wörtlich, sonst leer', () => {
  assert.equal(html.hubspotPreservedTail('<p>Text</p><p>{{ cta(\'abc-1\', "x") }}</p><!-- hs --><p></p>'),
    '<p>{{ cta(\'abc-1\', "x") }}</p><!-- hs --><p></p>');
  assert.equal(html.hubspotPreservedTail('<p>Text</p><p></p>'), '', 'leerer Rand ohne Verlust ist kein Rand');
  assert.equal(html.hubspotPreservedTail('<p>Text</p>'), '');
  assert.equal(html.hubspotPreservedTail(''), '');
  // Eine wörtliche Klammer (Entity) im Rand bleibt Entity.
  assert.equal(html.hubspotPreservedTail('<p>A</p><span class="hs-cta-wrapper"><a href="https://x">&#123;{ Go</a></span>'),
    '<span class="hs-cta-wrapper"><a href="https://x">&#123;{ Go</a></span>');
});

test('hubspotToAppHtml: CTA-Text (auch generische hs-cta-Klasse) wandert nicht in den Abschnitt', () => {
  const embed = (raw) => `<hr class="blog-embed" data-embed-kind="hs-cta" data-embed-raw="${raw}">`;
  assert.equal(hubspotToAppHtml('<p>Text</p><span class="hs-cta-node hs-cta-9"><a href="https://x">Jetzt testen</a></span>'),
    '<p>Text</p>' + embed('&lt;span class=&quot;hs-cta-node hs-cta-9&quot;&gt;&lt;a href=&quot;https://x&quot;&gt;Jetzt testen&lt;/a&gt;&lt;/span&gt;'));
  assert.equal(hubspotToAppHtml('<p>Text</p><p>{{ cta(\'abc\') }}</p>'), '<p>Text</p>' + embed('&lt;p&gt;{{ cta(\'abc\') }}&lt;/p&gt;'));
  // CTA im Satz: der Text bleibt, die CTA faellt (und sperrt, s.o.).
  assert.equal(hubspotToAppHtml('<p>Text {{ cta(\'abc\') }} mehr</p>'), '<p>Text mehr</p>');
});

test('hubspotLossyParts: relative Links, Zell-Verbund, Meta-Feld mit Text, unsichere Ueberschrift-ID', () => {
  const { hubspotLockedParts } = hubspotHtml;
  assert.deepEqual(hubspotLossyParts('<p><a href="/ueber-uns">R</a></p>'), ['link-relative']);
  assert.deepEqual(hubspotLossyParts('<p><a href="mailto:a@b.c">M</a> <a href="#x">A</a> <a href="https://x">H</a></p>'), []);
  assert.deepEqual(hubspotLossyParts('<table><tr><td colspan="2">a</td></tr></table>'), ['table-span']);
  assert.deepEqual(hubspotLossyParts('<table><tr><th rowspan="3">a</th></tr></table>'), ['table-span']);
  assert.deepEqual(hubspotLossyParts('<table><tr><td colspan="1">a</td></tr></table>'), []);
  assert.deepEqual(hubspotLossyParts('<p>a</p><div class="hs_cos_wrapper_meta_field">Autor: X</div><p>b</p>'), ['hs-module']);
  assert.deepEqual(hubspotLossyParts('<p>a</p><span class="hs_cos_wrapper_meta_field"> </span>'), []);
  assert.deepEqual(hubspotLossyParts('<h2 id="1 x">H</h2>'), ['format:anchor']);
  assert.deepEqual(hubspotLossyParts('<h2 id="gut">H</h2>'), []);
  assert.deepEqual(hubspotLockedParts('<p><a href="/x">R</a></p><p>b</p>'), ['link-relative']);
});

test('jede HubSpot-Sperrkennung hat einen lesbaren Text (de + en)', async () => {
  const { lockedPartKey } = await import('../../public/js/cards/sync/sync-core.js');
  const fs = await import('node:fs');
  const de = JSON.parse(fs.readFileSync(new URL('../../public/js/i18n/de.json', import.meta.url), 'utf8'));
  const en = JSON.parse(fs.readFileSync(new URL('../../public/js/i18n/en.json', import.meta.url), 'utf8'));
  const ids = ['hs-cta', 'hs-form', 'hs-embed', 'hs-module', 'hs-graphic', 'hs-script', 'hs-style',
    'image-missing', 'image-unsupported', 'link-relative', 'table-span', 'format:anchor',
    'iframe', 'video', 'audio', 'object', 'embed', 'picture'];
  for (const id of ids) {
    const k = lockedPartKey(id);
    assert.ok(k, `keine Zuordnung fuer ${id}`);
    assert.ok(de[k.key] && en[k.key], `${k.key} fehlt in de/en`);
  }
});

test('remoteImageKey: ausserhalb von /hubfs/ unterscheidet die Query zwei Bilder', () => {
  assert.notEqual(remoteImageKey('https://fremd.example/img.php?id=1'), remoteImageKey('https://fremd.example/img.php?id=2'));
});

test('hubspotToAppHtml: Leerzeichen in leerer Auszeichnung trennt weiterhin die Woerter', () => {
  assert.equal(hubspotToAppHtml('<p>Hallo<strong> </strong>Welt</p>'), '<p>Hallo Welt</p>');
  assert.equal(hubspotToAppHtml('<p><strong> </strong></p><p>x</p>'), '<p>x</p>');
});

// Push, Konflikt und Zurückziehen verlangen serverseitig die Rolle «editor».
test('Sync-Karte: Aktionen nur mit Schreibrecht', async () => {
  const { createSyncCard } = await import('../../public/js/cards/sync/sync-core.js');
  const { hubspotCardMethods } = await import('../../public/js/cards/sync/hubspot-actions.js');
  const prev = globalThis.window;
  let edit = true;
  globalThis.window = { __app: { canEdit: () => edit } };
  try {
    const factory = createSyncCard({ key: 'hubspot', jobTypes: {}, methods: hubspotCardMethods });
    const card = typeof factory === 'function' ? factory() : factory;
    Object.assign(card, { connected: true, statusFor: () => 'conflict', linksMap: { 1: { hubspot_state: 'PUBLISHED' } }, pushBusy: {} });
    assert.deepEqual([card.canResolve({ id: 1 }), card.remoteActions({ id: 1 }).length], [true, 2]);
    card.statusFor = () => 'new';
    assert.equal(card.canPush({ id: 1 }), true);
    edit = false;
    assert.equal(card.canPush({ id: 1 }), false);
    assert.deepEqual(card.remoteActions({ id: 1 }), []);
    card.statusFor = () => 'conflict';
    assert.equal(card.canResolve({ id: 1 }), false);
  } finally { globalThis.window = prev; }
});
