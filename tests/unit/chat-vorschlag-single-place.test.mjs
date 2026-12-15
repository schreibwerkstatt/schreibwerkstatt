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
