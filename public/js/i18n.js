// Leichtgewichtiges i18n ohne Dependencies.
//
// Ablauf:
//   1. configureI18n(locale) lädt de.json als Fallback + die Ziel-Locale.
//   2. Alpine-Methoden (i18nMethods) liefern `t()` reaktiv über `this.$store.shell.uiLocale`.
//   3. changeLocale(loc) lädt neu + persistiert via PATCH /me/settings.
//
// Key-Konvention: 'bereich.feld' (z.B. 'header.logout', 'profile.title').
// Platzhalter: {name} → Parameter-Map: t('foo', { name: 'Anna' }).
// Tastenkürzel: {kbd:mod+shift+Z} → je Plattform «⇧⌘Z» bzw. «Strg+Shift+Z»
// (kbd-format.js). Nie «Cmd/Strg+Z» o. ä. von Hand in einen Text schreiben.

import { formatLastRun as _formatLastRunImpl, localeTag, numberFormat, effectiveRegion } from './utils.js';
import { persistPref } from './app/pending-prefs.js';
import { applyUnitTerm, UNIT_SECTION } from './i18n-unit-term.js';
import { isPageUnloading } from './page-unload.js';
import { applyKbd, detectMac } from './kbd-format.js';

const FALLBACK_LOCALE = 'de';
const SUPPORTED_LOCALES = ['de', 'en'];

let _messages = {};
let _fallback = null;
let _locale = FALLBACK_LOCALE;
// Gliederungseinheit des offenen Buchs (Abschnitt/Beitrag/Eintrag), gesetzt
// über setUnitTerm aus dem Root-Effekt (app-init.js). Siehe i18n-unit-term.js.
let _unit = UNIT_SECTION;

/** Gliederungseinheit für alle folgenden Übersetzungen setzen ('section'|'post'|'entry'). */
export function setUnitTerm(unit) { _unit = unit || UNIT_SECTION; }

// Plattform für `{kbd:…}` in tRaw (ausserhalb von Alpine). Die Alpine-Methode
// `t` reicht stattdessen `$store.shell.isMac` herein, damit sie reaktiv bleibt.
const _isMac = detectMac();

// Rohe Übersetzung für die Tastennamen in `{kbd:…}` — ohne erneute Platzhalter-Runde.
function _lookup(key) {
  return _messages[key] ?? _fallback?.[key] ?? key;
}

async function _load(locale) {
  const r = await fetch(`/js/i18n/${locale}.json`);
  if (!r.ok) throw new Error(`Locale ${locale} nicht verfügbar (${r.status}).`);
  return r.json();
}

/** Lädt Fallback (de) + Ziel-Locale. Idempotent – kann mehrfach aufgerufen werden. */
export async function configureI18n(locale) {
  if (!SUPPORTED_LOCALES.includes(locale)) locale = FALLBACK_LOCALE;
  if (!_fallback) _fallback = await _load(FALLBACK_LOCALE);
  if (locale === FALLBACK_LOCALE) {
    _messages = _fallback;
    _locale = FALLBACK_LOCALE;
  } else {
    try { _messages = await _load(locale); _locale = locale; }
    catch (e) {
      // Ein Reload bricht den Locale-Fetch der alten Seite ab — kein Fehler.
      if (!isPageUnloading()) console.error('[i18n]', e.message, '– Fallback auf de.');
      _messages = _fallback;
      _locale = FALLBACK_LOCALE;
    }
  }
}

/** Liste der unterstützten Locales. */
export function getSupportedLocales() { return SUPPORTED_LOCALES.slice(); }

/** Übersetzt einen Key. Fallback: de-Wert; letzter Fallback: der Key selbst (sichtbares Debug-Signal). */
export function tRaw(key, params) {
  return _translate(key, params, _isMac);
}

function _translate(key, params, isMac) {
  let msg = _messages[key];
  let locale = _locale;
  if (msg === undefined) { msg = _fallback?.[key]; locale = FALLBACK_LOCALE; }
  if (msg === undefined) msg = key;
  // Vor den Platzhaltern: ein Abschnittstitel im Parameter bleibt, wie er heisst.
  else msg = applyUnitTerm(msg, { key, locale, unit: _unit });
  // Vor den Parametern: ein Parameterwert mit «{kbd:» bleibt wörtlich.
  msg = applyKbd(msg, isMac, _lookup);
  if (params) {
    msg = msg.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? params[k] : `{${k}}`));
  }
  return msg;
}

