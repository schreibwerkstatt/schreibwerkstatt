// Gate fuer die Wahl des Formular-Bausteins (DESIGN.md „Welcher Baustein für
// welchen Wert"): die Bibliothek hat fuer jede Wertart genau einen Baustein,
// und der Typ folgt aus dem Wert, nicht aus der Karte.
//
// Geprueft wird:
//   1. Eine `<input type="checkbox">` waehlt etwas aus (Zeilen-/Listenauswahl
//      oder eine Mehrfachauswahl «welche Teile») — ein einzelner An/Aus-Wert
//      einer Sache ist ein `toggleSwitch`. Mehrfachauswahl-Gruppen stehen mit
//      Anzahl und Grund in MULTI_SELECT (Ratsche: eine neue Checkbox macht rot,
//      bis sie begruendet eingetragen ist) und sitzen in `<label class="form-check">`.
//   2. Kein paralleles Checkbox-Vokabular (`.pdfx-check`, `.book-settings-option`,
//      `.checkbox-row`, …) in Markup oder CSS.
//   3. Keine Combobox mit fest verdrahteten 2–4 kurzen Werten (laengste deutsche
//      Beschriftung ≤ 24 Zeichen): die gehoeren sichtbar als `radioGroup`
//      (Formularzeile) bzw. `segToggle` (dichte Zeile). Ausnahmen mit Grund in
//      SMALL_COMBO_ALLOW.
//   4. Segment-Umschalter rendert nur `segToggle` — kein handgeschriebenes
//      `.seg-toggle`-Markup ausser SEG_HANDWRITTEN.
// Dazu Verhalten von toggleSwitch (`disabled` reaktiv, `desc`), segToggle
// (controlled, gesperrte Segmente, Pfeiltasten) und settingField (Auto-Radio).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { htmlFiles, rel, lineOf, walk, CSS_DIR, REPO_ROOT } from './_helpers/scan.mjs';
import { toggleSwitchData } from '../../public/js/toggle-switch.js';
import { segToggleData } from '../../public/js/seg-toggle.js';
import { settingFieldData, RADIO_MAX_LABEL } from '../../public/js/setting-field.js';

// Zeilen-/Listenauswahl: die Checkbox markiert Elemente fuer eine Sammelaktion.
const SELECTION = /isSelected\(|toggleSelect|allVisibleSelected|selectedFindings|Sel\[/;

// Mehrfachauswahl «welche Teile kommen mit» — Datei → [Anzahl, Grund].
const MULTI_SELECT = {
  'public/partials/finetune-export.html': [6, 'Datentypen des Trainingssets'],
  'public/partials/finetune-export-ai.html': [7, 'KI-Augmentierungen, die ergaenzt werden'],
  'public/partials/export.html': [5, 'Teile der Buch-Migration (.swbook)'],
  'public/partials/docx-export-frontmatter.html': [5, 'Teile der Titelei in der Word-Datei'],
};

// Kleine Literal-Comboboxen, die bewusst Combobox bleiben — "datei|x-model" → Grund.
const SMALL_COMBO_ALLOW = {
  'public/partials/admin-usage.html|u._draftMode': 'Tabellenzelle je User: drei Werte à 14 Zeichen sind als .seg-toggle zu breit',
};

// Handgeschriebene Segment-Reihen — Datei → Grund.
const SEG_HANDWRITTEN = {
  'public/partials/ideen-board-grid.html': 'Spalten-Sortierung: Klick aufs aktive Segment dreht die Richtung, Richtungs-Icon im Segment',
};

const MAX_LABEL = RADIO_MAX_LABEL;
const de = JSON.parse(readFileSync(`${REPO_ROOT}public/js/i18n/de.json`, 'utf8'));
const tr = (k) => k.split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), de) ?? de[k];

test('Checkboxen nur fuer Auswahl — An/Aus-Werte sind toggleSwitch', () => {
  const bad = [];
  const seenMulti = {};
  for (const f of htmlFiles()) {
    const src = readFileSync(f, 'utf8');
    const r = rel(f);
    for (const m of src.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)) {
      if (SELECTION.test(m[0])) continue;
      if (MULTI_SELECT[r]) {
        seenMulti[r] = (seenMulti[r] || 0) + 1;
        const before = src.slice(Math.max(0, m.index - 200), m.index);
        if (!/<label class="form-check"[^>]*>\s*$/.test(before)) bad.push(`${r}:${lineOf(src, m.index)}: Mehrfachauswahl nicht in <label class="form-check">`);
        continue;
      }
      bad.push(`${r}:${lineOf(src, m.index)}: Checkbox fuer einen An/Aus-Wert — toggleSwitch nehmen (DESIGN.md „Welcher Baustein für welchen Wert")`);
    }
  }
  for (const [file, [n, why]] of Object.entries(MULTI_SELECT)) {
    if ((seenMulti[file] || 0) !== n) bad.push(`${file}: ${seenMulti[file] || 0} statt ${n} Checkboxen (${why}) — MULTI_SELECT nachziehen`);
  }
  assert.deepEqual(bad, []);
});

