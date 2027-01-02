// Gate fuer den Aufbau der Oberflaeche (docs/design/bereiche.md, karten-layout.md,
// css-regeln.md): wer Abstaende, Breiten und den Zustand der Bereiche besitzt.
// Leisten, Kartenkopf, Boards und Dialoge haben ihr eigenes *-single-place-Gate.
//
// Geprueft wird:
//   1. Karten-Wurzel und Layout-Geruest bilden keinen Bezugsrahmen fuer Popover
//      (container-type, transform, filter …); container-type nur an Wrappern
//   2. eine Regel reagiert auf das Fenster ODER auf ihren Platz, nicht auf beides
//   3. Hinweise und Toolbars bringen keinen eigenen Abstand mit
//   4. Fensterbreiten in JS haben ein Gegenstueck im CSS
//   5. Zustand und Bewegung des Seitenbaums schreibt nur ihr Besitzer
//   6. Fensteraufteilung: jedes Feld an beiden Orten, Schluessel und Grenzen nur dort
//
// Ein Listeneintrag ohne Treffer ist rot: die Listen schrumpfen mit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAYOUT_FIELDS } from '../../public/js/shared/layout-fields.js';
import {
  JS_DIR, REPO_ROOT, assertNoStale, cssRules, cssSources, declarations, lastCompounds, lineOf, rel, stripJsComments, walk,
} from './_helpers/scan.mjs';

const ALL = cssSources();
const APP = cssSources({ exclude: [/^public\/css\/(share|landing[\w-]*)\.css$/, 'public/css/share/'] });
const RULES = APP.flatMap((s) => cssRules(s.text).flatMap((r) => r.selectors.map((sel) => ({
  sel: sel.replace(/\s+/g, ' '), last: lastCompounds(sel)[0], decls: declarations(r.body),
  file: s.rel.replace('public/css/', ''), at: `${s.rel}:${r.line}`,
}))));
const JS = walk(JS_DIR, { ext: /\.js$/, skipDirs: ['vendor'] })
  .map((f) => ({ file: rel(f).replace('public/js/', ''), src: stripJsComments(readFileSync(f, 'utf8')) }));
const valueOf = (d) => d.decl.slice(d.decl.indexOf(':') + 1).trim();

/** Fundstellen von `re` in JS ausserhalb der Besitzer. */
const jsOutside = (re, owners) => {
  for (const o of owners) assert.ok(JS.some((j) => j.file === o && j.src.match(re)), `${o}: Muster trifft den Besitzer nicht mehr, Gate waere blind`);
  return JS.filter((j) => !owners.includes(j.file))
    .flatMap((j) => [...j.src.matchAll(re)].map((m) => `${j.file}:${lineOf(j.src, m.index)}  ${m[0].trim()}`));
};

test('Karten-Wurzel und Layout-Geruest sind kein Bezugsrahmen fuer Popover', () => {
  const ROOT = /^(?:\.card(?:--[\w-]+)?|\.layout(?:-main)?|\.aside-split(?:-aside)?)(?![\w-])(?!.*::)/;
  const PROPS = /^(?:transform|translate|scale|rotate|filter|backdrop-filter|perspective|will-change|contain|container|container-type)$/;
  const bad = RULES.filter((r) => ROOT.test(r.last)).flatMap((r) => r.decls
    .filter((d) => PROPS.test(d.prop) && !/^(?:none|normal|auto)$/.test(valueOf(d)))
    .map((d) => `${r.at}  ${r.sel} { ${d.decl} }`));
  assert.deepEqual(bad, [], 'auf einen Wrapper um den Bereich setzen: fixe Popover darin stehen sonst verschoben (css-regeln.md)');

  const fade = RULES.find((r) => r.sel === '.card')?.decls.find((d) => d.prop === 'animation');
  assert.match(fade?.decl || '', /cardFadeIn\b.*\bbackwards\b/, '.card blendet mit `backwards` ein: `both` liesse ein transform stehen');
});

test('container-type nur an Wrappern, die bekannt kein Popover tragen', () => {
  const allow = {
    'admin/js-errors.css .js-errors-list': 'Fehlerliste, nur Knoepfe',
    'admin/logs.css .log-list-wrap': 'Protokollzeilen',
    'admin/parse-fails.css .parse-fails-list': 'Fehlerliste, nur Knoepfe',
    'book-overview/base.css .overview-grid--cq': 'Kachelraster',
    'book-overview/base.css .overview-tile': 'Kachel, nur Anzeige',
    'book/motiv.css .motiv-occ-list': 'Fundstellen, Menue liegt ausserhalb',
    'components/year-month-heatmap.css .ymheat': 'Kalenderraster',
    'entities/figuren-alter.css .figur-alter .table-scroll': 'Tabelle',
    'entities/ideen-board.css .ideen-board-wrap': 'Board, Menues sind teleportiert',
    'page/page-view.css .page-editor-wrap': 'Editor-Popover sind teleportiert',
    'page/tagebuch-rueckblick.css .card--tagebuchRueckblick .rb-history-list': 'Verlaufsliste',
  };
  const seen = new Set();
  const bad = RULES.filter((r) => r.decls.some((d) => /^container(-type)?$/.test(d.prop) && valueOf(d) !== 'normal'))
    .filter((r) => { const k = `${r.file} ${r.sel}`; seen.add(k); return !allow[k]; }).map((r) => `${r.at}  ${r.sel}`);
  assert.deepEqual(bad, [], 'pruefen, ob darunter ein verankertes Popover haengt, dann mit Grund eintragen');
  assertNoStale(allow, seen);
});

