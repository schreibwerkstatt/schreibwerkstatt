// Abschnitts-Chat, Zusatzkontext: Zeitstrahl des Buchs und Kontinuitäts-Befunde des
// Kapitels in Block 1 (kapitel-stabil), offene Ideen im übrigen Buch in Block 2
// (nach Lage zum Abschnitt). Jeder Block hat einen Deckel aus dem Kontextfenster —
// ein kleines lokales Modell bekommt weniger, und was fehlt, steht im Prompt.
// Die Block-Platzierung prüft page-chat-blocks.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const {
  buildPageChatZeitstrahlLines, buildPageChatKontinuitaetLines, buildPageChatBuchIdeenLines, buildPageChatSzenenLines,
  buildPageChatLektoratLines,
} = await import('../../public/js/prompts/page-chat-kontext.js');
const require = createRequire(import.meta.url);
const { pageChatKontextCaps } = require('../../routes/jobs/chat/page-chat-context.js');

const ev = (i, imKapitel = false) => ({
  datum: `2024-12-${String(i).padStart(2, '0')}`, ereignis: `Ereignis ${i} `.repeat(4),
  kapitel: [`Kapitel ${i}`], figuren: ['Lilli'], imKapitel,
});

test('Zeitstrahl: alle Ereignisse in Reihenfolge, ohne Kappungs-Hinweis', () => {
  const lines = buildPageChatZeitstrahlLines([ev(1), ev(2)], { maxChars: 10000 });
  assert.match(lines[0], /ZEITSTRAHL DES BUCHS/);
  assert.ok(lines.join('\n').indexOf('Ereignis 1') < lines.join('\n').indexOf('Ereignis 2'));
  assert.ok(!lines.join('\n').includes('NUR '));
});

test('Zeitstrahl über dem Deckel: Kapitel-Ereignisse zuerst, Kappung ausgewiesen, Reihenfolge bleibt', () => {
  const list = Array.from({ length: 30 }, (_, i) => ev(i + 1, i === 25));
  const lines = buildPageChatZeitstrahlLines(list, { maxChars: 600 });
  const text = lines.join('\n');
  assert.match(text, /NUR \d+ von 30 Ereignissen/);
  assert.ok(text.includes('Ereignis 26'), 'Ereignis des Kapitels bleibt');
  assert.ok(text.includes('Ereignis 1 '), 'danach die frühesten');
  const body = lines.slice(2, -1);
  assert.ok(body.join('\n').length <= 600);
});

test('Kontinuität: schwerste zuerst beim Kappen, leer → kein Block', () => {
  assert.deepEqual(buildPageChatKontinuitaetLines([]), []);
  const issues = [
    { schwere: 'niedrig', beschreibung: 'Bettseite '.repeat(10) },
    { schwere: 'kritisch', beschreibung: 'Name der Tochter '.repeat(5) },
  ];
  const text = buildPageChatKontinuitaetLines(issues, { maxChars: 120 }).join('\n');
  assert.ok(text.includes('Name der Tochter'));
  assert.ok(!text.includes('Bettseite'));
  assert.match(text, /NUR 1 von 2 Befunden/);
});