test('kein paralleles Checkbox-Vokabular', () => {
  const OLD = /\b(pdfx-check|book-settings-option|checkbox-row|folder-import-check)\b/;
  const bad = [];
  for (const f of [...htmlFiles(), ...walk(CSS_DIR, '.css')]) {
    const src = readFileSync(f, 'utf8');
    const m = OLD.exec(src);
    if (m) bad.push(`${rel(f)}:${lineOf(src, m.index)}: .${m[1]} — Checkbox nur als .form-check, An/Aus als toggleSwitch`);
  }
  assert.deepEqual(bad, []);
});

test('keine Combobox mit 2–4 kurzen festen Werten', () => {
  const bad = [];
  let seen = 0;
  for (const f of htmlFiles()) {
    const src = readFileSync(f, 'utf8');
    const r = rel(f);
    for (const m of src.matchAll(/<div\b[^>]*x-data="combobox\([^"]*\)"[^>]*>/g)) {
      const eff = /x-effect="[^"]*?options = (\[[^"]*?\])\s*"/.exec(m[0]);
      if (!eff || /\.\.\.|\.map\(|\.filter\(/.test(eff[1])) continue;
      seen++;
      const labels = [...eff[1].matchAll(/label:\s*(?:\$app\.t\('([^']+)'|'([^']*)')/g)].map((x) => (x[1] ? tr(x[1]) : x[2]));
      const n = (eff[1].match(/value:/g) || []).length;
      if (n < 2 || n > 4 || labels.length !== n || labels.some((l) => typeof l !== 'string')) continue;
      if (Math.max(...labels.map((l) => l.length)) > MAX_LABEL) continue;
      const model = /x-model="([^"]+)"/.exec(m[0])?.[1];
      if (SMALL_COMBO_ALLOW[`${r}|${model}`]) continue;
      bad.push(`${r}:${lineOf(src, m.index)}: ${n} kurze Werte (${labels.join(' | ')}) — radioGroup bzw. .seg-toggle statt Combobox`);
    }
  }
  assert.ok(seen > 5, 'keine Literal-Comboboxen gefunden — Gate pruefen');
  assert.deepEqual(bad, []);
});

test('toggleSwitch: disabled als Funktion wirkt reaktiv, Toggle ist dann gesperrt', () => {
  let locked = true;
  const sw = toggleSwitchData({ disabled: () => locked, value: false });
  sw.$dispatch = () => {};
  assert.equal(sw._disabled, true);
  sw.toggle();
  assert.equal(sw.value, false, 'gesperrt: kein Umschalten');
  locked = false;
  assert.equal(sw._disabled, false);
  sw.toggle();
  assert.equal(sw.value, true);
});

test('toggleSwitch: desc/id als String oder Funktion, ohne desc leer', () => {
  assert.equal(toggleSwitchData({ desc: () => 'Erklärung' }).desc, 'Erklärung');
  assert.equal(toggleSwitchData({ desc: 'fix' }).desc, 'fix');
  assert.equal(toggleSwitchData({}).desc, '');
  assert.equal(toggleSwitchData({ id: () => 'bs-x' }).btnId, 'bs-x');
  assert.equal(toggleSwitchData({}).btnId, null);
  assert.equal(toggleSwitchData({ disabled: true })._disabled, true);
});

test('Segment-Umschalter nur ueber segToggle', () => {
  const bad = [];
  for (const f of htmlFiles()) {
    const src = readFileSync(f, 'utf8');
    const r = rel(f);
    if (SEG_HANDWRITTEN[r]) continue;
    const m = /class="[^"]*\bseg-toggle\b|'seg-toggle--active'/.exec(src);
    if (m) bad.push(`${r}:${lineOf(src, m.index)}: handgeschriebenes .seg-toggle — x-data="segToggle(...)" nehmen`);
  }
  for (const r of Object.keys(SEG_HANDWRITTEN)) {
    const src = readFileSync(`${REPO_ROOT}${r}`, 'utf8');
    if (!/class="[^"]*\bseg-toggle\b/.test(src)) bad.push(`${r}: steht in SEG_HANDWRITTEN, hat aber kein .seg-toggle mehr — Eintrag entfernen`);
  }
  assert.deepEqual(bad, []);
});

