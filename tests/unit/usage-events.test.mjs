// Nutzungs-Events (docs/usage-events.md): Katalog-Zuschnitt, Schreibweg,
// Auswertung «Verhalten» und der Drift-Guard «jeder Aufrufer nennt ein Event
// aus dem Katalog mit passender Herkunft».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');

useTmpDb('usage-events');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const { USAGE_EVENTS, sanitizeMeta, isEvent, recordUsageEvent, clientEventTime } = require('../../lib/usage-events');
const { behaviorReport } = require('../../db/usage-events');

const RANGE = { fromIso: '2000-01-01', toIso: '2999-01-01' };

test('sanitizeMeta: nur Felder der Spec, nur kategoriale Werte', () => {
  assert.deepEqual(
    sanitizeMeta('chat.proposal', { chat: 'plot', action: 'applied', kind: 'beat_update', count: 2, text: 'Manuskript' }),
    { chat: 'plot', action: 'applied', kind: 'beat_update', count: 2 },
  );
  // Enum ausserhalb, Slug mit Leerzeichen (= Freitext), negative/gebrochene Zahl.
  assert.equal(sanitizeMeta('chat.proposal', { chat: 'other', kind: 'ein ganzer Satz', count: -1 }), null);
  assert.equal(sanitizeMeta('editor.close', { editor: 'focus', durationSec: 1.5 })?.durationSec, undefined);
  assert.equal(sanitizeMeta('nope', { a: 1 }), null);
  const size = { winW: 1440, winH: 800, screenW: 1512, screenH: 982 };
  assert.deepEqual(sanitizeMeta('session.start', { ...size, userAgent: 'x' }), size);
});

test('isEvent: Client darf keine Server-Events schreiben', () => {
  assert.equal(isEvent('editor.open', 'client'), true);
  assert.equal(isEvent('auth.login', 'client'), false);
  assert.equal(isEvent('card.open', 'client'), false);
  assert.equal(isEvent('auth.login', 'server'), true);
  assert.equal(isEvent('unbekannt'), false);
});

test('recordUsageEvent: schreibt, wirft nie, verwirft Unbekanntes', () => {
  appUsers.createUser({ email: 'u1@ex.com' });
  assert.equal(recordUsageEvent({ userEmail: 'u1@ex.com', event: 'auth.login', meta: { method: 'local' } }), true);
  assert.equal(recordUsageEvent({ userEmail: 'u1@ex.com', event: 'gibts.nicht' }), false);
  assert.equal(recordUsageEvent({ userEmail: null, event: 'auth.login' }), false);
  // FK-Verletzung (Konto existiert nicht) endet als false, nicht als Exception.
  assert.equal(recordUsageEvent({ userEmail: 'ghost@ex.com', event: 'auth.login' }), false);
  const row = db.prepare(`SELECT * FROM usage_events WHERE user_email = 'u1@ex.com'`).get();
  assert.equal(row.event, 'auth.login');
  assert.deepEqual(JSON.parse(row.meta_json), { method: 'local' });
  assert.match(row.created_at, /Z$/);
  assert.ok(row.app_version);
});

test('clientEventTime: nachgesendete Events behalten ihre Zeit, gedeckelt auf 7 Tage', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  assert.equal(clientEventTime('2026-12-05T08:03:22.100Z', now), '2026-12-05T08:03:22.100Z');
  // Zukunft (Uhr des Geräts geht vor) → Serverzeit; leicht vor ist Rauschen.
  assert.equal(clientEventTime('2026-12-06T12:00:30.000Z', now), null);
  assert.equal(clientEventTime('2026-12-07T12:00:00.000Z', now), null);
  // Älter als 7 Tage, kein ISO, kein String → Serverzeit.
  assert.equal(clientEventTime('2026-11-28T12:00:00.000Z', now), null);
  assert.equal(clientEventTime('gestern', now), null);
  assert.equal(clientEventTime(1733400000000, now), null);
  assert.equal(clientEventTime(null, now), null);
});

test('recordUsageEvent: createdAt setzt den Zeitpunkt (Offline-Nachversand)', () => {
  appUsers.createUser({ email: 'off@ex.com' });
  assert.equal(recordUsageEvent({ userEmail: 'off@ex.com', event: 'editor.open', meta: { editor: 'notebook' }, createdAt: '2026-11-27T11:41:00.000Z' }), true);
  const row = db.prepare(`SELECT created_at FROM usage_events WHERE user_email = 'off@ex.com'`).get();
  assert.equal(row.created_at, '2026-11-27T11:41:00.000Z');
  // Die Auswertungs-Tests unten zählen alle Events im Zeitraum.
  db.prepare(`DELETE FROM usage_events WHERE user_email = 'off@ex.com'`).run();
});

