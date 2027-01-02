// Single Source of Truth für Karten-Features + globale Aktionen + Provider-Hooks.
// Gelesen von Quick-Pills, Command-Palette, Tracking-Hook und der Allowlist in routes/usage.js.
//
// Karten (`kind: 'toggle'`): öffnen/schliessen eine Hauptkarte.
//   `flag`   – Name des Show-State-Flags am Root.
//   `toggle` – Methodenname am Root, der die Karte ein-/ausschaltet.
//   `requiresPages` – disabled, wenn Buch leer.
//   `requiresBook`  – disabled, wenn kein Buch gewählt.
//   `minRole`       – Buch-Rolle, ab der die Karte sichtbar ist.
//                     Hierarchie: viewer < lektor < editor < owner. Pflichtfeld.
//   `requiresBuchtyp` – Karte erscheint nur bei diesem Buchtyp (z.B. 'tagebuch').
//                     Gate greift in Palette (featuresVisibleFor) + isFeatureAvailable.
//   `hiddenForBuchtyp` – Array von Buchtypen, bei denen die Karte VERSCHWINDET.
//                     Gegenstueck zu `requiresBuchtyp`, fuer Karten, die es
//                     ueberall ausser in einem Werktyp gibt. Anlass: ein
//                     journalistisches Ressort hat keine Figuren, keinen Plot,
//                     keine Motive und keinen Buchsatz — diese Karten dort
//                     anzubieten liesse das Produkt wie ein Romanwerkzeug mit
//                     Journalismus-Aufkleber wirken. Ein Tagebuch hat keinen
//                     Plot, keine Szenendramaturgie und keine erfundenen
//                     Figuren (Beat-Board, Szenen, Figur-Werkstatt fallen weg);
//                     Figuren, Orte, Ereignisse und Kontinuitaet bleiben — der
//                     Rückblick nutzt Figuren und Orte als Kontext. Gate greift in Palette
//                     (featuresVisibleFor), in isFeatureAvailable UND im
//                     generischen Toggle (_toggleCardGeneric), damit auch ein
//                     Deep-Link (#plot) die Karte nicht oeffnet.
//   `requiresConfig` – Name eines `$store.config`-Flags (Karten wie Aktionen):
//                     ohne es fehlt der Eintrag in der Palette, die Hilfe zeigt
//                     ihn als nicht verfügbar. Für Funktionen, deren Dienst die
//                     Instanz erst einrichten muss (Embedding-Backend, LanguageTool …).
//   `dependsOnKomplett` – true: Karte konsumiert Komplettanalyse-Output
//                     (Figuren/Orte/Szenen/Ereignisse/Fakten/Soziogramm/Kontinuität).
//                     Palette zeigt dafür ein Hinweis-Badge.
//   `requiresCloudModel` – true: Karte erscheint nur, wenn der effektive Provider der
//                     KLASSE `cloud` angehört (Kontinuität/Erzählprofil — ihre
//                     Qualitätsstufen brauchen ein fähiges Modell, aber keine
//                     Anthropic-API-Fähigkeit; ein gehostetes Frontier-Modell über
//                     openai-compat mit `cloud`-Schalter zählt dazu). Gate greift in
//                     Palette (featuresVisibleFor + isFeatureAvailable) und im
//                     generischen Toggle (_toggleCardGeneric). ctx.cloudModelEffective
//                     liefert den Wert (aus $store.config.effectiveProviderClass).
//
// Aktionen (`kind: 'action'`): einmalige Befehle (Theme wechseln, Logout …).
//   `run(root)` – wird mit Root als Argument aufgerufen.
//   `searchOnly` – erscheint nur mit Query (bzw. im `>`-Modus), nicht in der leeren Palette.
//   `requiresConfig` – wie bei Karten.
//
// `aliases` (optional): zusätzliche Suchbegriffe (Synonyme, EN-Übersetzungen).

// Buchtypen, in denen die Komplettanalyse gar nicht angeboten wird. Sie
// produziert ausschliesslich narrative Ableitungen (Figuren, Soziogramm, Orte,
// Songs, Weltfakten, Szenen, Zeitstrahl, Kontinuitaet, Erzaehlprofil) — und
// genau deren Karten sind im Ressort via `hiddenForBuchtyp` schon weg. Ein Lauf
// haette dort kein Ziel, wuerde aber Zeit und Tokens kosten. SSoT fuer die drei
// Einstiegspunkte: Header-Button (komplett-status.html), Palette-Aktion
// (`action.komplett`) und das CTA-Tile der Buch-Uebersicht.
import { ASIDE_SLOTS, CHAPTER_IDEEN } from '../app/aside-modules.js';

export const KOMPLETT_HIDDEN_BUCHTYPEN = ['journalismus'];

export function komplettHiddenFor(buchtyp) {
  return !!buchtyp && KOMPLETT_HIDDEN_BUCHTYPEN.includes(buchtyp);
}

// Buchtypen mit redaktionellem Apparat (Textsorte, Titel-Werkstatt,
// Redaktions-Status). Frontend-Spiegel von JOURNALISTIC in lib/buchtyp.js —
// gegated durch tests/unit/headline-drift.test.mjs. Zwei Typen mit Absicht: ein
// Blog laeuft durch dieselbe Schleife aus Dachzeile/Titel/Lead, nur mit
// WordPress statt Druck als Ziel.
export const JOURNALISTIC_BUCHTYPEN = ['journalismus', 'blog'];

export function isJournalisticBuchtyp(buchtyp) {
  return !!buchtyp && JOURNALISTIC_BUCHTYPEN.includes(buchtyp);
}