function seg(cfg) {
  const s = segToggleData(cfg);
  s.events = [];
  s.$dispatch = (name, detail) => s.events.push([name, detail]);
  s.$nextTick = () => {};
  s.$el = { querySelectorAll: () => [] };
  s.options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B', disabled: true }, { value: 'c', label: 'C' }];
  return s;
}

test('segToggle: Auswahl setzt Wert und meldet seg-change; gesperrtes Segment nicht', () => {
  const s = seg({ value: 'a' });
  s.select('c');
  assert.equal(s.value, 'c');
  assert.deepEqual(s.events, [['seg-change', 'c']]);
  s.select('b');
  assert.equal(s.value, 'c', 'gesperrt: kein Wechsel');
  assert.equal(s.events.length, 1);
});

test('segToggle: controlled meldet nur, Wert bleibt beim gespeicherten Stand', () => {
  const s = seg({ value: 'a', controlled: true });
  s.select('c');
  assert.equal(s.value, 'a');
  assert.deepEqual(s.events, [['seg-change', 'c']]);
});

test('segToggle: Pfeiltasten ueberspringen gesperrte Segmente, roving tabindex', () => {
  const s = seg({ value: 'a' });
  const ev = { preventDefault() {} };
  assert.deepEqual(s.options.map((o) => s._tabIndex(o)), [0, -1, -1]);
  s._move(ev, 1);
  assert.equal(s.value, 'c');
  assert.deepEqual(s.options.map((o) => s._tabIndex(o)), [-1, -1, 0]);
  s._move(ev, 1);
  assert.equal(s.value, 'a', 'wickelt um');
  s.value = null;
  assert.deepEqual(s.options.map((o) => s._tabIndex(o)), [0, -1, -1], 'ohne Wert: erstes freies im Tab-Fluss');
});

test('settingField: Select mit 2–4 kurzen Optionen rendert Radios, sonst Combobox', () => {
  const opts = (n, label = 'kurz') => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `${label}${i}` }));
  assert.equal(settingFieldData({ type: 'select', opts: opts(3) })._useRadio(), true);
  assert.equal(settingFieldData({ type: 'select', opts: opts(5) })._useRadio(), false, 'fuenf Werte');
  assert.equal(settingFieldData({ type: 'select', opts: opts(1) })._useRadio(), false, 'ein Wert');
  assert.equal(settingFieldData({ type: 'select', opts: opts(2, 'x'.repeat(RADIO_MAX_LABEL)) })._useRadio(), false, 'lange Beschriftung');
  assert.equal(settingFieldData({ type: 'select', opts: opts(3), models: 'x' })._useRadio(), false, 'Modell-Picker');
  assert.equal(settingFieldData({ type: 'text', opts: opts(3) })._useRadio(), false);
});

test('Datumsfelder tragen .date-input, keine Karten-eigene Feld-Optik', () => {
  const bad = [];
  let seen = 0;
  for (const f of [...htmlFiles(), ...walk(`${REPO_ROOT}public/js`, '.js')]) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/<input\b[^>]*type="(?:date|datetime-local|month|week|time)"[^>]*>/g)) {
      seen++;
      if (!/class="[^"]*\bdate-input\b/.test(m[0])) bad.push(`${rel(f)}:${lineOf(src, m.index)}: Datumsfeld ohne class="date-input"`);
    }
  }
  for (const f of walk(CSS_DIR, '.css')) {
    if (rel(f).endsWith('card-form/form-elements.css')) continue;
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/input\[type="?(?:date|datetime-local|month)"?\][^{,]*\{([^}]*)\}/g)) {
      if (/\b(padding|border|background|font-size|font)\s*:/.test(m[1])) bad.push(`${rel(f)}:${lineOf(src, m.index)}: eigene Datumsfeld-Optik — .date-input / .date-input--compact nehmen`);
    }
  }
  assert.ok(seen >= 10, `nur ${seen} Datumsfelder gefunden — Gate pruefen`);
  assert.deepEqual(bad, []);
});
