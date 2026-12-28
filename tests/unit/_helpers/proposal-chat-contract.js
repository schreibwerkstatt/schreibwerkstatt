'use strict';
// Gemeinsamer Vertrag der Vorschlags-Chats (Plot-Chat, Ideen-Chat). Beide laufen
// über routes/jobs/proposal-chat.js und das Frontend-Muster «Vorschlag → einzeln
// übernehmen»; was dort für einen gilt, gilt für beide. Jeder Chat ruft die
// Verträge mit seinem Runner, seinen Fixtures und seinen Erwartungen auf — so läuft
// jeder Fall für beide, und die chatspezifischen Prüfungen stehen als Callback an
// der Aufrufstelle.
//
//   proposalChatJobContract(spec)   Job: agentischer Pfad, Nur-Vorschläge,
//                                   klassischer Pfad, Laufzeit-Rückfall
//   proposalStatusContract(spec)    Frontend: Status eines Vorschlags gegen den
//                                   Bestand (offen/übernommen/entfernt, stale)
//
// Aufruf auf Modul-Ebene des Test-Files (registriert node:test-Tests).

const test = require('node:test');
const assert = require('node:assert/strict');

const res = (over) => ({
  text: '', toolUses: [], rawContentBlocks: [], stopReason: 'end_turn',
  tokensIn: 100, tokensOut: 10, truncated: false, model: 'claude-sonnet-4-6', ...over,
});

/**
 * @param {object} spec
 * @param {string} spec.name         Testnamen-Präfix, z.B. 'Plot-Chat'
 * @param {string} spec.jobType      createJob-Typ, z.B. 'plot-chat'
 * @param {string} spec.mode         context_info.mode des agentischen Pfads ('plot'); klassisch `${mode}-classic`
 * @param {string} spec.i18nChat     i18n-Bereich der Chat-Hinweise, z.B. 'plot.chat'
 * @param {object} spec.ai           lib/ai (wird gemockt)
 * @param {object} spec.appSettings  lib/app-settings
 * @param {object} spec.db           db/connection#db
 * @param {Function} spec.createJob
 * @param {Map} spec.jobs
 * @param {Function} spec.run        agentischer Runner (jobId, sid, bookId?, frage, user) — wie im Job-Modul
 * @param {Function} spec.dispatch   Dispatcher (wählt agentisch/klassisch nach Provider)
 * @param {number} spec.bookId
 * @param {string} spec.user
 * @param {Function} spec.newSession → session id (mit einer user-Nachricht = spec.frage)
 * @param {string} spec.frage
 * @param {object} spec.agent        { toolUse, antwort, type, snapshot(), assertUnchanged(snap),
 *                                     checkPrompt({ preface, tools, calls }), checkProposal(p) }
 * @param {object} spec.proposalsOnly { toolUse } — Vorschlag, zu dem final_answer leer bleibt
 * @param {object} spec.classic      { antwort, valid, invalid, checkProposal(p) } — valid/invalid: vorschlaege-Einträge
 */
