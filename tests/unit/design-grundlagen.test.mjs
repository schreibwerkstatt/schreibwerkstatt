// Gate fuer die Grundlagen-Regeln des Design-Katalogs (docs/design/grundlagen.md,
// docs/design/karten-layout.md), die fuer JEDE Datei gelten und kein eigenes Muster sind.
//
// Geprueft wird:
//   1. Breakpoints stammen aus den Tabellen in grundlagen.md; Gegenstueck = ±0.02px
//   2. keine rohe Farbe ausserhalb von tokens/
//   3. Eckenradius nur ueber --radius-* (0 und 50 % erlaubt)
//   4. z-index: roh nur lokal (≤ 50), nie an einer Regel mit position: fixed
//   5. Zeichenabstand-Tokens nur zu Versalien
//   6. --opacity-disabled genau fuer nicht Bedienbares
//   7. Touch vergroessert nichts (pointer: coarse)
//   8. kein eigenes @media print in der App
//   9. Klassennamen kebab-case (Datenwert hinter `--` ausgenommen)
//  10. Karten-Wurzel: card--<key>, x-cloak, kein x-transition
//  11. Zier-Icons und Chevrons sind aria-hidden, Icon-Knoepfe benannt, x-trap mit .inert
//  12. Balkenbreite per :style nur an den bekannten Balken
//
// Ausnahmen stehen mit Grund in der Allowlist; ein Eintrag ohne Treffer ist rot,
// der Bestand kann also nur schrumpfen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REPO_ROOT, cssRules, cssSources, declarations, htmlFiles, lineOf, rel, stripHtmlComments,
} from './_helpers/scan.mjs';

// Share-Reader und Landing laden tokens.css nicht (docs/design/css-inventar.md).
const STANDALONE = [/^public\/css\/(share|landing[\w-]*)\.css$/, 'public/css/share/'];
const ALL = cssSources();
const APP = cssSources({ exclude: [...STANDALONE, 'public/css/tokens/', 'public/css/tokens.css'] });

const DECLS = APP.flatMap((s) => cssRules(s.text).flatMap((r) => declarations(r.body).map((d) => ({
  ...d,
  value: d.decl.slice(d.decl.indexOf(':') + 1).trim(),
  body: r.body,
  selector: r.selector.replace(/\s+/g, ' '),
  at: `${s.rel}:${r.line}`,
  file: s.rel.replace('public/css/', ''),
}))));

