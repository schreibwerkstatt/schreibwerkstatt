// Gate fuer die Designsprache ueber alle Karten (docs/design/grundlagen.md
// «Token-Pflicht», «Motion-Patterns», docs/design/karten-layout.md «Heading-Hierarchie»).
// Werte je Eigenschaft prueft design-grundlagen.test.mjs, hier geht es um die Wortwahl.
//
// Geprueft wird:
//   1. Schrift: Serif nur fuer Titel, Lesetext und Kennzahlen, Mono nur fuer Technisches
//   2. Erhebung: weicher Schatten nur ueber --shadow-*
//   3. Bewegung: kein Layout-Wert in einer transition (ausser Balken), keine eigene
//      Kurve, dieselbe Animation nur einmal definiert
//   4. Ueberschriften im Markup nur mit bekannter Klasse
//   5. Kanten von 2 und 3px nur ueber --border-thick / --border-accent
//
// Ein Listeneintrag ohne Treffer ist rot: die Listen schrumpfen mit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules, cssSources, declarations, htmlFiles, lineOf, rel, stripHtmlComments } from './_helpers/scan.mjs';

// Share-Reader und Landing haben eigene Schrift- und Farbvariablen.
const APP = cssSources({ exclude: [/^public\/css\/(share|landing[\w-]*|tokens)\.css$/, 'public/css/share/', 'public/css/tokens/'] });
const DECLS = APP.flatMap((s) => cssRules(s.text).flatMap((r) => declarations(r.body).map((d) => ({
  prop: d.prop, value: d.decl.slice(d.decl.indexOf(':') + 1).trim().replace(/\s+/g, ' '),
  selector: r.selector.replace(/\s+/g, ' '), file: s.rel.replace('public/css/', ''), line: r.line,
}))));
const show = (d) => `${d.file}:${d.line}  ${d.selector} { ${d.prop}: ${d.value} }`;

/** Jeder Treffer braucht einen passenden Eintrag, jeder Eintrag einen Treffer. */
function onlyIn(hits, allowed, message) {
  const used = new Set();
  const bad = hits.filter((d) => {
    const a = allowed.find((re) => re.test(`${d.file} ${d.selector}`));
    if (a) used.add(a);
    return !a;
  });
  assert.deepEqual(bad.map(show), [], message);
  assert.deepEqual(allowed.filter((a) => !used.has(a)).map(String), [], 'Eintrag ohne Treffer: entfernen');
}

test('Serif nur fuer Titel, Lesetext und Kennzahlen', () => {
  onlyIn(DECLS.filter((d) => d.prop === 'font-family' && /--font-serif/.test(d.value)), [
    /^layout\/base\.css /, /card-title/, /\.section-heading$/, /werkstatt-detail-name/, /rb-period-label/, // Titel
    /^editor\/(book|focus)\//, /page-head/, /edit-slash-item--poem/, // Manuskript
    /page-content-view/, /rb-essay/, /zitat-text/, /sources-preview/, // Lesetext, Zitat, Literaturangabe
    /^book-overview\/\S+ \.overview-[\w-]+$/, // Kennzahlen
    /jmnode\.root/, // Wurzel der Mindmap = Name der Figur
  ], 'Oberflaeche ist --font-sans');
});

test('Mono nur fuer Code, Logs, Schluessel, Pfade und Tasten', () => {
  onlyIn(DECLS.filter((d) => d.prop === 'font-family' && /--font-mono/.test(d.value)), [
    /^admin\//, /\bkbd\b/, /avatar-menu-item-key/, /\bcode\b/, /copy-field-value/, /folder-import-log/,
    /share-row__url-input/, /pdfx-color-text/, /diagram-/, /sources-export-preview/, /diff-cell--pre/, /\.mention/,
  ], 'Woerter aus dem Text stehen in --font-sans (docs/design/grundlagen.md «Font-Family»)');
});