test('Buch-Ideen: nach Lage gruppiert, beim Kappen die nächstgelegenen', () => {
  const ideen = [
    { content: 'Weihnachten beim Vater: Auflösung', ort: 'Weihnachten', lage: 'spaeter', abstand: 1, index: 12 },
    { content: 'Sarah im Möbelhaus', ort: 'Kapitel 6', lage: 'frueher', abstand: 4, index: 6 },
    { content: 'Rigi-Ausflug planen '.repeat(6), ort: 'Kapitel 14', lage: 'spaeter', abstand: 9, index: 20 },
    { content: 'Titel des Buchs klären', ort: null, lage: 'buch', abstand: Infinity, index: Infinity },
  ];
  const all = buildPageChatBuchIdeenLines(ideen, { maxChars: 10000 }).join('\n');
  assert.ok(all.indexOf('Frühere Teile') < all.indexOf('Sarah im Möbelhaus'));
  assert.ok(all.indexOf('Spätere Teile') < all.indexOf('Weihnachten beim Vater'));
  assert.ok(all.indexOf('Weihnachten beim Vater') < all.indexOf('Rigi-Ausflug'), 'Lesereihenfolge innerhalb der Gruppe');
  assert.match(all, /Ohne Ort[\s\S]*Titel des Buchs/);
  assert.match(all, /Nicht Ziel von ideen_aenderungen/);
  const capped = buildPageChatBuchIdeenLines(ideen, { maxChars: 90 }).join('\n');
  assert.ok(capped.includes('Weihnachten beim Vater'));
  assert.ok(!capped.includes('Rigi-Ausflug'));
  assert.match(capped, /NUR \d+ von 4 Ideen/);
});

test('Deckel: Anteil am Budget mit Boden und Decke', () => {
  const klein = pageChatKontextCaps({ inputBudgetChars: 40000 });
  assert.equal(klein.zeitstrahl, 2000);
  assert.equal(klein.kontinuitaet, 1200);
  assert.equal(klein.nachbarn, 800, 'Boden der Nachbar-Angaben');
  const winzig = pageChatKontextCaps({ inputBudgetChars: 1000 });
  assert.equal(winzig.ideen, 1500);
  const gross = pageChatKontextCaps({ inputBudgetChars: 3_000_000 });
  assert.deepEqual(gross, { zeitstrahl: 30000, kontinuitaet: 12000, ideen: 30000, szenen: 30000, innenleben: 12000, nachbarn: 6000, lektorat: 16000, recherche: 12000, quellen: 4000 });
});

test('Frühere Szenen: Lesereihenfolge, nahe zuerst beim Kappen', () => {
  const szenen = [
    { titel: 'Pizzaabend: Lilli beichtet die Nacht', ort: 'Kapitel 1', figuren: ['Lilli', 'Marie'], abstand: 9, index: 1 },
    { titel: 'Sarah im Möbelhaus', ort: 'Kapitel 6', figuren: ['Lilli', 'Sarah'], abstand: 3, index: 7 },
  ];
  const text = buildPageChatSzenenLines(szenen, { maxChars: 5000 }).join('\n');
  assert.ok(text.indexOf('Pizzaabend') < text.indexOf('Sarah im Möbelhaus'));
  assert.match(text, /\[Kapitel 6\] Sarah im Möbelhaus \(Lilli, Sarah\)/);
  const capped = buildPageChatSzenenLines(szenen, { maxChars: 50 }).join('\n');
  assert.ok(capped.includes('Sarah im Möbelhaus') && !capped.includes('Pizzaabend'));
  assert.match(capped, /NUR 1 von 2 Szenen/);
});

test('Lektorat: eine Zeile je Befund, über dem Deckel Fehler vor Stil, Kappung ausgewiesen', () => {
  const fehler = [];
  for (let i = 0; i < 60; i++) {
    fehler.push({ typ: i % 2 ? 'stil' : 'grammatik', original: `Stelle ${i} `.repeat(5), korrektur: `Neu ${i}`, erklaerung: 'Begründung '.repeat(6) });
  }
  const lek = { checked_at: '2026-12-01T10:00:00Z', fehler, fehler_uebernommen: 2, szenen: [{ titel: 'Ankunft', wertung: 'gut', kommentar: 'trägt' }], fazit: 'Solide.', stilanalyse: 'Knapp.' };
  const lines = buildPageChatLektoratLines(lek, { maxChars: 3000 });
  const txt = lines.join('\n');
  assert.match(lines[0], /LETZTES LEKTORAT DIESES ABSCHNITTS \(Stand 2026-12-01 10:00\)/);
  assert.match(txt, /2 Befunde bereits übernommen/);
  assert.match(txt, /Fazit: Solide\./);
  assert.match(txt, /- «Ankunft» \[gut\]: trägt/);
  assert.match(txt, /NUR \d+ von 60 aufgeführt, Fehler vor Stil/);
  assert.ok(!txt.includes('[stil]'), 'Stil-Befunde fallen beim Kappen zuerst');
  assert.ok(!txt.includes('"original"'), 'kein JSON');
  const befunde = lines.filter(l => l.startsWith('- [')).join('\n');
  assert.ok(befunde.length <= 3000);
});