export const FEATURES = [
  // Übersicht — Viewer darf read-only Buch-Overview sehen.
  { key: 'overview',       kind: 'toggle', group: 'tools',  labelKey: 'tile.overview',       descKey: 'tile.overview.desc',       flag: 'showBookOverviewCard',   toggle: 'toggleBookOverviewCard',   requiresBook: true, minRole: 'viewer',
    aliases: ['uebersicht','overview','dashboard','home','start','startseite','landing'] },
  // Bewertung / Analyse-Cards: editor+ (Stats- und Lektorat-Auswertung).
  { key: 'review',         kind: 'toggle', group: 'review', labelKey: 'tile.review',         descKey: 'tile.review.desc',         flag: 'showBookReviewCard',     toggle: 'toggleBookReviewCard',     requiresBook: true, minRole: 'editor',
    aliases: ['bewertung','rating','note','stars','sterne','feedback'] },
  { key: 'stil',           kind: 'toggle', group: 'analysis', labelKey: 'tile.stil',           descKey: 'tile.stil.desc',           flag: 'showStilCard',           toggle: 'toggleStilCard',           requiresBook: true, minRole: 'editor',
    aliases: ['style','heatmap','passiv','fuellwoerter','filler','readability','lesbarkeit','metrik'] },
  { key: 'fehlerHeatmap',  kind: 'toggle', group: 'analysis', labelKey: 'tile.fehlerHeatmap',  descKey: 'tile.fehlerHeatmap.desc',  flag: 'showFehlerHeatmapCard',  toggle: 'toggleFehlerHeatmapCard',  requiresBook: true, minRole: 'editor',
    aliases: ['errors','heatmap','findings','lektorat','typo','tippfehler'] },
  { key: 'kontinuitaet',   kind: 'toggle', group: 'review', labelKey: 'tile.kontinuitaet',   descKey: 'tile.kontinuitaet.desc',   flag: 'showKontinuitaetCard',   toggle: 'toggleKontinuitaetCard',   requiresBook: true, minRole: 'editor', dependsOnKomplett: true, requiresCloudModel: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['continuity','widerspruch','plot-hole','contradiction','consistency'] },
  { key: 'buchlandkarte',  kind: 'toggle', group: 'review', labelKey: 'tile.buchlandkarte',  descKey: 'tile.buchlandkarte.desc',  flag: 'showBuchlandkarteCard',  toggle: 'toggleBuchlandkarteCard',  requiresBook: true, minRole: 'lektor', requiresConfig: 'semanticSearchEnabled',
    aliases: ['buchlandkarte','landkarte','karte','map','bookmap','projektion','projection','pca','cluster','wolke','scatter','streuung','kohäsion','kohaesion','cohesion','ausreisser','outlier','themenkarte','semantik',
              'redundanz','redundancy','doppelung','doppelungen','duplicate','duplikate','wiederholung','wiederholungen','repetition','dupe','similar'] },
  { key: 'wortschatz',     kind: 'toggle', group: 'analysis', labelKey: 'tile.wortschatz',     descKey: 'tile.wortschatz.desc',     flag: 'showWortschatzCard',     toggle: 'toggleWortschatzCard',     requiresBook: true, minRole: 'editor',
    aliases: ['wortschatz','vocabulary','lexik','lexical','diversitaet','diversity','mattr','mtld','ttr','hapax','heaps','yule','lieblingswort','lieblingswoerter','phrasen','wendung','wendungen','tic','tics','ngram','kollokation','keyness','stilometrie','stylometry'] },
  { key: 'erzaehlprofil',  kind: 'toggle', group: 'review', labelKey: 'tile.erzaehlprofil',  descKey: 'tile.erzaehlprofil.desc',  flag: 'showErzaehlprofilCard',  toggle: 'toggleErzaehlprofilCard',  requiresBook: true, minRole: 'editor', dependsOnKomplett: true, requiresCloudModel: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['pov','perspektive','erzählperspektive','erzaehlperspektive','narration','erzählzeit','erzählform','abschnitte','überblick','dialog','narrative','point of view','erzählprofil'] },
  // Tagebuch-Rückblick: nur bei Buchtyp 'tagebuch'. Rückwärtsgewandte KI-Verdichtung.
  { key: 'tagebuchRueckblick', kind: 'toggle', group: 'review', labelKey: 'tile.tagebuchRueckblick', descKey: 'tile.tagebuchRueckblick.desc', flag: 'showTagebuchRueckblickCard', toggle: 'toggleTagebuchRueckblickCard', requiresBook: true, minRole: 'editor', requiresBuchtyp: 'tagebuch',
    aliases: ['rückblick','rueckblick','retrospective','diary','tagebuch','jahresrückblick','monatsrückblick','review'] },
  // Struktur-Check: beide publizistischen Buchtypen. Prueft die FORM der Textsorte
  // (Lead, Aufbau, Gegenposition), nicht die Sprache — das macht das Lektorat.
  // Die Karte ist zugleich der einzige Ort, an dem die Textsorte gesetzt wird; ohne
  // sie bekaeme ein Blog auch in der Titel-Werkstatt nie eine Form.
  { key: 'struktur',       kind: 'toggle', group: 'review', labelKey: 'tile.struktur',       descKey: 'tile.struktur.desc',       flag: 'showStrukturCard',       toggle: 'toggleStrukturCard',       requiresBook: true, minRole: 'editor', requiresBuchtyp: JOURNALISTIC_BUCHTYPEN,
    aliases: ['struktur','textsorte','textsorten','lead','vorspann','aufbau','nachricht','bericht','reportage','kommentar','glosse','interview','portraet','porträt','feature','rezension','w-fragen','pyramide','redaktion','journalismus','structure','genre'] },
  // Titel-Werkstatt: Dachzeile/Titel/Lead/Teaser als Metadata der Seite. Gilt
  // fuer beide publizistischen Buchtypen — ein Blog braucht denselben
  // Titelapparat wie ein Ressort, nur mit WordPress statt Druck als Ziel.
  { key: 'titelwerkstatt', kind: 'toggle', group: 'manuscript', labelKey: 'tile.titelwerkstatt', descKey: 'tile.titelwerkstatt.desc', flag: 'showTitelwerkstattCard', toggle: 'toggleTitelwerkstattCard', requiresBook: true, minRole: 'editor', requiresBuchtyp: JOURNALISTIC_BUCHTYPEN,
    aliases: ['titel','titelwerkstatt','dachzeile','ueberzeile','überzeile','kicker','lead','vorspann','teaser','anreisser','anreisser','schlagzeile','headline','seo','meta','varianten','zeichenlimit'] },
  // Welt & Plot — World-Cards: editor+ (für Viewer/Lektor nicht relevant).
  { key: 'figuren',        kind: 'toggle', group: 'world',  labelKey: 'tile.figuren',        descKey: 'tile.figuren.desc',        flag: 'showFiguresCard',        toggle: 'toggleFiguresCard',        requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['characters','personen','cast','protagonist','antagonist','soziogramm','graph'] },
  { key: 'werkstatt',      kind: 'toggle', group: 'world',  labelKey: 'tile.werkstatt',      descKey: 'tile.werkstatt.desc',      flag: 'showFigurWerkstattCard', toggle: 'toggleFigurWerkstattCard', requiresBook: true, minRole: 'editor', hiddenForBuchtyp: ['journalismus', 'tagebuch'],
    aliases: ['workshop','mindmap','draft','entwurf','brainstorm','character','figur','vorwaerts'] },
  { key: 'szenen',         kind: 'toggle', group: 'world',  labelKey: 'tile.szenen',         descKey: 'tile.szenen.desc',         flag: 'showSzenenCard',         toggle: 'toggleSzenenCard',         requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus', 'tagebuch'],
    aliases: ['scenes','beats','sequences','akt'] },
  { key: 'orte',           kind: 'toggle', group: 'world',  labelKey: 'tile.orte',           descKey: 'tile.orte.desc',           flag: 'showOrteCard',           toggle: 'toggleOrteCard',           requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['locations','schauplaetze','places','setting','welt','world'] },
  { key: 'songs',          kind: 'toggle', group: 'world',  labelKey: 'tile.songs',          descKey: 'tile.songs.desc',          flag: 'showSongsCard',          toggle: 'toggleSongsCard',          requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['musik','music','songs','musikstuecke','musikstücke','playlist','soundtrack','band','interpret','tracks'] },
  { key: 'ereignisse',     kind: 'toggle', group: 'world',  labelKey: 'tile.events',         descKey: 'tile.events.desc',         flag: 'showEreignisseCard',     toggle: 'toggleEreignisseCard',     requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['events','timeline','zeitstrahl','plot','chronologie'] },
  { key: 'plot',           kind: 'toggle', group: 'world',  labelKey: 'tile.plot',           descKey: 'tile.plot.desc',           flag: 'showPlotCard',           toggle: 'togglePlotCard',           requiresBook: true, minRole: 'editor', hiddenForBuchtyp: ['journalismus', 'tagebuch'],
    aliases: ['plot','handlung','beat','beat-board','board','akt','struktur','outline','dramaturgie','story','plotten','beats','skizze','wendepunkt'] },
  { key: 'motiv',          kind: 'toggle', group: 'world',  labelKey: 'tile.motiv',          descKey: 'tile.motiv.desc',          flag: 'showMotivCard',          toggle: 'toggleMotivCard',          requiresBook: true, minRole: 'editor', hiddenForBuchtyp: ['journalismus'],
    aliases: ['motiv','motive','thema','themen','theme','motif','leitmotiv','symbol','symbolik','konstellation','bildsprache','metapher'] },
  { key: 'weltfakten',     kind: 'toggle', group: 'world',  labelKey: 'tile.weltfakten',     descKey: 'tile.weltfakten.desc',     flag: 'showWorldFactsCard',     toggle: 'toggleWorldFactsCard',     requiresBook: true, minRole: 'editor', dependsOnKomplett: true, hiddenForBuchtyp: ['journalismus'],
    aliases: ['facts','fakten','weltregeln','worldbuilding','lore','magiesystem','rules','kanon','canon','regeln'] },
  { key: 'recherche',      kind: 'toggle', group: 'world',  labelKey: 'tile.recherche',      descKey: 'tile.recherche.desc',      flag: 'showRechercheCard',      toggle: 'toggleRechercheCard',      requiresBook: true, minRole: 'editor',
    aliases: ['research','wissen','knowledge','notizen','notes','quellen','sources','zitate','quotes','links','material','archiv','board'] },
  // Ideen-Board: dieselben Zeilen wie die Ideen-Karte neben dem Editor, andere
  // Frage — was ist im GANZEN Buch offen. Kein `hiddenForBuchtyp`: Pendenzen an
  // einer Stelle im Text gibt es in jedem Werktyp, auch im Ressort.
  { key: 'ideenBoard',     kind: 'toggle', group: 'manuscript', labelKey: 'tile.ideenBoard',  descKey: 'tile.ideenBoard.desc',     flag: 'showIdeenBoardCard',     toggle: 'toggleIdeenBoardCard',     requiresBook: true, minRole: 'editor',
    aliases: ['ideen','idee','ideas','board','pendenz','pendenzen','todo','todos','aufgaben','tasks','offene punkte','notizen','notes','kanban','merkzettel','backlog','erledigt','verworfen'] },
  // Quellenverzeichnis: kuratierte Quellen + Fund-Index. minRole editor — die
  // Karte ist eine Verwaltungsoberflaeche (Anlegen/Bearbeiten/Loeschen), und
  // genau das gated der Server ab 'editor'. Dass `GET /sources` schon ab
  // 'viewer' antwortet, ist fuer die Leseansicht gedacht (sie muss den
  // Quellen-Marker aufloesen), nicht fuer diese Karte.
  { key: 'sources',        kind: 'toggle', group: 'world',  labelKey: 'tile.sources',        descKey: 'tile.sources.desc',        flag: 'showSourcesCard',        toggle: 'toggleSourcesCard',        requiresBook: true, minRole: 'editor',
    aliases: ['quellen','quellenverzeichnis','quellenangabe','quellennachweis','literatur','literaturverzeichnis','bibliografie','bibliographie','bibliography','sources','citation','zitieren','zitat','beleg','belege','apa','chicago','fussnote','isbn','doi'] },
  // Werkzeug
  { key: 'bookchat',       kind: 'toggle', group: 'tools',  labelKey: 'tile.bookchat',       descKey: 'tile.bookchat.desc',       flag: 'showBookChatCard',       toggle: 'toggleBookChatCard',       requiresPages: true, minRole: 'editor',
    aliases: ['ai','frage','question','rag','assistant'] },
  { key: 'stats',          kind: 'toggle', group: 'analysis', labelKey: 'tile.stats',          descKey: 'tile.stats.desc',          flag: 'showBookStatsCard',      toggle: 'toggleBookStatsCard',      requiresBook: true, minRole: 'editor',
    aliases: ['statistik','progress','wordcount','entwicklung','timeline'] },
  { key: 'bookSettings',   kind: 'toggle', group: 'tools',  labelKey: 'tile.bookSettings',   descKey: 'tile.bookSettings.desc',   flag: 'showBookSettingsCard',   toggle: 'toggleBookSettingsCard',   requiresBook: true, minRole: 'editor',
    aliases: ['settings','config','buchtyp','booktype','einstellungen','bucheinstellungen','book settings','genre'] },
  { key: 'finetuneExport', kind: 'toggle', group: 'export', labelKey: 'tile.finetuneExport', descKey: 'tile.finetuneExport.desc', flag: 'showFinetuneExportCard', toggle: 'toggleFinetuneExportCard', requiresBook: true, minRole: 'editor',
    aliases: ['export','training','jsonl','llm','dataset','samples'] },
  { key: 'snapshots',      kind: 'toggle', group: 'manuscript', labelKey: 'tile.snapshots',      descKey: 'tile.snapshots.desc',      flag: 'showSnapshotsCard',      toggle: 'toggleSnapshotsCard',      requiresPages: true, minRole: 'editor',
    aliases: ['fassung','fassungen','version','versionen','meilenstein','milestone','snapshot','snapshots','manuskript','vergleich','diff','revision'] },
  // Einreichungen an Agenturen/Verlage/Wettbewerbe: Liste mit Status, Unterlagen,
  // Nachfass-Datum; friert beim Einreichen die Fassung ein. Lesen viewer, schreiben editor.
  { key: 'submissions',    kind: 'toggle', group: 'export', labelKey: 'tile.submissions',    descKey: 'tile.submissions.desc',    flag: 'showSubmissionsCard',    toggle: 'toggleSubmissionsCard',    requiresBook: true, minRole: 'viewer',
    aliases: ['einreichung','einreichungen','einreichen','agentur','literaturagentur','verlag','verlage','bewerbung','wettbewerb','stipendium','absage','zusage','submission','query','agent','publisher'] },
  { key: 'druckreife', kind: 'toggle', group: 'export', labelKey: 'tile.druckreife', descKey: 'tile.druckreife.desc', flag: 'showDruckreifeCard', toggle: 'toggleDruckreifeCard', requiresBook: true, minRole: 'viewer', aliases: ['druckreife','druckreif','fertig','checkliste','export','offen','todo','isbn','preflight','readiness','checklist'] },
  // Export: viewer reicht (Lese-Zugang impliziert Export).
  { key: 'export',         kind: 'toggle', group: 'export', labelKey: 'tile.export',         descKey: 'tile.export.desc',         flag: 'showExportCard',         toggle: 'toggleExportCard',         requiresBook: true, minRole: 'viewer',
    aliases: ['download','pdf','epub','html','txt','markdown','md','herunterladen','speichern'] },
  { key: 'pdfExport',      kind: 'toggle', group: 'export', labelKey: 'tile.pdfExport',      descKey: 'tile.pdfExport.desc',      flag: 'showPdfExportCard',      toggle: 'togglePdfExportCard',      requiresBook: true, minRole: 'viewer', hiddenForBuchtyp: ['journalismus'],
    aliases: ['pdf','pdfa','custom','layout','schrift','font','cover','titelbild','print','druck'] },
  { key: 'epubExport',     kind: 'toggle', group: 'export', labelKey: 'tile.epubExport',     descKey: 'tile.epubExport.desc',     flag: 'showEpubExportCard',     toggle: 'toggleEpubExportCard',     requiresBook: true, minRole: 'viewer', hiddenForBuchtyp: ['journalismus'],
    aliases: ['epub','ebook','e-book','reader','reflow','kindle','blocksatz','toc','inhaltsverzeichnis'] },
  { key: 'docxExport',     kind: 'toggle', group: 'export', labelKey: 'tile.docxExport',     descKey: 'tile.docxExport.desc',     flag: 'showDocxExportCard',     toggle: 'toggleDocxExportCard',     requiresBook: true, minRole: 'viewer',
    aliases: ['word','docx','manuskript','manuscript','lektorat','verlag','normseite','doc','review','einreichen'] },
  { key: 'folderImport',   kind: 'toggle', group: 'manuscript', labelKey: 'tile.folderImport',   descKey: 'tile.folderImport.desc',   flag: 'showFolderImportCard',   toggle: 'toggleFolderImportCard',   minRole: 'editor',
    aliases: ['import','folder','ordner','tagebuch','diary','docx','odt','zip','word','openoffice'] },
  { key: 'bookOrganizer',  kind: 'toggle', group: 'manuscript', labelKey: 'tile.bookOrganizer',  descKey: 'tile.bookOrganizer.desc',  flag: 'showBookOrganizerCard', toggle: 'toggleBookOrganizerCard',  requiresBook: true, minRole: 'editor',
    aliases: ['organize','organisieren','sortieren','reorder','umordnen','verschieben','rename','umbenennen','delete','loeschen','create','anlegen','struktur','kapitel','chapter','seiten','pages'] },
  // Editor: viewer (read-only) / lektor (apply-only) / editor+ (frei).
  { key: 'bookEditor',     kind: 'toggle', group: 'manuscript', labelKey: 'tile.bookEditor',     descKey: 'tile.bookEditor.desc',     flag: 'showBookEditorCard',    toggle: 'toggleBookEditorCard',     requiresPages: true, minRole: 'viewer',
    aliases: ['bucheditor','book-editor','stream','endlos','endless','single-page','one-page','edit-all','alle-bearbeiten','volltext','full-text','suchen-ersetzen','search-replace','find-replace','suchen','ersetzen'] },
  // Volltextsuche. minRole viewer — Search filtert
  // serverseitig zusaetzlich nach book_access; jeder Auth-User darf suchen,
  // sieht aber nur eigene Buecher.
  { key: 'search',         kind: 'toggle', group: 'manuscript', labelKey: 'tile.search',         descKey: 'tile.search.desc',         flag: 'showSearchCard',        toggle: 'toggleSearchCard',         minRole: 'viewer',
    aliases: ['suche','search','volltext','fulltext','find','finden','fts','grep'] },
  { key: 'shareLinks',     kind: 'toggle', group: 'tools',  labelKey: 'tile.shareLinks',     descKey: 'tile.shareLinks.desc',     flag: 'showShareLinksCard',    toggle: 'toggleShareLinksCard',     requiresBook: true, minRole: 'editor',
    aliases: ['share','teilen','link','readonly','beta','feedback','public','offentlich','geteilt'] },
  // Hilfe — buch-unabhaengig, fuer jeden Auth-User. Funktionsueberblick fuer
  // den Einstieg (kein requiresBook/Pages, minRole viewer → immer sichtbar).
  { key: 'help',           kind: 'toggle', group: 'tools',  labelKey: 'tile.help',           descKey: 'tile.help.desc',           flag: 'showHelpCard',          toggle: 'toggleHelpCard',           minRole: 'viewer',
    aliases: ['hilfe','help','funktionen','features','anleitung','guide','einstieg','intro','ueberblick','overview','faq'] },
  // Erste Schritte — buch-unabhaengig, fuer jeden Auth-User. Fortschritts-
  // Checkliste fuer den Einstieg + Beispielbuch-Import (kein requiresBook).
  { key: 'onboarding',     kind: 'toggle', group: 'tools',  labelKey: 'tile.onboarding',     descKey: 'tile.onboarding.desc',     flag: 'showOnboardingCard',    toggle: 'toggleOnboardingCard',     minRole: 'viewer',
    aliases: ['onboarding','erste-schritte','einstieg','start','getting-started','tour','checkliste','beispielbuch','demo','einfuehrung','walkthrough'] },
];