test('eine Regel folgt dem Fenster oder ihrem Platz, nicht beiden', () => {
  const allow = {
    'book-overview/kapitel.css .overview-chapter-row': 'Kapitelkachel: schmales Fenster und schmale Kachel stapeln bei verschiedenen Breiten',
    'book-overview/kapitel.css .overview-chapter-meta': 'wie .overview-chapter-row',
    'book-overview/kapitel.css .overview-chapter-delta': 'wie .overview-chapter-row',
  };
  const inside = (text, at) => {
    const out = new Set();
    for (const m of text.matchAll(new RegExp(`@${at}[^{]*(?:width|height)[^{]*\\{`, 'g'))) {
      const from = m.index + m[0].length;
      let to = from;
      for (let depth = 1; to < text.length && depth; to++) depth += text[to] === '{' ? 1 : text[to] === '}' ? -1 : 0;
      for (const r of cssRules(text.slice(from, to - 1))) r.selectors.forEach((s) => out.add(s.replace(/\s+/g, ' ')));
    }
    return out;
  };
  const both = APP.flatMap((s) => {
    const container = inside(s.text, 'container');
    return [...inside(s.text, 'media')].filter((sel) => container.has(sel)).map((sel) => `${s.rel.replace('public/css/', '')} ${sel}`);
  });
  assert.deepEqual(both.filter((k) => !allow[k]), [], '@media oder @container waehlen (css-regeln.md «Mobile-Strategie»)');
  assertNoStale(allow, new Set(both));
});

test('Hinweise und Toolbars bringen keinen eigenen Abstand mit', () => {
  // Bestand: eigene Hinweis-Klassen mit eigenem Abstand. Nicht ergaenzen, sondern
  // `.card-hint` nehmen; wer eine davon umstellt, streicht sie hier.
  const OLD = [
    'analysis/analysis.css .lektorat-progress-note',
    'analysis/buchlandkarte.css .buchlandkarte-hint',
    'analysis/buchlandkarte.css .buchlandkarte-section-hint',
    'analysis/heatmap.css .fehler-trend-note',
    'analysis/kapitel-review.css .kapitel-empty-hint',
    'analysis/komplett-scope.css .komplett-scope-hint',
    'analysis/wortschatz.css .wortschatz-kpi-note',
    'analysis/wortschatz.css .wortschatz-list-hint',
    'book/motiv.css .motiv-check-hint',
    'book/motiv.css .motiv-hint',
    'book/pdf-export.css .pdfx-color-hint',
    'book/plot/zeit.css .plot-zeit-hint',
    'chat.css .chat-input-hint',
    'chat.css .chat-msg-hint',
    'components/chat-vorschlag.css .chat-vorschlag-note',
    'components/view-menu.css .view-menu-hint',
    'entities/figuren-graph.css .figur-legend-body .figur-soziogramm-hint',
    'entities/figuren-graph.css .figur-soziogramm-hint',
    'entities/ideen.css .idee-check-hint',
    'entities/ideen.css .ideen-board-hint',
    'analysis/buchlandkarte.css .buchlandkarte-toolbar',
    'entities/figuren-graph.css .figuren-graph-toolbar',
    'page/page-view.css .page-editor-toolbar',
  ];
  const seen = new Set();
  const bad = [];
  for (const r of RULES) {
    const toolbar = /\.[\w-]+-toolbar(?![\w-])/.test(r.last);
    const hint = /\.[\w-]+-(?:hint|note)(?![\w-])/.test(r.last) && !/\.card-(?:hint|form-hint|empty-hint|form-field-note)(?![\w-])/.test(r.last);
    if (!toolbar && !hint) continue;
    const own = r.decls.filter((d) => /^margin(?:-top|-bottom|-block[\w-]*)?$/.test(d.prop)
      && !/^(?:0|auto)(?:\s+(?:0|auto))*$/.test(valueOf(d))
      && !(toolbar && valueOf(d).includes('--card-gap-section')));
    if (!own.length) continue;
    const key = `${r.file} ${r.sel}`;
    seen.add(key);
    if (!OLD.includes(key)) bad.push(`${r.at}  ${r.sel} { ${own.map((d) => d.decl).join('; ')} }`);
  }
  assert.deepEqual(bad, [], 'Hinweis = `.card-hint` ohne Abstand, Toolbar = --card-gap-section nach unten (karten-layout.md «Karten-Innenraum»)');
  assertNoStale(OLD, seen);
});

