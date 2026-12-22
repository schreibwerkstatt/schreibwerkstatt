// Reader-Theme vor erstem Paint setzen (FOUC-Schutz). Eigener localStorage-Key,
// weil der Reader anonym/standalone ist (kein App-Login). Präferenz:
// 'auto' (folgt System via prefers-color-scheme), 'light', 'dark'.
// Bei 'auto' wird KEIN data-theme gesetzt → die CSS-Media-Query greift.
// Externe Datei statt Inline-Script, damit CSP ohne 'unsafe-inline' auskommt.
(function () {
  // Browser-Scroll-Restoration abschalten: die Reader-Seite baut ihre volle Höhe
  // erst nach dem Threads-Fetch + Layout-Pass auf (Kommentar-Spalte setzt
  // --layer-height asynchron, share-reader/layout.js). Bei 'auto' stellt der
  // Browser die gemerkte scrollY wieder her, während das Dokument noch nur
  // artikelhoch ist, clamped sie nach oben und persistiert den geclampten Wert →
  // die Seite kriecht bei jedem Hard-Refresh weiter Richtung Anfang. 'manual' lädt
  // deterministisch oben.
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}

  var KEY = 'sw_share_theme';
  var stored = null;
  try { stored = localStorage.getItem(KEY); } catch (e) {}
  var pref = (stored === 'light' || stored === 'dark') ? stored : 'auto';
  if (pref === 'light' || pref === 'dark') document.documentElement.setAttribute('data-theme', pref);
  else document.documentElement.removeAttribute('data-theme');
  window.__shareThemePref = pref;

  // Lese-Einstellungen (share-reader/reading-prefs.js) ebenfalls vor dem ersten
  // Paint: sonst springt der Text nach dem Laden der Module in Grösse, Breite
  // und Schriftart um. Erlaubte Werte = FONT_STEPS/WIDTHS in reading-prefs.js.
  var steps = [0.9, 1, 1.15, 1.3];
  var widths = { narrow: '60ch', normal: '70ch', wide: '82ch' };
  var prefs = null;
  try { prefs = JSON.parse(localStorage.getItem('sw_share_reading_prefs') || 'null'); } catch (e) {}
  if (prefs && typeof prefs === 'object') {
    var root = document.documentElement;
    if (steps.indexOf(prefs.font) >= 0) root.style.setProperty('--share-reader-font-scale', String(prefs.font));
    if (Object.prototype.hasOwnProperty.call(widths, prefs.width)) root.style.setProperty('--share-reader-measure', widths[prefs.width]);
    if (prefs.face === 'serif' || prefs.face === 'sans') root.setAttribute('data-reader-font', prefs.face);
  }
})();
