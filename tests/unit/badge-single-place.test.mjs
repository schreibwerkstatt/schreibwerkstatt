// Gate fuer die Badge-Familie (DESIGN.md «Badges & Tags»):
//   - Status-Plakette = `.badge` (+ `--sm`/`--dashed`) + `badge-ok/-warn/-err/
//     -info/-neutral` (buttons-badges.css). Eine Feature-Klasse auf einer Plakette
//     bringt keine eigene Geometrie mit (Polster, Schriftgroesse, Rundung).
//   - Zaehler = `.count-badge` (buttons-badges.css); keine `*-count`-Klasse mit
//     eigener Tag-Flaeche.
//   - Workflow-Stufe = `.stage--<stufe>` / `.stage-badge` (stage.css); kein
//     zweiter Ort, der `--stage-accent` je Stufe zuordnet.
//   - Umfang (Zeichen, Woerter, Normseiten, Tokens, Abschnittszahl) =
//     `.size-text` (tokens-est.css), gedaempfter Text statt Plakette.
// Eigenstaendige Muster mit eigener Optik stehen mit Grund in ALLOW.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertLookOnlyIn, assertNoStale, cssRules, cssSources, htmlFiles, lastCompounds, lineOf, rel, stripHtmlComments } from './_helpers/scan.mjs';

const HOMES = new Set([
  'public/css/components/buttons-badges.css',
  'public/css/components/stage.css',
  'public/css/components/edit-status-badge.css', // Bearbeitungsstand-Plakette (eigener Abschnitt in DESIGN.md)
  'public/css/layout/utilities.css',             // .palette-badge (Hue-Familie fuer Kategorien)
]);

// Klasse → Grund.
const ALLOW = {
  'gz-subtyp-badge': 'Ereignistyp-Plakette, eigener gegateter Baustein (event-subtyp-badge-single-place)',
  'research-kind-badge': 'Kategorie (Fundstueck-Art) ueber .palette-badge, nur Caps-Typografie',
  'sources-cite-badge': 'Beleg-Zaehler als .palette-badge-Knopf',
  'figur-sozialschicht-badge': 'Kategorie ueber die Hue-Familie (.palette-badge-Muster)',
  'figur-praesenz-badge': 'Kategorie ueber die Hue-Familie (.palette-badge-Muster)',
  'chat-context-badge': 'Mini-Kennzeichen im Kontext-Umschalter des Chats (Rahmen, keine Flaeche)',
  'comment-rail__changed-badge': 'Kommentarleiste laeuft auch im Share-Reader (eigene --cr-/--share-Tokenwelt)',
  'icon-btn-badge': 'Benachrichtigungs-Zaehler oben rechts auf einem Icon-Knopf',
  'lt-badge': 'Spellcheck-Zaehler im Eingabefeld (lt-field-wrap)',
  'word-popover__badge': 'Kategorie-Chip im Wort-Popover (LanguageTool-Befund, Stilmarkierung), Farbe per --word-popover-accent',
  'szenen-count-badge': 'klickbarer Szenen-Zaehler je Kapitel (Knopf, oeffnet den Filter)',
};

// Share-Reader (eigene Tokenwelt) und die Token-Definitionen.
const EXCLUDE = [/\/share\/|share\.css|tokens/];

function rules() {
  const out = [];
  for (const { rel: file, text } of cssSources({ exclude: EXCLUDE })) {
    if (HOMES.has(file)) continue;
    for (const r of cssRules(text)) out.push({ file, sel: r.selector, body: r.body });
  }
  return out;
}