test('behaviorReport: Vorschlaege, Jobs, Editoren, Funktionen, Admins aussen vor', () => {
  appUsers.createUser({ email: 'w@ex.com' });
  appUsers.createUser({ email: 'boss@ex.com', globalRole: 'admin' });
  const rec = (userEmail, event, meta, source = null) => recordUsageEvent({ userEmail, event, meta, source });
  rec('w@ex.com', 'chat.proposal', { chat: 'page', action: 'applied', kind: 'korrektur', count: 3 });
  rec('w@ex.com', 'chat.proposal', { chat: 'page', action: 'discarded', kind: 'korrektur' });
  rec('w@ex.com', 'chat.proposal', { chat: 'page', action: 'edited', kind: 'korrektur' });
  rec('w@ex.com', 'chat.proposal', { chat: 'page', action: 'failed', kind: 'korrektur', count: 2, reason: 'notFound' });
  rec('w@ex.com', 'job.queued', { type: 'check' });
  rec('w@ex.com', 'job.finished', { type: 'check', status: 'done', durationSec: 40 });
  rec('w@ex.com', 'job.finished', { type: 'check', status: 'error', durationSec: 5 });
  rec('w@ex.com', 'editor.open', { editor: 'focus' });
  rec('w@ex.com', 'editor.close', { editor: 'focus', durationSec: 600 });
  rec('w@ex.com', 'card.open', { feature: 'plot' }, 'palette');
  rec('boss@ex.com', 'card.open', { feature: 'plot' }, 'tile');
  rec('w@ex.com', 'content.created', { kind: 'idea' });
  rec('w@ex.com', 'content.created', { kind: 'idea' });
  rec('w@ex.com', 'content.created', { kind: 'source' });
  rec('w@ex.com', 'share.link.created', { kind: 'book' });
  rec('w@ex.com', 'comment.action', { action: 'reply' });
  rec('w@ex.com', 'job.queued', { type: 'book-chat' });
  rec('w@ex.com', 'job.finished', { type: 'book-chat', status: 'done', durationSec: 9, proposals: 0 });
  rec('w@ex.com', 'job.queued', { type: 'chat' });
  rec('w@ex.com', 'job.queued', { type: 'chat' });
  rec('w@ex.com', 'job.queued', { type: 'chat' });
  rec('w@ex.com', 'job.finished', { type: 'chat', status: 'done', durationSec: 9, proposals: 5 });
  rec('w@ex.com', 'job.finished', { type: 'chat', status: 'done', durationSec: 9, proposals: 0 });
  rec('w@ex.com', 'job.finished', { type: 'chat', status: 'error', durationSec: 9 });

  const r = behaviorReport(RANGE);
  const p = r.proposals.find(x => x.chat === 'page' && x.kind === 'korrektur');
  assert.equal(p.applied, 3);
  assert.equal(p.discarded, 1);
  assert.deepEqual([p.edited, p.failed], [1, 2], 'bearbeitet und gescheitert eigene Spalten');
  const j = r.jobs.find(x => x.type === 'check');
  assert.deepEqual([j.queued, j.done, j.error, j.medianSec], [1, 1, 1, 40]);
  const ed = r.editors.find(x => x.editor === 'focus');
  assert.deepEqual([ed.opens, ed.sessions, ed.medianSec], [1, 1, 600]);
  assert.equal(r.hours.reduce((a, b) => a + b, 0), 1);
  const plot = r.features.find(f => f.feature === 'plot');
  assert.equal(plot.opens, 1, 'Admin-Oeffnung zaehlt ohne includeAdmins nicht');
  assert.deepEqual(plot.sources, { palette: 1 });
  assert.equal(behaviorReport({ ...RANGE, includeAdmins: true }).features.find(f => f.feature === 'plot').opens, 2);
  assert.ok(!r.cohorts.some(c => c.email === 'boss@ex.com'));

  // Angelegt: je Art eine Zeile mit Anzahl und Personen.
  const idea = r.creation.find(c => c.kind === 'idea');
  assert.deepEqual([idea.count, idea.users], [2, 1]);
  assert.equal(r.creation.find(c => c.kind === 'source').count, 1);
  // Geteilt: Share-Link je Umfang, Kommentar-Aktion je Art.
  assert.equal(r.sharing.find(s => s.key === 'link.book').count, 1);
  assert.equal(r.sharing.find(s => s.key === 'reply').count, 1);
  // Chat-Runden: der Job zaehlt als Runde; mit/ohne Vorschlag zaehlen fertige
  // Runden nach ihrer Vorschlagszahl, nicht die einzelnen Vorschlaege.
  const turn = r.chatTurns.find(c => c.chat === 'book');
  assert.deepEqual([turn.turns, turn.withProposal, turn.withoutProposal], [1, 0, 1]);
  const page = r.chatTurns.find(c => c.chat === 'page');
  assert.deepEqual([page.turns, page.withProposal, page.withoutProposal], [3, 1, 1]);
  assert.equal(r.chatTurns.find(c => c.chat === 'plot').turns, 0);
  // Lesen: kumuliert aus user_page_usage, unabhaengig vom Zeitraum.
  assert.equal(r.reading.perUser.length, 0, 'ohne Seiten-Oeffnungen keine Leser');
  assert.deepEqual(r.reading.total, { pages: 0, opens: 0 });
});

