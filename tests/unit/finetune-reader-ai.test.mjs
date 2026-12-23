// Unit: KI-Phasen des Leser-Modells (samples/reader/ai.js) — Belegpflicht ohne
// Schlupfloch: Überschriften des Materials sind kein Beleg, ein Deutungs-Beleg
// muss in der Antwort stehen, und jede Szene bekommt ihre eigene Buchstelle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ft-reader-ai');
const schema = require('../../db/schema');
const shared = require('../../routes/jobs/shared');
const prompts = await import('../../public/js/prompts.js');
let aiReply = () => ({ paare: [] });
shared.aiCall = async (_job, _tok, prompt) => aiReply(prompt);
shared.getPrompts = async () => prompts;

const { deutungUnits, belegOk, materialEvidence, buildReaderAiSamples } = require('../../routes/jobs/finetune-export/samples/reader/ai.js');
const { normalizeForQuoteMatch } = require('../../lib/quote-verify');

const BOOK = 742;
const USER = 'ftreaderai@test.dev';
schema.db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(USER);
schema.upsertBookByName(BOOK, 'Finetune-Leser-KI');

test('Persona-Beleg: Überschriften und Feldnamen des Materials zählen nicht', () => {
  const material = 'Beschreibung: Ladenbesitzerin am Markt.\n\nDialogzeilen der Figur:\n- Ich gehe nicht mehr zum Bahnhof';
  const hay = normalizeForQuoteMatch(materialEvidence(material));
  assert.ok(!belegOk('Dialogzeilen der Figur:', hay));
  assert.ok(!belegOk('Beschreibung: Ladenbesitzerin', hay));
  assert.ok(belegOk('Ich gehe nicht mehr zum Bahnhof', hay));
  assert.ok(belegOk('Ladenbesitzerin am Markt', hay));
});

// Langer Abschnitt mit zwei Szenen weit auseinander.
const filler = (w, n) => Array.from({ length: n }, (_, i) => `${w} ging an diesem Tag ${i} Mal über den Platz und dachte an nichts.`).join(' ');
const LONG = `${filler('Ben', 40)} Anna stand am Fenster und sah dem Zug nach. ${filler('Ben', 120)} Carla öffnete den Laden und zählte das Geld. ${filler('Ben', 40)}`;
const ctxBase = () => {
  const figRows = [{ fig_id: 'anna', name: 'Anna' }, { fig_id: 'carla', name: 'Carla' }];
  return {
    jobId: 'j', logger: { info() {}, warn() {} }, bookIdInt: BOOK, bookName: 'B', userEmail: USER, langIsEn: false,
    opts: { valSeed: 0, minChars: 40, ai: { deutung: true } }, samples: [], personaPairs: new Map(),
    figRows, figById: new Map(figRows.map(f => [f.fig_id, f])),
    sceneRows: [{ id: 1, titel: 'Anna am Fenster', page_id: 10 }, { id: 2, titel: 'Carla im Laden', page_id: 10 }],
    figsByScene: new Map([[1, ['anna']], [2, ['carla']]]),
    pageTextById: new Map([[10, LONG]]),
    pageContents: [{ id: 10, chapter_id: 1, chapter: 'Eins', text: LONG }],
    eventsBySceneId: new Map(),
  };
};

test('Deutung: jede Szene mit ihrer eigenen Buchstelle, auch hinter 8000 Zeichen', () => {
  assert.ok(LONG.length > 12000);
  const units = deutungUnits(ctxBase(), []);
  assert.equal(units.length, 2);
  assert.match(units[0].text, /Anna stand am Fenster/);
  assert.match(units[1].text, /Carla öffnete den Laden/);
  assert.notEqual(units[0].text, units[1].text);
});

test('Deutung: Beleg muss in der Antwort stehen', async () => {
  const ctx = ctxBase();
  ctx.sceneRows = [ctx.sceneRows[0]];
  aiReply = () => ({ paare: [
    { frage: 'Warum sieht Anna dem Zug nach?', antwort: 'Sie wartet noch immer, «sah dem Zug nach», als käme jemand zurück.', beleg: 'sah dem Zug nach' },
    { frage: 'Warum steht Anna so lange am Fenster?', antwort: 'Sie hofft auf eine Rückkehr, die nicht kommen wird, und weiss es.', beleg: 'stand am Fenster und sah' },
  ] });
  const out = [];
  await buildReaderAiSamples(ctx, [], (s) => { out.push(s); return true; });
  assert.equal(out.length, 1, JSON.stringify(out.map(s => s.turns)));
  assert.match(out[0].turns[0][1], /sah dem Zug nach/);
});
