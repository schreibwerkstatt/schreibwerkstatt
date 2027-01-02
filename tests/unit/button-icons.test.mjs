// Guard-Test für die Action-Icon-Library (DESIGN.md → „Action-Icon-Library").
//
// Verbindliche Frontend-Invariante: Aktions-Buttons nutzen Sprite-Icons
// (<svg class="icon"><use href="/icons.svg#…"/></svg>), keine „klassischen"
// Unicode-Glyphen als Icon (×, ✕, ↑, ↓, ‹, › …). Dieser Test fällt rot, sobald
// ein neues Feature ein Glyph-Icon oder einen leeren .icon-btn einführt — so
// bleibt die Frontend-Erfahrung einheitlich, ohne dass es jemand manuell prüft.
//
// NICHT geprüft (bewusst): Text-Labels auf primären Formular-Aktionen
// (z.B. „Speichern" im Settings-Footer). Die behalten ihr Label — Icon-only
// gilt nur für Toolbars, Header-Action-Cluster, Close- und Inline-Aktionen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const PARTIALS_DIR = fileURLToPath(new URL('../../public/partials', import.meta.url));
const INDEX_HTML = fileURLToPath(new URL('../../public/index.html', import.meta.url));

// Glyphen, die als Icon-Ersatz verboten sind (Sprite statt Unicode).
// `›`/`‹` sind hier NICHT enthalten: sie leben ausschliesslich als
// visuell versteckter Fallback in `.history-chevron`-SPANs (kein Button),
// und dieser Test scannt nur <button>-Inhalte.
const FORBIDDEN_GLYPHS = new Set([
  '×', '✕', '✖', '⨯', '↑', '↓', '←', '→', '«', '»',
  '⤢', '⛶', '▾', '▴', '▸', '◂', '＋', '−',
]);
const FORBIDDEN_ENTITIES = [/&#x2715;/i, /&#215;/i, /&#xd7;/i, /&times;/i, /&#x2191;/i, /&#x2193;/i];

function sources() {
  const files = readdirSync(PARTIALS_DIR)
    .filter(f => f.endsWith('.html'))
    .map(f => [`partials/${f}`, readFileSync(`${PARTIALS_DIR}/${f}`, 'utf8')]);
  files.push(['index.html', readFileSync(INDEX_HTML, 'utf8')]);
  return files;
}

// Buttons verschachteln sich nicht → nicht-gieriges Matching reicht.
function buttons(html) {
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .map(m => ({ attrs: m[1], inner: m[2], raw: m[0] }));
}

function visibleText(inner) {
  return inner.replace(/<[^>]+>/g, '').replace(/\s+/g, '');
}

test('Buttons: keine Unicode-Glyphen als Icon-Inhalt (klassische Buttons)', () => {
  const offenders = [];
  for (const [file, html] of sources()) {
    for (const b of buttons(html)) {
      if (FORBIDDEN_ENTITIES.some(re => re.test(b.inner))) {
        offenders.push(`${file}: Glyph-Entity in Button → Sprite-Icon nutzen: ${b.raw.slice(0, 90)}`);
        continue;
      }
      const txt = visibleText(b.inner);
      if (txt && [...txt].every(ch => FORBIDDEN_GLYPHS.has(ch))) {
        offenders.push(`${file}: Glyph-Icon "${txt}" → <svg class="icon"><use href="/icons.svg#…"/></svg>`);
      }
    }
  }
  assert.equal(
    offenders.length, 0,
    `Klassische Glyph-Buttons gefunden (DESIGN.md → Action-Icon-Library):\n${offenders.join('\n')}`,
  );
});

test('Buttons: jeder .icon-btn enthält ein Sprite-Icon (<svg class="icon"><use…>)', () => {
  const offenders = [];
  for (const [file, html] of sources()) {
    for (const b of buttons(html)) {
      if (!/\bclass="[^"]*\bicon-btn\b/.test(b.attrs)) continue;
      const hasSvgIcon = /<svg\b[^>]*\bclass="[^"]*\bicon\b/.test(b.inner) && /<use\b/.test(b.inner);
      if (!hasSvgIcon) {
        offenders.push(`${file}: .icon-btn ohne <svg class="icon"><use…>: <button${b.attrs.slice(0, 80)}>`);
      }
    }
  }
  assert.equal(
    offenders.length, 0,
    `.icon-btn ohne Sprite-Icon (DESIGN.md → Action-Icon-Library):\n${offenders.join('\n')}`,
  );
});

