// Tripwire fuer public/CLAUDE.md «A11y: klickbare Nicht-Buttons»: ein `@click`
// auf einem nicht-interaktiven Element (div/span/li/td/tr/p/h*/img/section/
// article) ist mit der Maus erreichbar, mit der Tastatur nicht. Pflicht ist
// `.internal-link` (role=button + tabindex + Enter/Leertaste ueber die globale
// Delegation in public/js/app/boot/internal-links.js), ein echtes <button> oder
// eigenes `role` + `tabindex`. Was bewusst kein Tastaturziel ist (Delegation in
// gerendertes HTML, Backdrop, reine `.stop`-Schranken ohne Ausdruck), steht mit
// Begruendung in ALLOW.
//
// Zweite Regel: `.internal-link` nie direkt am <li> — role=button ersetzt die
// listitem-Rolle, der Screenreader verliert Liste und Position. Das Klickziel
// gehoert an ein inneres Element.
//
// Vierte Regel (unten): `.internal-link` nie direkt am <td>/<th> — role=button
// ersetzt die Zellen-Rolle, der Screenreader verliert die Tabellen-Navigation
// (Zeile/Spalte). Klickbare Zelle: <button class="heatmap-cell-btn"> in der
// Zelle; klickbarer Kopf: `.internal-link` am <span> im <th>.
//
// Verlaufszeile (`.history-item`, DESIGN.md «History-Item-List»): die Flaeche
// ist Maus-Abkuerzung ohne Rolle, der Tastaturweg ist der innere Oeffnen-Knopf
// `<button class="… history-item-open">`. Eine solche Zeile gilt als erreichbar,
// ohne ALLOW-Eintrag; role=button an der Zeile machte Loeschen & Co. zum Teil
// eines Knopfs (Knopf im Knopf).
//
// Dritte Regel: `.internal-link` traegt kein Aussehen. Das Link-Aussehen ist
// `.text-link`; Zeilen und Kacheln zeigen Hover ueber ihren eigenen Hintergrund.
// Darum setzt keine `.internal-link`-Hover-Regel Unterstreichung oder Deckkraft,
// und ein <button> traegt die Klasse nicht (er ist ohnehin bedienbar).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { innerOf, HISTORY_OPEN_BTN_RE } from './_helpers/scan.mjs';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const PARTIALS = join(REPO_ROOT, 'public', 'partials');

const FILES = [
  'public/index.html',
  ...readdirSync(PARTIALS).filter(f => f.endsWith('.html')).map(f => `public/partials/${f}`),
];

