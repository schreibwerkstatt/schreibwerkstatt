'use strict';
// lookup_law / search_court_decisions (routes/jobs/chat-tools/tools-law.js) über
// lib/opencaselaw.js. Kein Netz: globalThis.fetch wird ersetzt, die Antworten haben die
// Form der echten API. Schwerpunkt: heutiges Recht darf nie als damaliges durchgehen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('law-tools');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
require('../../db/migrations');
const { db } = require('../../db/schema');
const appSettings = require('../../lib/app-settings');
const { tool_lookup_law, tool_search_court_decisions, lawToolsAvailable, cleanLawText } = require('../../routes/jobs/chat-tools/tools-law');

const mkCtx = (extra) => ({ bookId: 1, userEmail: 'a@b.ch', literatureHits: [], logger: { warn() {}, info() {} }, ...extra });

async function withFetch(reply, fn) {
  const orig = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url, opts) => {
    urls.push(new URL(String(url)));
    const r = await reply(new URL(String(url)), opts);
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
  };
  try { return await fn(urls); } finally { globalThis.fetch = orig; }
}

const STGB_1999 = {
  sr_number: '311.0', abbreviation: 'StGB', title: 'Schweizerisches Strafgesetzbuch', canton: 'CH', version: 'historical',
  snapshot_date: '1999-01-01', source_url: 'https://www.fedlex.admin.ch/eli/cc/54/757/19990101/de', verbatim_quotation: 'not_guaranteed',
  excerpt_block: 'main_body', articles: [{ article_num: '33', heading: null, text: 'Art. 33 \n1 Wird jemand mit einem An-\ngriffe bedroht, so ist er \nberechtigt.\n2 Überschreitet er' }],
};

test('lookup_law: Stichtag geht an die API, Fassung ausgewiesen, URL als Beleg gemerkt', async () => {
  await withFetch(() => STGB_1999, async (urls) => {
    const ctx = mkCtx();
    const out = await tool_lookup_law({ gesetz: 'StGB', artikel: 'Art. 33', stichtag: '1999-06-01' }, ctx);
    assert.equal(urls[0].origin + urls[0].pathname, 'https://mcp.opencaselaw.ch/api/laws/StGB');
    assert.equal(urls[0].searchParams.get('article'), '33');
    assert.equal(urls[0].searchParams.get('as_of'), '1999-06-01');
    assert.match(out.fassung, /1999-06-01.*1999-01-01/);
    assert.match(out.artikel[0].text, /einem Angriffe bedroht, so ist er berechtigt\.\n2 Überschreitet/);
    assert.match(out.hinweis, /PDF/);
    assert.deepEqual(ctx.literatureHits, [{ url: STGB_1999.source_url, title: 'StGB Art. 33 (Fassung vom 1999-01-01)' }]);
  });
});

test('lookup_law: kantonaler Erlass mit Stichtag → geltende Fassung mit Warnung, kein as_of', async () => {
  await withFetch(() => ({ sr_number: '331.1', title: 'Justizvollzugsverordnung', abbreviation: '', canton: 'ZH', version_active_since: '01.07.2025', source_url: 'https://www.lexfind.ch/x', articles: [{ article_num: '10', text: 'Text' }] }), async (urls) => {
    const out = await tool_lookup_law({ gesetz: '331.1', artikel: '10', kanton: 'zh', stichtag: '2000-01-01' }, mkCtx());
    assert.equal(urls[0].pathname, '/api/laws/331.1/ZH');
    assert.equal(urls[0].searchParams.has('as_of'), false);
    assert.equal(out.fassung, 'heute geltend');
    assert.match(out.hinweis, /NICHT der Stand vom 2000-01-01/);
  });
});

