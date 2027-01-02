// Unit-Tests für das Fehler-Tracking (lib/sentry.js, public/js/error-tracking.js).
//
// Getestet wird, was ohne Netz prüfbar ist und was schiefgehen darf, ohne dass
// es jemand merkt: (1) ohne SENTRY_DSN ist alles aus — kein /config-Feld, kein
// CSP-Eintrag; (2) mit DSN steht seine Origin in connect-src; (3) der Scrubber
// lässt keinen Body, keine Cookies, keinen Share-Token und keine E-Mail durch;
// (4) der Browser-Filter wirft Netz-Aussetzer und 4xx weg, 5xx nicht.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { initErrorTracking, isNoise, DATA_COLLECTION as BROWSER_DATA_COLLECTION } from '../../public/js/error-tracking.js';

const require = createRequire(import.meta.url);
const SENTRY_PATH = require.resolve('../../lib/sentry.js');
const CSP_PATH = require.resolve('../../lib/csp.js');

// lib/sentry.js liest die ENV beim Modul-Load — darum je Fall frisch laden.
function loadWithEnv(env) {
  const saved = { SENTRY_DSN: process.env.SENTRY_DSN, SENTRY_ENVIRONMENT: process.env.SENTRY_ENVIRONMENT };
  for (const k of Object.keys(saved)) {
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
  delete require.cache[SENTRY_PATH];
  delete require.cache[CSP_PATH];
  try {
    return { sentry: require(SENTRY_PATH), csp: require(CSP_PATH) };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    delete require.cache[SENTRY_PATH];
    delete require.cache[CSP_PATH];
  }
}

test('ohne SENTRY_DSN: kein Browser-Config, keine CSP-Origin, nicht aktiv', () => {
  const { sentry, csp } = loadWithEnv({ SENTRY_DSN: '' });
  assert.equal(sentry.browserConfig(), null);
  assert.equal(sentry.dsnOrigin(), '');
  sentry.initSentry(); // no-op
  assert.equal(sentry.isEnabled(), false);
  const connect = csp.buildCspHeader().split('; ').find(d => d.startsWith('connect-src'));
  assert.equal(connect, "connect-src 'self'");
});

test('mit SENTRY_DSN: Browser-Config mit Default-Umgebung, DSN-Origin in connect-src', () => {
  const { sentry, csp } = loadWithEnv({ SENTRY_DSN: 'https://abc@errors.example.org/7' });
  const cfg = sentry.browserConfig();
  assert.equal(cfg.dsn, 'https://abc@errors.example.org/7');
  assert.equal(cfg.environment, 'production');
  assert.match(cfg.release, /^\d+\.\d+\.\d+/);
  const connect = csp.buildCspHeader().split('; ').find(d => d.startsWith('connect-src'));
  assert.equal(connect, "connect-src 'self' https://errors.example.org");
  const script = csp.buildCspHeader().split('; ').find(d => d.startsWith('script-src'));
  assert.ok(!script.includes('errors.example.org'), 'script-src bleibt unberührt (SDK liegt unter vendor/)');
});

test('SENTRY_ENVIRONMENT überschreibt die Umgebung', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: 'https://abc@errors.example.org/7', SENTRY_ENVIRONMENT: 'demo' });
  assert.equal(sentry.browserConfig().environment, 'demo');
});

test('scrubEvent: kein Body, keine Cookies/Query, nur User-Agent, Share-Token und E-Mails maskiert', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: '' });
  const ev = sentry.scrubEvent({
    message: 'Fehler für autorin@example.com',
    request: {
      url: 'https://app.example.org/share/abcDEF123/comment?x=1',
      data: '{"html":"Manuskript"}',
      cookies: { sid: 's' },
      query_string: 'token=geheim',
      headers: { 'user-agent': 'UA', authorization: 'Bearer swd_x', cookie: 'sid=s' },
    },
    user: { id: '7', email: 'autorin@example.com', ip_address: '1.2.3.4' },
    exception: { values: [{ value: 'kaputt bei autorin@example.com' }] },
    breadcrumbs: [{ message: 'x', data: { url: '/share/api/tok/x?y=1' } }],
  });
  assert.equal(ev.request.data, undefined);
  assert.equal(ev.request.cookies, undefined);
  assert.equal(ev.request.query_string, undefined);
  assert.deepEqual(ev.request.headers, { 'user-agent': 'UA' });
  assert.equal(ev.request.url, 'https://app.example.org/share/[token]/comment');
  assert.deepEqual(ev.user, { id: '7' });
  assert.equal(ev.message, 'Fehler für [email]');
  assert.equal(ev.exception.values[0].value, 'kaputt bei [email]');
  assert.equal(ev.breadcrumbs[0].data.url, '/share/api/[token]/x');
});