const TAG = /<([a-z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const TAGS = htmlFiles().flatMap((f) => {
  const src = stripHtmlComments(readFileSync(f, 'utf8'));
  return [...src.matchAll(TAG)].map((m) => ({
    tag: m[1], attrs: m[2], parentHidden: /\saria-hidden="true"[^<>]*>\s*$/.test(src.slice(Math.max(0, m.index - 600), m.index)), at: `${rel(f)}:${lineOf(src, m.index)}`, file: rel(f).split('/').pop(),
    cls: (m[2].match(/\sclass="([^"]*)"/)?.[1] || '').split(/\s+/).filter(Boolean),
  }));
});
// var() samt Rueckfall entfernen, von innen nach aussen.
const noVars = (v) => {
  for (let prev; prev !== v;) { prev = v; v = v.replace(/var\(--[\w-]+(?:,[^()]*)?\)/g, ''); }
  return v;
};

/** Treffer gegen die Allowlist halten: unbekannte sind rot, verwaiste Eintraege auch. */
function check(hits, allow, message) {
  const used = new Set();
  const bad = hits.filter((h) => {
    const key = Object.keys(allow).find((k) => h.key === k);
    if (key) used.add(key);
    return !key;
  });
  assert.deepEqual(bad.map((h) => `${h.at}  ${h.text}`), [], message);
  assert.deepEqual(Object.keys(allow).filter((k) => !used.has(k)), [], 'Ausnahme ohne Treffer: Eintrag entfernen');
}
const cssHit = (d) => ({ key: `${d.file} ${d.selector}`, at: d.at, text: `${d.selector} { ${d.decl.replace(/\s+/g, ' ')} }` });
const tagHit = (t) => ({ key: `${t.file} ${t.cls[0] || t.tag}`, at: t.at, text: `<${t.tag} class="${t.cls.join(' ')}">` });

test('Scanner sieht CSS und Markup', () => {
  assert.ok(DECLS.length > 5000 && TAGS.length > 5000, 'Scan ist leer, Gate waere blind');
});

test('Breakpoints nur aus der Leiter in grundlagen.md, Gegenstueck ±0.02px', () => {
  const doc = readFileSync(join(REPO_ROOT, 'docs/design/grundlagen.md'), 'utf8');
  const from = doc.indexOf('**Kanonische Leiter');
  const section = doc.slice(from, doc.indexOf('**Container-Queries**', from));
  const ladder = [...section.matchAll(/^\| ([^|]+)\|/gm)]
    .flatMap((m) => [...m[1].matchAll(/`(\d+)px`/g)].map((x) => Number(x[1])));
  assert.ok(from > 0 && ladder.length >= 10, 'Breakpoint-Tabellen in grundlagen.md nicht gefunden');
  const bad = [];
  for (const s of ALL) {
    for (const m of s.text.matchAll(/@media[^{]*/g)) {
      for (const [, side, px] of m[0].matchAll(/(min|max)-width:\s*([\d.]+)px/g)) {
        const base = side === 'min' ? Number(px) - 0.02 : Number(px) + 0.02;
        if (ladder.includes(Number(px)) || ladder.includes(Number(base.toFixed(2)))) continue;
        bad.push(`${s.rel}:${lineOf(s.text, m.index)}  ${side}-width: ${px}px`);
      }
    }
  }
  assert.deepEqual(bad, [], 'Wert aus der Leiter nehmen; Gegenstueck zu max N ist min N.02px, zu min N ist max (N-1).98px');
});

test('keine rohe Farbe ausserhalb von tokens/', () => {
  const RAW = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(|(?<![\w-])(?:white|black|red|green|blue|gr[ae]y|orange|yellow)(?![\w-])/i;
  const hits = DECLS.filter((d) => {
    if (/^(-webkit-)?mask/.test(d.prop) || d.decl.includes('<svg')) return false; // Maske: nur die Deckung zaehlt
    if (/^(content|font|animation|transition|grid|will-change)/.test(d.prop)) return false;
    const v = d.value.replace(/url\([^)]*\)/g, '')
      .replace(/hsl\(var\(--avatar-hue, 220\) var\(--avatar-[\w-]+\)\)/g, ''); // Personenfarbe: Hue aus den Daten, Rest Token
    return RAW.test(v);
  });
  check(hits.map(cssHit), {
    'analysis/buchlandkarte.css .buchlandkarte-scale-bar--order': 'Legende zur Skala in buchlandkarte/map.js, in beiden Themes gleich',
    'book/pdf-export.css .pdfx-font-preview': 'zeigt Druckschwarz auf Papier, in beiden Themes',
    'book-overview/presence.css .overview-presence-fill': 'stufenlose Farbskala aus --cell-pct',
    'components/manuscript-content.css .share-content': 'Share-Reader kennt die App-Farben nicht',
    'components/manuscript-stream.css .share-content .ms-chapter': 'Rueckfall fuer den Share-Reader',
    'components/manuscript-stream.css .ms-head__kicker': 'Rueckfall fuer den Share-Reader',
    'layout/layout-base.css .boss-screen': 'Chef-Taste: schwarzer Bildschirm',
  }, 'Farbe als Token in tokens/colors.css anlegen (hell und dunkel)');
});

test('Eckenradius nur ueber --radius-*', () => {
  const hits = DECLS.filter((d) => /^border(-[\w-]+)?-radius$/.test(d.prop)
    && /[1-9]/.test(noVars(d.value).replace(/\b50%/g, '')));
  check(hits.map(cssHit), {
    'analysis/buchlandkarte.css .buchlandkarte-scale-bar': 'Bestand: schmale Farbskala',
    'book/pdf-export.css .pdfx-color-picker::-webkit-color-swatch': 'Farbfeld im nativen Picker',
    'components/toggle-switch.css .toggle-switch__track': 'Schalter: Pillenform',
  }, '--radius-none/-md/-lg/-xl verwenden (docs/design/grundlagen.md «Token-Pflicht»)');
});

test('z-index: roh nur lokal (bis 50), position: fixed nur mit --z-*', () => {
  const raw = DECLS.filter((d) => d.prop === 'z-index' && !/var\(--z-|auto/.test(d.value)
    && (Math.abs(parseInt(d.value, 10)) > 50 || /position:\s*fixed/.test(d.body)));
  const without = DECLS.filter((d) => d.prop === 'position' && d.value.startsWith('fixed') && !/z-index\s*:/.test(d.body));
  check([...raw, ...without].map(cssHit), {
    'components/snapshot-reader.css .snapshot-reader__backdrop': 'Ebene traegt der umgebende Reader',
    'editor/ablage.css .ablage-hang--fullscreen': 'z-index steht an .ablage-hang',
    'book/header-actions.css .komplett-status-panel, .avatar-menu-panel, .today-ring-popover, .ablage-popover, .header-sprint-popover': 'z-index steht an der Grundregel der Popovers',
    'layout/aside-split.css .aside-split-aside[data-leaving][style*="display: none"]': 'Leiste auf dem Weg hinaus, gleitet unter dem Inhalt',
  }, 'Ebene aus tokens/scale.css nehmen');
});

test('--tracking-caps* nur zu text-transform: uppercase', () => {
  const hits = DECLS.filter((d) => d.prop === 'letter-spacing' && /--tracking-caps/.test(d.value)
    && !/text-transform:\s*uppercase/.test(d.body));
  check(hits.map(cssHit), {
    'admin/logs.css .log-badge': 'Inhalt kommt in Versalien (INFO, WARN)',
    'analysis/zeitleiste.css .gz-datum': 'Bestand',
    'book/buchorganizer.css .organizer-chapter-label': 'Bestand',
    'book/header-actions.css .avatar-btn': 'Initialen',
    'book/pdf-export.css .pdfx-color-text': 'Hex-Wert',
    'components/share-links.css .share-row__stars, .share-fb__stars': 'Sterne',
    'editor/notebook/edit-toolbar.css .edit-slash-hint': 'Bestand',
    'entities/figuren.css .figur-bz-macht': 'Zeichenfolge, kein Wort',
    'layout/layout-base.css .dev-banner': 'Bestand',
    'page/tagebuch-rueckblick.css .card--tagebuchRueckblick .rb-facet-label': 'Bestand',
  }, 'Gesperrt werden nur Versalien (docs/design/grundlagen.md «Letter-Spacing»)');
});

test(':disabled dimmt mit --opacity-disabled, sonst nichts', () => {
  const OFF = /:disabled|\[disabled\]|\[aria-disabled|disabled(?![\w])/;
  const isOff = (d) => OFF.test(d.selector.replace(/:not\([^)]*\)/g, ''));
  const op = DECLS.filter((d) => d.prop === 'opacity' && d.value !== '1');
  const hits = op.filter((d) => isOff(d) !== /--opacity-disabled/.test(d.value));
  check(hits.map(cssHit), {
    'components/tabs.css .tabs-btn:disabled .tabs-btn-count, .tabs-btn[aria-disabled="true"] .tabs-btn-count': 'Zaehler im bereits gedimmten Reiter',
  }, 'Nicht bedienbar: --opacity-disabled. Gedaempft, aber lesbar: --opacity-dimmed');
  // Der Share-Reader kennt die Tokens nicht, dimmt aber gleich stark.
  const share = ALL.filter((s) => s.rel.startsWith('public/css/share')).flatMap((s) => cssRules(s.text)
    .filter((r) => /:disabled/.test(r.selector.replace(/:not\([^)]*\)/g, '')))
    .flatMap((r) => declarations(r.body).filter((d) => d.prop === 'opacity' && !/:\s*(0?\.4|1)$/.test(d.decl)).map(() => `${s.rel}:${r.line}  ${r.selector}`)));
  assert.deepEqual(share, [], 'Share-Reader: opacity 0.4');
});

test('Touch aendert das Verhalten, nicht die Groesse', () => {
  const SIZE = /(?:^|[;{\s])(?:font-size|(?:min-|max-)?(?:height|width|block-size|inline-size)|padding[\w-]*|gap)\s*:/;
  const allow = {
    'book/header-actions.css': 'Abstand zwischen den Kopf-Knoepfen gegen Fehltipper, Knoepfe gleich gross',
    'components/manuscript-content.css': 'Kaestchen der Aufgabenliste im Lesetext',
    'editor/notebook/name-complete.css': 'Chip gibt es nur auf Touch (Ersatz fuer die Tab-Taste)',
  };
  const hits = [];
  for (const s of APP) {
    for (const m of s.text.matchAll(/@media[^{]*pointer:\s*coarse[^{]*\{/g)) {
      let depth = 1, i = m.index + m[0].length;
      const start = i;
      while (depth && i < s.text.length) { if (s.text[i] === '{') depth++; if (s.text[i] === '}') depth--; i++; }
      if (SIZE.test(s.text.slice(start, i))) hits.push({ key: s.rel.replace('public/css/', ''), at: `${s.rel}:${lineOf(s.text, m.index)}`, text: m[0].trim() });
    }
  }
  check(hits, allow, 'Keine groesseren Knoepfe, Felder oder Zeilen auf Touch');
});

test('kein eigenes @media print in der App', () => {
  assert.deepEqual(APP.filter((s) => /@media[^{]*\bprint\b/.test(s.text)).map((s) => s.rel), [], 'Druck laeuft ueber den PDF-Export');
});

test('Klassennamen in kebab-case', () => {
  const bad = ALL.flatMap((s) => cssRules(s.text).flatMap((r) => (r.selector.match(/\.[a-zA-Z][\w-]*/g) || [])
    .filter((c) => /[A-Z]/.test(c.split('--')[0])).map((c) => `${s.rel}:${r.line}  ${c}`)));
  assert.deepEqual(bad, []);
});

test('Karten-Wurzel: card--<key>, x-cloak, kein x-transition', () => {
  const cards = TAGS.filter((t) => t.cls.includes('card'));
  assert.ok(cards.length > 20, 'keine Karten gefunden');
  check(cards.filter((t) => !t.cls.some((c) => c.startsWith('card--'))).map(tagHit),
    { 'sidebar.html card': 'Seitenbaum, keine Karte mit Akzent' }, 'Akzentklasse card--<key> fehlt');
  const bad = cards.filter((t) => (/\sx-show=/.test(t.attrs) && !/\sx-cloak/.test(t.attrs)) || /\sx-transition/.test(t.attrs));
  assert.deepEqual(bad.map((t) => t.at), [], 'x-show braucht x-cloak; die Bewegung kommt aus cardFadeIn');
});

test('Zier-Icons aria-hidden, Icon-Knoepfe benannt, Fokusfalle mit .inert', () => {
  const bad = TAGS.flatMap((t) => {
    const out = [];
    const hidden = t.parentHidden || /\saria-hidden="true"/.test(t.attrs);
    if (t.tag === 'svg' && t.cls.includes('icon') && !hidden && !/\srole="img"/.test(t.attrs)) out.push('svg.icon ohne aria-hidden="true"');
    if (t.cls.includes('history-chevron') && !hidden && !/\sx-bind="chevron"/.test(t.attrs)) out.push('.history-chevron ohne aria-hidden="true"');
    if (t.cls.includes('icon-btn') && !/\s(:|x-bind:)?aria-label(ledby)?=/.test(t.attrs)) out.push('.icon-btn ohne aria-label');
    if (/\sx-trap[.\w]*=/.test(t.attrs) && !/\sx-trap[.\w]*\.inert/.test(t.attrs)) out.push('x-trap ohne .inert');
    return out.map((m) => `${t.at}  ${m}`);
  });
  assert.deepEqual(bad, []);
});

test('Balkenbreite per :style nur an den bekannten Balken', () => {
  const KNOWN = new Set(['overview-chapter-bar-fill', 'kapitel-page-bar-fill', 'overview-error-bar-fill',
    'kapitel-dash-rank-fill', 'mystats-effort-seg', 'overview-sparkline-hover-col']);
  const bars = TAGS.filter((t) => /\s:style="[^"]*(?<![\w-])'?width'?\s*:/.test(t.attrs));
  assert.ok(bars.length > 5, 'kein Balken gefunden');
  assert.deepEqual(bars.filter((t) => !t.cls.some((c) => KNOWN.has(c))).map((t) => `${t.at}  ${t.cls.join(' ')}`), [],
    'Fortschritt ueber --progress, Kachel-Grafik ueber tile-stacked-bar/divergingRows (docs/design/buchuebersicht.md)');
});
