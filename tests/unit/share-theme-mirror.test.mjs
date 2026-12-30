// Share-Reader-Palette = App-Palette.
//
// WARUM: share/theme.css haelt die Farben als Kopie (der Reader laedt
// tokens/colors.css nicht). Aendert jemand die App-Palette, driftet die
// oeffentliche Leseansicht still davon. Dazu steht das Dunkel-Schema doppelt:
// einmal fuer die ausdrueckliche Wahl, einmal fuer «Auto» — beide muessen gleich sein.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CSS_DIR, stripCssComments } from './_helpers/scan.mjs';

const props = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)].map((m) => [m[1], m[2].trim().toLowerCase()]));
function block(file, opener) {
  const css = stripCssComments(readFileSync(join(CSS_DIR, file), 'utf8'));
  const at = css.indexOf(opener);
  assert.ok(at >= 0, `${opener} nicht in ${file}`);
  return props(css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)));
}

const appLight = block('tokens/colors.css', ':root {');
const appDark = { ...appLight, ...block('tokens/colors.css', ':root[data-theme="dark"] {') };
const shareLight = block('share/theme.css', ':root {');
const explicitDark = block('share/theme.css', 'html[data-theme="dark"] {');
const autoDark = block('share/theme.css', 'html:not([data-theme]) {');

// Share-Token → App-Token. `danger` nimmt dunkel die Schriftstufe (Vollton faellt durch).
const MIRROR = {
  '--share-bg': '--color-bg', '--share-surface': '--color-surface', '--share-text': '--color-text',
  '--share-muted': '--color-muted', '--share-faint': '--color-faint', '--share-accent': '--color-primary',
  '--share-accent-2': '--color-accent-text', '--share-on-accent': '--color-on-primary',
  '--share-border': '--color-border', '--share-hover': '--color-hover',
  '--avatar-bg-sl': '--avatar-bg-sl', '--avatar-fg-sl': '--avatar-fg-sl', '--avatar-border-sl': '--avatar-border-sl',
};
const hex = (v) => v.replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, '#$1$1$2$2$3$3');

test('share/theme.css spiegelt tokens/colors.css (Light + Dark)', () => {
  const fails = [];
  for (const [theme, share, app] of [['light', shareLight, appLight], ['dark', { ...shareLight, ...explicitDark }, appDark]]) {
    for (const [s, a] of Object.entries(MIRROR)) {
      if (hex(share[s]) !== hex(app[a])) fails.push(`${theme}: ${s} ${share[s]} ≠ ${a} ${app[a]}`);
    }
  }
  if (shareLight['--share-danger'] !== appLight['--color-schwach']) fails.push('light: --share-danger ≠ --color-schwach');
  if (explicitDark['--share-danger'] !== appDark['--color-schwach-text']) fails.push('dark: --share-danger ≠ --color-schwach-text');
  assert.deepEqual(fails, [], `Share-Palette nachziehen:\n  ${fails.join('\n  ')}`);
});

test('Dunkel-Schema: ausdrueckliche Wahl = Auto', () => {
  assert.ok(Object.keys(explicitDark).length > 10);
  assert.deepEqual(autoDark, explicitDark);
});