// [Datei, eindeutiger Ausschnitt des Tags, Begruendung]
const ALLOW = [
  ['public/index.html', 'class="boss-screen"',
    'Privacy-Vorhang (aria-hidden); Klick ist Maus-Abkuerzung, die Tastatur hebt ihn ueber das Chef-Kuerzel auf (editor/shortcuts.js)'],
  ['public/partials/ablage-list.html', 'class="ablage-item-preview"',
    'Klick auf den gekappten Anriss ist Maus-Abkuerzung; Tastaturweg ist der Knopf «Ganzen Text anzeigen» darunter'],
  ['public/partials/editor-body-view.html', 'class="page-content-view"',
    'Delegation in gerendertes Seiten-HTML (Marker, Todos, Links) — Klickziele sind die Kinder, nicht der Container'],
  ['public/partials/editor-findings.html', 'x-html="$app.analysisOut"',
    'Delegation auf die Diskutieren-<button> im gerenderten Lektorat-Output'],
  ['public/partials/ereignisse-grafik.html', '@click="onGrafikClick($event)"',
    'Delegation auf die Ereignis- und Jahres-<button> der gezeichneten Grafik (cards/ereignisse/zeichnen.js); Pfeiltasten ueber @keydown'],
  ['public/partials/palette.html', 'class="palette-overlay"',
    'Backdrop der Command-Palette (Klick daneben schliesst); Tastatur schliesst per Esc'],
  ['public/partials/sidebar.html', 'class="history-chevron"',
    'Chevron im Kapitelkopf; Tastatur ueber den Kopf selbst (Enter/Leertaste) und die Baum-Tastatur (book/tree/keyboard.js)'],
  // Kachel mit mehreren Klickzielen: kein role=button, dessen Kinder waeren fuer
  // Screenreader unsichtbar. Flaeche ist Maus-Abkuerzung, Tastatur ueber den
  // Titel-<button> des Fragments tile-open-title.
  ...['edit-status', 'counts', 'charts', 'chapter-quality', 'writing'].map(p => [
    `public/partials/bookoverview-${p}.html`, `'overview-tile--area-click': canOpen()`,
    'Kachel mit mehreren Klickzielen, Tastatur ueber den Titel-<button> (tile-open-title.html)']),
  ['public/partials/page-revisions-viewer.html', 'class="revision-diff-body"',
    'Delegation auf die Luecken-<button> im gerenderten Diff (diff/diff-skip.js)'],
  ['public/partials/snapshots-compare.html', 'class="revision-diff-body"',
    'Delegation auf die Luecken-<button> im gerenderten Diff (diff/diff-skip.js)'],
  ['public/partials/recherche-item.html', 'class="research-item-head research-item-body--clickable"',
    'Zeilenkopf mit Titel-, Stift- und Menue-Knopf darf kein role=button sein; Flaeche klappt per Maus auf/zu, Tastatur ueber den Titel-<button> (aria-expanded)'],
  ['public/partials/recherche-item.html', 'class="research-item-preview research-item-body--clickable"',
    'Anriss mit Link-, Verweis- und Tag-Knoepfen darf kein role=button sein; Flaeche klappt per Maus auf, Tastatur ueber den Titel-<button>'],
  ['public/partials/figuren.html', '@click="figurRowBodyClick(f, $event)"',
    'Figurenzeile mit Titel-, Verweis-, Menue- und Chevron-Knopf darf kein role=button sein; Flaeche klappt per Maus auf/zu, Tastatur ueber den Chevron-<button> (aria-expanded) bzw. den Titel-<button> (Bearbeiten)'],
  ['public/partials/orte-list.html', '@click="ortRowBodyClick(o, $event)"',
    'Schauplatz-Zeile mit Titel-, Verweis-, Menue- und Chevron-Knopf darf kein role=button sein; Flaeche klappt per Maus auf/zu, Tastatur ueber den Chevron-<button> bzw. den Titel-<button>'],
  ['public/partials/szenen.html', '@click="szeneRowBodyClick(s, $event)"',
    'Szenenzeile mit Titel-, Verweis- und Menue-Knopf darf kein role=button sein; Flaeche klappt per Maus auf/zu, Tastatur ueber den Titel-<button> (aria-expanded)'],
  ['public/partials/world-facts.html', '@click="wfRowBodyClick(f, $event)"',
    'Fakt-Zeile mit Aussage-, Verweis-, Menue- und Chevron-Knopf darf kein role=button sein; Flaeche klappt per Maus auf/zu, Tastatur ueber den Chevron-<button> bzw. den Aussage-<button> (Bearbeiten)'],
  ['public/partials/snapshots-reader.html', 'class="snapshot-reader__backdrop"',
    'Backdrop des Fassungs-Readers; Tastatur schliesst per Esc bzw. Schliessen-Knopf'],
  ['public/index.html', 'class="sidebar-drawer-backdrop"',
    'Backdrop der mobilen Seitenleisten-Schublade; Tastatur schliesst per Esc bzw. Navigation'],
];

const TAG_RE = /<(div|span|li|td|tr|p|h[1-6]|img|section|article)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
// `@click` / `x-on:click` mit Ausdruck; `.outside` ist kein Aktivieren.
const CLICK_RE = /(?:@click|x-on:click)((?:\.[\w-]+)*)="([^"]*)"/g;

function clickHandlers(attrs) {
  return [...attrs.matchAll(CLICK_RE)]
    .filter(m => !m[1].split('.').includes('outside') && m[2].trim() !== '');
}

