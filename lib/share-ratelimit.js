'use strict';
// In-Memory-Rate-Limit der oeffentlichen Share-Routen, je (Token, IP-Hash):
//   checkComment → POST /share/:token/comment (je Leser + Deckel je IP)
//   check     → Fazit (eigener Schluessel), Kern von checkComment
//   checkTts  → POST /share/:token/tts
//   checkView → GET  /share/:token (Leseansicht)
//   checkAction → Leser-Self-Service (Namen, Bearbeiten, Loeschen, Erledigen,
//                 Reviewer-Name waehlen, Durchsicht abschliessen)
//   checkLight  → Threads-Poll, Beacons, Bilder (je Route eigener Praefix)
// Beta-Leser hinterlassen viele verankerte Inline-Anmerkungen pro Sitzung — der
// Spam-Schutz muss das zulassen, ohne ein Bot-Schleudertor zu sein. Process-
// Restart resettet (akzeptabel: Self-Hosted-Pattern, kein Cluster-Setup). Das
// Kommentar-Limit ist live aus app_settings konfigurierbar
// (share.comment.rate_limit_max / .rate_limit_window_min).
//
// Jeder Bucket-Satz raeumt sich selbst auf: abgelaufene Schluessel fallen bei
// einem periodischen Durchlauf weg. Ohne das hielte die Map jedes je gesehene
// (Token, IP)-Paar bis zum Neustart.

const crypto = require('crypto');
const appSettings = require('./app-settings');

const SWEEP_EVERY = 500; // Aufrufe zwischen zwei Aufraeum-Durchlaeufen

// Gleitendes Fenster ueber Zeitstempel je Schluessel. `windowMs`/`max` sind
// Funktionen, damit live geaenderte Settings ohne Neustart greifen.
function makeLimiter({ windowMs, max }) {
  const buckets = new Map(); // key → number[] timestamps (aufsteigend)
  let calls = 0;

  function sweep(now, win) {
    const cutoff = now - win;
    for (const [key, arr] of buckets) {
      if (!arr.length || arr[arr.length - 1] <= cutoff) buckets.delete(key);
    }
  }

  // `limit` uebersteuert das Maximum fuer diesen Schluessel.
  // `record: false` prueft nur, ohne zu zaehlen und ohne einen Schluessel anzulegen.
  function check(token, ipHash, limit = max(), { record = true } = {}) {
    const key = `${token}:${ipHash}`;
    const now = Date.now();
    const win = windowMs();
    if (++calls % SWEEP_EVERY === 0) sweep(now, win);
    const arr = (buckets.get(key) || []).filter(t => t > now - win);
    if (arr.length >= limit) {
      if (record) buckets.set(key, arr);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((arr[0] + win - now) / 1000)) };
    }
    if (record) { arr.push(now); buckets.set(key, arr); }
    return { allowed: true, remaining: limit - arr.length };
  }

  return { check, reset: () => { buckets.clear(); calls = 0; }, size: () => buckets.size, sweep: () => sweep(Date.now(), windowMs()) };
}

let _salt = null;
function _getSalt() {
  if (_salt) return _salt;
  _salt = process.env.SHARE_IP_SALT || crypto.randomBytes(16).toString('hex');
  return _salt;
}

function hashIp(ip) {
  return crypto.createHash('sha256').update((ip || '') + _getSalt()).digest('hex').slice(0, 16);
}

const _commentMax = () => appSettings.get('share.comment.rate_limit_max') || 30;
const _comments = makeLimiter({
  windowMs: () => (appSettings.get('share.comment.rate_limit_window_min') || 60) * 60 * 1000,
  max: _commentMax,
});

// Kommentare zaehlen je Leser (reader_token): ein Buero oder eine Familie teilt
// sich eine IP, dort sperrte sonst der eine den anderen aus. Weil der Client den
// Token selbst waehlt, deckelt zusaetzlich die IP. Auf einem Review-Link wird
// gegengelesen: dutzende Anmerkungen in einer Stunde sind dort der Normalfall.
const REVIEW_FACTOR = 5;
const IP_FACTOR = 4;
function checkComment(token, ipHash, { readerToken = null, review = false } = {}) {
  const limit = _commentMax() * (review ? REVIEW_FACTOR : 1);
  if (!readerToken) return _comments.check(token, ipHash, limit);
  // Erst die IP: das Leser-Token ist frei erfunden, und jedes neue belegte sonst
  // auch bei gesperrter IP einen Schluessel bis zum Ende des Fensters.
  const ip = _comments.check(`${token}:ip`, ipHash, limit * IP_FACTOR, { record: false });
  if (!ip.allowed) return ip;
  const mine = _comments.check(`${token}:${readerToken}`, ipHash, limit);
  return mine.allowed ? _comments.check(`${token}:ip`, ipHash, limit * IP_FACTOR) : mine;
}

// Vorlesen: ein Satz alle paar Sekunden plus Vorausladen und Wiederholungen
// bleibt weit darunter; ein Skript, das den Speech-Server als Dienst nutzt, nicht.
const TTS_WINDOW_MS = 10 * 60 * 1000;
const TTS_MAX_PER_WINDOW = 400;
const _tts = makeLimiter({ windowMs: () => TTS_WINDOW_MS, max: () => TTS_MAX_PER_WINDOW });

// Leseansicht: jeder Aufruf rendert den ganzen geteilten Inhalt neu (bei einem
// Buch-Share das ganze Buch). Ein Leser, der mehrfach neu laedt, bleibt weit
// unter dem Deckel; eine Schleife, die den Server beschaeftigt, nicht.
const VIEW_WINDOW_MS = 60 * 1000;
const VIEW_MAX_PER_WINDOW = 120;
const _views = makeLimiter({ windowMs: () => VIEW_WINDOW_MS, max: () => VIEW_MAX_PER_WINDOW });

// Leser-Self-Service: jede Aktion schreibt (und zieht bei /reader-name alle
// eigenen Kommentare nach). Ein Leser, der aufraeumt, bleibt weit darunter.
const ACTION_WINDOW_MS = 10 * 60 * 1000;
const ACTION_MAX_PER_WINDOW = 120;
const _actions = makeLimiter({ windowMs: () => ACTION_WINDOW_MS, max: () => ACTION_MAX_PER_WINDOW });

// Leichte Lese-Routen: Threads-Poll (alle 10 s), Beacons, Bilder eines
// bebilderten Buch-Shares beim Laden. Nur ein Deckel gegen Schleifen; die
// Routen-Praefixe trennen die Buckets, damit viele Bilder den Poll nicht sperren.
const LIGHT_WINDOW_MS = 10 * 60 * 1000;
const LIGHT_MAX_PER_WINDOW = 1500;
const _light = makeLimiter({ windowMs: () => LIGHT_WINDOW_MS, max: () => LIGHT_MAX_PER_WINDOW });

const _commentKeys = () => _comments.size();

function _resetAll() {
  _comments.reset();
  _tts.reset();
  _views.reset();
  _actions.reset();
  _light.reset();
}

module.exports = {
  hashIp,
  check: _comments.check,
  checkComment,
  _commentKeys,
  checkTts: _tts.check,
  checkView: _views.check,
  checkAction: _actions.check,
  checkLight: _light.check,
  TTS_MAX_PER_WINDOW, VIEW_MAX_PER_WINDOW, ACTION_MAX_PER_WINDOW, LIGHT_MAX_PER_WINDOW, SWEEP_EVERY,
  makeLimiter,
  _resetAll,
};