test('messageFingerprint: IDs und Zahlen variieren nicht die Gruppe', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: '' });
  assert.equal(
    sentry.messageFingerprint('pdf-export job 1a2b3c4d5e: Buch 42 kaputt'),
    sentry.messageFingerprint('pdf-export job 9f8e7d6c5b: Buch 7 kaputt'),
  );
});

test('isNoise (Browser): offline, Abbruch, Netzfehler und 4xx fallen weg, 5xx und echte Fehler nicht', () => {
  assert.equal(isNoise({}, {}, false), true);
  assert.equal(isNoise({}, { originalException: Object.assign(new Error('x'), { name: 'AbortError' }) }), true);
  assert.equal(isNoise({}, { originalException: Object.assign(new Error('HTTP 404'), { status: 404 }) }), true);
  assert.equal(isNoise({}, { originalException: Object.assign(new TypeError('Failed to fetch'), { status: 0 }) }), true);
  assert.equal(isNoise({}, { originalException: Object.assign(new Error('HTTP 502'), { status: 502 }) }), false);
  assert.equal(isNoise({}, { originalException: new TypeError('x is undefined') }), false);
});

// client-error.js ist ein klassisches Script: mit einem Fenster-Ersatz ausführen.
function loadClientError({ onLine = true } = {}) {
  const handlers = {};
  const window = { addEventListener: (type, fn) => { handlers[type] = fn; } };
  vm.runInNewContext(
    readFileSync(new URL('../../public/js/client-error.js', import.meta.url), 'utf8'),
    { window, navigator: { onLine }, location: { href: 'http://x/' }, fetch: () => Promise.resolve(), Error },
  );
  return {
    window,
    error: (error, message = error?.message) => handlers.error({ error, message }),
    reject: (reason) => handlers.unhandledrejection({ reason }),
  };
}

test('Fehler vor dem SDK-Start gehen nach init genau einmal raus, spätere nur über das SDK', async (t) => {
  const page = loadClientError();
  globalThis.window = page.window;
  t.after(() => { delete globalThis.window; });
  const early = new ReferenceError('listWindowed is not defined');
  const rejected = new Error('abgelehnt');
  page.error(early);
  page.error(null, 'ResizeObserver loop completed with undelivered notifications.');
  page.reject(rejected);

  const calls = [];
  const sdk = {
    init: () => calls.push('init'),
    breadcrumbsIntegration: () => ({}),
    captureException: (e, hint) => { calls.push(e); assert.equal(hint.mechanism.handled, false); },
  };
  const cfg = { dsn: 'https://k@errors.example.test/1' };
  // Scheitert das Laden (offline), bleiben die Fehler für den nächsten Versuch.
  await initErrorTracking(cfg, async () => { throw new Error('offline'); });
  await initErrorTracking(cfg, async () => sdk);
  assert.deepEqual(calls, ['init', early, rejected]);

  page.error(new Error('nach init'));
  assert.equal(page.window.__takeEarlyErrors().length, 0);
});

test('Puffer früher Fehler: begrenzt, offline leer, ohne DSN verworfen', async (t) => {
  const page = loadClientError();
  for (let i = 0; i < 40; i++) page.error(new Error('e' + i));
  assert.equal(page.window.__takeEarlyErrors().length, 25);

  const offline = loadClientError({ onLine: false });
  offline.error(new Error('x'));
  assert.equal(offline.window.__takeEarlyErrors().length, 0);

  const noDsn = loadClientError();
  globalThis.window = noDsn.window;
  t.after(() => { delete globalThis.window; });
  noDsn.error(new Error('x'));
  // Eigene Modul-Instanz: «gestartet» ist Modul-Zustand.
  const fresh = await import('../../public/js/error-tracking.js?ohne-dsn');
  await fresh.initErrorTracking(null);
  assert.equal(noDsn.window.__takeEarlyErrors().length, 0);
});

// SDK 11 sammelt ohne `dataCollection` ALLES (Bodies, Header, Cookies, Query,
// KI-Ein-/Ausgaben, lokale Variablen); `sendDefaultPii` ist dort wirkungslos.
const ALL_OFF = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};