// Karte öffnen und ihr einen Wunsch mitgeben (Reiter, Abschnitt) — Mechanik
// in card-request.js, dynamisch geladen, damit die Registry importfrei bleibt.
async function _openCardWith(requestKey, value, flag, toggle, toggleOpts) {
  const app = window.__app;
  if (!app) return;
  const [{ openCardWith, CARD_REQUEST }, { openOrClaim }] = await Promise.all([import('./card-request.js'), import('../app/nav-intent.js')]);
  await openCardWith(CARD_REQUEST[requestKey], value, () => openOrClaim(app, flag, () => app[toggle]?.(toggleOpts)));
}

// Globale Aktionen (kind:'action'). Eigene Sektion in der Palette.
// `run(root)` wird mit dem Root-Alpine-Proxy als Argument aufgerufen.
export const ACTIONS = [
  { key: 'action.theme.cycle',    kind: 'action', group: 'app', labelKey: 'palette.action.theme',     descKey: 'palette.action.theme.desc',
    aliases: ['dark','light','hell','dunkel','mode','farbe','color','design'],
    run: (root) => { root.setTheme({ auto: 'light', light: 'dark' }[root.$store.shell.themePref] || 'auto'); } },
  { key: 'action.locale.toggle',  kind: 'action', group: 'app', labelKey: 'palette.action.locale',    descKey: 'palette.action.locale.desc',
    aliases: ['language','sprache','english','deutsch','en','de','i18n'],
    run: (root) => {
      const next = root.$store.shell.uiLocale === 'de' ? 'en' : 'de';
      root.changeLocale(next);
    } },
  { key: 'action.shortcuts',      kind: 'action', group: 'app', labelKey: 'palette.action.shortcuts', descKey: 'palette.action.shortcuts.desc',
    aliases: ['help','hotkeys','tasten','keyboard','hilfe','shortcuts'], run: (root) => { root.toggleShortcutsOverlay(); } },
  // Leiste neben dem Notebook-Editor (editor/aside-hotkeys.js, dieselben Wege
  // wie ⌘/Strg+Shift+1/2/8/9/0). `requiresPageAside`: nur gelistet, solange
  // die Leiste aufgehen darf bzw. die Spalte der Ansicht es hergibt (`asideOperations`).
  { key: 'action.pageChat',       kind: 'action', group: 'app', labelKey: 'palette.action.pageChat',  descKey: 'palette.action.pageChat.desc', requiresPageAside: 'chat',
    aliases: ['chat','abschnittschat','abschnitts-chat','fragen','ki','ai','section chat'], run: (root) => root.openPageAsideFromKeyboard('chat', { fromPalette: true }) },
  { key: 'action.pageIdeen',      kind: 'action', group: 'app', labelKey: 'palette.action.pageIdeen', descKey: 'palette.action.pageIdeen.desc', requiresPageAside: 'ideen',
    aliases: ['ideen','idee','ideas','notiz','pendenz','todo','merken'], run: (root) => root.openPageAsideFromKeyboard('ideen', { fromPalette: true }) },
  { key: 'action.chapterIdeen', kind: 'action', group: 'app', labelKey: 'ideen.titleChapter', descKey: 'palette.action.chapterIdeen.desc', requiresPageAside: CHAPTER_IDEEN.slot, aliases: ['ideen','idee','ideas','notiz','pendenz','todo','merken','kapitel','chapter'], run: (root) => root.openPageAsideFromKeyboard(CHAPTER_IDEEN.slot, { fromPalette: true }) },
  { key: 'action.pageAblage',     kind: 'action', group: 'app', labelKey: 'palette.action.pageAblage', descKey: 'palette.action.pageAblage.desc', requiresPageAside: 'ablage',
    aliases: ['ablage','stash','zwischenablage','ausgeschnitten','gestrichen','passage','passagen','aufheben','parking lot','cuts'], run: (root) => root.openAblageAnywhere() },
  { key: 'action.pageReference',  kind: 'action', group: 'app', labelKey: 'palette.action.pageReference', descKey: 'palette.action.pageReference.desc', requiresPageAside: 'reference',
    aliases: ['referenz','referenz-panel','reference','nachschlagen','begleitpanel','verwandt','look up'], run: (root) => root.openPageAsideFromKeyboard('reference', { fromPalette: true }) },
  { key: 'action.pageKontinuitaet', kind: 'action', group: 'app', labelKey: 'palette.action.pageKontinuitaet', descKey: 'palette.action.pageKontinuitaet.desc', requiresPageAside: 'kontinuitaet',
    aliases: ['kontinuität','kontinuitaet','befunde','widerspruch','widersprüche','logikfehler','continuity','contradiction','findings'], run: (root) => root.openPageAsideFromKeyboard('kontinuitaet', { fromPalette: true }) },
  { key: 'action.pagePeek',       kind: 'action', group: 'app', labelKey: 'sectionPeek.title', descKey: 'palette.action.pagePeek.desc', requiresPageAside: 'peek',
    aliases: ['daneben','nebeneinander','zweiter abschnitt','split','geteilt','vergleichen','nachlesen','side by side','peek','second section'], run: (root) => root.openPageAsideFromKeyboard('peek', { fromPalette: true }) },
  { key: 'action.lastAside',      kind: 'action', group: 'app', labelKey: 'palette.action.lastAside', descKey: 'palette.action.lastAside.desc', requiresPageAside: 'ideen',
    aliases: ['letzte leiste','zurück','wechseln','panel','leiste','last panel','switch'], run: (root) => root.goLastAside() },
  { key: 'action.asideZoom',      kind: 'action', group: 'app', labelKey: 'palette.action.asideZoom', descKey: 'palette.action.asideZoom.desc', requiresPageAside: 'zoom', aliases: ['zoom','gross','breit','leiste','vergrössern','maximieren','panel','wide','enlarge'], run: (root) => root.toggleAsideZoom() },
  { key: 'action.asideSwap',      kind: 'action', group: 'app', labelKey: 'palette.action.asideSwap', descKey: 'palette.action.asideSwap.desc', requiresPageAside: 'swap', aliases: ['tauschen','oben','unten','leiste','verschieben','swap','top','bottom','panel'], run: (root) => root.swapAsides() },
  { key: 'action.asideClose',     kind: 'action', group: 'app', labelKey: 'palette.action.asideClose', descKey: 'palette.action.asideClose.desc', requiresPageAside: 'column', aliases: ['leiste','spalte','schliessen','zu','platz','ausblenden','close','hide','panel','column'], run: (root) => root.closeAsideColumn() },
  { key: 'action.sidebarToggle',  kind: 'action', group: 'app', labelKey: 'palette.action.sidebarToggle', descKey: 'palette.action.sidebarToggle.desc', requiresBook: true,
    aliases: ['seitenbaum','baum','inhalt','seitenleiste','ausblenden','einblenden','platz','sidebar','tree','hide'], run: (root) => root.toggleSidebar() },
  { key: 'action.myStats',        kind: 'action', group: 'app', labelKey: 'mystats.title',           descKey: 'mystats.desc',
    aliases: ['statistik','stats','gesamt','zeichen','wörter','woerter','words','total','schreibstatistik','overview','profil','jobs','laufzeit','tokens','kosten'], run: (root) => { root.toggleMyStatsCard(); } },
  { key: 'action.myBooks',        kind: 'action', group: 'app', labelKey: 'mybooks.title',           descKey: 'mybooks.desc',
    aliases: ['buecher','bücher','books','regal','shelf','verwaltung','manage','pin','anheften','archiv','archive','archivieren','fertig','finished','uebersicht','übersicht','bibliothek','library'], run: (root) => { root.toggleMyBooksCard(); } },
  { key: 'action.autorenprofil',  kind: 'action', group: 'app', labelKey: 'autorenprofil.title',      descKey: 'autorenprofil.desc',
    aliases: ['autorenprofil','autor','stil','stilentwicklung','entwicklung','schreibstil','stimme','voice','style','author'], run: (root) => { root.toggleAutorenprofilCard(); } },
  { key: 'action.expose',         kind: 'action', group: 'app', labelKey: 'palette.action.expose',    descKey: 'palette.action.expose.desc',
    // Liste = EXPOSE_HIDDEN_BUCHTYPEN (prompts/expose.js); die Registry bleibt
    // importfrei, Gleichheit gegated durch tests/unit/expose-prompt.test.mjs.
    requiresBook: true, minRole: 'editor', hiddenForBuchtyp: ['lyrik', 'tagebuch', 'journalismus'],
    aliases: ['exposé','expose','synopse','synopsis','klappentext','blurb','logline','pitch','agentur','verlag','bewerbung'],
    run: async () => { (await import('../book/book-settings/open-tab.js')).openBookSettingsTab('expose'); } },
  // Direktsprung auf einen Reiter der Bucheinstellungen (Exposé: `action.expose`;
  // `sync` nur bei Blogs). `searchOnly`: erst mit Query, nicht in der leeren Palette.
  ...[
    ['book',        ['buch','titel','title','sprache','language','buchtyp']],
    ['goals',       ['status','ziele','goals','tagesziel','zielumfang','deadline','abgabe','abgeschlossen','fertig','statistik']],
    ['context',     ['kontext','stil','style','stilprofil','zitierstil','handlungsjahr','gendern','gender','anrede','mundart','dialekt']],
    // Liste = SCHULWEG_OHNE_BUCHTYPEN (school-path.js), gegated in buchtyp-drift.test.mjs.
    ['school',      ['schule','schulsystem','schulweg','schullaufbahn','klasse','school'], { hiddenForBuchtyp: ['sachbuch','wissenschaft','essay','lyrik','blog','journalismus'] }],
    ['sources',     ['quellen','literatur','bibliography','zitieren']],
    ['share',       ['teilen','share','link','freigabe','leser','reader']],
    ['publication', ['publikation','veröffentlichung','publish','klappentext','blurb','isbn','verlag','publisher','cover','vita','autorname']],
    ['series',      ['reihe','serie','band','volume']],
    ['sync',        ['wordpress','hubspot','blog','sync'], { requiresBuchtyp: 'blog' }],
    ['danger',      ['gefahrenzone','löschen','loeschen','delete','danger']],
  ].map(([tab, aliases, extra]) => ({
    key: 'action.bookSettings.' + tab, kind: 'action', group: 'app',
    labelKey: 'palette.action.bookSettingsTab.' + tab, descKey: 'palette.action.bookSettingsTab.desc',
    requiresBook: true, minRole: 'editor', searchOnly: true, ...extra,
    aliases: ['bucheinstellungen','einstellungen','settings', ...aliases],
    run: async () => { (await import('../book/book-settings/open-tab.js')).openBookSettingsTab(tab); },
  })),
  // Direktsprung auf einen Reiter des PDF-Exports. `apparat`/`cover` sind
  // Experten-Reiter; der Sprung schaltet dafür in den Experten-Modus
  // (pdf-export-ui.js#_applyTab).
  ...[
    ['layout',      ['format','papier','paper','satzspiegel','ränder','margins','trim','beschnitt']],
    ['font',        ['schrift','font','typografie','typography','schriftgrösse','zeilenabstand']],
    ['chapter',     ['kapitel','chapter','überschrift','heading','initiale']],
    ['pagination',  ['seitenzahl','seitenzahlen','page numbers','kopfzeile','header','kolumnentitel','paginierung']],
    ['frontmatter', ['titelei','inhaltsverzeichnis','toc','contents','impressum','widmung']],
    ['apparat',     ['fussnoten','footnotes','endnoten','apparat','tabellen','notes']],
    ['cover',       ['cover','umschlag','buchrücken','spine','rückseite']],
    ['print',       ['druck','print','pdf/x','pdfa','beschnittzugabe','bleed','auflösung']],
  ].map(([tab, aliases]) => ({
    key: 'action.pdfExport.' + tab, kind: 'action', group: 'app',
    labelKey: 'palette.action.pdfExportTab.' + tab, descKey: 'palette.action.pdfExportTab.desc',
    requiresBook: true, minRole: 'viewer', hiddenForBuchtyp: ['journalismus'], searchOnly: true,
    aliases: ['pdf','export', ...aliases],
    run: () => _openCardWith('PDF_EXPORT_TAB', tab, 'showPdfExportCard', 'togglePdfExportCard'),
  })),
  // Direktsprung auf einen Reiter von «Mein Profil». `ai`/`dict` nur, wenn der
  // Dienst dahinter läuft (wie user-settings-card.js#_tabAvailable).
  ...[
    ['general', ['allgemein','general','sprache','language','oberfläche','buchtyp','fokus','focus','schreibziel','goal','offline']],
    ['devices', ['geräte','devices','token','mac','macos','client','app','apps','android','erweiterung','extension','chrome','download']],
    ['ai',      ['ki','ai','api','api-key','schlüssel','key','claude','openai','zugang','kosten'], { requiresConfig: 'userAiAccessEnabled' }],
    ['dict',    ['wörterbuch','dictionary','rechtschreibung','spellcheck','languagetool'], { requiresConfig: 'languagetoolEnabled' }],
    ['rules',   ['regeln','rules','ausgeschaltet','disabled','einschalten','enable','stilmarkierung','style marks','languagetool']],
    ['learning', ['lernstand','learning','active learning','semantik','semantic','bewertungen','ratings','feedback','daumen']],
    ['danger',  ['gefahrenzone','konto','account','löschen','loeschen','delete','danger']],
  ].map(([tab, aliases, extra]) => ({
    key: 'action.userSettings.' + tab, kind: 'action', group: 'app',
    labelKey: 'palette.action.userSettingsTab.' + tab, descKey: 'palette.action.userSettingsTab.desc',
    searchOnly: true, ...extra,
    aliases: ['profil','profile','einstellungen','settings', ...aliases],
    run: () => _openCardWith('USER_SETTINGS_TAB', tab, 'showUserSettingsCard', 'toggleUserSettingsCard'),
  })),
  { key: 'action.changelog',      kind: 'action', group: 'app', labelKey: 'palette.action.changelog', descKey: 'palette.action.changelog.desc',
    aliases: ['changelog','neu','neuigkeiten','news','what\'s new','version','release','updates'],
    run: () => _openCardWith('HELP_TAB', 'changelog', 'showHelpCard', 'toggleHelpCard') },
  { key: 'action.closeAll',       kind: 'action', group: 'app', labelKey: 'palette.action.closeAll',  descKey: 'palette.action.closeAll.desc',
    aliases: ['esc','dismiss','reset','schliessen'], run: (root) => root.closeAllCards() },
  { key: 'action.komplett',       kind: 'action', group: 'app', labelKey: 'palette.action.komplett',  descKey: 'palette.action.komplett.desc',
    requiresBook: true, minRole: 'editor', hiddenForBuchtyp: KOMPLETT_HIDDEN_BUCHTYPEN,
    aliases: ['analyse','vollanalyse','reload','aktualisieren','refresh','komplett'], run: (root) => { root.alleAktualisieren(); } },
  { key: 'action.swReload',       kind: 'action', group: 'app', labelKey: 'palette.action.swReload',  descKey: 'palette.action.swReload.desc',
    aliases: ['cache','update','refresh','sw','service-worker','neu-laden'],
    run: () => {
      navigator.serviceWorker?.getRegistration?.().then(reg => reg?.unregister?.()).finally(() => location.reload(true));
    } },
  { key: 'action.logout',         kind: 'action', group: 'app', labelKey: 'palette.action.logout',    descKey: 'palette.action.logout.desc',
    aliases: ['signout','abmelden','exit'],
    run: async (root) => {
      // Caches via Root-logout-Pfad dropen, falls SW aktiv. Danach immer redirect.
      try { await root.logout({ preventDefault() {} }); } catch {}
      location.href = '/auth/logout';
    } },
];

