// Gate fuer die Badge-Familie (DESIGN.md «Badges & Tags»):
//   - Status-Plakette = `.badge` (+ `--sm`/`--dashed`) + `badge-ok/-warn/-err/
//     -info/-neutral` (buttons-badges.css). Eine Feature-Klasse auf einer Plakette
//     bringt keine eigene Geometrie mit (Polster, Schriftgroesse, Rundung).
//   - Zaehler = `.count-badge` (buttons-badges.css); keine `*-count`-Klasse mit
//     eigener Tag-Flaeche.
//   - Workflow-Stufe = `.stage--<stufe>` / `.stage-badge` (stage.css); kein
//     zweiter Ort, der `--stage-accent` je Stufe zuordnet.
// Eigenstaendige Muster mit eigener Optik stehen mit Grund in ALLOW.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const rel = (f) => relative(ROOT, f);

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
  'erzaehlprofil-deviation-badge': 'reiner Caps-Hinweistext ohne Flaeche',
  'chat-context-badge': 'Mini-Kennzeichen im Kontext-Umschalter des Chats (Rahmen, keine Flaeche)',
  'comment-rail__changed-badge': 'Kommentarleiste laeuft auch im Share-Reader (eigene --cr-/--share-Tokenwelt)',
  'icon-btn-badge': 'Benachrichtigungs-Zaehler oben rechts auf einem Icon-Knopf',
  'lt-badge': 'Spellcheck-Zaehler im Eingabefeld (lt-field-wrap)',
  'lt-popover__badge': 'Regel-Kennzeichen im Spellcheck-Popover',
  'szenen-count-badge': 'klickbarer Szenen-Zaehler je Kapitel (Knopf, oeffnet den Filter)',
  'lt-dict-count': 'Woerterbuch-Zaehler und Versions-Kaestchen im Profil (gerahmt)',
};

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

function rules() {
  const out = [];
  for (const f of walk(join(ROOT, 'public/css'))) {
    const r = rel(f);
    if (HOMES.has(r) || /\/share\/|share\.css|tokens/.test(r)) continue;
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) out.push({ file: r, sel: m[1].trim(), body: m[2] });
  }
  return out;
}

const lastClasses = (sel) => sel.split(',').flatMap((part) => {
  const compound = part.trim().split(/[\s>+~]+/).pop() || '';
  return [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
});

test('Feature-Badges ohne eigene Geometrie', () => {
  const bad = [];
  for (const { file, sel, body } of rules()) {
    const cls = lastClasses(sel).filter((c) => /badge/.test(c) && !ALLOW[c] && !ALLOW[c.replace(/--.*$/, '')]);
    if (cls.length && /(?:^|;|\s)(?:padding|font-size|border-radius)\s*:/.test(body)) bad.push(`${file}: ${sel.replace(/\s+/g, ' ')}`);
  }
  assert.deepEqual(bad, [],
    'Plakette mit eigener Geometrie — `.badge` (+ --sm/--dashed) + Status-Variante, Feature-Klasse nur Layout:\n' + bad.join('\n'));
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
  const css = walk(join(ROOT, 'public/css')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const stale = Object.keys(ALLOW).filter((c) => !css.includes(`.${c}`));
  assert.deepEqual(stale, []);
});