// Buttons in einer Header-/Toolbar-Action-Leiste (.card-actions) müssen Icon-
// Buttons sein — ein „klassischer" Text-Button rutscht damit nicht mehr durch.
// Legitime Ausnahmen (primäre Formular-Aktion wie „Speichern", die ihr Label
// behalten soll) markieren den Button explizit mit `data-label-ok`.
// Admin-Partials sind ausgenommen: internes Tooling mit eigener,
// label-lastiger Button-Konvention (Test/Anwenden/Aktivieren/Mehr laden).
function collectCardActionButtons(html) {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
  const out = [];
  const seen = new Set();
  const scan = (root) => {
    for (const ca of root.querySelectorAll('.card-actions')) {
      for (const btn of ca.querySelectorAll('button')) {
        if (seen.has(btn)) continue;
        seen.add(btn);
        out.push(btn);
      }
    }
    // In <template> (Alpine x-for/x-if) gewickelte Action-Leisten mitnehmen.
    for (const tpl of root.querySelectorAll('template')) {
      if (tpl.content) scan(tpl.content);
    }
  };
  scan(document);
  return out;
}

test('Buttons: keine klassischen Text-Buttons in .card-actions (Icon oder data-label-ok)', () => {
  const offenders = [];
  for (const [file, html] of sources()) {
    if (file.startsWith('partials/admin-')) continue; // internes Tooling, eigene Konvention
    for (const btn of collectCardActionButtons(html)) {
      const classes = (btn.getAttribute('class') || '').split(/\s+/);
      if (classes.includes('tabs-btn')) continue; // Modus-Toggle/Tabs = eigenes Label-Pattern
      const hasIcon = !!btn.querySelector('svg');
      const labelOk = btn.hasAttribute('data-label-ok');
      if (!hasIcon && !labelOk) {
        const label = (btn.getAttribute('x-text') || btn.textContent || '').trim().slice(0, 50);
        offenders.push(`${file}: Text-Button in .card-actions ("${label}") → Icon-Button oder data-label-ok`);
      }
    }
  }
  assert.equal(
    offenders.length, 0,
    `Klassische Text-Buttons in Action-Leiste (DESIGN.md → Action-Icon-Library):\n${offenders.join('\n')}`,
  );
});

// Kartenkopf (`.card-header`, auch `.card-header-aside`): Aktionen sind reine
// Icon-Buttons, das Label lebt in `data-tip` + `aria-label`. Ein Icon MIT Text
// daneben zaehlt nicht als Icon-Button. Beschriftet bleibt nur die Hauptaktion
// eines Formulars/Exports — die Partials stehen hier mit Grund, `data-label-ok`
// allein reicht im Kopf nicht.
const HEAD_LABEL_ALLOW = {
  'partials/book-settings.html': 'Speichern der Einstellungen',
  'partials/user-settings.html': 'Speichern der Einstellungen',
  'partials/docx-export.html': 'Speichern, Exportieren, Abbrechen',
  'partials/epub-export.html': 'Speichern, Exportieren, Abbrechen',
  'partials/pdf-export.html': 'Speichern, Probeseiten, Exportieren, Abbrechen',
  'partials/pdf-export-status.html': 'Speichern des Profils',
};

function collectHeadButtons(html) {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
  const out = new Set();
  const scan = (root, inHead) => {
    for (const btn of root.querySelectorAll('button')) {
      if (inHead || btn.closest('.card-header')) out.add(btn);
    }
    for (const tpl of root.querySelectorAll('template')) {
      if (tpl.content) scan(tpl.content, inHead || !!tpl.closest('.card-header'));
    }
  };
  scan(document, false);
  return [...out];
}

test('Kartenkopf: Aktionen sind reine Icon-Buttons mit data-tip und aria-label', () => {
  const offenders = [];
  let checked = 0;
  for (const [file, html] of sources()) {
    if (file.startsWith('partials/admin-') || HEAD_LABEL_ALLOW[file]) continue;
    for (const btn of collectHeadButtons(html)) {
      const classes = (btn.getAttribute('class') || '').split(/\s+/);
      // Reiter tragen ihr eigenes Label-Pattern, Menue-Eintraege Icon + Text.
      if (classes.includes('tabs-btn') || classes.includes('context-menu-item')) continue;
      checked++;
      const has = (n) => btn.hasAttribute(n) || btn.hasAttribute(`:${n}`);
      const isIcon = classes.includes('icon-btn') || classes.includes('btn-card-close');
      const name = `${file}: <button @click="${btn.getAttribute('@click') || ''}">`;
      if (!isIcon) offenders.push(`${name} → icon-btn icon-btn--ghost statt Text-Knopf`);
      else if (!has('data-tip') || !has('aria-label')) offenders.push(`${name} → data-tip und aria-label fehlen`);
    }
  }
  assert.ok(checked > 20, `Scan greift nicht (${checked} Knoepfe)`);
  assert.deepEqual(offenders, [], `Kartenkopf (DESIGN.md → Action-Icon-Library):\n${offenders.join('\n')}`);
});

// Knopf, der nur «Löschen», «Entfernen» oder «Bearbeiten» heisst: an einer Zeile
// oder im Detail ist das ein Icon-Button, egal wie tief im Aufklapper, auch im
// Admin. Menü-Einträge und Dialog-Füsse tragen immer Text.
const DE = JSON.parse(readFileSync(fileURLToPath(new URL('../../public/js/i18n/de.json', import.meta.url)), 'utf8'));
const ICON_WORDS = new Set(['Löschen', 'Entfernen', 'Bearbeiten']);
const PLAIN_WORD_ALLOW = {
  'partials/ideen-board-due.html|ideen.due.clear': 'Fuss des Popovers, neben Speichern/Abbrechen',
  'partials/figuren-detail-imbuch.html|figuren.relcheck.delete': 'Entscheidung neben «Auf … umhängen»',
  'partials/relation-conflicts-list.html|figuren.relcheck.delete': 'Entscheidung neben «Auf … umhängen»',
};