// Alle Hauptkarten mit Exklusivitäts-Verhalten. Superset von FEATURES
// (enthält zusätzlich nicht-Palette-Karten wie kapitelReview und userSettings,
// die via Seitenbaum bzw. Avatar-Menu geöffnet werden, aber dieselbe „eine Karte
// gleichzeitig"-Regel folgen). Wird von `_closeOtherMainCards`, `resetView`,
// `_maybeOpenBookOverview` und vom generischen `_toggleCardGeneric` in
// [public/js/app/app-view/_shared.js](public/js/app/app-view/_shared.js)
// gelesen — neue Hauptkarte braucht nur einen Eintrag hier, die View-Logik
// bleibt drift-frei.
//
// Felder:
//   `key`     – Argument für `_closeOtherMainCards(keep)` + `card:refresh`-detail.name.
//   `flag`    – Show-State-Flag am Root.
//   `toggle`  – Methodenname am Root. `_toggleCardGeneric` generiert die Methode aus
//               diesem Eintrag (Alpine-spread-fähig), Aufrufer (Template, Hash-
//               Router, Palette) rufen sie wie eine handgeschriebene Methode.
//   `bespoke` – true: keine Generierung, die Methode lebt in einem anderen
//               Modul (z.B. kapitelReview, oder bewusst gesonderte Logik).
//   `hash`    – Adresse `#book/<id>/<hash>[/<reiter>]`, `topHash` ohne Buch: `#<topHash>`; Admin: `admin.slug`.
//               Der Hash-Router liest sie hier; nur Eigenlogik (Einzel-Permalink) steht in app-hash-router/.
//   `onReclick` – 'close' (default) schliesst die Karte beim 2. Klick;
//                 'refresh' dispatcht `card:refresh` und lässt sie offen.
//   `usageLabel` – i18n-Key fuer die Nutzungsmessung (Admin «Verhalten»), nur bei
//                Karten ohne Palette-Eintrag in FEATURES (Avatar-Menu, Seitenbaum);
//                Admin-Karten nehmen `admin.title`. Siehe CARD_ONLY_USAGE.
//   `refreshName` – Override für `card:refresh`-detail.name, falls die Sub-
//                Komponente einen anderen Listener-Namen verwendet als der
//                Karten-Key (z.B. key='figures' aber Sub hört auf 'figuren').
//                Default: `key`.
//   `requiresBook` – true: ohne `selectedBookId` öffnet die Karte nicht.
//   `loadDeps` – Pre-Open-Bedingungen: `{ method, skipIfNonEmpty }`. Wird
//                `this[method](selectedBookId)` aufgerufen, wenn
//                `this[skipIfNonEmpty]` leer ist. Wird nach `flag = true`
//                gestartet (Karte sichtbar, Daten laden im Hintergrund),
//                aber awaited — damit der Aufruf-Promise erst nach Daten resolve't.
//   `auditEvent` – Event-Name für `logAuditEvent` nach dem Öffnen (`book`-Detail).
//   `partial` – Name des HTML-Partials (ohne Endung), das die Karte hostet.
//                Wird vor `flag = true` lazy via `_ensurePartial` geladen.
//                Bespoke-Toggles ohne dieses Feld lazy-laden selbst.
export const EXCLUSIVE_CARDS = [
  { key: 'bookOverview',   flag: 'showBookOverviewCard',   toggle: 'toggleBookOverviewCard',   hash: 'uebersicht', onReclick: 'refresh', requiresBook: true, partial: 'bookoverview' },
  { key: 'bookReview',     flag: 'showBookReviewCard',     toggle: 'toggleBookReviewCard',     hash: 'bewertung', onReclick: 'refresh', partial: 'buchreview' },
  { key: 'kapitelReview',  flag: 'showKapitelReviewCard',  toggle: 'toggleKapitelReviewCard',  hash: 'kapitel', bespoke: true, usageLabel: 'kapitelReview.title', partial: 'kapitelreview' },
  { key: 'figures',        flag: 'showFiguresCard',        toggle: 'toggleFiguresCard',        hash: 'figuren', onReclick: 'refresh', refreshName: 'figuren', partial: 'figuren', hiddenForBuchtyp: ['journalismus'] },
  { key: 'figurWerkstatt', flag: 'showFigurWerkstattCard', toggle: 'toggleFigurWerkstattCard', hash: 'werkstatt', onReclick: 'refresh', requiresBook: true, partial: 'figur-werkstatt', hiddenForBuchtyp: ['journalismus', 'tagebuch'] },
  { key: 'szenen',         flag: 'showSzenenCard',         toggle: 'toggleSzenenCard',         hash: 'szenen', onReclick: 'refresh', partial: 'szenen', hiddenForBuchtyp: ['journalismus', 'tagebuch'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }, { method: 'loadOrte', skipIfNonEmpty: 'orte' }] },
  { key: 'ereignisse',     flag: 'showEreignisseCard',     toggle: 'toggleEreignisseCard',     hash: 'ereignisse', onReclick: 'refresh', partial: 'ereignisse', hiddenForBuchtyp: ['journalismus'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }] },
  { key: 'plot',           flag: 'showPlotCard',           toggle: 'togglePlotCard',           hash: 'plot', onReclick: 'refresh', requiresBook: true, partial: 'plot', hiddenForBuchtyp: ['journalismus', 'tagebuch'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }] },
  { key: 'motiv',          flag: 'showMotivCard',          toggle: 'toggleMotivCard',          hash: 'motiv', onReclick: 'refresh', requiresBook: true, partial: 'motiv', hiddenForBuchtyp: ['journalismus'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }] },
  { key: 'weltfakten',     flag: 'showWorldFactsCard',     toggle: 'toggleWorldFactsCard',     hash: 'fakten', onReclick: 'refresh', partial: 'world-facts', hiddenForBuchtyp: ['journalismus'] },
  { key: 'recherche',      flag: 'showRechercheCard',      toggle: 'toggleRechercheCard',      hash: 'recherche', onReclick: 'refresh', requiresBook: true, partial: 'recherche' },
  { key: 'ideenBoard',     flag: 'showIdeenBoardCard',     toggle: 'toggleIdeenBoardCard',     hash: 'ideen', onReclick: 'refresh', requiresBook: true, partial: 'ideen-board' },
  { key: 'sources',        flag: 'showSourcesCard',        toggle: 'toggleSourcesCard',        hash: 'quellen', onReclick: 'refresh', requiresBook: true, partial: 'sources' },
  { key: 'bookStats',      flag: 'showBookStatsCard',      toggle: 'toggleBookStatsCard',      hash: 'stats', onReclick: 'close', partial: 'bookstats' },
  { key: 'stil',           flag: 'showStilCard',           toggle: 'toggleStilCard',           hash: 'stil', onReclick: 'close', partial: 'stil-heatmap' },
  { key: 'fehlerHeatmap',  flag: 'showFehlerHeatmapCard',  toggle: 'toggleFehlerHeatmapCard',  hash: 'fehler', onReclick: 'close', partial: 'fehler-heatmap' },
  { key: 'buchlandkarte',  flag: 'showBuchlandkarteCard',  toggle: 'toggleBuchlandkarteCard',  hash: 'landkarte', onReclick: 'close', requiresBook: true, partial: 'buchlandkarte' },
  { key: 'wortschatz',     flag: 'showWortschatzCard',     toggle: 'toggleWortschatzCard',     hash: 'wortschatz', onReclick: 'refresh', requiresBook: true, partial: 'wortschatz' },
  { key: 'struktur',       flag: 'showStrukturCard',       toggle: 'toggleStrukturCard',       hash: 'struktur', onReclick: 'refresh', requiresBook: true, requiresBuchtyp: JOURNALISTIC_BUCHTYPEN, partial: 'struktur' },
  { key: 'titelwerkstatt', flag: 'showTitelwerkstattCard', toggle: 'toggleTitelwerkstattCard', hash: 'titel', onReclick: 'refresh', requiresBook: true, requiresBuchtyp: JOURNALISTIC_BUCHTYPEN, partial: 'titelwerkstatt' },
  { key: 'bookChat',       flag: 'showBookChatCard',       toggle: 'toggleBookChatCard',       hash: 'chat', onReclick: 'refresh', requiresBook: true, auditEvent: 'bookChatOpened', partial: 'chat' },
  { key: 'orte',           flag: 'showOrteCard',           toggle: 'toggleOrteCard',           hash: 'orte', onReclick: 'refresh', partial: 'orte', hiddenForBuchtyp: ['journalismus'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }] },
  { key: 'songs',          flag: 'showSongsCard',          toggle: 'toggleSongsCard',          hash: 'songs', onReclick: 'refresh', partial: 'songs', hiddenForBuchtyp: ['journalismus'],
    loadDeps: [{ method: 'loadFiguren', skipIfNonEmpty: 'figuren' }] },
  { key: 'kontinuitaet',   flag: 'showKontinuitaetCard',   toggle: 'toggleKontinuitaetCard',   hash: 'kontinuitaet', onReclick: 'refresh', partial: 'kontinuitaet', requiresCloudModel: true, hiddenForBuchtyp: ['journalismus'] },
  { key: 'erzaehlprofil',  flag: 'showErzaehlprofilCard',  toggle: 'toggleErzaehlprofilCard',  hash: 'erzaehlprofil', onReclick: 'refresh', partial: 'erzaehlprofil', requiresCloudModel: true, hiddenForBuchtyp: ['journalismus'] },
  { key: 'tagebuchRueckblick', flag: 'showTagebuchRueckblickCard', toggle: 'toggleTagebuchRueckblickCard', hash: 'rueckblick', onReclick: 'refresh', requiresBook: true, requiresBuchtyp: 'tagebuch', partial: 'tagebuch-rueckblick' },
  { key: 'bookSettings',   flag: 'showBookSettingsCard',   toggle: 'toggleBookSettingsCard',   hash: 'einstellungen', onReclick: 'close', partial: 'book-settings' },
  { key: 'userSettings',   flag: 'showUserSettingsCard',   toggle: 'toggleUserSettingsCard',   topHash: 'profil', onReclick: 'close', usageLabel: 'profile.title', partial: 'user-settings' },
  { key: 'myStats',        flag: 'showMyStatsCard',        toggle: 'toggleMyStatsCard',        topHash: 'meine-statistik', onReclick: 'close', usageLabel: 'mystats.title', partial: 'my-stats' },
  { key: 'myBooks',        flag: 'showMyBooksCard',        toggle: 'toggleMyBooksCard',        topHash: 'meine-buecher', onReclick: 'refresh', usageLabel: 'mybooks.title', partial: 'my-books' },
  { key: 'autorenprofil',  flag: 'showAutorenprofilCard',  toggle: 'toggleAutorenprofilCard',  topHash: 'autorenprofil', onReclick: 'refresh', usageLabel: 'autorenprofil.title', partial: 'autorenprofil' },
  { key: 'adminUsers',     flag: 'showAdminUsersCard',     toggle: 'toggleAdminUsersCard',     onReclick: 'close', partial: 'admin-users',
    admin: { slug: 'users', label: 'admin.home.usersLabel', title: 'admin.users.title', desc: 'tile.adminUsers.desc' } },
  { key: 'adminSettings',  flag: 'showAdminSettingsCard',  toggle: 'toggleAdminSettingsCard',  onReclick: 'close', partial: 'admin-settings',
    admin: { slug: 'settings', label: 'admin.home.settingsLabel', title: 'admin.settings.title', desc: 'tile.adminSettings.desc' } },
  { key: 'adminUsage',     flag: 'showAdminUsageCard',     toggle: 'toggleAdminUsageCard',     onReclick: 'close', partial: 'admin-usage',
    admin: { slug: 'usage', label: 'admin.home.usageLabel', title: 'admin.usage.title', desc: 'tile.adminUsage.desc' } },
  { key: 'adminCategories',flag: 'showAdminCategoriesCard',toggle: 'toggleAdminCategoriesCard',onReclick: 'close', partial: 'admin-categories',
    admin: { slug: 'categories', label: 'admin.home.categoriesLabel', title: 'admin.categories.title', desc: 'tile.adminCategories.desc' } },
  { key: 'adminBooks',     flag: 'showAdminBooksCard',     toggle: 'toggleAdminBooksCard',     onReclick: 'close', partial: 'admin-books',
    admin: { slug: 'books', label: 'admin.home.booksLabel', title: 'admin.books.title', desc: 'tile.adminBooks.desc' } },
  { key: 'adminLogs',      flag: 'showAdminLogsCard',      toggle: 'toggleAdminLogsCard',      onReclick: 'close', partial: 'admin-logs',
    admin: { slug: 'logs', label: 'admin.home.logsLabel', title: 'admin.logs.title', desc: 'tile.adminLogs.desc' } },
  { key: 'adminParseFails',flag: 'showAdminParseFailsCard',toggle: 'toggleAdminParseFailsCard',onReclick: 'close', partial: 'admin-parse-fails',
    admin: { slug: 'parse-fails', label: 'admin.home.parseFailsLabel', title: 'admin.parseFails.title', desc: 'tile.adminParseFails.desc' } },
  { key: 'adminJsErrors',  flag: 'showAdminJsErrorsCard',  toggle: 'toggleAdminJsErrorsCard',  onReclick: 'close', partial: 'admin-js-errors',
    admin: { slug: 'js-errors', label: 'admin.home.jsErrorsLabel', title: 'admin.jsErrors.title', desc: 'tile.adminJsErrors.desc' } },
  { key: 'adminDevices',   flag: 'showAdminDevicesCard',   toggle: 'toggleAdminDevicesCard',   onReclick: 'refresh', partial: 'admin-devices',
    admin: { slug: 'devices', label: 'admin.home.devicesLabel', title: 'admin.devices.title', desc: 'tile.adminDevices.desc' } },
  { key: 'adminBackup',    flag: 'showAdminBackupCard',    toggle: 'toggleAdminBackupCard',    onReclick: 'refresh', partial: 'admin-backup',
    admin: { slug: 'backup', label: 'admin.home.backupLabel', title: 'admin.backup.title', desc: 'tile.adminBackup.desc' } },
  { key: 'finetuneExport', flag: 'showFinetuneExportCard', toggle: 'toggleFinetuneExportCard', hash: 'finetune', onReclick: 'close', partial: 'finetune-export' },
  { key: 'snapshots',      flag: 'showSnapshotsCard',      toggle: 'toggleSnapshotsCard',      hash: 'fassungen', onReclick: 'refresh', requiresBook: true, partial: 'snapshots' },
  { key: 'export',         flag: 'showExportCard',         toggle: 'toggleExportCard',         hash: 'export', onReclick: 'close', partial: 'export' },
  { key: 'pdfExport',      flag: 'showPdfExportCard',      toggle: 'togglePdfExportCard',      hash: 'pdf', onReclick: 'close', partial: 'pdf-export', hiddenForBuchtyp: ['journalismus'] },
  { key: 'epubExport',     flag: 'showEpubExportCard',     toggle: 'toggleEpubExportCard',     hash: 'epub', onReclick: 'close', partial: 'epub-export', hiddenForBuchtyp: ['journalismus'] },
  { key: 'docxExport',     flag: 'showDocxExportCard',     toggle: 'toggleDocxExportCard',     hash: 'docx', onReclick: 'close', partial: 'docx-export' },
  { key: 'folderImport',   flag: 'showFolderImportCard',   toggle: 'toggleFolderImportCard',   topHash: 'import', onReclick: 'close', partial: 'folder-import' },
  { key: 'bookOrganizer',  flag: 'showBookOrganizerCard',  toggle: 'toggleBookOrganizerCard',  hash: 'organize', onReclick: 'close', requiresBook: true, partial: 'buchorganizer' },
  { key: 'bookEditor',     flag: 'showBookEditorCard',     toggle: 'toggleBookEditorCard',     hash: 'bucheditor', onReclick: 'close', requiresBook: true, partial: 'book-editor' },
  { key: 'search',         flag: 'showSearchCard',         toggle: 'toggleSearchCard',         onReclick: 'refresh', partial: 'search' },
  { key: 'shareLinks',     flag: 'showShareLinksCard',     toggle: 'toggleShareLinksCard',     hash: 'share', onReclick: 'refresh', requiresBook: true, partial: 'share-links' },
  { key: 'submissions',    flag: 'showSubmissionsCard',    toggle: 'toggleSubmissionsCard',    hash: 'einreichungen', onReclick: 'refresh', requiresBook: true, partial: 'submissions' },
  { key: 'druckreife',     flag: 'showDruckreifeCard',     toggle: 'toggleDruckreifeCard',     hash: 'druckreife', onReclick: 'refresh', requiresBook: true, partial: 'druckreife' },
  { key: 'help',           flag: 'showHelpCard',           toggle: 'toggleHelpCard',           topHash: 'hilfe', onReclick: 'close', partial: 'help' },
  { key: 'onboarding',     flag: 'showOnboardingCard',     toggle: 'toggleOnboardingCard',     topHash: 'erste-schritte', onReclick: 'refresh', partial: 'onboarding' },
];

