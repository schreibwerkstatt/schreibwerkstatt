// Geteilte Formatierer der Tile-Raster (`.overview-grid`/`.overview-tile`).
//
// Zwei Karten rendern dieselben Kacheln mit denselben Zahlen: die
// Buch-Uebersicht (`bookOverviewCard`) und das Kapitel-Dashboard der
// Kapitel-Bewertung (`kapitelReviewCard`). Die Formatierung gehoert damit
// nicht mehr in `book-overview/` — CLAUDE.md, „Besitzer-Regel": was mehrere
// Karten benutzen, lebt in der geteilten Datei, nicht in der, die es zuerst
// brauchte.
//
// Alle Locale-abhaengigen Ausgaben laufen ueber die gecachten Intl-Fabriken
// aus `utils` statt ueber `toLocaleString`: ein Tile formatiert pro Render
// dreistellig viele Werte, und `Number#toLocaleString` baut den Formatter bei
// jedem Aufruf neu.
import { charsToNormseiten, numberFormat, dateTimeFormat, formatIsoDay } from '../utils.js';

// Minuten kompakt: «2 h 10 min» bzw. «45 min».
export function formatMinutes(min) {
  const total = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(total / 60), m = total % 60;
  const { t } = window.__app;
  return h > 0
    ? t('mystats.hm', { h: numberFormat(Alpine.store('shell').uiLocale).format(h), m })
    : t('mystats.m', { m });
}

export const tileFormatMethods = {
  // Aktuelle UI-Sprache ('de' | 'en'). Eine Stelle, damit die
  // Store-Zugriffs-Kette nicht durch alle Tile-Module wandert.
  _uiLocale() {
    return Alpine.store('shell').uiLocale;
  },

  // Gecachter Zahlen-Formatter fuer die aktuelle UI-Sprache.
  _numFmt(opts) {
    return numberFormat(this._uiLocale(), opts);
  },

  // Gecachter Datums-Formatter fuer die aktuelle UI-Sprache (timeZone via tzOpts).
  _dateFmt(opts) {
    return dateTimeFormat(this._uiLocale(), opts);
  },

  // Label eines ISO-Kalendertags (utils/date.js#formatIsoDay: UTC-Mittag +
  // timeZone UTC — kein Kippen auf den Nachbartag bei TZ-Differenz).
  _isoDayLabel(iso, opts) {
    return formatIsoDay(iso, this._uiLocale(), opts);
  },

  _fmtNum(n) {
    return this._numFmt().format(Number(n) || 0);
  },

  _fmtMinutes(min) {
    return formatMinutes(min);
  },

  // Zuwachs in Zeichen: «+1’200 Z», «−300 Z», ohne Aenderung «unverändert».
  _fmtDeltaChars(n) {
    const app = window.__app;
    const v = Math.round(Number(n) || 0);
    if (v === 0) return app.t('overview.trendUnchanged');
    return (v > 0 ? '+' : '−') + this._fmtNum(Math.abs(v)) + ' ' + app.t('bookstats.unit.z');
  },

  // Zuwachs in Prozent der Basis: ganze Zahl, unter 1 % eine Nachkommastelle.
  // `null`, wo Prozent nichts sagen (keine Basis, keine Aenderung, rundet auf 0).
  // Das Vorzeichen kommt aus dem Zuwachs, nicht aus der gerundeten Zahl.
  _fmtDeltaPct(delta, base) {
    if (!(base > 0) || !delta) return null;
    const pct = (Math.abs(delta) / base) * 100;
    if (pct < 0.05) return null;
    const digits = pct < 1 ? 1 : 0;
    return (delta > 0 ? '+' : '−')
      + this._numFmt({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(pct);
  },

  // Zeichen -> lokalisierte Normseiten-Zahl (1 Dezimale). Kapselt die
  // CHARS_PER_NORMSEITE-Umrechnung, damit die Formel nicht in jedem Tile
  // inline dupliziert wird.
  _fmtNormseiten(chars) {
    return this._numFmt({ minimumFractionDigits: 1, maximumFractionDigits: 1 })
      .format(charsToNormseiten(chars));
  },

  // Fehler-Typ-Label: i18n-Key versuchen; Fallback humanisiert.
  tileFehlerLabel(typ) {
    const key = 'fehlerHeatmap.typ.' + typ;
    const app = window.__app;
    const translated = app?.t ? app.t(key) : null;
    if (translated && translated !== key) return translated;
    const s = String(typ || '').replace(/_/g, ' ').replace(/\bvs\b/, 'vs.');
    return s.charAt(0).toUpperCase() + s.slice(1);
  },

  // Initialen fuer Avatar-Chip: erste Buchstaben aus Vor-/Nachname.
  tileInitials(name) {
    if (!name) return '?';
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  },
};
