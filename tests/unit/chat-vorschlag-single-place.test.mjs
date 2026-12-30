// Gate fuer die Vorschlagskarte der Chats (DESIGN.md „Chat-Vorschlagskarte",
// components/chat-vorschlag.css): Abschnitts-, Plot-, Ideen- und Recherche-Chat
// zeigen Vorschlaege mit EINER Optik — Kopf, Feldzeilen, Wechsel alt → neu,
// Beleg, Hinweis.
//
// Geprueft wird:
//   1. `.chat-vorschlag*` wird nur in chat-vorschlag.css gestylt.
//   2. Kein Chat baut die Innenteile unter eigenem Namen nach
//      (`.<chat>-proposal-row/-field/-meta/-note/-text`, `.<chat>-change-row/…`).
//   3. Ein Feldwechsel in einer Vorschlagskarte ist `.chat-vorschlag-change`,
//      nicht das Lektorat-Pillenpaar `.finding-original`/`.finding-korrektur`
//      (rot/gruen gestapelt liest sich «Offen → Erledigt» als Korrektur).
//      Ausnahme: der Abschnitts-Chat — dort IST der Vorschlag eine
//      Textkorrektur, die Pillen sind der Fallback ohne Wort-Diff.
//   4. Aktionen je Karte (`.chat-vorschlag-actions`) sind Icon-Buttons mit
//      `data-tip` und `aria-label`; eine Idee festhalten ist die Glühbirne.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PARTIALS_DIR, assertStyledOnlyIn, rel, walk } from './_helpers/scan.mjs';

const OWNER = 'public/css/components/chat-vorschlag.css';

test('.chat-vorschlag* wird nur in chat-vorschlag.css gestylt', () => {
  assertStyledOnlyIn({
    pattern: /\.chat-vorschlag/, owners: [OWNER],
    message: 'eigenes Styling der Vorschlagskarte — gehoert nach components/chat-vorschlag.css',
  });
});

test('kein Chat baut Feldzeile/Meta/Hinweis unter eigenem Namen nach', () => {
  assertStyledOnlyIn({
    pattern: /\.[a-z-]*chat-(?:proposal|change)-(?:row|field|meta|note|text)\b/,
    message: 'Innenteil der Vorschlagskarte nachgebaut — .chat-vorschlag-row/-field/-meta/-note/-text nehmen',
  });
});

const PILL_ALLOW = new Set([
  // Abschnitts-Chat: Textkorrektur, Pillen als Fallback ohne Wort-Diff.
  'public/partials/chat-vorschlaege.html',
]);

test('Feldwechsel in Vorschlagskarten nur ueber .chat-vorschlag-change', () => {
  const partials = walk(PARTIALS_DIR, '.html')
    .filter(f => /class="chat-vorschlag"/.test(readFileSync(f, 'utf8')));
  assert.ok(partials.length >= 4, 'Konsumenten nicht gefunden — Gate pruefen');
  const bad = partials
    .filter(f => !PILL_ALLOW.has(rel(f)))
    .filter(f => /finding-(?:original|korrektur)/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(bad, [], 'Lektorat-Pillen in einer Vorschlagskarte — alt → neu als .chat-vorschlag-change');
});

// Text bleibt, wo erst der Wortlaut erklärt, was passiert (DESIGN.md «Action-Icon-Library»).
const LABEL_ALLOW = new Set(['recherche.chat.proposalSaveAnyway']);
const BUTTON = /<button\b((?:"[^"]*"|[^>"])*)>([\s\S]*?)<\/button>/g;

test('Aktionen einer Vorschlagskarte sind Icon-Buttons', () => {
  const bad = [];
  let checked = 0;
  for (const f of walk(PARTIALS_DIR, '.html')) {
    const src = readFileSync(f, 'utf8');
    for (const [, inner] of src.matchAll(/^( *)<span class="chat-vorschlag-actions"[^\n]*\n([\s\S]*?)^\1<\/span>/gm)
      .map(m => [m[0], m[2]])) {
      for (const [raw, attrs] of inner.matchAll(BUTTON)) {
        checked++;
        if ([...LABEL_ALLOW].some(k => raw.includes(k)) || attrs.includes('x-idee-capture')) continue;
        if (!/class="icon-btn /.test(attrs) || !/:data-tip=/.test(attrs) || !/:aria-label=/.test(attrs)) bad.push(`${rel(f)}: ${raw.slice(0, 90)}`);
      }
    }
    for (const [raw, , inner] of src.matchAll(BUTTON)) {
      if (/capture(ChatIdee|ChatProposal)\(/.test(raw) && !/lightbulb/.test(inner)) bad.push(`${rel(f)}: Idee festhalten ohne Glühbirne`);
    }
  }
  assert.ok(checked >= 30, `Scan greift nicht (${checked} Knöpfe)`);
  assert.deepEqual(bad, [], 'Icon-Button statt Text (DESIGN.md «Chat-Vorschlagskarte»)');
});
