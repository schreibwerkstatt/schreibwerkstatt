// Kapitel/Abschnitt anlegen kommt an mehreren Orten vor und sieht ueberall
// gleich aus: ein Icon je Ding, ein Wortlaut, Icon-only nur im Karten-Kopf.
// Regel: DESIGN.md «Buttons».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../public/', import.meta.url);
const i18n = Object.fromEntries(['de', 'en'].map((l) =>
  [l, JSON.parse(readFileSync(new URL(`js/i18n/${l}.json`, root), 'utf8'))]));

const KINDS = [
  { icon: 'folder-plus', min: 8,
    handler: /createChapter\(|createChapterPrompt\(|createSubchapter\(|createSiblingChapter\(|addChapterLane\(|pagetreeCtxNew(Sub)?[Cc]hapter\(/,
    de: /(Kapitel|Unterkapitel) anlegen/, en: /^Create (first |sub)?chapter/ },
  { icon: 'file-plus', min: 4,
    handler: /createPage\(|createKapitelPage\(|pagetreeCtxNewPage\(/,
    de: /^Abschnitt anlegen/, en: /^Create section/ },
];

// Knoepfe mit eigenem @click plus der Submit-Knopf eines Anlegen-Formulars.
function buttons(html) {
  const plain = html.replace(/<!--[\s\S]*?-->/g, '');
  const out = [...plain.matchAll(/<button\b[\s\S]*?<\/button>/g)].map((m) => ({ code: m[0], markup: m[0] }));
  for (const [form] of plain.matchAll(/<form\b[\s\S]*?<\/form>/g)) {
    const submit = form.match(/<button type="submit"[\s\S]*?<\/button>/);
    if (submit) out.push({ code: form.match(/@submit[^"]*"([^"]*)"/)?.[1] || '', markup: submit[0] });
  }
  return out;
}

const partials = readdirSync(new URL('partials/', root)).filter((f) => f.endsWith('.html'));

for (const kind of KINDS) {
  test(`${kind.icon}: gleiches Icon und gleicher Wortlaut an jeder Stelle`, () => {
    let found = 0;
    for (const file of partials) {
      for (const { code, markup } of buttons(readFileSync(new URL(`partials/${file}`, root), 'utf8'))) {
        if (!kind.handler.test(code)) continue;
        found++;
        assert.ok(markup.includes(`/icons.svg#${kind.icon}"`), `${file}: Icon ${kind.icon} fehlt\n${markup}`);
        const label = markup.match(/x-text="(?:\$app\.)?t\('([^']+)'\)"/)?.[1];
        if (!label) assert.match(markup, /icon-btn/, `${file}: ohne Text nur als .icon-btn`);
        const key = label || markup.match(/aria-label="(?:\$app\.)?t\('([^']+)'\)"/)?.[1];
        assert.match(i18n.de[key] || '', kind.de, `${file}: ${key} (de)`);
        assert.match(i18n.en[key] || '', kind.en, `${file}: ${key} (en)`);
      }
    }
    assert.ok(found >= kind.min, `nur ${found} Stellen gefunden, erwartet mindestens ${kind.min}`);
  });
}