// Verlaufszeile mit innerem Oeffnen-Knopf (siehe Kopf).
export function isHistoryRowWithOpenButton(attrs, inner) {
  return /(?:^|\s)class="history-item\b/.test(attrs) && [...inner.matchAll(HISTORY_OPEN_BTN_RE)].length > 0;
}

function keyboardReachable(attrs) {
  if (/internal-link/.test(attrs)) return true;
  // Schreibflaeche (Editor) — Klick setzt den Cursor, kein Aktivieren.
  if (/(?:^|\s|:)contenteditable=/.test(attrs)) return true;
  // Listbox-Eintrag: Tastatur fuehrt das besitzende Eingabefeld (Pfeiltasten +
  // aria-selected), der Eintrag selbst ist bewusst kein Tab-Stopp.
  if (/(?:^|\s)role="option"/.test(attrs)) return true;
  return /(?:^|\s|:)role=/.test(attrs) && /(?:^|\s|:)tabindex=/.test(attrs);
}

export function findOffenders(files, read, allow = ALLOW) {
  const offenders = [];
  const used = new Set();
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(TAG_RE)) {
      const attrs = m[2];
      if (!clickHandlers(attrs).length || keyboardReachable(attrs)) continue;
      if (isHistoryRowWithOpenButton(attrs, innerOf(src, m.index, m[1]))) continue;
      const hit = allow.findIndex(([f, snip]) => f === file && m[0].includes(snip));
      if (hit >= 0) { used.add(hit); continue; }
      const line = src.slice(0, m.index).split('\n').length;
      offenders.push(`${file}:${line} <${m[1]}>`);
    }
  }
  return { offenders, used };
}