test('lookup_law: Vorgänger-Erlass unter derselben Nummer (StPO 2005 → BStP) wird benannt', async () => {
  const bstp = { ...STGB_1999, sr_number: '312.0', abbreviation: 'BStP', title: 'Bundesstrafrechtspflege' };
  await withFetch(() => bstp, async () => {
    assert.match((await tool_lookup_law({ gesetz: 'StPO', artikel: '33', stichtag: '2005-01-01' }, mkCtx())).hinweis, /«BStP», nicht «StPO»/);
  });
  await withFetch(() => ({ ...bstp, articles: [], note: 'No marker' }), async () => {
    const ctx = mkCtx();
    const out = await tool_lookup_law({ gesetz: 'StPO', artikel: '224', stichtag: '2005-01-01' }, ctx);
    assert.equal(out.gefunden, false);
    assert.match(out.hinweis, /«BStP», nicht «StPO»/);
    assert.deepEqual(ctx.literatureHits, [], 'nicht gelesen → kein Beleg');
  });
});

test('lookup_law: Fassung ohne lesbaren Text → Link, aber kein Beleg', async () => {
  await withFetch(() => ({ error: "Fedlex has an edition dated 1983-10-07 but no machine-readable text in 'de'. Open the edition: https://www.fedlex.admin.ch/eli/cc/54/19831007/de" }), async () => {
    const ctx = mkCtx();
    const out = await tool_lookup_law({ gesetz: 'StGB', artikel: '111', stichtag: '1985-01-01' }, ctx);
    assert.equal(out.gefunden, false);
    assert.equal(out.link_ungelesen, 'https://www.fedlex.admin.ch/eli/cc/54/19831007/de');
    assert.match(out.hinweis, /Wortlaut kennst du nicht/);
    assert.deepEqual(ctx.literatureHits, []);
  });
});

test('lookup_law: q in einem Erlass filtert nach SR-Nummer und sagt «heute»', async () => {
  await withFetch((u) => (u.pathname.endsWith('/laws/search')
    ? { results: [{ canton: 'CH', sr_number: '311.0', abbreviation: 'StGB', title: 'T', article_num: '15', snippet: 'mit >>>Notwehr<<<' }] }
    : { sr_number: '311.0', articles: [] }), async (urls) => {
    const out = await tool_lookup_law({ gesetz: 'StGB', q: 'Notwehr', stichtag: '1999-06-01' }, mkCtx());
    assert.equal(urls[1].searchParams.get('sr_number'), '311.0');
    assert.equal(out.treffer[0].auszug, 'mit Notwehr');
    assert.match(out.hinweis, /HEUTE.*1999-06-01/);
  });
});

test('ungültige Eingaben: Fehler ohne Request', async () => {
  await withFetch(() => ({}), async (urls) => {
    for (const [fn, input] of [
      [tool_lookup_law, {}], [tool_lookup_law, { gesetz: 'StGB' }],
      [tool_lookup_law, { gesetz: 'StGB', artikel: '1', stichtag: '1999' }], [tool_lookup_law, { gesetz: 'StGB', artikel: '1', stichtag: '1999-02-30' }],
      [tool_lookup_law, { gesetz: 'StG', artikel: '1', kanton: 'Zürich' }],
      [tool_search_court_decisions, {}], [tool_search_court_decisions, { query: 'x', von: 'früher' }],
    ]) assert.ok((await fn(input, mkCtx())).errorKey, JSON.stringify(input));
    assert.equal(urls.length, 0);
  });
});

const DECISION = {
  decision_id: 'bge_102 IV 1', citation_string_de: 'BGE 102 IV 1', court_name: 'Bundesgericht', decision_date: '1976-01-30',
  regeste: 'Regeste\n Art. 33', snippet: 'die <mark>Notwehr</mark>', canonical_url: 'https://mcp.opencaselaw.ch/entscheid/bge_102%20IV%201', source_url: 'https://search.bger.ch/x',
};

test('search_court_decisions: Jahre als Zeitraum, Treffer als Belege', async () => {
  await withFetch(() => ({ results: [DECISION] }), async (urls) => {
    const ctx = mkCtx();
    const out = await tool_search_court_decisions({ query: 'Notwehr', von: '1970', bis: '1999' }, ctx);
    assert.equal(urls[0].searchParams.get('date_from'), '1970-01-01');
    assert.equal(urls[0].searchParams.get('date_to'), '1999-12-31');
    assert.equal(out.treffer[0].zitierweise, 'BGE 102 IV 1');
    assert.equal(out.treffer[0].auszug, 'die Notwehr');
    assert.deepEqual(ctx.literatureHits.map(h => h.url), [DECISION.canonical_url, DECISION.source_url]);
  });
});