test('Lektorat: ohne Inhalt kein Block, unter dem Deckel alle Befunde', () => {
  assert.deepEqual(buildPageChatLektoratLines(null), []);
  assert.deepEqual(buildPageChatLektoratLines({ fehler: [], szenen: [] }), []);
  const lines = buildPageChatLektoratLines({ fehler: [{ typ: 'grammatik', original: 'a', korrektur: 'b' }] });
  assert.ok(lines.includes('- [grammatik] «a» → «b»'));
  assert.ok(!lines.join('\n').includes('NUR '));
});

// ── Recherche + Quellen am Abschnitt (page-chat-recherche.js) ───────────────
const { buildPageChatRechercheLines, buildPageChatQuellenLines } = await import('../../public/js/prompts/page-chat-kontext.js');

test('Recherche: leer → kein Block; Befund mit Stelle und Erklärung', () => {
  assert.deepEqual(buildPageChatRechercheLines([]), []);
  const text = buildPageChatRechercheLines([
    { kind: 'fact', status: 'offen', title: 'Fahrplan 1962', body: 'Der Zug fuhr um 6.12 Uhr.', source: 'SBB-Archiv', url: '', verknuepft: false,
      befunde: [{ typ: 'widerspruch', stelle: 'um sieben Uhr', erklaerung: 'laut Fahrplan 6.12' }] },
  ]).join('\n');
  assert.match(text, /RECHERCHE ZU DIESEM ABSCHNITT/);
  assert.match(text, /«Fahrplan 1962»/);
  assert.match(text, /nicht verknüpft/);
  assert.match(text, /Befund des Recherche-Abgleichs \(Widerspruch\): «um sieben Uhr» — laut Fahrplan 6\.12/);
  assert.match(text, /Herkunft: SBB-Archiv/);
});

test('Recherche über dem Deckel: Einträge mit Befund zuerst, Kappung ausgewiesen', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    kind: 'note', status: 'offen', title: `Notiz ${i}`, body: 'x'.repeat(300), verknuepft: true,
    befunde: i === 15 ? [{ typ: 'zitat', stelle: 'Stelle', erklaerung: '' }] : [],
  }));
  const text = buildPageChatRechercheLines(items, { maxChars: 1200 }).join('\n');
  assert.match(text, /NUR \d+ von 20 Einträgen/);
  assert.ok(text.includes('«Notiz 15»'), 'Eintrag mit Befund bleibt');
});

test('Quellen: Angaben, Beleg-Zahl, O-Ton mit Freigabe-Stand', () => {
  assert.deepEqual(buildPageChatQuellenLines([]), []);
  const text = buildPageChatQuellenLines([
    { type: 'book', authors: ['Muster, Anna'], year: '2019', title: 'Die Bahn', publisher: 'Verlag X', pages: '12-14', belege: 2 },
    { type: 'interview', authors: ['Keller, Hans'], title: 'Gespräch', oton_role: 'Stationsvorstand', oton_date: '2024-03-01', oton_auth: 'ausstehend', belege: 1 },
  ]).join('\n');
  assert.match(text, /IM ABSCHNITT BELEGTE QUELLEN/);
  assert.match(text, /Muster, Anna \(2019\): «Die Bahn»\. Verlag X, S\. 12-14/);
  assert.match(text, /\[2 Belege im Abschnitt\]/);
  assert.match(text, /O-Ton \(Stationsvorstand, 2024-03-01\); Freigabe ausstehend/);
  assert.match(text, /\[1 Beleg im Abschnitt\]/);
});
