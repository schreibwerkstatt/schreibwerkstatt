'use strict';
// LanguageTool-Proxy (self-hosted).
// Frontend ruft POST /languagetool/check; Server holt URL aus app_settings,
// forwarded an `${url}/v2/check`. Credentials/URL verlassen den Server nicht.
//
// Disabled / no-URL -> 404 { error: 'languagetool_disabled' } (Frontend
// behandelt als "Feature aus", kein Retry).
//
// Absatz-Cache: der Text wird in Absatz-Segmente zerlegt
// (lib/languagetool-chunk.js); nur Segmente ohne Cache-Eintrag gehen an LT,
// auf bis zu PARALLEL Anfragen verteilt (packTarget, <= CHUNK_MAX), parallel
// mit Pool 4 — LT rechnet eine Anfrage auf einem Thread. Der Cache haelt
// UNGEFILTERTE Treffer — Woerterbuch, Buchnamen, abgeschaltete Regeln und
// einzeln ausgeschaltete Stilmarkierungen des Users filtert lib/languagetool-filter.js beim Ausliefern.
//
// Body-Cap 600 KB (text bis TEXT_MAX 500 KB, JSON-Overhead). Timeout
// UPSTREAM_TIMEOUT_MS pro Upstream-Anfrage; laeuft eine ab, faellt ein Fehler
// oder trennt der Client die Verbindung, bricht der ganze Request ab — keine
// Worker rufen danach noch LT auf.
//
// Jeder beantwortete Check schreibt eine INFO-Zeile `check …ms` mit Zeichen,
// Segmenten, Cache-Treffern, Upstream-Anfragen und der laengsten LT-Antwort —
// so ist die Latenz auch unter der Langsam-Schwelle des Request-Logs messbar.
// Die Teile-Pruefung (unten) schreibt davor eine eigene INFO-Zeile `teile …ms`.
//
// Bindestrich-Zusammensetzungen mit Woerterbuch-Teil («Chilbi-Zelt»): die
// uebrigen Teile prueft _verifyParts in EINER kleinen LT-Anfrage nach (Urteil je
// Teil im Speicher, PART_CACHE_MAX), lib/languagetool-filter.js#compoundRests.
//
// Daneben: GET/POST/DELETE /languagetool/rules — abgeschaltete Regeln des Users.

const express = require('express');
const logger = require('../logger');
const appSettings = require('../lib/app-settings');
const { toIntId } = require('../lib/validate');
const { getBookLocale } = require('../db/schema');
const { splitSegments, packSegments, packTarget, assignMatches, CHUNK_MAX } = require('../lib/languagetool-chunk');
const { filterMatches, mutedStyleKinds, buildNameSet, compoundRests, isSpellingMatch } = require('../lib/languagetool-filter');
const { isSwissRegion } = require('../lib/swiss-spelling');
const ltCache = require('../db/languagetool-cache');
const dict = require('../db/user-dictionary');
const ltRules = require('../db/languagetool-rules');
const ltNames = require('../db/languagetool-names');
const { getUser, styleMarksOf } = require('../db/app-users');
const { effectiveStyleMarks } = require('../db/book-shelf');
const { hiddenForPage } = require('../db/page-style-hidden');
const { guardBook, sessionEmail } = require('../lib/acl');
const { setContext } = require('../lib/log-context');
const { recordUsageEvent } = require('../lib/usage-events');

const router = express.Router();
const TEXT_MAX = 500_000;
const PARALLEL = 4;
const UPSTREAM_TIMEOUT_MS = 15_000;
// Bevorzugte Varianten fuer `language=auto`: ohne sie erkennt LT nur „Deutsch"
// bzw. „Englisch" und prueft nach de-DE/en-US — „Strasse" waere ein Fehler.
// Gleiche Defaults wie db/book-settings.js#getBookSettings.
const DEFAULT_VARIANTS = { de: 'de-CH', en: 'en-US' };
// LT-Locale-Tag (`de`, `de-CH`, `de-DE-x-simple-language`) — alles andere vom
// Client faellt auf den Server-Default zurueck, statt als Parameter an LT und
// als Cache-Key in languagetool_para_cache zu gehen.
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;
const RULE_ID_MAX = 120;
// Urteile «LT akzeptiert diesen Zusammensetzungs-Teil» (Key Sprache|picky|Teil).
// Teile sind normale Woerter («Zelt», «Anbietern») und wiederholen sich ueber
// Checks und User hinweg; das Urteil haengt nicht am User.
const PART_CACHE_MAX = 5000;
const _partVerdicts = new Map();
const RULE_LABEL_MAX = 200;

