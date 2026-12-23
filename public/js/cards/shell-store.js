// Alpine.store('shell') — App-Meta-/Shell-State: Laufzeit-Rahmen der App
// (Boot-Gate, PWA-Update, Theme, Locale/Region/Zeitzone, App-Name/-Version,
// Plattform, Prompt-Config). Vorher flach in der Root-God-State; jetzt eine
// schmale, benannte Store-Oberfläche. Der Store-Name liefert den Namespace,
// darum tragen die Keys kein `shell`-Präfix (Zugriff via `$store.shell.uiLocale`).
//
// Kein Root-Proxy-Spiegel (wie nav/session/tts/collab/jobs): Konsumenten greifen
// direkt zu — in den Root gespreadete Module + Root-Methoden via
// `this.$store.shell.*`, Templates via `$store.shell.*`, Karten/pure Helper via
// `Alpine.store('shell').*`. Die zugehörigen Methoden (`setTheme`,
// `changeLocale`, `t`/`tRaw`, Boot-Sequenz) bleiben am Root.
//
// Bewusst NICHT hier: `focusGranularity`/`typewriterAnchor` — die liest der
// Editor-Kern über den editor-host-Vertrag (shared/editor-host.js) direkt von
// `window.__app` bzw. dem injizierten Standalone-Host (Mac-Client), nicht über
// einen Store; sie bleiben am Root. Ebenso die internen Lazy-Caches
// (`_usersByEmail*`, `_abortCtrl`).
//
// Feld-Bedeutung:
//   appReady        — SSoT für „Boot komplett" (Ende von init()). Reveal-Gate.
//   updateAvailable — neuer Service-Worker wartet; Banner bietet Reload an.
//   updateRequired  — Server-Protokoll ist neuer als die Shell (shell-protocol.js);
//                   das Update ist Pflicht, das Banner sagt es so.
//   viewSwitching   — Kartenwechsel läuft (alte Ansicht gedimmt, Balken oben);
//                   geschaltet ausschliesslich von app/view-switch.js.
//   bossScreenActive— Chef-Taste (F9 im Seiten-Editor): schwarzer Vollbild-Vorhang.
//   themePref       — Theme-Wahl ('auto'|'light'|'dark'), in localStorage gespiegelt.
//   uiLocale        — UI-Sprache ('de'|'en'); Quelle für t()/tRaw() + Date-Locale.
//   unitTerm        — Gliederungseinheit des offenen Buchs ('section'|'post'|'entry',
//                   aus dem Buchtyp, i18n-unit-term.js); t() re-rendert darauf.
//   defaultRegion   — Default-Region (Geocoding/Locale-Defaults).
//   defaultBuchtyp / defaultBookLanguage — Profil-Vorschläge für neue Bücher
//                   (/config → userSettings, '' = keiner); Buch-anlegen-Dialog.
//   appTimezone     — App-weite Zeitzone (/config → app_settings.app.timezone);
//                   Basis für tzOpts() + alle Date-Display-Formatter.
//   appName         — App-Name (/config → app_settings.app.name); <title>, Header,
//                   Locale-Platzhalter `{appName}`.
//   appVersion      — App-Version (/config → VERSION); Anzeige am Fuss des Avatar-Menüs.
//   changelogLatest — neueste Version mit Release-Notizen (/config → changelog/).
//   changelogSeen   — vom User zuletzt quittierter Changelog-Stand ('' = nie).
//                   changelogLatest > changelogSeen ⇒ Neu-Punkt am Hilfe-Knopf.
//   isMac           — Plattform-Detect für Tasten-Hints (⌘ vs. Ctrl).
//   overviewToolsCollapsed — Werkzeug-Kachel der Buch-Übersicht eingeklappt
//                   (app_users.overview_tools_collapsed, geschrieben über
//                   pending-prefs.js, gilt je Konto über Bücher und Geräte).
//   nameAutocomplete — Namens-Autovervollständigung im Notebook-Editor an
//                   (app_users.name_autocomplete, /config → userSettings; geschrieben
//                   über PATCH /me/settings aus den Benutzereinstellungen).
//   styleMarks      — Live-Stilmarkierungen im Notebook-Editor (app_users.style_marks,
//                   /config → userSettings, normalisiert über
//                   shared/style-analysis.js#normalizeStyleMarkPrefs; geschrieben aus
//                   den Benutzereinstellungen und dem Toolbar-Menü,
//                   editor/notebook/style-marks-prefs.js).
//   promptConfig    — Prompt-Config-Rohdaten (/config); Quelle für configurePrompts().

import { normalizeStyleMarkPrefs } from '../shared/style-analysis.js';

export function registerShellStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('shell', {
    appReady: false,
    updateAvailable: false,
    updateRequired: false,
    viewSwitching: false,
    bossScreenActive: false,
    themePref: 'auto',
    uiLocale: '',
    unitTerm: 'section',
    defaultRegion: '',
    defaultBuchtyp: '',
    defaultBookLanguage: '',
    overviewToolsCollapsed: false,
    nameAutocomplete: false,
    styleMarks: normalizeStyleMarkPrefs(null),
    appTimezone: 'Europe/Zurich',
    appName: 'Schreibwerkstatt',
    appVersion: '',
    changelogLatest: '',
    changelogSeen: '',
    isMac: false,
    promptConfig: {},
  });
}