test('search_court_decisions: Entscheid lesen blättert lückenlos; unbekannter → gefunden:false', async () => {
  const full_text = Array.from({ length: 900 }, (_, i) => `Satz ${i}.`).join(' ');
  await withFetch((u) => (u.pathname.includes('nix') ? new Response('{"detail":"Decision not found"}', { status: 404 }) : { ...DECISION, full_text }), async () => {
    const ctx = mkCtx({ resultCapChars: 6000 });
    let text = '';
    for (let offset = 0; offset != null;) {
      const p = await tool_search_court_decisions({ entscheid: 'BGE 102 IV 1', offset }, ctx);
      assert.ok(JSON.stringify(p).length < 6000);
      text += p.text;
      offset = p.next_offset ?? null;
    }
    assert.equal(text, full_text);
    assert.equal((await tool_search_court_decisions({ entscheid: 'nix' }, ctx)).gefunden, false);
  });
});

test('search_court_decisions: unsichere Erwägung ist als unsicher markiert', async () => {
  await withFetch((u) => (u.pathname.includes('relevant-erwaegung')
    ? { matches: [], best_low_confidence_match: { e_number: '3a', text: 'T' } } : { ...DECISION, full_text: 'x' }), async () => {
    const out = await tool_search_court_decisions({ entscheid: 'BGE 102 IV 1', query: 'Warnschuss' }, mkCtx());
    assert.equal(out.erwaegungen[0].nr, '3a');
    assert.match(out.hinweis, /Unsicherer Treffer/);
  });
});

test('Ausfall ist keine Fehlanzeige; Job-Abbruch wird weitergeworfen', async () => {
  await withFetch(() => new Response('down', { status: 503 }), async () => {
    const out = await tool_lookup_law({ gesetz: 'StGB', artikel: '1' }, mkCtx({ offeredTools: new Set(['lookup_law']) }));
    assert.equal(out.errorKey, 'chat.toolError.serviceUnavailable');
    assert.doesNotMatch(out.error, /web_search/, 'nicht angeboten → nicht genannt');
  });
  const ctrl = new AbortController();
  await withFetch(() => { ctrl.abort(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }, async () => {
    await assert.rejects(tool_search_court_decisions({ query: 'x' }, mkCtx({ jobSignal: ctrl.signal })), { name: 'AbortError' });
  });
});

test('Verfügbarkeit: Region oder Hauptland CH, und das Setting', () => {
  const now = new Date().toISOString();
  const book = (id, region, land) => {
    db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, `B${id}`, now, now);
    db.prepare("INSERT INTO book_settings (book_id, language, region, schauplatz_land, updated_at) VALUES (?, 'de', ?, ?, ?)").run(id, region, land, now);
  };
  book(81, 'CH', null); book(82, 'DE', null); book(83, 'DE', 'CH');
  const ok = (bookId) => lawToolsAvailable({ bookId, userEmail: null });
  assert.deepEqual([ok(81), ok(82), ok(83)], [true, false, true]);
  appSettings.set('websearch.opencaselaw', false);
  assert.equal(ok(81), false);
});

test('cleanLawText: «Straf- und» bleibt, Absätze und Buchstaben behalten ihre Zeile', () => {
  assert.equal(cleanLawText('Straf- \nund Mass-\nnahmen\n2 Absatz\na. Punkt'), 'Straf- und Massnahmen\n2 Absatz\na. Punkt');
});

test('Prompt: Rechtsregeln nur mit den Werkzeugen', async () => {
  const P = await import('../../public/js/prompts/recherche.js');
  const build = (toolNames) => P.buildResearchChatAgentSystemPrompt('B', null, 6, [], [], {}, { toolNames });
  assert.match(build(['web_search', 'final_answer', 'lookup_law', 'search_court_decisions']), /RECHTSFRAGEN[\s\S]*keine Namen von Figuren/);
  assert.doesNotMatch(build(['web_search', 'final_answer']), /RECHTSFRAGEN/);
});