function _userLocale(userEmail) {
  if (!userEmail) return null;
  try {
    const u = getUser(userEmail);
    const l = u?.default_language;
    if (!l) return null;
    const r = u.default_region || (l === 'en' ? 'US' : 'CH');
    return `${l}-${r}`;
  } catch { return null; }
}

// `auto` prueft Deutsch nach DEFAULT_VARIANTS.de, also nach de-CH.
function _isSwissGerman(language) {
  const [lang, region] = (language === 'auto' ? DEFAULT_VARIANTS.de : language).split('-');
  return lang === 'de' && isSwissRegion(region);
}

router.post('/check', express.json({ limit: '600kb' }), async (req, res) => {
  const enabled = appSettings.get('languagetool.enabled') === true;
  const url = String(appSettings.get('languagetool.url') || '').replace(/\/$/, '').replace(/\/v2$/i, '');
  if (!enabled || !url) {
    return res.status(404).json({ error_code: 'LANGUAGETOOL_DISABLED', error: 'languagetool_disabled' });
  }

  const body = req.body || {};
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text) return res.json({ matches: [] });
  if (text.length > TEXT_MAX) {
    return res.status(413).json({ error_code: 'TEXT_TOO_LARGE', error: 'text_too_large', max: TEXT_MAX });
  }

  // bookId steuert Sprache, Buch-Woerterbuch und Buchnamen — darum Buch-ACL.
  const bookId = toIntId(body.bookId);
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  const userEmail = sessionEmail(req);

  // Sprache: Buch > explizite Client-Sprache > Profil-Default > auto.
  const userLocale = _userLocale(userEmail);
  let language = null;
  if (bookId) {
    try { language = getBookLocale(bookId, userEmail); } catch { /* noop */ }
  }
  if (!language) {
    const raw = typeof body.language === 'string' ? body.language.trim() : '';
    language = raw && raw !== 'auto' && LANG_RE.test(raw) ? raw : (userLocale || 'auto');
  }
  // 'auto' bleibt nur ohne Buch und ohne Profil-Sprache uebrig — darum die
  // festen Buch-Defaults als bevorzugte Varianten.
  const preferredVariants = language === 'auto' ? Object.values(DEFAULT_VARIANTS).join(',') : null;

  // Per-Request-Override: Client kann picky:true/false schicken und damit den
  // serverseitigen Default fuer genau diesen Request uebersteuern.
  const bodyPicky = typeof body.picky === 'boolean' ? body.picky : null;
  const picky = bodyPicky !== null ? bodyPicky : (appSettings.get('languagetool.picky') === true);
  const log = logger.child({ job: 'lt', user: userEmail || '-', book: bookId || '-' });

  const segments = splitSegments(text, CHUNK_MAX);
  const hashes = segments.map(s => ltCache.hashText(s.text));
  let cached;
  try { cached = ltCache.getMany({ hashes, lang: language, picky }); }
  catch (e) { log.warn(`cache get failed: ${e.message}`); cached = new Map(); }

  const missing = [];
  segments.forEach((s, i) => { if (!cached.has(hashes[i])) missing.push(i); });
  const perSegment = new Map(); // segIndex -> Treffer relativ zum Segment
  segments.forEach((s, i) => { if (cached.has(hashes[i])) perSegment.set(i, cached.get(hashes[i])); });

  const ctrl = new AbortController();
  // Client weg (neuer Check nach Weitertippen, Seitenwechsel) -> LT-Anfragen
  // abbrechen, statt Antworten zu berechnen, die niemand mehr liest.
  let clientGone = false;
  const t0 = Date.now();
  res.on('close', () => {
    if (res.writableEnded) return;
    clientGone = true;
    ctrl.abort();
    // Verbindung ohne Antwort zu: normal beim Weitertippen (Client bricht ab),
    // auffällig, wenn der Proxy gleichzeitig 502 meldet — dann sagen
    // socketError/readableAborted, welche Seite geschlossen hat.
    const sock = req.socket;
    log.info(`Verbindung ohne Antwort geschlossen nach ${Date.now() - t0}ms `
      + `(Segmente=${segments.length} offen=${missing.length} `
      + `readableAborted=${req.readableAborted} socketDestroyed=${!!sock?.destroyed} `
      + `socketError=${sock?.errored?.code || sock?.errored?.message || '-'})`);
  });
  let languageMeta = null;
  let chunkCount = 0;
  let missChars = 0;
  let upstreamMaxMs = 0;

  try {
    if (missing.length) {
      const missSegs = missing.map(i => segments[i]);
      missChars = missSegs.reduce((n, sg) => n + sg.text.length, 0);
      const batches = packSegments(missSegs, packTarget(missChars, PARALLEL));
      chunkCount = batches.length;
      const fresh = [];
      let cursor = 0;
      async function worker() {
        while (cursor < batches.length && !ctrl.signal.aborted) {
          const b = batches[cursor++];
          const tCall = Date.now();
          const r = await _callLT(url, b.text, language, picky, preferredVariants, ctrl.signal);
          upstreamMaxMs = Math.max(upstreamMaxMs, Date.now() - tCall);
          if (!languageMeta && r.language) languageMeta = r.language;
          for (const [localIdx, ms] of assignMatches(b, r.matches)) {
            const segIdx = missing[localIdx];
            perSegment.set(segIdx, ms);
            fresh.push({ hash: hashes[segIdx], matches: ms });
          }
        }
      }
      // Auch nach einem Fehler: was LT schon beantwortet hat, ist gueltig — der
      // naechste Check (Retry des Clients) schickt nur noch den Rest.
      const store = () => {
        if (!fresh.length) return;
        try { ltCache.setMany({ entries: fresh, lang: language, picky }); }
        catch (e) { log.warn(`cache set failed: ${e.message}`); }
      };
      const workers = Array.from({ length: Math.min(PARALLEL, batches.length) }, () => worker());
      try {
        await Promise.all(workers);
      } catch (err) {
        ctrl.abort(); // die uebrigen Worker stoppen
        store();
        throw err;
      }
      store();
    }

    const all = [];
    segments.forEach((s, i) => {
      for (const m of perSegment.get(i) || []) all.push({ ...m, offset: m.offset + s.offset });
    });
    all.sort((a, b) => a.offset - b.offset);

    let filtered = all;
    try {
      const userDict = userEmail ? dict.getCheckDict(userEmail, bookId, language) : null;
      const names = bookId ? buildNameSet(ltNames.listBookNames(bookId)) : null;
      // Ein einzelnes Wort erkennt LT nicht verlaesslich: bei `auto` die fuer
      // den Text erkannte Sprache, sonst die Profil-Sprache.
      const partLang = language !== 'auto' ? language
        : (languageMeta?.detectedLanguage?.code || userLocale || DEFAULT_VARIANTS.de);
      const okParts = await _verifyParts(compoundRests(all, { dict: userDict, names }),
        { url, language: partLang, picky, signal: ctrl.signal, log });
      filtered = filterMatches(all, {
        dict: userDict,
        names,
        rules: userEmail ? ltRules.getCheckSet(userEmail, bookId) : null,
        mutedKinds: userEmail
          ? mutedStyleKinds(
            effectiveStyleMarks(bookId, userEmail, styleMarksOf(getUser(userEmail))),
            hiddenForPage(toIntId(body.pageId), userEmail),
          )
          : null,
        okParts,
        swiss: _isSwissGerman(language),
      });
    } catch (e) { log.warn(`filter failed: ${e.message}`); }

    if (clientGone) return;
    log.info(`check ${Date.now() - t0}ms chars=${text.length} segmente=${segments.length} `
      + `cached=${segments.length - missing.length} offen=${missing.length} offenChars=${missChars} `
      + `anfragen=${chunkCount} ltMax=${upstreamMaxMs}ms treffer=${filtered.length}/${all.length} `
      + `lang=${language}${picky ? ' picky' : ''}`);
    res.json({
      matches: filtered,
      language: languageMeta,
      chunks: chunkCount,
      cached: segments.length - missing.length,
      segments: segments.length,
    });
  } catch (err) {
    if (clientGone || res.headersSent) return;
    if (err && err.upstreamStatus) {
      log.warn(`upstream ${err.upstreamStatus} latency=${Date.now() - t0}ms`);
      return res.status(502).json({ error_code: 'LANGUAGETOOL_UPSTREAM', error: 'languagetool_upstream', upstream_status: err.upstreamStatus });
    }
    const isTimeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError' || err.code === 'ABORT_ERR');
    log.warn(`fetch ${isTimeout ? 'TIMEOUT' : err.message} latency=${Date.now() - t0}ms`);
    return res.status(isTimeout ? 408 : 502).json(isTimeout
      ? { error_code: 'LANGUAGETOOL_TIMEOUT', error: 'languagetool_timeout' }
      : { error_code: 'LANGUAGETOOL_FETCH_FAILED', error: 'languagetool_fetch_failed' });
  }
});

