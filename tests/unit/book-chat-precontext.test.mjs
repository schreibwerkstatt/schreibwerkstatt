// Erst-Kontext des agentischen Buch-Chats: Block-Form + Cache-Lage.
//
// Gegenstand ist die Kosten-Invariante aus docs/chat-tools.md: der System-Prompt
// ist EIN stabiler 1h-Block; der Erst-Kontext wechselt pro Frage und steht darum NICHT
// im System, sondern vor der Frage in deren User-Nachricht. Fiele er zurück ins
// System, wären Werkzeuge + System + Verlauf über die Turns kein stabiler Präfix mehr.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Facade konfigurieren (setzt SYSTEM_BOOK_CHAT); der Erst-Kontext-Baustein selbst ist
// interner Helfer von prompts/chat.js und wird von dort direkt importiert.
const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
const facade = await import('../../public/js/prompts.js');
facade.configurePrompts(cfg, 'claude');
const { buildBookChatAgentSystemPrompt, buildBookChatPreContext } =
  await import('../../public/js/prompts/chat.js');

const PASSAGES = [
  { kind: 'page', entity_id: 7, title: 'Kapitel 1, Seite 2', score: 0.812, text: 'Stefan war damals achtundzwanzig.' },
  { kind: 'figure', entity_id: 3, title: 'Stefan', score: 0.44, text: 'Lehrer, in Bern aufgewachsen.' },
];

test('Agent-System-Prompt: ein stabiler Block, Erst-Kontext nicht im System', () => {
  const blocks = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, { passages: PASSAGES });
  assert.equal(Array.isArray(blocks), true, 'Rueckgabe muss ein Block-Array sein');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].ttl, '1h');
  assert.notEqual(blocks[0].cache, false);
  assert.doesNotMatch(blocks[0].text, /ERST-KONTEXT: SEMANTISCH/);
  assert.doesNotMatch(blocks[0].text, /achtundzwanzig/);
});

test('Agent-System-Prompt: Kosten-Leiter steht im stabilen Block', () => {
  const [stable] = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, {});
  assert.match(stable.text, /KOSTEN-LEITER/);
  assert.match(stable.text, /Stufe 1 \(gratis, schon da\)/);
  assert.match(stable.text, /Stufe 3 \(teuer, Volltext\)/);
  // search_similar muss in der Werkzeug-Anleitung vorkommen — ohne das kennt das
  // Modell den billigen Bedeutungs-Pfad nicht und rate mit search_passages.
  assert.match(stable.text, /search_similar/);
});

test('Agent-System-Prompt: genannte Szene ausserhalb des Startkontexts erst suchen', () => {
  const [stable] = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, {});
  assert.match(stable.text, /Stufe 1 reicht NICHT/);
  assert.match(stable.text, /suchst du sie zuerst \(search_passages oder search_similar\)/);
  // Ohne Suchwerkzeug kein Verweis auf eines (toolMentions-Regel).
  const [noSearch] = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, { toolNames: ['get_pages', 'final_answer'] });
  assert.doesNotMatch(noSearch.text, /Stufe 1 reicht NICHT/);
});

test('Erst-Kontext-Block: Passagen mit entity_id als Sprungziel', () => {
  const text = buildBookChatPreContext(PASSAGES);
  assert.match(text, /entity_id="7"/);
  assert.match(text, /Stefan war damals achtundzwanzig\./);
  assert.match(text, /final_answer/);
  // Zitat-Invariante: aus dem Ausschnitt darf nicht wortwoertlich zitiert werden.
  assert.match(text, /quote_passage/);
});

test('Erst-Kontext-Block: ohne Treffer bleibt der Block mit Begruendung stehen', () => {
  for (const empty of [[], null, undefined]) {
    const text = buildBookChatPreContext(empty);
    assert.match(text, /ERST-KONTEXT/, 'Block darf nie ganz fehlen (sonst liest das Modell «kein Index»)');
    assert.match(text, /Keine Treffer/);
  }
});