// Admin-Karten: `admin` traegt Hash-Segment (`#admin/<slug>`) und die i18n-
// Keys der Kachel auf der Admin-Startseite (admin-home.html). Startseite,
// Hash-Router (app-hash-router/apply.js + build.js) und der Admin-Gate im
// Karten-Toggle (_toggleCardGeneric) lesen ausschliesslich diese Liste — eine
// neue Admin-Karte bekommt hier ihr `admin`-Feld, sonst nirgends etwas.
export const ADMIN_CARDS = EXCLUSIVE_CARDS.filter(c => c.admin);

// Hauptkarten ohne Palette-Eintrag in FEATURES (Avatar-Menu, Seitenbaum, Admin):
// die Nutzungsmessung zaehlt auch sie (`card.open`/`card.close`), sie landen
// aber nicht in der Recency-Liste der Palette.
const _featureFlags = new Set(FEATURES.map(f => f.flag).filter(Boolean));
export const CARD_ONLY_USAGE = EXCLUSIVE_CARDS
  .filter(c => !_featureFlags.has(c.flag))
  .map(c => ({ key: c.key, flag: c.flag, labelKey: c.usageLabel || c.admin?.title || null }));

// Gruppen in Anzeige-Reihenfolge (Palette-Sektionen, Hilfe-Katalog).
// `analysis` = Statistik & Analyse: messende Buch-Auswertungen ohne KI-Urteil
// (Buchstatistik, Stil-Heatmap, Fehler-Heatmap, Wortschatz). `review` behält die
// urteilenden Karten (Bewertung, Kontinuität, Redundanz, Erzählprofil …). Die
// Buchübersicht bleibt in `tools` — sie ist die Startseite, keine Auswertung.
// Meine Statistik/Autorenprofil sind user-weite Aktionen und bleiben in `app`.
export const FEATURE_GROUPS = ['review', 'analysis', 'world', 'manuscript', 'export', 'tools', 'app'];