test('dataCollection: Server und Browser schalten jede Sammlung ab', async () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: '' });
  assert.deepEqual({ ...sentry.DATA_COLLECTION }, ALL_OFF);
  assert.deepEqual({ ...BROWSER_DATA_COLLECTION }, ALL_OFF);
  const { readFile } = await import('node:fs/promises');
  for (const f of ['../../lib/sentry.js', '../../public/js/error-tracking.js']) {
    const src = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /dataCollection: DATA_COLLECTION,/, `${f}: init ohne dataCollection`);
    assert.doesNotMatch(src, /sendDefaultPii:/, `${f}: sendDefaultPii ist in SDK 11 wirkungslos`);
  }
});

test('Log-Meldung wird reine Message, ohne künstliche Exception (sonst Titel «?» in GlitchTip)', async () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: 'https://abc@errors.example.invalid/7' });
  sentry.initSentry();
  const Sentry = require('@sentry/node');
  const client = Sentry.getClient();
  const events = [];
  client.on('beforeSendEvent', (ev) => events.push(ev));
  try {
    const transport = sentry.makeWinstonTransport();
    await new Promise((r) => transport.log({ level: 'error', message: 'Fehler Auto-Check Seite 7: job.error.x', job: 'ideen-auto-check' }, r));
    await Sentry.flush(500);
    assert.equal(events.length, 1);
    assert.equal(events[0].message, 'Fehler Auto-Check Seite 7: job.error.x');
    assert.equal(events[0].exception, undefined, 'synthetische Exception ohne Typ → GlitchTip-Titel «?»');
  } finally {
    await Sentry.close(100);
  }
});

// ── Job-Fehlschläge, Client-Reports, User-Bezug ─────────────────────────────
// Echter Client mit unerreichbarem DSN: geprüft wird das Event vor dem Versand.
async function withClient(fn) {
  const { sentry } = loadWithEnv({ SENTRY_DSN: 'https://abc@errors.example.invalid/7' });
  sentry.initSentry();
  sentry._setUserIdLookup((email) => (email === 'autorin@example.org' ? 42 : null));
  const Sentry = require('@sentry/node');
  const events = [];
  Sentry.getClient().on('beforeSendEvent', (ev) => events.push(ev));
  try {
    await fn(sentry, events);
    await Sentry.flush(500);
  } finally {
    await Sentry.close(100);
  }
  return events;
}

test('numericParams: nur Zahlen/Booleans (Titel/Namen sind User-Inhalt)', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: '' });
  assert.deepEqual(sentry.numericParams({ max: 8000, title: 'Kapitel Drei', partial: true }), { max: 8000, partial: true });
  assert.equal(sentry.numericParams({ title: 'x' }), null);
  assert.equal(sentry.numericParams(null), null);
});

test('ohne DSN: Job-/Client-Capture und Request-User sind No-ops', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: '' });
  sentry.captureJobFailure({ type: 'lektorat', errorKey: 'job.error.x' });
  sentry.captureClientReport({ kind: 'boot', message: 'x' });
  sentry.setRequestUser('autorin@example.org');
  assert.equal(sentry.browserConfig('autorin@example.org'), null);
});

test('captureJobFailure: Warnung, gruppiert nach Typ + Key, Tags, nur numerische Params, User als ID', async () => {
  const events = await withClient(async (sentry) => {
    sentry.captureJobFailure({
      type: 'page-summaries', provider: 'claude', model: 'claude-opus-5-5', bookId: 12,
      userEmail: 'autorin@example.org', errorKey: 'job.error.aiTruncated',
      params: { max: 8000, chapter: 'Geheimer Titel' }, stack: 'Error: x\n    at y',
    });
  });
  assert.equal(events.length, 1);
  const ev = events[0];
  assert.equal(ev.level, 'warning');
  assert.equal(ev.message, 'Job page-summaries fehlgeschlagen: job.error.aiTruncated');
  assert.deepEqual(ev.fingerprint, ['job-failed', 'page-summaries', 'job.error.aiTruncated']);
  assert.equal(ev.tags.scope, 'page-summaries');
  assert.equal(ev.tags.provider, 'claude');
  assert.equal(ev.tags.model, 'claude-opus-5-5');
  assert.equal(ev.tags.book, '12');
  assert.deepEqual(ev.user, { id: '42' });
  assert.deepEqual(ev.extra.params, { max: 8000 });
  assert.ok(!JSON.stringify(ev).includes('Geheimer Titel'));
  assert.ok(!JSON.stringify(ev).includes('autorin@example.org'));
});