// Rest-Teile von Zusammensetzungen einzeln pruefen: ein Teil gilt, wenn LT ihn
// allein ohne Rechtschreib-Treffer laesst. Fehler oder Abbruch → die bis dahin
// bekannten Urteile; die Zusammensetzung bleibt dann markiert (wie bisher).
// Die Prüfung läuft synchron vor der Antwort: eine info-Zeile mit Dauer und
// Teilzahl (anzahl, davon aus dem Speicher) macht ihren Anteil an der
// Check-Latenz sichtbar.
async function _verifyParts(parts, { url, language, picky, signal, log }) {
  const ok = new Set();
  if (!parts.size) return ok;
  const t0 = Date.now();
  const keyOf = (p) => `${language}|${picky ? 1 : 0}|${p}`;
  const open = [];
  for (const p of parts) {
    const v = _partVerdicts.get(keyOf(p));
    if (v === undefined) open.push(p);
    else if (v) ok.add(p);
  }
  if (!open.length) {
    log.info(`teile ${Date.now() - t0}ms anzahl=${parts.size} cache=${parts.size} geprueft=0`);
    return ok;
  }
  const starts = [];
  let text = '';
  for (const p of open) {
    if (text) text += '\n\n';
    starts.push(text.length);
    text += p;
  }
  try {
    const r = await _callLT(url, text, language, picky, null, signal);
    const flagged = new Set();
    for (const m of r.matches) {
      if (!isSpellingMatch(m)) continue;
      open.forEach((p, i) => {
        if (m.offset < starts[i] + p.length && m.offset + (m.length || 0) > starts[i]) flagged.add(p);
      });
    }
    for (const p of open) {
      const good = !flagged.has(p);
      if (good) ok.add(p);
      _partVerdicts.set(keyOf(p), good);
      if (_partVerdicts.size > PART_CACHE_MAX) _partVerdicts.delete(_partVerdicts.keys().next().value);
    }
    log.info(`teile ${Date.now() - t0}ms anzahl=${parts.size} cache=${parts.size - open.length} `
      + `geprueft=${open.length} ok=${open.length - flagged.size}`);
  } catch (e) {
    if (!signal.aborted) log.warn(`teile-pruefung fehlgeschlagen nach ${Date.now() - t0}ms anzahl=${open.length}: ${e.message}`);
  }
  return ok;
}