// Zähl-Texte: Einzahl steht unter `<key>One`, alles andere unter `<key>`.
// Welche Zahl Einzahl ist, entscheidet Intl.PluralRules der UI-Sprache.
const _pluralRules = new Map();

/** Key-Variante für die Anzahl `n`: `<key>One` bei Einzahl, sonst `<key>`.
 *  Für Module, die `t` hineingereicht bekommen; sonst `tn()` nehmen. */
export function pluralKey(key, n) {
  let pr = _pluralRules.get(_locale);
  if (!pr) { pr = new Intl.PluralRules(_locale); _pluralRules.set(_locale, pr); }
  return pr.select(Number(n) || 0) === 'one' ? key + 'One' : key;
}

/** Zähl-Text: `<key>One` bzw. `<key>`, `{n}` locale-formatiert. Weitere Platzhalter über `params`. */
export function tnRaw(key, n, params) {
  const num = Number(n) || 0;
  return tRaw(pluralKey(key, num), { ...params, n: numberFormat(_locale).format(num) });
}

// Textsortierung in der Kollation der UI-Sprache: Umlaute beim Grundbuchstaben,
// Zahlen numerisch («Kapitel 2» vor «Kapitel 10»), Gross/Klein gleichrangig.
// Nicht für ISO-Daten oder IDs — die vergleicht man als rohe Strings.
const _collators = new Map();

/** Vergleich zweier Anzeige-Texte für `Array#sort`; `null`/`undefined` als ''. */
export function compareText(a, b) {
  let c = _collators.get(_locale);
  if (!c) {
    c = new Intl.Collator(localeTag(_locale), { numeric: true, sensitivity: 'base' });
    _collators.set(_locale, c);
  }
  return c.compare(String(a ?? ''), String(b ?? ''));
}

/** Key eines server-persistierten `__i18n:bereich.feld__`-Markers, sonst null.
 *  Aufrufer übersetzen den Key selbst (in Alpine via `t()`, damit ein
 *  Sprachwechsel re-evaluiert). */
const I18N_MARKER_RE = /^__i18n:([a-zA-Z0-9_.-]+)__$/;
export function i18nMarkerKey(text) {
  const m = I18N_MARKER_RE.exec(typeof text === 'string' ? text : '');
  return m ? m[1] : null;
}

/** Erklärung eines Lektorat-Befunds. Regelbefunde (lib/dialogformat-rules.js)
 *  tragen einen festen Satz als `erklaerung_key` und erscheinen in der UI-Sprache;
 *  KI-Befunde haben nur `erklaerung` (Buchsprache, vom Modell formuliert). */
export function findingErklaerungRaw(f) {
  return f?.erklaerung_key ? tRaw(f.erklaerung_key) : (f?.erklaerung || '');
}

// Fehlercodes, die Server-Stellen mal mit, mal ohne Parameter schicken: Text-
// Varianten (`error.<VARIANTE>`) in Vorrangreihenfolge. Gewählt wird die erste,
// deren Platzhalter die Parameter vollständig füllen — ein fehlender Parameter
// stünde sonst als `{field}` wörtlich im Satz. Die letzte Variante hat keinen
// Platzhalter. Gegated: tests/unit/i18n-error-variants.test.mjs.
const ERROR_VARIANTS = {
  INVALID_VALUE: ['INVALID_VALUE_ALLOWED', 'INVALID_VALUE', 'INVALID_VALUE_NOFIELD'],
  IMAGE_INVALID: ['IMAGE_INVALID', 'IMAGE_INVALID_NOREASON'],
  ACCOUNT_DELETE_FAILED: ['ACCOUNT_DELETE_FAILED', 'ACCOUNT_DELETE_FAILED_NODETAIL'],
  AI_PROVIDER_NOT_CONFIGURED: ['AI_PROVIDER_NOT_CONFIGURED', 'AI_PROVIDER_NOT_CONFIGURED_NODETAIL'],
};