function proposalChatJobContract(spec) {
  const { name, jobType, mode, ai, appSettings, db, createJob, jobs, bookId, user, newSession } = spec;
  const message = (id) => db.prepare('SELECT content, context_info FROM chat_messages WHERE id = ?').get(id);
  const startJob = () => createJob(jobType, bookId, user, 'x');

  test(`${name}: Vorschlag landet in context_info.proposals, Bestand unverändert; System-Prompt nur stabil`, async () => {
    const { agent } = spec;
    const calls = [];
    ai.callAIWithTools = async (messages, system, tools) => {
      calls.push({ system, messages: [...messages], tools: tools.map(t => t.name) });
      if (calls.length === 1) {
        return res({
          stopReason: 'tool_use',
          toolUses: [{ id: 't1', ...agent.toolUse }],
          rawContentBlocks: [{ type: 'tool_use', id: 't1', name: agent.toolUse.name, input: {} }],
        });
      }
      return res({ stopReason: 'tool_use', toolUses: [{ id: 't2', name: 'final_answer', input: { antwort: agent.antwort } }] });
    };
    const snap = agent.snapshot();
    const jobId = startJob();
    await spec.run(jobId, newSession(), 1, spec.frage, user);
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    assert.equal(j.result.proposals, 1);

    // System-Prompt = nur der stabile Block; Bestand/Gliederung stehen als Vorspann
    // in der aktuellen User-Nachricht (Cache-Präfix: Werkzeuge + System + Verlauf).
    const sysOnly = calls[0].system.map(b => b.text).join('\n');
    const preface = calls[0].messages.at(-1).content.map(b => b.text).join('');
    assert.equal(calls[0].system.length, 1, 'nur der stabile Block im System-Prompt');
    assert.doesNotMatch(sysOnly, /=== FRAGE ===/);
    assert.match(preface, /=== FRAGE ===/);
    assert.ok(!calls[0].tools.includes('generate_image'), 'kein Bild-Werkzeug');
    agent.checkPrompt({ preface, tools: calls[0].tools, calls });

    const msg = message(j.result.assistant_message_id);
    const ci = JSON.parse(msg.context_info);
    assert.equal(msg.content, agent.antwort);
    assert.equal(ci.mode, mode);
    assert.equal(ci.proposals.length, 1);
    assert.equal(ci.proposals[0].type, agent.type);
    agent.checkProposal(ci.proposals[0]);
    agent.assertUnchanged(snap);
  });

  test(`${name}: propose_recherche geht als Übergabe in context_info, nicht als Vorschlag; ohne Recherche-Chat fehlt es`, async () => {
    const vorher = appSettings.get('research_chat.enabled');
    const lauf = async () => {
      let tools = [];
      ai.callAIWithTools = async (messages, system, t) => {
        tools = t.map(x => x.name);
        return res({
          stopReason: 'tool_use',
          toolUses: [
            { id: 'r', name: 'propose_recherche', input: { frage: 'Wie lange dauerte die Rekrutenschule 1995?' } },
            { id: 'p', ...spec.proposalsOnly.toolUse },
            { id: 'f', name: 'final_answer', input: { antwort: 'Ungeprüft.' } },
          ],
        });
      };
      const jobId = startJob();
      await spec.run(jobId, newSession(), 1, spec.frage, user);
      const j = jobs.get(jobId);
      assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
      return { tools, ci: JSON.parse(message(j.result.assistant_message_id).context_info) };
    };
    appSettings.set('ai.claude.api_key', 'test-key');
    try {
      appSettings.set('research_chat.enabled', true);
      const an = await lauf();
      assert.ok(an.tools.includes('propose_recherche'));
      assert.equal(an.ci.recherche_hinweis, true);
      assert.equal(an.ci.recherche_frage, 'Wie lange dauerte die Rekrutenschule 1995?');
      assert.equal(an.ci.proposals.length, 1, 'die Übergabe ist kein Vorschlag');
      assert.equal(an.ci.proposals[0].ref ?? 1, 1, 'und belegt keine Nummer');
      appSettings.set('research_chat.enabled', false);
      const aus = await lauf();
      assert.ok(!aus.tools.includes('propose_recherche'));
      assert.equal(aus.ci.recherche_hinweis, undefined);
    } finally {
      appSettings.set('research_chat.enabled', vorher ?? true);
      appSettings.set('ai.claude.api_key', '');
    }
  });

  test(`${name}: nur Vorschläge, leere Antwort → eigener Hinweis-Marker statt Abbruch`, async () => {
    let n = 0;
    ai.callAIWithTools = async () => {
      n++;
      return res({
        stopReason: 'tool_use',
        toolUses: [
          { id: 'p', ...spec.proposalsOnly.toolUse },
          { id: 'f', name: 'final_answer', input: { antwort: '' } },
        ],
      });
    };
    const jobId = startJob();
    await spec.run(jobId, newSession(), 1, spec.frage, user);
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    assert.equal(n, 1, 'final_answer in derselben Runde beendet den Loop');
    assert.equal(message(j.result.assistant_message_id).content, `__i18n:${spec.i18nChat}.proposalsOnly__`);
  });

  test(`${name}: klassischer Pfad (Ollama) — JSON-Vorschläge durch dieselben Handler, ungültige fallen heraus`, async () => {
    const { classic } = spec;
    appSettings.set('ai.provider', 'ollama');
    let sawSchema = null;
    ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
    ai.callAIChat = async (messages, system, onProgress, max, signal, provider, schema) => {
      sawSchema = schema;
      return {
        text: JSON.stringify({ antwort: classic.antwort, vorschlaege: [classic.valid, classic.invalid] }),
        truncated: false, tokensIn: 50, tokensOut: 20, provider: 'ollama', model: 'llama3.2',
      };
    };
    const jobId = startJob();
    try {
      await spec.dispatch(jobId, newSession(), 1, spec.frage, user);
    } finally {
      appSettings.set('ai.provider', 'claude');
    }
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    assert.ok(sawSchema?.properties?.vorschlaege, 'Schema für Constrained Decoding übergeben');
    const msg = message(j.result.assistant_message_id);
    const ci = JSON.parse(msg.context_info);
    assert.equal(msg.content, classic.antwort);
    assert.equal(ci.mode, `${mode}-classic`);
    assert.equal(ci.proposals.length, 1);
    assert.equal(ci.rejected, 1, 'ungültiger Vorschlag fällt heraus');
    classic.checkProposal(ci.proposals[0]);
  });

  test(`${name}: klassischer Pfad abgeschnitten → Job scheitert, verbrauchte Tokens landen trotzdem im Kosten-Ledger`, async () => {
    appSettings.set('ai.provider', 'ollama');
    ai.callAIWithTools = async () => { throw new Error('agentischer Pfad darf nicht laufen'); };
    ai.callAIChat = async () => ({
      text: '{"antwort": "abgeschn', truncated: true,
      tokensIn: 4321, tokensOut: 765, provider: 'claude', model: 'claude-sonnet-4-6',
    });
    const jobId = startJob();
    try {
      await spec.dispatch(jobId, newSession(), 1, spec.frage, user);
    } finally {
      appSettings.set('ai.provider', 'claude');
    }
    assert.equal(jobs.get(jobId).status, 'error');
    const row = db.prepare('SELECT type, tokens_in, tokens_out, book_id FROM ai_cost_ledger WHERE source_ref = ?').get(`chatjob:${jobId}`);
    assert.ok(row, 'Ledger-Eintrag für den gescheiterten Lauf fehlt');
    assert.equal(row.type, mode);
    assert.equal(row.tokens_in, 4321);
    assert.equal(row.tokens_out, 765);
    assert.equal(row.book_id, spec.bookId);
  });

  test(`${name}: Endpunkt lehnt Werkzeuge zur Laufzeit ab → derselbe Job klassisch`, async () => {
    ai.callAIWithTools = async () => { const e = new Error('tools unsupported'); e.code = 'AI_TOOLS_UNSUPPORTED'; throw e; };
    ai.callAIChat = async () => ({
      text: JSON.stringify({ antwort: 'Klassisch beantwortet.', vorschlaege: [] }),
      truncated: false, tokensIn: 5, tokensOut: 5, provider: 'claude', model: 'claude-sonnet-4-6',
    });
    const jobId = startJob();
    await spec.run(jobId, newSession(), 1, spec.frage, user);
    const j = jobs.get(jobId);
    assert.equal(j.status, 'done', `Job nicht done: ${j.error}`);
    assert.equal(message(j.result.assistant_message_id).content, 'Klassisch beantwortet.');
  });
}