test('weicher Schatten nur ueber --shadow-*', () => {
  const hits = DECLS.filter((d) => d.prop === 'box-shadow' && d.value.split(/,(?![^(]*\))/).some((part) => {
    if (/var\(--shadow-/.test(part) || /\binset\b/.test(part)) return false;
    const len = part.replace(/(?:var|color-mix|calc)\((?:[^()]|\([^()]*\))*\)/g, '').match(/-?[\d.]+(?:px|rem|em)?(?=\s|$)/g) || [];
    return parseFloat(len[2] || '0') > 0;
  }));
  onlyIn(hits, [
    /update-all-btn/, // Kopf-Knopf, kleiner als jede Stufe
    /word-popover\.css/, // laeuft auch in den nativen Clients ohne --shadow-*
  ], 'Stufe waehlen: --shadow-sm/-md/-lg; Ringe (Unschaerfe 0) sind frei');
});

test('transition bewegt kein Layout, eigene Kurven gibt es nicht', () => {
  onlyIn(DECLS.filter((d) => d.prop === 'transition' && /(?<![\w-])(?:all|(?:min-|max-)?(?:width|height)|top|left|right|bottom|inset[\w-]*|margin[\w-]*|padding[\w-]*|gap|flex[\w-]*|grid[\w-]*)(?![\w-])/.test(d.value.replace(/var\([^)]*\)/g, ''))), [
    /^book-overview\/.*-fill$/, /\.progress-bar$/, /mystats-effort-seg/, /overview-stacked-seg/, // Balken
    /\.tabs-btn::after/, /\.skip-link/,
  ], 'Bereiche bewegt moveLayout(), Klappen x-collapse, alles andere transform/opacity');
  assert.deepEqual(DECLS.filter((d) => /^(transition|animation)/.test(d.prop) && /cubic-bezier|steps\(/.test(d.value)).map(show), [], 'Kurve als --ease-* in tokens/motion.css');
});

test('dieselbe Animation ist nur einmal definiert', () => {
  const byBody = new Map();
  const names = new Map();
  for (const s of APP) {
    for (const m of s.text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)) {
      const at = `${m[1]} (${s.rel}:${lineOf(s.text, m.index)})`;
      const body = m[2].replace(/\s+|;(?=\s*\})/g, '');
      byBody.set(body, [...(byBody.get(body) || []), at]);
      names.set(m[1], [...(names.get(m[1]) || []), at]);
    }
  }
  assert.ok(names.size > 10, 'keine @keyframes gefunden');
  // Die nativen Clients laden spellcheck.css ohne primitives.css.
  const twice = [...byBody.values(), ...names.values()].filter((v) => v.length > 1)
    .map((v) => v.filter((x) => !x.startsWith('lt-badge-spin '))).filter((v) => v.length > 1);
  assert.deepEqual(twice, [], 'vorhandene Animation verwenden (targetFlash, spin, cardFadeIn, dockDotBreathe)');
});

test('Ueberschriften nur mit bekannter Klasse', () => {
  const KNOWN = [
    'card-title', 'card-section-title', 'section-heading', 'site-title', 'page-head__title', 'admin-settings-subheading',
    // Bestand mit eigener Klasse oder ohne; neue nehmen card-section-title/section-heading.
    'admin-usage-h3--spaced', 'admin-usage-billing-subheading', 'figur-group-title', 'motiv-panel-heading', 'share-stats__heading',
    'snapshots-pubdiff__title', 'snapshots-compare__title', 'snapshots-trash__title', 'stil-rhythm-title', 'redundanz-figs-title',
    'conflict-modal__title', 'werkstatt-detail-name', 'help-group-title', 'help-feature-title', 'changelog-version',
    'research-findings__head', 'rb-period-label',
  ];
  const BARE = 6;
  const used = new Set();
  const bad = [];
  const bare = [];
  for (const f of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(f, 'utf8'));
    for (const m of src.matchAll(/<h[1-6]\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
      const at = `${rel(f)}:${lineOf(src, m.index)}`;
      const cls = (m[1].match(/\sclass="([^"]*)"/)?.[1] || '').split(/\s+/).filter(Boolean);
      const hit = KNOWN.filter((c) => cls.includes(c));
      hit.forEach((c) => used.add(c));
      if (!cls.length) bare.push(at);
      else if (!hit.length) bad.push(`${at}  ${cls.join(' ')}`);
    }
  }
  assert.deepEqual(bad, [], 'card-section-title bzw. section-heading verwenden');
  assert.ok(bare.length <= BARE, `Ueberschrift ohne Klasse (${bare.length}, erlaubt ${BARE}):\n${bare.join('\n')}`);
  assert.deepEqual(KNOWN.filter((c) => !used.has(c)), [], 'Klasse ohne Fundstelle: Eintrag entfernen');
});

test('Kanten von 2 und 3px nur ueber --border-thick / --border-accent', () => {
  const hits = DECLS.filter((d) => /^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-width)?$/.test(d.prop)
    && /(?<![\w.-])[23]px/.test(d.value.replace(/var\([^)]*\)/g, '')));
  onlyIn(hits, [
    /^components\/(manuscript-content|comment-rail)\.css /, // laeuft auch im Share-Reader ohne App-Tokens
    /^editor\/focus\/focus-content\.css /, // stabilisiert, laeuft auch in den nativen Clients
  ], '--border-accent (Akzentkante) oder --border-thick verwenden');
});
