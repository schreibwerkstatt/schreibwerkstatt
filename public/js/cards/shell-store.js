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
//   narrowLayout    — Fenster einspaltig (< 960px); Seitenbaum ist Schublade. Wie die
//                   drei folgenden gespiegelt aus app/layout-mq.js.
//   asideBeside     — die Leiste steht neben dem Hauptinhalt statt darunter.
//   sidebarDrawerOpen — Seitenbaum-Schublade offen; geschaltet ausschliesslich
//                   über toggle/closeSidebarDrawer (app/sidebar.js), die auch
//                   `html.sidebar-drawer-open` setzen.
//   sidebarDrawerUsed — seit der Baum keine Spalte mehr ist, ging die Schublade einmal
//                   auf; bis dahin ist er am Desktop nur geparkt (app/sidebar.js#layoutClass).
//   sidebarHidden   — Seitenbaum am Desktop ausgeblendet, je Konto
//                   (layout-prefs.js, geschaltet von app/sidebar.js#toggleSidebar).
//   asidePairFits   — Platz für zwei Leisten übereinander.
//   ablageColumnFits — Platz für die Ablage allein neben dem Notebook-Editor (ohne
//                   asidePairFits weicht dafür der Seitenbaum).
//   boardChats      — Chat neben einer Werkstatt: offen, kurz gross ({ plot, ideen,
//                   recherche }); geschaltet nur über app/aside-change.js.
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
//   nameAutocomplete / styleMarks — WIRKSAME Schreibhilfen im offenen Buch
//                   (Namens-Autovervollständigung; Stilmarkierungen samt Lesbarkeit
//                   je Absatz, normalisiert über shared/style-analysis.js#
//                   normalizeStyleMarkPrefs). Gesetzt nur von writing-aids.js#
//                   applyWritingAids aus den drei folgenden Feldern.
//   nameAutocompleteGlobal / styleMarksGlobal — die Benutzereinstellungen
//                   (app_users.name_autocomplete/style_marks, /config → userSettings;
//                   geschrieben aus den Benutzereinstellungen und dem Toolbar-Menü).
//   writingAids     — Übersteuerung des offenen Buchs für diesen User
//                   (book_shelf.writing_aids, {} = alles wie global).
//   sectionHidden   — je Abschnitt ausgeblendete Stilprüfungen im offenen Buch
//                   ({ [pageId]: kind[] }, page_style_hidden); gelesen über
//                   writing-aids.js#sectionStyleMarks.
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
    narrowLayout: false,
    asideBeside: false,
    sidebarDrawerOpen: false,
    sidebarDrawerUsed: false,
    sidebarHidden: false,
    asidePairFits: false,
    ablageColumnFits: false,
    boardChats: { plot: { open: false, zoom: false }, ideen: { open: false, zoom: false }, recherche: { open: false, zoom: false } },
    themePref: 'auto',
    uiLocale: '',
    unitTerm: 'section',
    defaultRegion: '',
    defaultBuchtyp: '',
    defaultBookLanguage: '',
    overviewToolsCollapsed: false,
    nameAutocomplete: false,
    styleMarks: normalizeStyleMarkPrefs(null),
    nameAutocompleteGlobal: false,
    styleMarksGlobal: normalizeStyleMarkPrefs(null),
    writingAids: {},
    sectionHidden: {},
    // Grundformen, die im offenen Buch nicht als Wiederholung markiert werden
    // (shared/writing-aids.js#repeatIgnore); gesetzt nur von applyWritingAids().
    styleRepeatIgnore: [],
    appTimezone: 'Europe/Zurich',
    appName: 'Schreibwerkstatt',
    appVersion: '',
    changelogLatest: '',
    changelogSeen: '',
    isMac: false,
    promptConfig: {},
  });
}