export const GROUP_LABEL_KEY = {
  review:     'tile.group.review',
  analysis:   'tile.group.analysis',
  world:      'tile.group.world',
  manuscript: 'tile.group.manuscript',
  export:     'tile.group.export',
  tools:      'tile.group.tools',
  app:        'palette.group.app',
};

const ALL = [...FEATURES, ...ACTIONS];
const BY_KEY = new Map(ALL.map(f => [f.key, f]));

export function featureByKey(key) {
  return BY_KEY.get(key) || null;
}

// Default-Set für neuen User ohne Tracking-Daten.
export const DEFAULT_RECENT_KEYS = ['review', 'figuren', 'bookchat'];

/** Ist die Karte fuer diesen Buchtyp ausgeblendet? Zentraler Helper, damit die
 *  drei Gates (Palette-Sichtbarkeit, Verfuegbarkeit, Toggle) dieselbe Antwort
 *  geben. */
export function hiddenForBuchtyp(feature, buchtyp) {
  return !!(buchtyp && feature?.hiddenForBuchtyp?.includes(buchtyp));
}

/** Passt der Buchtyp zu `requiresBuchtyp`? Das Feld nimmt einen einzelnen Key
 *  ODER eine Liste — der Titelapparat gilt fuer 'journalismus' UND 'blog', die
 *  Tagebuch-Rueckschau nur fuer 'tagebuch'. Ohne Angabe passt jeder Typ.
 *
 *  Eigener Helper statt eines `===` an drei Stellen: die drei Gates
 *  (Palette-Sichtbarkeit, Verfuegbarkeit, Toggle) muessen dieselbe Antwort
 *  geben, sonst zeigt die Palette eine Karte, die der Toggle verweigert. */