export function findListItemLinks(files, read) {
  const out = [];
  const re = /<li\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(re)) {
      if (!/internal-link/.test(m[1])) continue;
      out.push(`${file}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  return out;
}

export function findCellLinks(files, read) {
  const out = [];
  const re = /<(td|th)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(re)) {
      if (!/internal-link/.test(m[2])) continue;
      out.push(`${file}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  return out;
}

export function findButtonLinks(files, read) {
  const out = [];
  const re = /<button\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(re)) {
      if (!/internal-link/.test(m[1])) continue;
      out.push(`${file}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  return out;
}

// Regel-Bloecke, deren Selektor `.internal-link` mit `:hover` kombiniert und die
// trotzdem Unterstreichung oder Deckkraft setzen.
export function findStyledHover(files, read) {
  const out = [];
  const re = /([^{}]*\.internal-link[^{}]*:hover[^{}]*)\{([^{}]*)\}/g;
  for (const file of files) {
    for (const m of read(file).matchAll(re)) {
      if (/text-decoration|opacity/.test(m[2])) out.push(`${file}: ${m[1].trim()}`);
    }
  }
  return out;
}

function cssFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return e.name.endsWith('.css') ? [relative(REPO_ROOT, p)] : [];
  });
}

const read = (f) => readFileSync(join(REPO_ROOT, f), 'utf8');

test('@click auf Nicht-Buttons ist tastatur-erreichbar (.internal-link, role+tabindex oder begruendet)', () => {
  const { offenders } = findOffenders(FILES, read);
  assert.deepEqual(offenders, [],
    `Klickbares Nicht-Button-Element ohne Tastaturzugang — .internal-link setzen, <button> nehmen oder in ALLOW begruenden:\n${offenders.join('\n')}`);
});

test('ALLOW enthaelt keine verwaisten Eintraege', () => {
  const { used } = findOffenders(FILES, read);
  const stale = ALLOW.filter((_, i) => !used.has(i)).map(([f, s]) => `${f} ${s}`);
  assert.deepEqual(stale, [], `Eintrag greift nicht mehr — entfernen:\n${stale.join('\n')}`);
});

test('.internal-link nie am <li> (Listen-Semantik bleibt)', () => {
  const hits = findListItemLinks(FILES, read);
  assert.deepEqual(hits, [], `.internal-link an ein inneres Element des <li> setzen:\n${hits.join('\n')}`);
});

test('.internal-link nie am <td>/<th> (Tabellen-Semantik bleibt)', () => {
  const hits = findCellLinks(FILES, read);
  assert.deepEqual(hits, [], `Zelle: <button class="heatmap-cell-btn"> hinein; Kopf: .internal-link an ein <span> im <th>:\n${hits.join('\n')}`);
});

test('Heatmap-Builder haengen .internal-link nicht an Zellen-Klassen', () => {
  const hits = ['public/js/book/fehler-heatmap.js', 'public/js/book/stil-heatmap.js']
    .filter(f => /internal-link/.test(read(f)));
  assert.deepEqual(hits, [], `cls landet am <td> — Klickziel ist der Button im Template:\n${hits.join('\n')}`);
});

test('.internal-link nie am <button> (Link-Aussehen ist .text-link)', () => {
  const hits = findButtonLinks(FILES, read);
  assert.deepEqual(hits, [], `<button> ist schon bedienbar — .internal-link entfernen, fuer Link-Aussehen .text-link:\n${hits.join('\n')}`);
});

test('.text-link nimmt am <button> die Knopf-Optik selbst zurueck', () => {
  const css = read('public/css/components/buttons-badges.css');
  const rule = css.match(/:where\(button\)\.text-link\s*\{([^}]*)\}/)?.[1] ?? '';
  for (const decl of ['padding: 0;', 'border: 0;', 'background: none;', 'font: inherit;']) {
    assert.ok(rule.includes(decl), `:where(button).text-link ohne «${decl}» — der Text-Link steht als Kasten im Fliesstext`);
  }
});

test('.internal-link:hover setzt weder Unterstreichung noch Deckkraft', () => {
  const hits = findStyledHover(cssFiles(join(REPO_ROOT, 'public', 'css')), read);
  assert.deepEqual(hits, [], `Link-Aussehen gehoert an .text-link, Zeilen-Hover an den Hintergrund:\n${hits.join('\n')}`);
});

test('Selbsttest: Detektor schlaegt an und laesst Erlaubtes durch', () => {
  const fake = {
    'a.html': '<div class="row" @click="open()">x</div>',
    'b.html': '<div class="row internal-link" @click="open()">x</div>',
    'c.html': '<span role="button" tabindex="0" @click="open()"></span>',
    'd.html': '<span class="x" @click.stop @pointerdown.stop></span><div @click.outside="close()"></div>',
    'e.html': '<td :class="{ \'internal-link\': ok }" @click="go()"></td>',
    'f.html': '<li class="internal-link" @click="go()"></li><li><div class="internal-link"></div></li>',
  };
  const r = (f) => fake[f];
  const { offenders } = findOffenders(Object.keys(fake), r, []);
  assert.deepEqual(offenders, ['a.html:1 <div>']);
  const hist = {
    'h1.html': '<div class="history-item" @click="o()"><div><span>x</span></div><button type="button" class="history-date history-item-open" @click.stop="o()">d</button></div>',
    'h2.html': '<div class="history-item" @click="o()"><button class="history-item-delete">x</button></div><button class="history-item-open"></button>',
  };
  assert.deepEqual(findOffenders(Object.keys(hist), (f) => hist[f], []).offenders, ['h2.html:1 <div>']);
  assert.deepEqual(findListItemLinks(Object.keys(fake), r), ['f.html:1']);
  assert.deepEqual(findCellLinks(Object.keys(fake), r), ['e.html:1']);
  const btn = { 'g.html': '<button class="text-link">x</button>\n<button class="internal-link">y</button>' };
  assert.deepEqual(findButtonLinks(['g.html'], (f) => btn[f]), ['g.html:2']);
  const css = { 'h.css': '.row.internal-link:hover { background: red; }\n.internal-link:hover { opacity: 0.65; }' };
  assert.deepEqual(findStyledHover(['h.css'], (f) => css[f]), ['h.css: .internal-link:hover']);
});