test('behaviorReport: Revisionen — Viewer-Sitzungen, Wiederherstellen nach Alter, Anheften', () => {
  appUsers.createUser({ email: 'rev@ex.com' });
  appUsers.createUser({ email: 'rev2@ex.com' });
  const rec = (userEmail, event, meta) => recordUsageEvent({ userEmail, event, meta });
  const before = Object.fromEntries(behaviorReport(RANGE).revisions.map(r => [r.key, r.count]));
  rec('rev@ex.com', 'revision.view', { diff: 'yes', current: 'yes', steps: 3 });
  rec('rev@ex.com', 'revision.view', { diff: 'no', current: 'no', steps: 0 });
  rec('rev2@ex.com', 'revision.view', { diff: 'yes', current: 'no', steps: 2 });
  rec('rev@ex.com', 'revision.restore', { ageBucket: 'hour' });
  rec('rev2@ex.com', 'revision.restore', { ageBucket: 'older' });
  rec('rev@ex.com', 'revision.pin', { action: 'pin', named: 'no' });
  rec('rev@ex.com', 'revision.pin', { action: 'rename', named: 'yes' });
  rec('rev2@ex.com', 'revision.pin', { action: 'pin', named: 'yes' });
  rec('rev2@ex.com', 'revision.pin', { action: 'unpin', named: 'no' });

  const rows = behaviorReport(RANGE).revisions;
  const d = (key) => {
    const r = rows.find(x => x.key === key);
    return [r.count - (before[key] || 0), r.users];
  };
  assert.deepEqual(d('view'), [3, 2]);
  assert.deepEqual(d('view.diff'), [2, 2]);
  assert.deepEqual(d('view.current'), [1, 1]);
  assert.deepEqual(d('view.steps'), [5, 2], 'Schritte summiert, Personen nur mit Schritten');
  assert.deepEqual(d('restore.hour'), [1, 1]);
  assert.deepEqual(d('restore.older'), [1, 1]);
  assert.deepEqual(d('restore.week'), [0, 0], 'Nullzeile bleibt stehen');
  assert.deepEqual(d('pin'), [2, 2]);
  assert.deepEqual(d('pin.named'), [1, 1]);
  assert.deepEqual(d('rename'), [1, 1]);
  assert.deepEqual(d('unpin'), [1, 1]);
  // Freitext und fremde Werte fallen weg.
  assert.equal(sanitizeMeta('revision.pin', { action: 'pin', named: 'yes', label: 'Geheimer Titel' }).label, undefined);
  assert.equal(sanitizeMeta('revision.restore', { ageBucket: 'decade' }), null);
});

test('behaviorReport: Exporte — Job-Start und Downloads je Ausgabe, Nullzeilen', () => {
  appUsers.createUser({ email: 'exp@ex.com' });
  appUsers.createUser({ email: 'exp2@ex.com' });
  const rec = (userEmail, event, meta) => recordUsageEvent({ userEmail, event, meta });
  const before = Object.fromEntries(behaviorReport(RANGE).exports.map(r => [r.key, r]));
  rec('exp@ex.com', 'job.queued', { type: 'pdf-export' });
  rec('exp@ex.com', 'job.queued', { type: 'chat' });
  rec('exp@ex.com', 'export.download', { via: 'quick', format: 'docx', scope: 'chapter' });
  rec('exp2@ex.com', 'export.download', { via: 'snapshot', format: 'docx' });
  rec('exp2@ex.com', 'export.download', { via: 'quick', format: 'pdf', scope: 'book' });
  rec('exp@ex.com', 'export.download', { via: 'expose', format: 'docx' });
  rec('exp@ex.com', 'export.download', { via: 'swbook', format: 'swbook' });

  const rows = behaviorReport(RANGE).exports;
  assert.deepEqual(rows.map(r => r.key), ['pdf', 'epub', 'docx', 'html', 'md', 'txt', 'substack', 'expose', 'swbook'], 'feste Reihenfolge mit Nullzeilen');
  const d = (key) => {
    const r = rows.find(x => x.key === key);
    const b = before[key] || { total: 0, job: 0, quick: 0, snapshot: 0 };
    return [r.total - b.total, r.job - b.job, r.quick - b.quick, r.snapshot - b.snapshot];
  };
  assert.deepEqual(d('pdf'), [2, 1, 1, 0], 'Job-Start und Schnell-Export in einer Zeile');
  assert.deepEqual(d('docx'), [2, 0, 1, 1], 'Exposé zählt nicht als Word-Manuskript');
  assert.deepEqual(d('expose'), [1, 0, 0, 0]);
  assert.deepEqual(d('swbook'), [1, 0, 0, 0]);
  assert.deepEqual(d('epub'), [0, 0, 0, 0]);
  // Unbekannter Weg/Format und Freitext fallen weg.
  assert.equal(sanitizeMeta('export.download', { via: 'mail', format: 'odt', filename: 'Geheim.docx' }), null);
});