async function _callLT(url, text, language, picky, preferredVariants, signal) {
  const params = new URLSearchParams();
  params.set('text', text);
  params.set('language', language);
  if (preferredVariants) params.set('preferredVariants', preferredVariants);
  if (picky) params.set('level', 'picky');
  const upstream = await fetch(`${url}/v2/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    body: params.toString(),
    // Timeout gilt pro Anfrage; der Request-Signal bricht alle gemeinsam ab.
    signal: AbortSignal.any([signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
  });
  if (!upstream.ok) {
    const err = new Error('upstream_error');
    err.upstreamStatus = upstream.status;
    throw err;
  }
  const json = await upstream.json();
  return {
    matches: Array.isArray(json?.matches) ? json.matches : [],
    language: json?.language || null,
  };
}

// ─── Abgeschaltete Regeln ──────────────────────────────────────────────────

function _ruleBody(req) {
  const body = req.body || {};
  return {
    ruleId: typeof body.ruleId === 'string' ? body.ruleId.trim() : '',
    label: typeof body.label === 'string' ? body.label.trim().slice(0, RULE_LABEL_MAX) : null,
    bookId: toIntId(body.bookId) || 0,
  };
}

router.get('/rules', (req, res) => {
  const userEmail = sessionEmail(req);
  res.json({ entries: ltRules.listForUser(userEmail) });
});

router.post('/rules', express.json({ limit: '4kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const { ruleId, label, bookId } = _ruleBody(req);
  if (!ruleId || ruleId.length > RULE_ID_MAX) {
    return res.status(400).json({ error_code: 'INVALID_RULE', params: { max: RULE_ID_MAX } });
  }
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  ltRules.add(userEmail, { ruleId, bookId, label });
  logger.child({ job: 'lt-rules', user: userEmail, book: bookId || '-' }).info(`disable rule ${ruleId}`);
  recordUsageEvent({ userEmail, event: 'spellcheck.rule', bookId: bookId || null, meta: { action: 'off', scope: bookId ? 'book' : 'all' } });
  res.json({ ok: true });
});

router.delete('/rules', express.json({ limit: '4kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const { ruleId, bookId } = _ruleBody(req);
  if (!ruleId) return res.status(400).json({ error_code: 'INVALID_RULE', params: { max: RULE_ID_MAX } });
  // Kein Buch-Guard: gelöscht wird nur eine EIGENE Zeile (user_email im WHERE).
  // Ein Guard sperrte die Regeln eines Buchs, aus dem der User entfernt wurde,
  // für immer.
  if (bookId) setContext({ book: bookId });
  const removed = ltRules.remove(userEmail, { ruleId, bookId });
  logger.child({ job: 'lt-rules', user: userEmail, book: bookId || '-' }).info(`enable rule ${ruleId} removed=${removed}`);
  if (removed) recordUsageEvent({ userEmail, event: 'spellcheck.rule', bookId: bookId || null, meta: { action: 'on', scope: bookId ? 'book' : 'all' } });
  res.json({ ok: true, removed });
});

module.exports = router;