const classesOf = (compound) => [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
const lastClasses = (sel) => lastCompounds(sel).flatMap(classesOf);
const isFeatureBadge = (c) => /badge/.test(c) && !ALLOW[c] && !ALLOW[c.replace(/--.*$/, '')];

test('Feature-Badges ohne eigene Geometrie', () => {
  assertLookOnlyIn({
    target: (compound) => classesOf(compound).some(isFeatureBadge),
    props: /^(padding|font-size|border-radius)$/,
    owners: [...HOMES], exclude: EXCLUDE,
    message: 'Plakette mit eigener Geometrie — `.badge` (+ --sm/--dashed) + Status-Variante, Feature-Klasse nur Layout:',
  });
});

// Die Variante (`badge-warn`, `badge-source` …) bringt nur Farben mit; ohne
// `.badge` klebt die Flaeche am Text und die Schrift erbt die Umgebung.
test('Farb-Variante nur zusammen mit .badge', () => {
  const VARIANT = /(?<![\w-])badge-(?:ok|warn|err|info|neutral|source)(?![\w-])/;
  const bad = [];
  for (const file of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/<[a-z][\w-]*(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
      const cls = [...m[0].matchAll(/\s:?class="([^"]*)"/g)].map((c) => c[1]);
      if (!cls.some((c) => VARIANT.test(c))) continue;
      if (!cls.some((c) => /(?<![\w-])badge(?![\w-])/.test(c))) bad.push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  assert.deepEqual(bad, [], 'Plakette ohne Grundform — `class="badge badge-…"` setzen:\n' + bad.join('\n'));
});

// Neben dem 11-px-Label eines Klapp-Kopfs ist die normale Plakette (12 px)
// groesser als ihr Titel und sitzt tiefer als er.
test('Status-Plakette im Klapp-Kopf ist .badge--sm', () => {
  const bad = [];
  for (const file of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/<button\b[^>]*class="[^"]*\bcollapsible-toggle\b[\s\S]*?<\/button>/g)) {
      for (const c of m[0].matchAll(/\sclass="([^"]*)"/g)) {
        const cls = c[1].split(/\s+/);
        if (cls.includes('badge') && !cls.includes('badge--sm')) bad.push(`${rel(file)}:${lineOf(src, m.index + c.index)}`);
      }
    }
  }
  assert.deepEqual(bad, [], 'Plakette im `.collapsible-toggle` — `badge badge--sm badge-…` setzen:\n' + bad.join('\n'));
});

test('Zaehler nur als .count-badge', () => {
  const bad = rules()
    .filter(({ sel, body }) => lastClasses(sel).some((c) => /-count$/.test(c) && !ALLOW[c])
      && /background:\s*var\(--color-(?:tag-bg|border)\)/.test(body))
    .map(({ file, sel }) => `${file}: ${sel.replace(/\s+/g, ' ')}`);
  assert.deepEqual(bad, [], 'eigene Zaehler-Optik — `.count-badge` (bzw. --outline) setzen:\n' + bad.join('\n'));
});

test('Stufen-Toene nur in stage.css', () => {
  const bad = rules().filter(({ body }) => /--stage-(?:accent|text|fill)\s*:/.test(body)).map(({ file, sel }) => `${file}: ${sel}`);
  assert.deepEqual(bad, [], 'Stufe → Ton gehoert nach components/stage.css (.stage--<stufe>):\n' + bad.join('\n'));
});

// Eine Feature-Klasse mit Stufen-Modifier (`.plot-beat--im_buch`,
// `.overview-stacked-seg--idee-offen`) darf Deckkraft oder Durchstreichung
// setzen, aber keinen Farbton: der kommt aus `.stage--<stufe>` und wird ueber
// `var(--stage-accent/-text/-fill)` gelesen.
const STAGES = 'offen|geplant|in_arbeit|erledigt|eingearbeitet|im_?buch|verworfen';
const STAGE_MOD = new RegExp(`--(?:[\\w]+-)?(?:${STAGES})$`);
const COLOR_DECL = /(?:^|;|\s)(?:color|background(?:-color)?|border(?:-(?:left|right|top|bottom))?(?:-color)?)\s*:([^;]*)/g;

test('Stufen-Farben nur ueber stage.css', () => {
  const bad = [];
  for (const { file, sel, body } of rules()) {
    if (!lastClasses(sel).some((c) => STAGE_MOD.test(c))) continue;
    for (const m of body.matchAll(COLOR_DECL)) {
      if (!/var\(--stage-/.test(m[1])) { bad.push(`${file}: ${sel.replace(/\s+/g, ' ')}`); break; }
    }
  }
  assert.deepEqual(bad, [],
    'Farbton je Stufe — `.stage--<stufe>` setzen und `var(--stage-accent|-text|-fill)` lesen (components/stage.css):\n' + bad.join('\n'));
});

test('Allowlist ist nicht verwaist', () => {
  const css = cssSources().map((s) => s.raw).join('\n');
  assertNoStale(ALLOW, (c) => css.includes(`.${c}`));
});

test('Umfangsangabe ist .size-text, keine Plakette', () => {
  const SIZE = /charBadge\(|normseitenBadge\(|stats\.badge\b|chapterLengthBadge\([^)]*\)"|pagesCountShort|subchaptersCount/;
  let seen = 0;
  const bad = [];
  for (const file of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/<span\b[^>]*?\sx-text="([^"]*)"[^>]*>/g)) {
      if (!SIZE.test(`${m[1]}"`)) continue;
      seen++;
      const cls = (m[0].match(/\sclass="([^"]*)"/)?.[1] || '').split(/\s+/);
      if (cls.includes('badge') || cls.includes('tag')) bad.push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  assert.ok(seen >= 10, `Scan findet die Umfangsangaben nicht mehr (${seen})`);
  assert.deepEqual(bad, [], 'Umfang als `.size-text` setzen (DESIGN.md «Umfangsangabe»):\n' + bad.join('\n'));
});