/**
 * @param {object} spec
 * @param {string} spec.name
 * @param {(p: object, all: object[], items: any) => { state: string, removed?: boolean, blocked: any, stale: boolean }} spec.status
 * @param {any} spec.items           Bestand (Board bzw. Ideenliste)
 * @param {object} spec.create       Anlege-Vorschlag
 * @param {number} spec.existingId   ID eines Eintrags im Bestand (applied_id → übernommen)
 * @param {number} spec.missingId    ID, die es nicht gibt (applied_id → entfernt)
 * @param {object} spec.update       Änderungs-Vorschlag, dessen `before` zum Bestand passt
 * @param {any} spec.changedItems    Bestand, in dem der Eintrag seit dem Vorschlag geändert wurde
 */
function proposalStatusContract(spec) {
  const { name, status, items } = spec;

  test(`${name}: neuer Eintrag offen → übernommen; Angelegtes weg → wieder offen (removed)`, () => {
    const p = spec.create;
    assert.equal(status(p, [p], items).state, 'open');
    const applied = { ...p, applied_at: 'x', applied_id: spec.existingId };
    assert.equal(status(applied, [applied], items).state, 'applied');
    const gone = { ...p, applied_at: 'x', applied_id: spec.missingId };
    const st = status(gone, [gone], items);
    assert.equal(st.state, 'open');
    assert.equal(st.removed, true);
  });

  test(`${name}: Eintrag seit dem Vorschlag geändert → stale als Hinweis, kein Block`, () => {
    const p = spec.update;
    assert.equal(status(p, [p], items).stale, false);
    const st = status(p, [p], spec.changedItems);
    assert.equal(st.stale, true);
    assert.equal(st.blocked, null);
  });
}

module.exports = { proposalChatJobContract, proposalStatusContract };