test('captureClientReport: Boot-/SW-Ausfall als Fehler, Build-Hash variiert die Gruppe nicht', async () => {
  const events = await withClient(async (sentry) => {
    sentry.captureClientReport({ kind: 'boot', level: 'error', message: 'SW-Install gescheitert: x [build=093fcb94f8156e1e]', source: '/share/abcdef/x', email: 'autorin@example.org' });
    sentry.captureClientReport({ kind: 'save', level: 'warning', message: 'Save-Ausfall', email: 'unbekannt@example.org' });
  });
  assert.equal(events.length, 2);
  assert.equal(events[0].level, 'error');
  assert.deepEqual(events[0].fingerprint, ['client', 'boot', 'SW-Install gescheitert: x [build=<hex>]']);
  assert.equal(events[0].tags.origin, 'client');
  assert.equal(events[0].extra.source, '/share/[token]/x');
  assert.deepEqual(events[0].user, { id: '42' });
  assert.equal(events[1].level, 'warning');
  assert.equal(events[1].user, undefined, 'unbekannter User: keine ID');
});

test('Log-Meldung trägt die User-ID aus dem Log-Kontext, nie die E-Mail', async () => {
  const events = await withClient(async (sentry) => {
    const transport = sentry.makeWinstonTransport();
    await new Promise((r) => transport.log({ level: 'error', message: 'kaputt', user: 'autorin@example.org' }, r));
    await new Promise((r) => transport.log({ level: 'error', message: 'cron kaputt', user: 'system' }, r));
  });
  assert.deepEqual(events[0].user, { id: '42' });
  assert.equal(events[1].user, undefined);
});

test('browserConfig: userId nur für bekannte User', () => {
  const { sentry } = loadWithEnv({ SENTRY_DSN: 'https://abc@errors.example.org/7' });
  sentry._setUserIdLookup((email) => (email === 'autorin@example.org' ? 42 : null));
  assert.equal(sentry.browserConfig('autorin@example.org').userId, '42');
  assert.equal('userId' in sentry.browserConfig('x@example.org'), false);
  assert.equal('userId' in sentry.browserConfig(), false);
});

test('setRequestUser: Events im selben Isolations-Scope (Request) tragen die ID, andere nicht', async () => {
  const Sentry = require('@sentry/node');
  const events = await withClient(async (sentry) => {
    Sentry.withIsolationScope(() => {
      sentry.setRequestUser('autorin@example.org');
      Sentry.captureMessage('im Request');
    });
    Sentry.withIsolationScope(() => Sentry.captureMessage('anderer Request'));
  });
  assert.deepEqual(events.find(e => e.message === 'im Request').user, { id: '42' });
  assert.equal(events.find(e => e.message === 'anderer Request').user, undefined);
});

// ── Log-Spur als Breadcrumbs ────────────────────────────────────────────────
test('Log-Meldung trägt die Log-Spur davor als Breadcrumbs (Level gemappt)', async () => {
  const events = await withClient(async (sentry) => {
    const transport = sentry.makeWinstonTransport();
    const info = { level: 'error', message: 'kaputt', job: 'lektorat' };
    info[sentry.LOG_TRAIL] = [
      { timestamp: 1, level: 'info', scope: 'lektorat', message: 'Start: «…»' },
      { timestamp: 2, level: 'warn', scope: 'lektorat', message: 'Retry 1' },
    ];
    await new Promise((r) => transport.log(info, r));
  });
  const crumbs = events[0].breadcrumbs.map(b => [b.category, b.level, b.message]);
  assert.deepEqual(crumbs, [['log.lektorat', 'info', 'Start: «…»'], ['log.lektorat', 'warning', 'Retry 1']]);
});

test('Job-Catch mit logger.error + failJob (captureJobFailure) meldet nur EIN Event in GlitchTip', async () => {
  const events = await withClient(async (sentry) => {
    const transport = sentry.makeWinstonTransport();
    // Exakt der Job-Catch aus page-summaries & Co.: logger.error(...) → failJob → captureJobFailure.
    transport.log({ level: 'error', message: 'Fehler: job.error.aiRequestFailed', job: 'page-summaries', jobId: 'job-aaa' }, () => {});
    sentry.captureJobFailure({ jobId: 'job-aaa', type: 'page-summaries', errorKey: 'job.error.aiRequestFailed', userEmail: 'autorin@example.org' });
  });
  assert.equal(events.length, 1, 'ein Job-Ausfall darf nicht zwei GlitchTip-Issues erzeugen');
  assert.equal(events[0].level, 'warning');
  assert.deepEqual(events[0].fingerprint, ['job-failed', 'page-summaries', 'job.error.aiRequestFailed']);
});