function _errorVariantKey(code, params) {
  const variants = ERROR_VARIANTS[code];
  if (!variants) return 'error.' + code;
  for (const v of variants) {
    const msg = _lookup('error.' + v);
    const names = [...msg.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    if (names.every((n) => params[n] !== undefined && params[n] !== null && params[n] !== '')) return 'error.' + v;
  }
  return 'error.' + variants[variants.length - 1];
}

/** Übersetzung von `error.<code>`; ohne Key `null` (der Code geht nur in die
 *  Konsole — ein roher Code wie NAME_TAKEN oder der Key selbst ist kein Satz
 *  für den User). Jeder `error_code` aus routes/ und lib/ hat einen Key oder
 *  steht begründet auf der Allowlist: tests/unit/error-codes-translated.test.mjs. */
function _errorCodeText(code, params) {
  const key = _errorVariantKey(code, params || {});
  const msg = tRaw(key, params || {});
  if (msg !== key) return msg;
  try { console.warn('[i18n] unübersetzter error_code:', code); } catch { /* ignore */ }
  return null;
}

/** Übersetzt eine Backend-Fehlerantwort. Akzeptiert:
 *  - { error_code: 'CODE', params: {...} } → t('error.CODE', params);
 *                                            ohne Übersetzung common.unknownError
 *  - { error: 'freier Text' }              → Text direkt (Legacy-Fallback)
 *  - null / undefined / {}                  → common.unknownError
 */
export function tErrorRaw(response) {
  if (!response) return tRaw('common.unknownError');
  if (response.error_code) return _errorCodeText(response.error_code, response.params) ?? tRaw('common.unknownError');
  if (response.error)      return response.error;
  return tRaw('common.unknownError');
}

/** Fehlertext für jeden geworfenen Request-Fehler — `fetchJson`/`sendJson`
 *  (utils/net.js), roher `fetch` oder ein schon übersetzter `new Error(text)`:
 *  - Fehlerantwort des Servers (`body`)  → tErrorRaw: `error.CODE` samt params,
 *                                           Legacy-Freitext, sonst unknownError
 *  - nur `code` ohne body                → `error.CODE`, sonst unknownError
 *  - Netz weg (`status 0`, TypeError)    → common.networkError
 *  - HTTP-Status ohne Antwort-Body       → common.unknownError
 *  - sonst (eigener `new Error(text)`)   → dessen Message
 *  Nie die rohe `HTTP 502`- oder „Failed to fetch"-Message: kein Satz für den
 *  User und nicht übersetzt.
 *
 *  Optionen für den Fehlertext einer Aktion (Speichern, Laden, Anlegen …):
 *  - `namespaces`: Key-Präfixe der Karte, vor `error.*` geprüft
 *                  (z.B. `['pdfExport.error']` → `pdfExport.error.CODE`)
 *  - `fallback`:   Key des Aktions-Satzes. Gesetzt gilt: bekannter Code → sein
 *                  Text (mit params), alles andere — unbekannter Code, Netzfehler,
 *                  Antwort ohne Code — → der Aktions-Satz statt eines allgemeinen. */
export function tFetchError(err, { fallback = null, namespaces = [] } = {}) {
  if (fallback || namespaces.length) {
    const code = err?.body?.error_code || err?.code || null;
    const params = err?.body?.params || {};
    if (code) {
      for (const ns of namespaces) {
        const key = `${ns}.${code}`;
        const msg = tRaw(key, params);
        if (msg !== key) return msg;
      }
      const msg = _errorCodeText(code, params);
      if (msg != null) return msg;
    }
    if (fallback) return tRaw(fallback, params);
  }
  if (!err) return tRaw('common.unknownError');
  if (err.body) return tErrorRaw(err.body);
  if (err.code) return _errorCodeText(err.code, null) ?? tRaw('common.unknownError');
  if (err.status === 0 || err.name === 'TypeError') return tRaw('common.networkError');
  if (typeof err.status === 'number') return tRaw('common.unknownError');
  return err.message || tRaw('common.unknownError');
}

/** Fehlertext eines gescheiterten Jobs: `job.error` ist ein i18n-Key (failJob/
 *  i18nError, routes/jobs/shared/jobs.js) mit `job.errorParams`. Ohne Key (Job
 *  verschwunden, Fehler ohne Text) der Satz der Aktion (`fallbackKey`). */
export function jobErrorText(job, fallbackKey = 'common.unknownError') {
  return tRaw(job?.error || fallbackKey, job?.errorParams || {});
}

/** `t()` ausserhalb einer Alpine-Komponente (Modul-Helfer, gespreadete Methoden
 *  ohne eigenes `t`): dieselbe Übersetzung wie `$app.t` — reaktiv auf Sprach- und
 *  Begriffswechsel, weil sie `$store.shell` liest —, ohne den Root zu brauchen.
 *  Vor dem Alpine-Start übersetzt sie mit den geladenen Modul-Texten. */
export function tLive(key, params) {
  return i18nMethods.t.call({ $store: { shell: globalThis.Alpine?.store?.('shell') } }, key, params);
}

// Alpine-Methoden: `t` referenziert `this.$store.shell.uiLocale`, damit Alpine bei Sprachwechsel re-evaluiert.
// `this?.` ist Pflicht: Wird die Methode aus einem Scope aufgerufen, in dem Alpine
// den Receiver verliert (z. B. via `window.__app.t()` aus einer x-effect-Expression
// einer spät hydratisierten Combobox), wäre `this` undefined und der reine
// Reaktivitäts-Touch würde die ganze Alpine-Effect-Kette crashen. Übersetzung
// fällt dann auf die geladenen Modul-Messages zurück (tRaw), statt die Karte zu killen.
export const i18nMethods = {
  t(key, params) {
    void this?.$store?.shell?.uiLocale;
    void this?.$store?.shell?.unitTerm;
    const mac = this?.$store?.shell?.isMac;
    return _translate(key, params, mac === undefined ? _isMac : !!mac);
  },

  /** Zähl-Text mit Einzahl-Variante. Siehe tnRaw. */
  tn(key, n, params) {
    void this?.$store?.shell?.uiLocale;
    void this?.$store?.shell?.unitTerm;
    return tnRaw(key, n, params);
  },

  /** Erklärung eines Lektorat-Befunds. Siehe findingErklaerungRaw. */
  findingErklaerung(f) {
    void this?.$store?.shell?.uiLocale;
    return findingErklaerungRaw(f);
  },

  /** Backend-Fehler übersetzen. Siehe tErrorRaw für Schema. */
  tError(response) {
    void this?.$store?.shell?.uiLocale;
    void this?.$store?.shell?.unitTerm;
    return tErrorRaw(response);
  },

  /** ISO-Timestamp → relativer Lokalisiertext. Lazy-Import um Zykel zu vermeiden. */
  formatLastRun(isoStr) {
    if (!isoStr) return '';
    return _formatLastRunImpl(isoStr, (k, p) => tRaw(k, p), this?.$store?.shell?.uiLocale);
  },

  /** Sprache wechseln, neue Messages laden und auf Server persistieren. */
  async changeLocale(locale) {
    if (!SUPPORTED_LOCALES.includes(locale)) return;
    if (locale === this.$store.shell.uiLocale) return;
    await configureI18n(locale);
    this.$store.shell.uiLocale = locale;
    this.contentLocale = locale; // Satzgrenzen im Fokusmodus
    // Ohne explizite Default-Region folgt die Region der Sprache (en → US,
    // de → CH); eine gesetzte bleibt.
    this.$store.shell.defaultRegion = effectiveRegion(locale);
    document.documentElement.setAttribute('lang', localeTag(locale));
    // Scheitert der PATCH, bleibt der Wert ausstehend und gewinnt beim nächsten
    // Boot gegen den Serverwert (app/pending-prefs.js).
    persistPref(this.$store.session.currentUser?.email, 'locale', locale)
      .then(ok => { if (!ok) console.warn('[i18n] Persist fehlgeschlagen, später erneut'); });
  },
};