test('behaviorReport: Verweildauer — Karten, Werkzeuge am Abschnitt, Abschnitts-Besuche', () => {
  appUsers.createUser({ email: 'dw@ex.com', displayName: 'Dora' });
  appUsers.createUser({ email: 'dw2@ex.com' });
  const rec = (userEmail, event, meta) => recordUsageEvent({ userEmail, event, meta });
  rec('dw@ex.com', 'card.open', { feature: 'stats' });
  rec('dw@ex.com', 'card.close', { feature: 'stats', durationSec: 30 });
  rec('dw@ex.com', 'card.close', { feature: 'stats', durationSec: 90 });
  rec('dw@ex.com', 'panel.open', { panel: 'ideen', editor: 'notebook' });
  rec('dw@ex.com', 'panel.close', { panel: 'ideen', editor: 'notebook', durationSec: 600 });
  rec('dw2@ex.com', 'panel.open', { panel: 'ideen', editor: 'notebook' });
  rec('dw@ex.com', 'panel.open', { panel: 'find', editor: 'book' });
  rec('dw@ex.com', 'page.view', { pageId: 7, durationSec: 100, editSec: 60, changed: 'yes' });
  rec('dw@ex.com', 'page.view', { pageId: 8, durationSec: 20, editSec: 0, changed: 'no' });
  // editSec über der Dauer wird auf die Dauer gekappt.
  rec('dw2@ex.com', 'page.view', { pageId: 9, durationSec: 10, editSec: 50, changed: 'no' });

  const r = behaviorReport(RANGE);
  const stats = r.features.find(f => f.feature === 'stats');
  assert.deepEqual([stats.opens, stats.medianSec, stats.totalSec], [1, 60, 120]);
  const ideen = r.panels.find(p => p.panel === 'ideen' && p.editor === 'notebook');
  assert.deepEqual([ideen.opens, ideen.users, ideen.medianSec, ideen.totalSec], [2, 2, 600, 600]);
  assert.equal(r.panels.find(p => p.panel === 'find').editor, 'book');
  const dora = r.pageViews.perUser.find(u => u.email === 'dw@ex.com');
  assert.deepEqual([dora.views, dora.pages, dora.readSec, dora.editSec, dora.changedShare], [2, 2, 60, 60, 0.5]);
  assert.equal(dora.displayName, 'Dora');
  assert.equal(dora.returnShare, 0, 'beide Abschnitte nur an einem Tag besucht');
  const other = r.pageViews.perUser.find(u => u.email === 'dw2@ex.com');
  assert.deepEqual([other.readSec, other.editSec], [0, 10]);

  // Rückkehr: derselbe Abschnitt an zwei Tagen.
  db.prepare(`UPDATE usage_events SET created_at = '2020-01-01T10:00:00.000Z' WHERE user_email = 'dw@ex.com' AND event = 'page.view' AND meta_json LIKE '%"pageId":8%'`).run();
  rec('dw@ex.com', 'page.view', { pageId: 8, durationSec: 5, editSec: 0, changed: 'no' });
  assert.equal(behaviorReport(RANGE).pageViews.perUser.find(u => u.email === 'dw@ex.com').returnShare, 0.5);

  // Freitext und fremde Werte fallen weg; Seiten-ID nur als Zahl.
  assert.equal(sanitizeMeta('page.view', { pageId: 'Kapitel 3', durationSec: 5 }).pageId, undefined);
  assert.equal(sanitizeMeta('panel.open', { panel: 'irgendwas' }), null);
});

test('behaviorReport: Reibung — Konflikte, Save-Fehler, Outbox, Verwerfen-Rückfrage', () => {
  appUsers.createUser({ email: 'fr@ex.com' });
  const rec = (event, meta) => recordUsageEvent({ userEmail: 'fr@ex.com', event, meta });
  const before = Object.fromEntries(behaviorReport(RANGE).friction.map(r => [r.key, r.count]));
  rec('save.conflict', { outcome: 'merged', source: 'main' });
  rec('save.conflict', { outcome: 'rejected', self: 'yes', source: 'focus' });
  rec('save.failed', { editor: 'notebook', reason: 'network' });
  rec('save.failed', { editor: 'book', reason: 'locked' });
  rec('outbox.flush', { synced: 3, conflicts: 1, dropped: 0, stuck: 2 });
  rec('discard.prompt', { editor: 'notebook', answer: 'keep' });
  rec('discard.prompt', { editor: 'focus', answer: 'discard' });
  rec('edit.offline', { editor: 'notebook', durationSec: 12000, attempts: 75, chars: 9388, reloads: 0 });
  rec('edit.offline', { editor: 'notebook', durationSec: 340, attempts: 11, chars: 756, reloads: 1 });

  const rows = behaviorReport(RANGE).friction;
  const d = (key) => rows.find(x => x.key === key).count - (before[key] || 0);
  assert.equal(d('conflict.merged'), 1);
  assert.equal(d('conflict.rejected'), 1);
  assert.equal(d('conflict.self'), 1);
  assert.equal(d('saveFailed.network'), 1);
  assert.equal(d('saveFailed.locked'), 1);
  assert.equal(d('saveFailed.server'), 0, 'Nullzeile bleibt stehen');
  assert.deepEqual([d('outbox.synced'), d('outbox.conflicts'), d('outbox.dropped'), d('outbox.stuck')], [3, 1, 0, 2]);
  assert.deepEqual([d('discard.keep'), d('discard.discard')], [1, 1]);
  assert.deepEqual([d('offline.sessions'), d('offline.chars'), d('offline.minutes')], [2, 10144, 206]);
});