test('Zeilen-Aktionen: «Löschen/Entfernen/Bearbeiten» allein ist ein Icon-Button', () => {
  const offenders = [];
  const used = new Set();
  for (const [file, html] of sources()) {
    for (const m of html.matchAll(/<button\b((?:"[^"]*"|[^>"])*)>([\s\S]*?)<\/button>/g)) {
      if (/\bclass="[^"]*(context-menu-item|confirm-dialog-btn)/.test(m[1])) continue;
      for (const [, key] of (m[1] + m[2]).matchAll(/x-text="(?:\$app\.)?t\('([^']+)'\)"/g)) {
        if (!ICON_WORDS.has(DE[key])) continue;
        const id = `${file}|${key}`;
        if (PLAIN_WORD_ALLOW[id]) used.add(id);
        else offenders.push(`${id} («${DE[key]}»)`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Icon-Button statt Text (DESIGN.md → Action-Icon-Library):\n${offenders.join('\n')}`);
  assert.deepEqual(Object.keys(PLAIN_WORD_ALLOW).filter((k) => !used.has(k)), [], 'Eintrag in PLAIN_WORD_ALLOW ohne Fundstelle');
});

// Gleiche Aktion, gleiches Icon (docs/design/aktionen.md «Icon-Map»). Geprueft wird
// ueber die Beschriftung: Wortlaut → Icon, und Icons mit nur einer Bedeutung.
const WORD_ICON = [
  [/^Löschen$/, 'trash'], [/^(Bearbeiten|Umbenennen)$/, 'pencil'], [/^(Schliessen|Verwerfen)$/, 'x'],
  [/^Kopieren$/, 'copy'], [/^(Exportieren|Herunterladen)( …)?$/, 'download'], [/^Importieren( …)?$/, 'upload'],
  [/^Zusammenführen( mit …)?$/, 'git-merge'], [/^Rückgängig\b/, 'undo'], [/^Wiederholen\b/, 'redo'],
  [/^Wiederherstellen$/, 'rotate-ccw'], [/^(Archivieren|Aus dem Archiv holen)$/, 'archive'],
  [/^Als Idee festhalten$/, 'lightbulb'], [/^(Aktualisieren|Neu laden|Erneut versuchen)$/, 'rotate-cw'],
];
const ICON_ONLY_FOR = {
  undo: /rückgängig/i, redo: /wiederhol|wieder/i, archive: /archiv/i, lightbulb: /idee/i, highlighter: /stil/i,
  'folder-plus': /kapitel/i, 'messages-square': /kommentar/i,
};
const ICON_ALLOW = {
  'partials/recherche-bulk-bar.html|recherche.bulk.unarchive': 'steht direkt neben «Archivieren», gleiches Icon waere nicht zu unterscheiden',
};

test('Icon-Map: gleiche Aktion, gleiches Icon', () => {
  const offenders = [];
  const used = new Set();
  let seen = 0;
  for (const [file, html] of sources()) {
    for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<button\b((?:"[^"]*"|[^>"])*)>([\s\S]*?)<\/button>/g)) {
      const icons = [...m[2].matchAll(/icons\.svg#([\w-]+)/g)].map((x) => x[1]);
      const words = [...new Set([...(m[1] + m[2]).matchAll(/\bt\('([\w.]+)'/g)].map((x) => x[1]))].filter((k) => DE[k]);
      if (icons.length !== 1 || !words.length) continue;   // Icon wechselt mit dem Zustand → nicht entscheidbar
      seen++;
      const [icon] = icons;
      const want = words.flatMap((k) => WORD_ICON.filter(([re]) => re.test(DE[k])).map(([, i]) => i));
      const wrongWord = want.length && !want.includes(icon);
      const wrongIcon = ICON_ONLY_FOR[icon] && !words.some((k) => ICON_ONLY_FOR[icon].test(DE[k]));
      if (!wrongWord && !wrongIcon) continue;
      const id = `${file}|${words[0]}`;
      if (ICON_ALLOW[id]) used.add(id);
      else offenders.push(`${id} («${DE[words[0]]}») traegt ${icon}${want.length ? `, erwartet ${want[0]}` : ''}`);
    }
  }
  assert.ok(seen > 200, `nur ${seen} Knoepfe erkannt`);
  assert.deepEqual(offenders, [], 'Icon aus der Icon-Map nehmen (docs/design/aktionen.md)');
  assert.deepEqual(Object.keys(ICON_ALLOW).filter((k) => !used.has(k)), [], 'Eintrag in ICON_ALLOW ohne Fundstelle');
});