test('Erst-Kontext-Block: unvollständiger Index / ausgefallene Suche / echte Leere sind drei Aussagen', () => {
  const stale = buildBookChatPreContext([], { indexIncomplete: true, stalePages: 4 });
  assert.match(stale, /4 Abschnitt/);
  assert.match(stale, /NIE aus fehlenden Treffern/);
  const err = buildBookChatPreContext([], { error: true });
  assert.match(err, /ausgefallen/);
  assert.doesNotMatch(err, /vollständigem Index/);
  const none = buildBookChatPreContext([], {});
  assert.match(none, /vollständigem Index/);
  // Mit Treffern bleibt der Hinweis zum Teil-Index stehen.
  assert.match(buildBookChatPreContext(PASSAGES, { indexIncomplete: true, stalePages: 1 }), /ACHTUNG/);
});

test('Erst-Kontext-Block: geänderte Abschnitte stehen mit Name + page_id da, mit Prüfauftrag', () => {
  const refs = [{ id: 1005803, name: 'Die zerbrochene Familie' }];
  const text = buildBookChatPreContext([], { indexIncomplete: true, stalePages: 1, stalePageRefs: refs });
  assert.match(text, /«Die zerbrochene Familie» \(page_id 1005803\)/);
  assert.match(text, /search_passages/);
  // Mehr geänderte als gezeigte: der Rest wird gezählt, nicht verschwiegen.
  const many = buildBookChatPreContext([], { indexIncomplete: true, stalePages: 9, stalePageRefs: refs });
  assert.match(many, /8 weitere/);
  // Ohne Lese-Werkzeuge (klassischer Pfad) kein Prüfauftrag mit Werkzeugnamen.
  const lines = facade.buildPlotChatSystemPrompt('Buch', {
    mode: 'classic', passages: [], passageStatus: { indexIncomplete: true, stalePages: 1, stalePageRefs: refs },
  });
  assert.doesNotMatch(lines[lines.length - 1].text, /page_id 1005803/);
  // Werkzeug nicht angeboten → nicht genannt.
  const noSearch = buildBookChatPreContext([], { indexIncomplete: true, stalePages: 1, stalePageRefs: refs }, { toolNames: ['get_pages'] });
  assert.doesNotMatch(noSearch, /search_passages/);
  assert.match(noSearch, /get_pages/);
});

test('Erst-Kontext-Block: stabile Relevanz (Rang, Ähnlichkeit) statt Pipeline-Score', () => {
  const text = buildBookChatPreContext([{ kind: 'page', entity_id: 9, title: 'A', chapter_path: 'Teil 1 › Kap 2', rank: 1, similarity: 0.62, text: 'x' }]);
  assert.match(text, /<abschnitt titel="A" entity_id="9" kapitel="Teil 1 › Kap 2" rang="1" aehnlichkeit="0\.62">/);
  assert.doesNotMatch(text, /score/);
});

test('Plot-/Ideen-Chat: Textpassagen tragen kind, entity_id und Kapitelpfad', () => {
  const p = [{ kind: 'page', entity_id: 42, title: 'Abschied', chapter_path: 'Kap 3', rank: 1, similarity: 0.5, text: 'Lena ging.' }];
  for (const build of [facade.buildPlotChatSystemPrompt, facade.buildIdeenChatSystemPrompt]) {
    for (const mode of ['agent', 'classic']) {
      const blocks = build('Buch', { mode, passages: p, passageStatus: { indexIncomplete: true, stalePages: 2 } });
      const vol = blocks[blocks.length - 1].text;
      assert.match(vol, /<abschnitt titel="Abschied" entity_id="42" kapitel="Kap 3" rang="1"/);
      assert.match(vol, /2 Abschnitt/);
      if (mode === 'agent') assert.match(vol, /get_pages/);
    }
  }
});

test('Tagebuch: Phasen-Fragen lesen die Einträge um eine Häufung (get_pages), nur wenn angeboten', () => {
  const diary = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, { tagebuch: true })[0].text;
  assert.match(diary, /ein Treffer ist ein Satz, keine Phase → get_pages/);
  const novel = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, {})[0].text;
  assert.doesNotMatch(novel, /keine Phase/);
  const noPages = buildBookChatAgentSystemPrompt('Buch', null, null, null, 12, { tagebuch: true, toolNames: ['search_passages'] })[0].text;
  assert.doesNotMatch(noPages, /keine Phase/);
});