export function matchesRequiredBuchtyp(feature, buchtyp) {
  const req = feature?.requiresBuchtyp;
  if (!req) return true;
  return Array.isArray(req) ? req.includes(buchtyp) : req === buchtyp;
}

// `$store.config`-Flags, an denen Einträge hängen — die Palette liest genau
// diese in ihren Kontext, ein neues `requiresConfig` braucht keine zweite Stelle.
export const REQUIRED_CONFIG_FLAGS = [...new Set(ALL.map(f => f.requiresConfig).filter(Boolean))];

/** Die `requiresConfig`-Flags aus `$store.config` — Kontext für Palette und Hilfe. */
export function configFlags() {
  const store = (typeof window !== 'undefined' && window.Alpine?.store('config')) || {};
  return Object.fromEntries(REQUIRED_CONFIG_FLAGS.map(k => [k, !!store[k]]));
}

/** Laufzeit-Kontext für isFeatureAvailable & Co. — eine Quelle für die
 *  Command-Palette und die Werkzeug-Kachel der Buch-Übersicht, damit beide
 *  dieselben Karten anbieten. */
export function featureCtx() {
  const root = window.__app || {};
  const nav = window.Alpine.store('nav');
  return {
    selectedBookId: nav.selectedBookId,
    hasBooks: (nav.books || []).length > 0,
    pages: nav.pages,
    bookRole: root.currentBookRole || null,
    buchtyp: (typeof root.currentBuchtyp === 'function' ? root.currentBuchtyp() : null) || null,
    cloudModelEffective: (window.Alpine.store('config')?.effectiveProviderClass || 'cloud') === 'cloud',
    config: configFlags(),
    // Leiste neben dem Notebook-Editor (action.page*); die Ablage gibt es mit Buch überall.
    pageAside: Object.fromEntries([...ASIDE_SLOTS, CHAPTER_IDEEN.slot, 'ablage'].map(s => [s, s === 'ablage' ? !!nav.selectedBookId && !root.focusActive : !!root.canOpenPageAside?.(s)]).concat(Object.entries(root.asideOperations?.() || { zoom: false, swap: false, column: false }))),
  };
}
export function configSatisfied(feature, config) {
  return !feature?.requiresConfig || !!config?.[feature.requiresConfig];
}