test('Konto-Loeschung nimmt die Events mit', () => {
  appUsers.createUser({ email: 'gone@ex.com' });
  recordUsageEvent({ userEmail: 'gone@ex.com', event: 'auth.login', meta: { method: 'local' } });
  db.prepare(`DELETE FROM app_users WHERE email = 'gone@ex.com'`).run();
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM usage_events WHERE user_email = 'gone@ex.com'`).get().n, 0);
});

// ── Drift-Guard: Aufrufer ↔ Katalog ─────────────────────────────────────────

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (!['vendor', 'node_modules', 'i18n'].includes(name)) yield* walk(p); }
    else if (name.endsWith('.js')) yield p;
  }
}

function calls(dirs, re) {
  const out = [];
  for (const d of dirs) for (const f of walk(join(ROOT, d))) {
    for (const m of readFileSync(f, 'utf8').matchAll(re)) out.push({ file: f.slice(ROOT.length + 1), name: m[1] });
  }
  return out;
}

test('jeder trackUsageEvent-Aufruf im Frontend nennt ein Client-Event', () => {
  const found = calls(['public/js'], /\btrackUsageEvent\(\s*'([\w.]+)'/g);
  assert.ok(found.length >= 5, `zu wenige Aufrufer gefunden (${found.length}) — Regex veraltet?`);
  const bad = found.filter(c => !isEvent(c.name, 'client'));
  assert.deepEqual(bad, [], 'Event fehlt im Katalog (lib/usage-events.js) oder hat origin server');
  // Jedes Client-Event hat einen Aufrufer; chat.proposal laeuft ueber trackChatProposal.
  const used = new Set([...found.map(c => c.name), 'chat.proposal']);
  const dead = Object.entries(USAGE_EVENTS).filter(([k, d]) => d.origin === 'client' && !used.has(k)).map(([k]) => k);
  assert.deepEqual(dead, []);
});

// Ein fehlender oder vertippter Startweg fiele still weg (sanitizeMeta).
test('jeder runCheck-Aufruf nennt seinen Startweg aus dem Katalog', () => {
  const files = ['public/index.html', 'public/js/app/app-onboarding.js', 'public/js/book/tree-context-menu.js',
    ...readdirSync(join(ROOT, 'public/partials')).filter(f => f.endsWith('.html')).map(f => `public/partials/${f}`)];
  const args = files.flatMap(f => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\brunCheck(?:\?\.)?\(([^)]*)\)/g)].map(m => m[1]));
  assert.ok(args.length >= 6, `zu wenige Aufrufer gefunden (${args.length})`);
  const via = USAGE_EVENTS['lektorat.start']?.meta.via.values || [];
  assert.deepEqual(args.filter(a => !via.includes(a.replace(/^'|'$/g, ''))), []);
});

test('jeder trackChatProposal-Aufruf nennt eine Chat-Art aus dem Katalog', () => {
  const kinds = USAGE_EVENTS['chat.proposal'].meta.chat.values;
  // Direkt aufgerufen oder über die Fabrik der Board-Chats (proposal-status.js#makeProposalApplyMethods, `chat: '…'`).
  const found = [
    ...calls(['public/js'], /\btrackChatProposal\(\s*'(\w+)'/g),
    ...calls(['public/js'], /\bmakeProposalApplyMethods\(\{[^]*?\bchat:\s*'(\w+)'/g),
  ];
  assert.deepEqual(found.filter(c => !kinds.includes(c.name)), []);
  // Alle fuenf Chats sind instrumentiert (Abschnitts- und Buch-Chat ueber makeChatIdeeProposalMethods('<art>') / Wirt).
  for (const k of ['research', 'plot', 'ideen', 'page']) {
    assert.ok(found.some(c => c.name === k), `Chat ${k} ohne Vorschlags-Event`);
  }
});

test('jeder recordUsageEvent-Aufruf im Server nennt ein Server-Event', () => {
  const found = calls(['lib', 'routes'], /recordUsageEvent\(\{[^}]*?event:\s*'([\w.]+)'/g);
  assert.ok(found.length >= 8, `zu wenige Aufrufer gefunden (${found.length}) — Regex veraltet?`);
  assert.deepEqual(found.filter(c => !isEvent(c.name, 'server')), []);
  // Jedes Server-Event hat mindestens einen Aufrufer (sonst ist der Katalog-Eintrag tot).
  const used = new Set(found.map(c => c.name));
  const dead = Object.entries(USAGE_EVENTS).filter(([k, d]) => d.origin === 'server' && !used.has(k)).map(([k]) => k);
  assert.deepEqual(dead, []);
});

// `chat.proposal failed.reason` ist eine Allowlist: ein Grund, der fehlt, fällt in
// sanitizeMeta still weg. Abgleich gegen die Gründe, die page-chat-apply.js
// wirklich meldet: REASON_KEYS, 'error' und die Skip-Gründe des Server-Wegs
// (lektorat.js#_skipSummary, durchgereicht über _loadApplyAndSave), dazu die
// Phasen-Gründe von Plot-/Ideen-Chat (proposal-status.js). Kein Grund in der
// Allowlist, den niemand meldet.
test('chat.proposal: reason-Allowlist deckt genau die gemeldeten Gründe', () => {
  const apply = readFileSync(join(ROOT, 'public/js/chat/page-chat-apply.js'), 'utf8');
  const block = apply.match(/const REASON_KEYS = \{([^}]*)\}/)[1];
  const reasonKeys = [...block.matchAll(/^\s*(\w+):/gm)].map(m => m[1]);
  assert.ok(reasonKeys.length >= 8, 'REASON_KEYS nicht gefunden');
  const lektorat = readFileSync(join(ROOT, 'public/js/editor/lektorat.js'), 'utf8');
  const skip = JSON.parse(lektorat.match(/return (\['notFound'[^\]]*\])/)[1].replace(/'/g, '"'));
  // Plot-/Ideen-Chat: Schreiben gescheitert bzw. nur der Status-Vermerk.
  const proposal = readFileSync(join(ROOT, 'public/js/chat/proposal-status.js'), 'utf8');
  const phase = proposal.match(/'failed'[^\n]*reason: ([^}]*)\}/)[1];
  const phaseReasons = [...phase.matchAll(/'(\w+)'/g)].map(m => m[1]).filter(r => r !== 'write');
  assert.deepEqual(phaseReasons, ['error', 'status']);
  const reported = new Set([...reasonKeys, 'error', ...skip, ...phaseReasons]);
  const allowed = new Set(USAGE_EVENTS['chat.proposal'].meta.reason.values);
  assert.deepEqual([...reported].filter(r => !allowed.has(r)), [], 'gemeldet, aber nicht erlaubt');
  assert.deepEqual([...allowed].filter(r => !reported.has(r)), [], 'erlaubt, aber nie gemeldet');
});

test('behaviorReport: Job-Herkunft trennt «von Hand» und «automatisch», Altläufe ohne trigger nur in queued', () => {
  appUsers.createUser({ email: 'trig@ex.com' });
  const rec = (meta) => recordUsageEvent({ userEmail: 'trig@ex.com', event: 'job.queued', meta });
  rec({ type: 'motif-scan', trigger: 'user' });
  rec({ type: 'motif-scan', trigger: 'cron' });
  rec({ type: 'motif-scan', trigger: 'auto' });
  rec({ type: 'motif-scan', trigger: 'chain' });
  rec({ type: 'motif-scan' });
  rec({ type: 'motif-scan', trigger: 'nachts' }); // ausserhalb der Spec: fällt weg
  const j = behaviorReport(RANGE).jobs.find(x => x.type === 'motif-scan');
  assert.equal(j.queued, 6);
  assert.equal(j.manual, 1);
  assert.equal(j.automatic, 3);
});

test('behaviorReport: Schreibzeit aller Clients aus writing_time, ohne Doppelzählung, Admins aussen vor, gleich Tab «Zeit»', () => {
  const tt = require('../../db/time-tracking');
  const { listTimeUsage } = require('../../db/admin-usage');
  const { isoAddDays } = require('../../lib/local-date');
  const now = new Date().toISOString();
  // UTC-Tag, nicht Ortstag: der Bereich ist in UTC, die Events tragen UTC-Zeit.
  const today = now.slice(0, 10);
  const range = { fromIso: `${today}T00:00:00.000Z`, toIso: `${isoAddDays(today, 1)}T00:00:00.000Z` };
  appUsers.createUser({ email: 'native@ex.com' });
  appUsers.createUser({ email: 'web@ex.com' });
  appUsers.createUser({ email: 'chef@ex.com', globalRole: 'admin' });
  for (const [id, owner] of [[901, 'native@ex.com'], [902, 'native@ex.com'], [903, 'web@ex.com'], [904, 'chef@ex.com']]) {
    db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(id, `B${id}`, now, now, owner);
  }
  const beat = (userEmail, bookId, seconds) => tt.recordHeartbeat('writing', { userEmail, bookId, date: today, hour: 10, seconds });
  // Native App: nur Pings, keine editor.*-Events. Zwei Bücher = zwei Sitzungen.
  beat('native@ex.com', 901, 300);
  beat('native@ex.com', 901, 300);
  beat('native@ex.com', 902, 120);
  // Web: Pings plus Editor-Sitzung über dieselbe Zeit.
  beat('web@ex.com', 903, 400);
  recordUsageEvent({ userEmail: 'web@ex.com', event: 'editor.open', meta: { editor: 'notebook' } });
  recordUsageEvent({ userEmail: 'web@ex.com', event: 'editor.close', meta: { editor: 'notebook', durationSec: 400 } });
  beat('chef@ex.com', 904, 900);

  const r = behaviorReport(range);
  assert.deepEqual(r.writing, { totalSec: 1120, users: 2, sessions: 3, medianSessionSec: 400 });
  assert.ok(r.editors.some(e => e.editor === 'notebook' && e.totalSec === 400), 'Editor-Zeit bleibt separat');

  const sum = (items) => items.reduce((s, x) => s + x.writingSeconds, 0);
  const from = range.fromIso, to = range.toIso;
  assert.equal(r.writing.totalSec, sum(listTimeUsage({ from, to })));
  const all = behaviorReport({ ...range, includeAdmins: true }).writing;
  assert.deepEqual(all, { totalSec: 2020, users: 3, sessions: 4, medianSessionSec: 500 });
  assert.equal(all.totalSec, sum(listTimeUsage({ from, to, includeAdmins: true })));
});

test('stylemarks.settings: nur bei Änderung, Stand danach je Kategorie, Buch-Reset', () => {
  const { trackStyleMarksChange } = require('../../lib/style-marks-usage');
  appUsers.createUser({ email: 'sm@ex.com' });
  const base = { enabled: true, cats: { filler: true, weak: true, long: true, repeat: true }, sentenceMax: 30, repWindow: 30 };
  assert.equal(trackStyleMarksChange({ userEmail: 'sm@ex.com', before: base, after: { ...base } }), false);
  trackStyleMarksChange({ userEmail: 'sm@ex.com', before: base, after: { ...base, cats: { ...base.cats, weak: false }, sentenceMax: 40 } });
  trackStyleMarksChange({ userEmail: 'sm@ex.com', bookId: null, before: undefined, after: undefined });
  const rows = db.prepare("SELECT meta_json FROM usage_events WHERE user_email = 'sm@ex.com' AND event = 'stylemarks.settings'").all()
    .map(r => JSON.parse(r.meta_json));
  assert.deepEqual(rows, [{ scope: 'all', enabled: 'yes', filler: 'yes', weak: 'no', long: 'yes', repeat: 'yes', thresholds: 'yes' }]);
});

test('stylemarks.settings: erste Buch-Übersteuerung vergleicht die Schwellen mit der globalen Einstellung', () => {
  const { trackStyleMarksChange } = require('../../lib/style-marks-usage');
  appUsers.createUser({ email: 'sm-book@ex.com' });
  const now = new Date().toISOString();
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(911, 'B911', now, now, 'sm-book@ex.com');
  const global = { enabled: true, cats: { filler: true, weak: true, long: true, repeat: true }, sentenceMax: 30, repWindow: 30 };
  // Buch war «wie global» (before undefined): gleiche Schwellen → no, andere → yes.
  trackStyleMarksChange({ userEmail: 'sm-book@ex.com', bookId: 911, before: undefined, after: { ...global }, global });
  trackStyleMarksChange({ userEmail: 'sm-book@ex.com', bookId: 911, before: undefined, after: { ...global, repWindow: 60 }, global });
  const rows = db.prepare("SELECT meta_json FROM usage_events WHERE user_email = 'sm-book@ex.com' AND event = 'stylemarks.settings' ORDER BY id").all()
    .map(r => JSON.parse(r.meta_json).thresholds);
  assert.deepEqual(rows, ['no', 'yes']);
});

test('behaviorReport: Werkzeug-Zeilen je Aktion (Stilmarkierung, Wörterbuch)', () => {
  appUsers.createUser({ email: 'tools@ex.com' });
  const rec = (event, meta) => recordUsageEvent({ userEmail: 'tools@ex.com', event, meta });
  rec('stylemark.action', { action: 'open', kind: 'weak', rule: 'adverb', via: 'click' });
  rec('stylemark.action', { action: 'open', kind: 'filler', via: 'keyboard' });
  rec('stylemark.action', { action: 'remove', kind: 'filler' });
  rec('dictionary.change', { action: 'add', scope: 'all' });
  const tools = Object.fromEntries(behaviorReport(RANGE).tools.map(t => [t.event, t.count]));
  assert.equal(tools['stylemark.action.open'], 2);
  assert.equal(tools['stylemark.action.remove'], 1);
  assert.equal(tools['dictionary.change.add'], 1);
});

// Die Werkzeug-Tabelle beschriftet jede Zeile über einen dynamisch gebauten Key
// (admin-usage-behavior.js#adminUsageBehaviorTools) — das i18n-Gate sieht ihn
// nicht. Darum hier: jede Zeile, die _tools aus dem Katalog bilden kann, hat
// ihren Key in beiden Sprachen.
test('Werkzeug-Tabelle: jede mögliche Zeile hat ihren i18n-Key in de und en', () => {
  const { TOOL_EVENTS } = require('../../db/usage-events');
  const { USAGE_EVENTS } = require('../../lib/usage-events');
  const rows = [];
  for (const event of TOOL_EVENTS) {
    const meta = USAGE_EVENTS[event]?.meta;
    assert.ok(meta, `${event} steht nicht im Katalog`);
    const subs = [...(meta.source?.values || []), ...(meta.action?.values || [])];
    if (!subs.length || !(meta.source || meta.action)) rows.push(event);
    for (const sub of subs) rows.push(`${event}.${sub}`);
  }
  for (const lang of ['de', 'en']) {
    const dict = JSON.parse(readFileSync(join(ROOT, 'public/js/i18n', `${lang}.json`), 'utf8'));
    const missing = rows.filter(r => typeof dict[`admin.usage.behavior.tool.${r}`] !== 'string');
    assert.deepEqual(missing, [], `${lang}.json: fehlende admin.usage.behavior.tool.*-Keys`);
  }
});

// Jede Leiste neben dem Editor meldet ihren Platz als `panel` (features-usage.js
// #_rootPanels). Fehlt er im Katalog, verwirft sanitizeMeta das Feld und das
// Ereignis steht ohne Namen da.
test('panel.open kennt jeden Leistenplatz', async () => {
  const { asideFlagDescriptors } = await import('../../public/js/app/app-root-getters.js');
  const slots = Object.values(asideFlagDescriptors).map((d) => {
    const root = { asideSlot: null };
    d.set.call(root, true);
    return root.asideSlot;
  });
  assert.ok(slots.length >= 4, 'Leistenplätze gefunden');
  for (const slot of slots) {
    assert.equal(sanitizeMeta('panel.open', { panel: slot, editor: 'notebook' })?.panel, slot, slot);
  }
});

// Die Werkzeug-Zeile (`panelName.*`) entsteht aus einem dynamisch gebauten Key.
test('Werkzeuge am Abschnitt: jedes Werkzeug ist in de und en beschriftet', () => {
  for (const lang of ['de', 'en']) {
    const dict = JSON.parse(readFileSync(join(ROOT, 'public/js/i18n', `${lang}.json`), 'utf8'));
    const missing = USAGE_EVENTS['panel.open'].meta.panel.values.filter(p => typeof dict[`admin.usage.behavior.panelName.${p}`] !== 'string');
    assert.deepEqual(missing, [], `${lang}.json: fehlende admin.usage.behavior.panelName.*-Keys`);
  }
});

// Fensteraufteilung: das Paar Chat + Ideen zählt als eigenes Werkzeug mit Dauer,
// die übrigen Griffe als Zeilen der Werkzeug-Tabelle.
test('Fensteraufteilung: Paar als Werkzeug, Aktionen als Zeilen', async () => {
  const { featuresUsageMethods } = await import('../../public/js/features-usage.js');
  const panelsOf = (root) => featuresUsageMethods._rootPanels.call({ showEditorCard: true, editorAsideOpen: true, asideSlot: 'chat', asideSecond: null, ablageDock: () => null, asideShown(s) { return !!s && s !== this.asideBehindAblage; }, ...root });
  assert.deepEqual(panelsOf({}), ['chat']);
  assert.deepEqual(panelsOf({ asideSecond: 'ideen' }), ['chat', 'ideen', 'pair:chat.ideen']);
  assert.deepEqual(panelsOf({ asideSlot: 'ideen', asideSecond: 'chat' }).at(-1), 'pair:chat.ideen', 'oben/unten zählt nicht');
  assert.deepEqual(panelsOf({ ablageDock: () => 'notebook' }), ['chat', 'pair-ablage:ablage.chat', 'ablage']);
  assert.deepEqual(panelsOf({ asideSecond: 'ideen', asideBehindAblage: 'ideen', ablageDock: () => 'notebook' }), ['chat', 'pair-ablage:ablage.chat', 'ablage'], 'verdeckte Ideen zählen nicht');
  assert.deepEqual(panelsOf({ editorAsideOpen: false, ablageDock: () => 'top' }), ['ablage']);
  assert.deepEqual(panelsOf({ editorAsideOpen: false, ablageDock: () => 'notebook' }), ['ablage'], 'allein in der Spalte ist kein Paar');
  assert.deepEqual(panelsOf({ asideSecond: 'ideen', editorAsideOpen: false }), []);
  // Chat neben einer Werkstatt: nur solange sie zu sehen ist.
  const hadWindow = globalThis.window;
  globalThis.window = { Alpine: { store: () => ({ boardChats: { plot: { open: true } } }) } };
  const board = { showEditorCard: false, editorAsideOpen: false };
  assert.deepEqual(panelsOf({ ...board, showPlotCard: true }), ['plot-chat']);
  assert.deepEqual(panelsOf({ ...board, showPlotCard: true, ablageDock: () => 'plot' }), ['plot-chat', 'pair-ablage:ablage.plot-chat', 'ablage']);
  assert.deepEqual(panelsOf(board), []);
  globalThis.window = hadWindow;

  appUsers.createUser({ email: 'lay@ex.com' });
  const rec = (event, meta) => recordUsageEvent({ userEmail: 'lay@ex.com', event, meta });
  rec('panel.open', { panel: 'pair', editor: 'notebook' });
  rec('panel.close', { panel: 'pair', editor: 'notebook', durationSec: 90 });
  rec('layout.action', { action: 'tree-hide' });
  rec('layout.action', { action: 'zoom', where: 'plot' });
  const r = behaviorReport(RANGE);
  const pair = r.panels.find(p => p.panel === 'pair');
  assert.deepEqual([pair.opens, pair.medianSec], [1, 90]);
  const tools = Object.fromEntries(r.tools.map(t => [t.event, t.count]));
  assert.equal(tools['layout.action.tree-hide'], 1);
  assert.equal(tools['layout.action.zoom'], 1);
});

test('Leisten: selbst geöffnet, per Kürzel, von allein; Paar mit Namen; Nullzeilen', async () => {
  const { setPanelOpen, notePanelChoice, closeAllPanels } = await import('../../public/js/usage-sessions.js');
  const { noteGesture } = await import('../../public/js/usage-source.js');
  const sent = [];
  const hadFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true }; };
  closeAllPanels();
  sent.length = 0;
  const open = (panel, gesture) => {
    if (gesture) { noteGesture(gesture); notePanelChoice(panel); }
    setPanelOpen(panel, true);
    setPanelOpen(panel, false);
  };
  open('reference', 'shortcut');
  open('reference', 'header');
  open('reference', 'palette');
  open('reference');
  noteGesture('sidebar'); // Abschnitt im Baum gewählt: die Leiste ging von allein mit auf
  open('reference');
  open('pair:peek.reference');
  open('ideen-chapter', 'shortcut');
  globalThis.fetch = hadFetch;
  const opened = sent.filter(e => e.event === 'panel.open');
  assert.deepEqual(opened.map(e => e.meta.via), ['shortcut', 'click', 'palette', 'auto', 'auto', undefined, 'shortcut']);

  appUsers.createUser({ email: 'via@ex.com' });
  for (const e of sent) recordUsageEvent({ userEmail: 'via@ex.com', event: e.event, meta: e.meta });
  const rows = behaviorReport(RANGE).panels;
  const ref = rows.find(p => p.panel === 'reference' && p.editor === 'notebook');
  assert.deepEqual([ref.opens, ref.chosen, ref.shortcut], [5, 3, 1]);
  const pair = rows.find(p => p.combo === 'peek.reference');
  assert.deepEqual([pair.panel, pair.opens, pair.chosen], ['pair', 1, null]);
  const never = rows.find(p => p.panel === 'research-chat');
  assert.deepEqual([never.opens, never.users, never.medianSec], [0, 0, null]);
});

test('trackLayout: eine F6-Folge zählt einmal, jeder andere Griff einzeln', async () => {
  const { trackLayout } = await import('../../public/js/usage-layout.js');
  const sent = [];
  const orig = globalThis.fetch;
  const win = globalThis.window;
  globalThis.window = {}; // der Sender liest window.Alpine
  globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body).meta); return { ok: true }; };
  try {
    trackLayout('pane-cycle', null, 1000);
    trackLayout('pane-cycle', null, 3000);
    trackLayout('pane-cycle', null, 7000); // Pause seit dem letzten Druck unter 5 s
    trackLayout('pane-cycle', null, 13000);
    trackLayout('tree-hide', null, 13001);
    trackLayout('tree-hide', null, 13002);
    trackLayout('zoom', 'plot', 13003);
  } finally { globalThis.fetch = orig; globalThis.window = win; }
  assert.deepEqual(sent.map(m => m.action), ['pane-cycle', 'pane-cycle', 'tree-hide', 'tree-hide', 'zoom']);
  assert.equal(sent.at(-1).where, 'plot');
});