test('Job-Catch ohne jobId im Log-Eintrag: Zuordnung über Job-Typ + Fehler-Key, Zähler korrekt bei Parallel-Läufen', async () => {
  const events = await withClient(async (sentry) => {
    const transport = sentry.makeWinstonTransport();
    // Zwei Jobs desselben Typs scheitern am selben Fehler-Key. Dazwischen ein anderer
    // Fehler, weil die Sentry-SDK-Dedupe-Integration sonst zwei identische aufeinander-
    // folgende Meldungen selbst zusammenwirft (unabhängig vom Transport).
    transport.log({ level: 'error', message: 'Fehler: job.error.aiRequestFailed', job: 'beat-anchor' }, () => {});
    sentry.captureJobFailure({ type: 'beat-anchor', errorKey: 'job.error.aiRequestFailed' });
    sentry.captureJobFailure({ type: 'anderer-job', errorKey: 'job.error.anderer' });
    transport.log({ level: 'error', message: 'Fehler: job.error.aiRequestFailed', job: 'beat-anchor' }, () => {});
    sentry.captureJobFailure({ type: 'beat-anchor', errorKey: 'job.error.aiRequestFailed' });
  });
  const beatEvents = events.filter(e => e.tags?.scope === 'beat-anchor');
  assert.equal(beatEvents.length, 2, 'beide beat-anchor-Logzeilen unterdrückt, beide failJob-Warnungen gesendet');
  assert.ok(beatEvents.every(e => e.level === 'warning' && e.fingerprint?.[0] === 'job-failed'));
  assert.equal(events.filter(e => e.level === 'error').length, 0);
});

test('logger.error ohne zugehöriges failJob bleibt als Error-Event erhalten (auch im selben Job)', async () => {
  const events = await withClient(async (sentry) => {
    const transport = sentry.makeWinstonTransport();
    // Job scheitert mit Key A; eine zweite, unabhängige error-Zeile (anderer Key) darf nicht verschluckt werden.
    transport.log({ level: 'error', message: 'JSON-Parse-Fehler (Schema): Rohtext nach Datei geschrieben.', job: 'komplett-analyse', jobId: 'job-bbb' }, () => {});
    transport.log({ level: 'error', message: 'Fehler: job.error.phase1Incomplete', job: 'komplett-analyse', jobId: 'job-bbb' }, () => {});
    sentry.captureJobFailure({ jobId: 'job-bbb', type: 'komplett-analyse', errorKey: 'job.error.phase1Incomplete' });
    // Späterer Tick (z. B. Fehler im Nachlauf/Timer): gehört nicht mehr zum beendeten Job.
    await new Promise((r) => setTimeout(r, 20));
    transport.log({ level: 'error', message: 'Fehler: job.error.phase1Incomplete', job: 'komplett-analyse', jobId: 'job-bbb' }, () => {});
  });
  assert.equal(events.length, 3);
  const levels = events.map(e => `${e.level}:${e.message}`).sort();
  assert.deepEqual(levels, [
    'error:Fehler: job.error.phase1Incomplete',
    'error:JSON-Parse-Fehler (Schema): Rohtext nach Datei geschrieben.',
    'warning:Job komplett-analyse fehlgeschlagen: job.error.phase1Incomplete',
  ]);
});

test('captureJobFailure nimmt die Spur des laufenden Kontexts, andere Kontexte nicht', async () => {
  const { runWithContext, als } = require('../../lib/log-context.js');
  const logTrail = require('../../lib/log-trail.js');
  const events = await withClient(async (sentry) => {
    runWithContext({ job: 'anderer' }, () => logTrail.record(als.getStore(), { message: 'fremd' }));
    runWithContext({ job: 'lektorat', jobId: 'j1' }, () => {
      logTrail.record(als.getStore(), { level: 'info', scope: 'lektorat', message: 'Start: «Geheimer Titel» chap=3' });
      sentry.captureJobFailure({ type: 'lektorat', errorKey: 'job.error.x' });
    });
  });
  const msgs = events[0].breadcrumbs.map(b => b.message);
  assert.deepEqual(msgs, ['Start: «…» chap=3']);
  assert.ok(!JSON.stringify(events[0]).includes('Geheimer Titel'));
});