export function isFeatureAvailable(feature, ctx) {
  if (!feature) return false;
  if (!configSatisfied(feature, ctx.config)) return false;
  if (feature.requiresBook && !ctx.selectedBookId) return false;
  if (feature.requiresPages && !(ctx.pages && ctx.pages.length > 0)) return false;
  if (!matchesRequiredBuchtyp(feature, ctx.buchtyp)) return false;
  if (hiddenForBuchtyp(feature, ctx.buchtyp)) return false;
  if (feature.requiresCloudModel && !ctx.cloudModelEffective) return false;
  return true;
}

// Grund-Key für Disabled-Tooltip / Toast.
export function unavailabilityReasonKey(feature, ctx) {
  if (!feature) return null;
  // Ohne ein einziges Buch gibt es nichts zu wählen — dann heisst der Weg «anlegen».
  if (!configSatisfied(feature, ctx.config)) return 'palette.disabled.needService';
  if (feature.requiresBook && !ctx.selectedBookId) return ctx.hasBooks === false ? 'palette.disabled.needFirstBook' : 'palette.disabled.needBook';
  if (feature.requiresPages && !(ctx.pages && ctx.pages.length > 0)) return 'palette.disabled.needPages';
  if (!matchesRequiredBuchtyp(feature, ctx.buchtyp)) return 'palette.disabled.needBook';
  if (feature.requiresCloudModel && !ctx.cloudModelEffective) return 'palette.disabled.needCloudModel';
  if (feature.minRole && ctx.bookRole && !hasMinRole(ctx.bookRole, feature.minRole)) return 'palette.disabled.insufficientRole';
  return null;
}

// Rolle-Hierarchie: viewer < lektor < editor < owner.
// SSoT für Frontend-Visibility-Checks (Quick-Pills, Command-Palette, Seitenbaum).
// Server-Guard ist autoritativ (lib/acl.js), das hier ist UX.
export const ROLE_RANK = { viewer: 1, lektor: 2, editor: 3, owner: 4 };

export function hasMinRole(actual, required) {
  if (!required) return true;
  if (!actual) return false;
  const a = ROLE_RANK[actual] || 0;
  const r = ROLE_RANK[required] || 0;
  return a >= r;
}

// Filter `features` aufs sichtbare Subset für eine Buchrolle. Cards ohne
// `minRole` sind nur für editor+ sichtbar (defensive: kein impliziter Viewer).
// `buchtyp` (optional): blendet `requiresBuchtyp`-Cards aus, deren Typ nicht passt,
// und `hiddenForBuchtyp`-Cards, deren Typ genannt ist.
// `cloudModelEffective` (optional, Default true): blendet `requiresCloudModel`-Cards
// aus, wenn der effektive Provider nicht der Klasse `cloud` angehört
// (Kontinuität/Erzählprofil).
export function featuresVisibleFor(features, role, buchtyp = null, cloudModelEffective = true) {
  const byBuchtyp = (f) => matchesRequiredBuchtyp(f, buchtyp) && !hiddenForBuchtyp(f, buchtyp);
  const byCloud = (f) => !f.requiresCloudModel || cloudModelEffective;
  if (!role) return features.filter(f => !f.requiresBook && !f.requiresPages && byBuchtyp(f) && byCloud(f));
  return features.filter(f => {
    const min = f.minRole || 'editor';
    return hasMinRole(role, min) && byBuchtyp(f) && byCloud(f);
  });
}

// Sichtbare globale Aktionen. Anders als bei Karten gibt es keinen Rollen-
// Default: eine Aktion ohne `minRole` (Theme, Sprache, Abmelden …) steht jeder
// Rolle offen. Ohne Buch-Rolle (kein Buch gewählt) greifen nur Buchtyp und
// Cloud-Modell — `requiresBook` deaktiviert die Aktion dann, statt sie zu verstecken.
export function actionsVisibleFor(actions, role, buchtyp = null, cloudModelEffective = true) {
  return actions.filter(a => matchesRequiredBuchtyp(a, buchtyp)
    && !hiddenForBuchtyp(a, buchtyp)
    && (!a.requiresCloudModel || cloudModelEffective)
    && (!role || !a.minRole || hasMinRole(role, a.minRole)));
}