test('Fensterbreiten in JS haben ein Gegenstueck im CSS', () => {
  // Grenze zwischen den Haelften: max 1099.98 und min 1100 sind dieselbe, max 1099 nicht.
  const bound = ([, side, px]) => (side === 'max' ? Number(px) + 0.02 : Number(px)).toFixed(2);
  // layout-mq.js selbst ist ausgenommen: die Aufteilung schaltet im CSS ueber Klassen.
  const css = new Set(ALL.flatMap((s) => [...s.text.matchAll(/@media[^{]*/g)]
    .flatMap((m) => [...m[0].matchAll(/(min|max)-(?:width|height):\s*([\d.]+)px/g)].map(bound))));
  const hits = JS.filter((j) => j.file !== 'app/layout-mq.js').flatMap((j) => [
    ...[...j.src.matchAll(/\((min|max)-(?:width|height):\s*([\d.]+)px\)/g)].map((m) => ({ m, px: bound(m) })),
    ...[...j.src.matchAll(/\b(?:innerWidth|vw)\s*<=\s*(\d+)/g)].map((m) => ({ m, px: bound([, 'max', m[1]]) })),
  ].map(({ m, px }) => ({ at: `${j.file}:${lineOf(j.src, m.index)}  ${m[0]}`, px })));
  assert.ok(hits.length >= 6, `nur ${hits.length} Fensterbreiten gefunden, Gate waere blind`);
  assert.deepEqual(hits.filter((h) => !css.has(h.px)).map((h) => h.at), [], 'JS und CSS schalten sonst bei verschiedenen Breiten');
});

test('Zustand und Bewegung des Seitenbaums schreibt nur ihr Besitzer', () => {
  const bad = [
    ...jsOutside(/\.(?:sidebarHidden|sidebarDrawerOpen|sidebarDrawerUsed)\s*=(?!=)/g, ['app/sidebar.js']),
    ...jsOutside(/['"](?:sidebar-drawer-open|has-top-edge)['"]/g, ['app/sidebar.js']),
    ...jsOutside(/\.viewSwitching\s*=(?!=)/g, ['app/view-switch.js']),
    ...jsOutside(/['"](?:data-(?:moving|leaving|parking)|--leave-[\w-]+)['"]/g, ['app/layout-move.js']),
  ];
  assert.deepEqual(bad, [], 'toggleSidebar()/closeSidebarDrawer() bzw. moveLayout() rufen (bereiche.md)');

  const move = JS.find((j) => j.file === 'app/layout-move.js').src;
  const frames = [...move.matchAll(/\{([^{}]*)\}/g)].filter((m) => /\b(?:transform|opacity)\s*:/.test(m[1]));
  assert.ok(frames.length, 'keine Keyframes in layout-move.js gefunden');
  const moved = frames.flatMap((m) => [...m[1].matchAll(/\b(width|height|left|right|top|bottom|margin\w*|padding\w*|flex\w*|grid\w*)\s*:/g)].map((x) => x[1]));
  assert.deepEqual(moved, [], 'bewegt wird nur transform und opacity');
});

test('Fensteraufteilung: jedes Feld an beiden Orten, Schluessel und Grenzen nur dort', () => {
  const prefs = JS.find((j) => j.file === 'app/layout-prefs.js').src;
  const local = prefs.match(/const LOCAL = \{([\s\S]*?)\n\};/)?.[1] || '';
  const fields = [...local.matchAll(/^\s*(\w+):\s*\{\s*key:\s*'([^']+)'/gm)];
  assert.deepEqual(fields.map((m) => m[1]).sort(), Object.keys(LAYOUT_FIELDS).sort(), 'LOCAL (layout-prefs.js) und LAYOUT_FIELDS (layout-fields.js) muessen gleich sein: sonst wird der Wert still nie gespeichert');

  const keys = fields.map((m) => m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  assert.deepEqual(jsOutside(new RegExp(`(?:ls(?:Get|Set|Remove)|localStorage\\.\\w+)\\(\\s*['"](?:${keys})['"]|key:\\s*'(?:${keys})'`, 'g'), ['app/layout-prefs.js']), [], 'layoutPref()/setLayoutPref() nehmen');

  const spacing = readFileSync(join(REPO_ROOT, 'public/css/tokens/spacing.css'), 'utf8');
  for (const j of JS) {
    for (const [, name] of j.src.matchAll(/\b(?:minVar|maxVar):\s*'(--[\w-]+)'/g)) {
      assert.ok(spacing.includes(`${name}:`), `${j.file}: ${name} fehlt in tokens/spacing.css`);
    }
  }
  const limits = RULES.filter((r) => !r.file.startsWith('tokens/')).flatMap((r) => r.decls
    .filter((d) => /^--(?:(?:sidebar|aside)-w-(?:min|max|default|wide)|sticky-(?:top|bottom)|layout-gap)$/.test(d.prop))
    .filter((d) => !/^--sticky-(?:top|bottom):\s*0px$/.test(d.decl)) // Vollbild: kein Rahmen
    .map((d) => `${r.at}  ${d.decl}`));
  assert.deepEqual(limits, [], 'Breitengrenzen und Klebe-Rahmen stehen nur in tokens/spacing.css');
});
