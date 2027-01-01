'use strict';
// Verzeichnis der Verben und Objekte der Oberfläche: welche Aktion wie heisst,
// welches Ding wie heisst, und was stattdessen NICHT dasteht. Einzige Quelle;
// docs/ui-wortschatz.md ist daraus erzeugt (`npm run wortschatz:doc`).
//
// Geprüft wird gegen public/js/i18n/{de,en}.json:
//   tests/unit/ui-wortschatz.test.mjs  (Gate)
//   scripts/hooks/i18n-check.js        (Hinweis beim Schreiben)
// Von Hand: `npm run wortschatz`.
//
// Neues Verb oder Objekt: hier eintragen, mit `wann` als Abgrenzung zum
// Nachbarn. Ausnahme: `AUSNAHMEN`, immer mit Grund.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DOC = 'docs/ui-wortschatz.md';

// ── Verben ───────────────────────────────────────────────────────────────────
// de: Infinitiv am Ende der Beschriftung · en: erlaubte englische Verben ·
// statt: Synonyme, die nicht verwendet werden.
const VERBEN = [
  { gruppe: 'Neu und weg' },
  { de: 'anlegen', en: ['Create', 'New'], wann: 'Du legst ein eigenes, eigenständiges Objekt an: Buch, Kapitel, Abschnitt, Figur, Beat, Motiv, Idee, Quelle, Profil.' },
  { de: 'erstellen', en: ['Create', 'Creating', 'Rebuild'], wann: 'Die App oder die KI produziert etwas: PDF, Exposé, Rückblick, Inhaltsangabe, Link, Token.', statt: ['generieren', 'erzeugen'] },
  { de: 'hinzufügen', en: ['Add'], wann: 'Ein Teil kommt an etwas Bestehendes: Zeile, Schlagwort, Person, Notiz, Knoten.', statt: ['ergänzen'] },
  { de: 'eintragen', en: ['Add', 'Join'], wann: 'Eine Zeile kommt in einen Verlauf, einen Kalender oder eine Liste.' },
  { de: 'festhalten', en: ['Save as'], wann: 'Aus einem Befund oder einer Chat-Antwort wird eine Idee («Als Idee festhalten»).', statt: ['erfassen'] },
  { de: 'löschen', en: ['Delete'], wann: 'Das Objekt ist danach weg.' },
  { de: 'streichen', en: ['Delete', 'Suggestion'], wann: 'Text im Manuskript fällt weg, als Vorschlag eines Lesers: «Stelle streichen».' },
  { de: 'entfernen', en: ['Remove'], wann: 'Etwas wird abgelöst: Verknüpfung, Bild, Zeile, Zugriff. Das Objekt, an dem es hing, bleibt.', statt: ['lösen'] },
  { de: 'leeren', en: ['Clear'], wann: 'Ein Suchfeld oder ein Cache hat danach keinen Inhalt mehr.' },

  { gruppe: 'Ändern' },
  { de: 'bearbeiten', en: ['Edit'], wann: 'Öffnet ein Objekt zum Ändern.' },
  { de: 'ändern', en: ['Change'], wann: 'Setzt einen einzelnen Wert neu, oder ein Chat-Vorschlag ändert ein Objekt.' },
  { de: 'ersetzen', en: ['Replace', 'Replace all', 'replace nothing'], wann: 'Eines kommt an die Stelle des anderen.' },
  { de: 'verwalten', en: ['Manage'], wann: 'Öffnet die Liste, in der du Einträge anlegst, bearbeitest und löschst.', statt: ['pflegen'] },
  { de: 'umbenennen', en: ['Rename'], wann: 'Nur der Name.' },
  { de: 'speichern', en: ['Save'], wann: 'Schreibt deine Eingabe.' },
  { de: 'verwerfen', en: ['Discard', 'Discarding'], wann: 'Ungespeichertes oder ein Vorschlag fällt weg.' },
  { de: 'abbrechen', en: ['Cancel'], wann: 'Beendet eine Eingabe oder einen Lauf ohne Ergebnis.' },
  { de: 'zurücksetzen', en: ['Reset'], wann: 'Zurück auf den Ausgangszustand: Filter, Ansicht, Standardwert.' },
  { de: 'wiederherstellen', en: ['Restore', 'Back up and restore'], wann: 'Ein früherer Stand oder etwas Gelöschtes kommt zurück.' },
  { de: 'wiederholen', en: ['Redo', 'Repeat'], wann: 'Gegenstück zu «Rückgängig».' },
  { de: 'duplizieren', en: ['Duplicate'], wann: 'Eine zweite Ausgabe desselben Objekts in der App.' },
  { de: 'kopieren', en: ['Copy'], wann: 'In die Zwischenablage oder die Ablage.' },

  { gruppe: 'Vorschläge' },
  { de: 'vorschlagen', en: ['Suggest', 'AI: suggest'], wann: 'Die KI oder ein Leser schlägt etwas vor; nichts ist geändert.' },
  { de: 'übernehmen', en: ['Apply', 'Use', 'Carry over'], wann: 'Ein Vorschlag, ein Wert oder ein fremder Stand gilt ab jetzt.', statt: ['akzeptieren'] },
  { de: 'ablehnen', en: ['Decline'], wann: 'Die Anfrage oder der Vorschlag einer anderen Person; sie erfährt es.' },
  { de: 'annehmen', en: ['Accept'], wann: 'Die Zugangsanfrage einer anderen Person.' },

  { gruppe: 'Ansehen und bewegen' },
  { de: 'öffnen', en: ['Open', 'Reopen'], wann: 'Wechselt zu einer Karte, einem Objekt oder einem Dokument.' },
  { de: 'schliessen', en: ['Close'], wann: 'Gegenstück zu «öffnen».' },
  { de: 'beenden', en: ['Exit', 'End', 'Finish', 'Stop'], wann: 'Ein Modus oder ein laufender Vorgang hört auf: Vollbild, Sprint, Vorlesen.', statt: ['stoppen'] },
  { de: 'zeigen', en: ['Show'], wann: 'Springt zu einer Stelle und hebt sie hervor, immer mit Ort: «Im Text zeigen», «Im Board zeigen», «Auf der Karte zeigen».', nurMit: /(?:^|[\s:])(?:Im|In|Auf|im|in|auf)\s/ },
  { de: 'anzeigen', en: ['Show'], wann: 'Lädt oder enthüllt mehr vom selben Inhalt.' },
  { de: 'ansehen', en: ['View', 'See'], wann: 'Öffnet etwas nur zum Lesen.' },
  { de: 'einblenden', en: ['Show'], wann: 'Schaltet einen Teil der Ansicht ein.' },
  { de: 'ausblenden', en: ['Hide'], wann: 'Gegenstück zu «einblenden».', statt: ['verbergen', 'verstecken'] },
  { de: 'aufklappen', en: ['Expand'], wann: 'Klappt eine Gruppe oder Zeile auf.', statt: ['ausklappen'] },
  { de: 'zuklappen', en: ['Collapse'], wann: 'Gegenstück zu «aufklappen».', statt: ['einklappen'] },
  { de: 'springen', en: ['Jump', 'Skip'], wann: 'Rückt den Blick innerhalb derselben Ansicht weiter: Hauptinhalt, Aufnahme. Zu einer Textstelle heisst es «Im Text zeigen».' },
  { de: 'verlassen', en: ['Leave'], wann: 'Du gehst aus einem Editor, einer Reihe oder einer Kette heraus.' },
  { de: 'verschieben', en: ['Move', 'Reschedule'], wann: 'Das Objekt wechselt seinen Platz.' },

  { gruppe: 'Suchen und auswählen' },
  { de: 'suchen', en: ['Search', 'Find', 'Locate', 'Rescan', 'Look for'], wann: 'Jedes Suchfeld («Quelle suchen …») und jeder Suchlauf («Im Text suchen»).', statt: ['durchsuchen', 'aufspüren', 'finden'] },
  { de: 'filtern', en: ['Filter'], wann: 'Schränkt eine sichtbare Liste über feste Kriterien ein. Ein Textfeld heisst «… suchen …».' },
  { de: 'wählen', en: ['Choose'], wann: 'Genau ein Wert aus mehreren: Datei, Kapitel, Farbe.' },
  { de: 'auswählen', en: ['Select'], wann: 'Einträge markieren, um sie gemeinsam zu bearbeiten.' },

  { gruppe: 'Verbinden und ordnen' },
  { de: 'aufheben', en: ['Clear', 'Unpublish', 'Remove'], wann: 'Ein gesetzter Zustand gilt nicht mehr: Auswahl, Zeitraum, Veröffentlichung.' },
  { de: 'markieren', en: ['Mark'], wann: 'Setzt einen Vermerk: «Als erledigt markieren» / «Mark as done».' },
  { de: 'setzen', en: ['Set', 'Add'], wann: 'Gibt einem Feld einen Wert: Stand, Ziel, Fälligkeit, Beleg.' },
  { de: 'sortieren', en: ['Sort'], wann: 'Ändert nur die Reihenfolge der Anzeige.' },
  { de: 'gruppieren', en: ['Group'], wann: 'Ordnet eine Liste unter Zwischenköpfe: «Nach Kapitel gruppieren».' },
  { de: 'einschliessen', en: ['Include'], wann: 'Nimmt etwas in Export oder Auswertung auf.', statt: ['einbinden', 'einbeziehen'] },
  { de: 'ausschliessen', en: ['Exclude'], wann: 'Gegenstück zu «einschliessen».' },
  { de: 'verknüpfen', en: ['Link'], wann: 'Zwei Objekte werden verbunden.' },
  { de: 'zuordnen', en: ['Assign', 'Link', 'Map'], wann: 'Ein Objekt bekommt seinen Platz: Kapitel, Abschnitt, Buch, Besitzer.', statt: ['zuweisen'] },
  { de: 'verbinden', en: ['Connect'], wann: 'Zugang zu einem fremden Dienst (WordPress, HubSpot).' },
  { de: 'trennen', en: ['Disconnect'], wann: 'Gegenstück zu «verbinden».' },
  { de: 'zusammenführen', en: ['Merge'], wann: 'Aus mehreren Objekten wird eines.' },
  { de: 'aufteilen', en: ['Split'], wann: 'Aus einem Objekt werden mehrere.' },
  { de: 'archivieren', en: ['Archive'], wann: 'Legt beiseite, ohne zu löschen. Gegenstück: «Aus dem Archiv holen».' },
  { de: 'teilen', en: ['Share'], wann: 'Gibt anderen Zugang. Nicht für «aufteilen».' },

  { gruppe: 'Rechnen und prüfen' },
  { de: 'starten', en: ['Start', 'Restart', 'Run'], wann: 'Setzt einen benannten Lauf in Gang: «Komplettanalyse starten».' },
  { de: 'prüfen', en: ['Check', 'Fact-check', 'Test'], wann: 'Sucht Fehler oder Widersprüche und meldet Befunde. Wiederholung: «Neu prüfen».' },
  { de: 'testen', en: ['Test'], wann: 'Probiert die Verbindung zu einem Dienst aus.' },
  { de: 'lektorieren', en: ['Copy-edit'], wann: 'Startet das KI-Lektorat.' },
  { de: 'bewerten', en: ['Review', 'Rate'], wann: 'Die KI beurteilt Buch oder Kapitel. Wiederholung: «Neu bewerten».' },
  { de: 'berechnen', en: ['Compute'], wann: 'Kennzahlen ohne KI. Wiederholung: «Neu berechnen».' },
  { de: 'vergleichen', en: ['Compare'], wann: 'Stellt zwei Stände oder Objekte nebeneinander.' },
  { de: 'nachprüfen', en: ['Re-check'], wann: 'Prüft nur einen bestehenden Befund am aktuellen Text.' },
  { de: 'analysieren', en: ['Analyse', 'Re-analyse'], wann: 'Ermittelt Kennzahlen oder Merkmale. Wiederholung: «Neu analysieren».' },
  { de: 'aktualisieren', en: ['Update', 'Refresh'], wann: 'Bringt Abgeleitetes auf den Stand des Textes: Index, Verankerung, Katalog.' },
  { de: 'laden', en: ['Load', 'Loading', 'Reload', 'Get', 'Download'], wann: 'Holt Daten in die Ansicht. Von vorn: «Neu laden».' },

  { gruppe: 'Rein und raus' },
  { de: 'importieren', en: ['Import', 'Re-import'], wann: 'Fremde Datei oder fremder Dienst wird zu Inhalt der App.', statt: ['einlesen'] },
  { de: 'exportieren', en: ['Export', 'Also export'], wann: 'Inhalt der App wird zu einer Datei.' },
  { de: 'hochladen', en: ['Upload'], wann: 'Eine Datei kommt als Anhang oder Bild dazu.' },
  { de: 'herunterladen', en: ['Download'], wann: 'Eine fertige Datei wird gespeichert.' },
  { de: 'senden', en: ['Send', 'Submit'], wann: 'Nachricht, Kommentar, Einladung.', statt: ['absenden', 'schicken'] },
  { de: 'holen', en: ['Fetch', 'Restore'], wann: 'Änderungen aus WordPress oder HubSpot; ausserdem «Aus dem Archiv holen».', statt: ['pullen', 'zurückholen'] },
  { de: 'pushen', en: ['Push'], wann: 'Schickt einen Beitrag an WordPress oder HubSpot.' },
  { de: 'widerrufen', en: ['Revoke', 'Revoked'], wann: 'Ein Link, ein Token oder eine Einladung gilt nicht mehr.' },
  { de: 'einschalten', en: ['Turn on', 'Enable'], wann: 'Eine Funktion ist ab jetzt aktiv.', statt: ['aktivieren'] },
  { de: 'ausschalten', en: ['Turn off', 'Disable'], wann: 'Gegenstück zu «einschalten».', statt: ['deaktivieren'] },
];

// Verben, die nur in einem Feature vorkommen und kein Synonym zu einem Eintrag
// oben sind. Ein neues Verb steht hier oder, sobald es ein zweites Feature
// benutzt, oben mit Abgrenzung.
const EINZELVERBEN = `
  abgleichen abschliessen anfordern angleichen anheften anhängen anmelden anwenden anzulegen
  anzupassen auf-/zuklappen aufbauen aufbewahren aufführen auffüllen auflösen aufnehmen
  aufräumen ausführen ausprobieren ausrichten austauschen beachten beginnen beitreten
  benachrichtigen benennen besprechen beurteilen destillieren deuten drosseln ein-/ausblenden
  einfrieren eingrenzen einpassen einreichen einschätzen einsetzen entsperren entwerfen
  entwickeln erfahren erkennen erklären erlauben erreichen extrahieren festlegen fokussieren
  fragen füllen hervorheben ignorieren installieren klicken konfigurieren lesen melden mitlesen
  nachfassen nachholen normalisieren nummerieren ordnen planen platzieren rausrücken
  recherchieren rechnen rücken schreiben sperren spiegeln stellen transkribieren tönen
  umbrechen umhängen umkehren umwandeln unterdrücken tauschen verdichten versuchen vervollständigen verwenden
  verändern veröffentlichen vormerken wechseln weglassen weiterlesen zeichnen ziehen
  zu-/aufklappen zulassen zusammenstellen öffnen/schliessen
`.trim().split(/\s+/);

// ── Objekte ──────────────────────────────────────────────────────────────────
// nicht/nichtEn: Muster, die nicht vorkommen. nichtEn gilt nur, wo der deutsche
// Text das Objekt nennt (`muster`), sonst träfe «figure» auch die Abbildung.
const OBJEKTE = [
  { de: 'Abschnitt', en: 'section', was: 'Die Gliederungseinheit. Je Buchtyp «Beitrag» oder «Eintrag», siehe i18n.md.' },
  { de: 'Version', en: 'revision', was: 'Früherer Stand eines Abschnitts.', nicht: /\bRevision(?:en)?\b/ },
  { de: 'Fassung', en: 'version', was: 'Gespeicherter Stand des ganzen Buchs.' },
  { de: 'Figur', en: 'character', was: 'Person im Buch, auch in der Figuren-Werkstatt.', muster: /[Ff]igur/, nichtEn: /\bfigures?\b/i },
  { de: 'Katalogfigur', en: 'catalogue character', was: 'Figur aus der Komplettanalyse, im Gegensatz zur Werkstatt-Figur.', nicht: /Katalog-Figur/ },
  { de: 'Schauplatz', en: 'location', was: 'Ort der Handlung im Katalog. «Ort» bleibt für reale Orte auf der Landkarte, den Verlagsort und die Stelle einer Idee.', nicht: /(?<![\wäöü-])(?:Ort|Orte|Orten)(?![\wäöü])/, muster: /Schauplatz|Schauplätz/, nichtEn: /\b(?:places?|settings?)\b/i },
  { de: 'Buchfakt', en: 'book fact', was: 'Aussage, die der Text festhält: zu Figur, Schauplatz, Objekt, Regel, Technik oder Kultur. «Welt-Fakt» passt nicht, die meisten betreffen Figuren.', nicht: /Welt-?[Ff]akt/, muster: /Buchfakt/, nichtEn: /(?<!real-)world[ -]facts?/i },
  { de: 'Seitenbaum', en: 'page tree', was: 'Der Bereich links mit Kapiteln und Abschnitten, im Tagebuch mit dem Kalender.', nicht: /Abschnittsbaum|Seitenleiste|Sidebar/, muster: /Seitenbaum/, nichtEn: /section[ -]tree|side ?bar/i },
  { de: 'Zeitstrahl', en: 'timeline', was: 'Die Ereignisse in ihrer Reihenfolge.', nicht: /Zeitleiste/ },
  { de: 'Strang', en: 'thread', was: 'Handlungsstrang im Plot-Board.', muster: /Strang|Stränge/, nichtEn: /\bstorylines?\b/i },
  { de: 'Idee', en: 'idea', was: 'Eintrag im Ideen-Board, auch wenn er eine Aufgabe ist.', nicht: /Pendenz/ },
  { de: 'Fundstück', en: 'item', was: 'Element im Recherche-Board. «Eintrag» heisst im Tagebuch der Abschnitt.', muster: /Fundstück/, nichtEn: /\b(?:entry|entries|finds?|findings?)\b/i },
  { de: 'Quelle', en: 'source', was: 'Werk in der Bibliothek, das sich belegen lässt.' },
  { de: 'Beleg', en: 'citation', was: 'Quellenangabe im Text.' },
  { de: 'Quellenverzeichnis', en: 'bibliography', was: 'Die Karte mit den Quellen eines Buchs. Im gedruckten Buch heisst die Liste «Literaturverzeichnis».' },
  { de: 'Schlagwort', en: 'tag', was: 'Freies Merkmal an Fundstück, Quelle oder Beitrag. Mehrzahl «Schlagwörter».', nicht: /\bTags\b|Schlagworte/ },
  { de: 'Befund', en: 'finding', was: 'Was eine Prüfung meldet, in jeder Karte.', nicht: /Beanstandung/, muster: /Befund/, nichtEn: /\bissues\b(?! \/)/i },
  { de: 'Doppelung', en: 'duplicate', was: 'Doppelte Textstelle. «Dublette» meint ein doppeltes Objekt (Figur, Idee).' },
  { de: 'Lektorat', en: 'copy-edit', was: 'KI-Durchgang über einen Abschnitt. «Proofread» heisst «gegengelesen».', muster: /[Ll]ektorat|[Ll]ektorier/, nichtEn: /proofread/i },
  { de: 'Komplettanalyse', en: 'full analysis', was: 'Der Lauf über das ganze Buch.', nicht: /Buchanalyse|Buch analysieren/, muster: /Komplettanalyse/, nichtEn: /\b(?:book|complete) analysis\b/i },
  { de: 'Bewertung', en: 'review', was: 'KI-Urteil über Buch oder Kapitel.' },
  { de: 'Gespräch', en: 'conversation', was: 'Ein Chat-Verlauf.', nicht: /Unterhaltung/ },
  { de: 'Verlauf', en: 'history', was: 'Frühere Läufe, Ereignisse, Gespräche.', nicht: /Historie/ },
  { de: 'Übersicht', en: 'overview', was: 'Startkarte eines Buchs, im Satz «Buchübersicht».', nicht: /Buch-Übersicht/ },
  { de: 'Benutzer', en: 'user', was: 'Person mit Konto.', nicht: /\b(?:Nutzer[ns]?|Users?)\b(?!-Agent)|Userverwaltung/ },
  { de: 'Besitzer', en: 'owner', was: 'Wem ein Buch oder eine Quelle gehört.', nicht: /\bOwner|Eigentümer/ },
  { de: 'E-Mail', en: 'email', was: 'Nachricht oder Adresse. In Zusammensetzungen kurz: «Test-Mail».', nicht: /(?<![\w-])Mails?(?![\w-])/ },
  { de: 'Katalog', en: 'catalogue', was: 'Figuren, Schauplätze, Szenen und Buchfakten aus der Komplettanalyse.', nichtEnImmer: /\bcatalogs?\b/i },
];

// Englisch ist britisch geschrieben.
const NICHT_EN = [
  { muster: /\banaly[z]e[ds]?\b/i, statt: 'analyse' },
  { muster: /\bcolors?\b/i, statt: 'colour' },
  { muster: /\bgr[a]y\b/i, statt: 'grey' },
  { muster: /\bbehavior\b/i, statt: 'behaviour' },
  { muster: /\bcent[e]r\b(?!ed)/i, statt: 'centre' },
];

// Status während eines Laufs: «Wird gespeichert …», nie in der Ich-Form.
const ICH_FORM = /^(?:Starte|Speichere|Lade|Lese|Hole|Prüfe|Erstelle|Exportiere|Importiere|Vergleiche|Berechne|Stelle wieder|Stellt wieder|Suche (?:neue|passende)|Lösche|Sende)\b[^.?]*…/;

// Gleiche Schlüssel-Endung, gleicher Text.
const FESTE_TEXTE = [
  { endung: 'unarchive', de: 'Aus dem Archiv holen', en: 'Restore from archive' },
  { endung: 'undo', de: 'Rückgängig', en: 'Undo' },
  { endung: 'redo', de: 'Wiederholen', en: 'Redo' },
  { endung: 'retry', de: 'Erneut versuchen', en: 'Try again' },
];

// ── Ausnahmen ────────────────────────────────────────────────────────────────
// regel: Verb/Objekt (Feld `de`) bzw. 'englisch', 'ich', 'fest', oder '*'.
const AUSNAHMEN = [
  { key: 'sectionPeek.title', regel: 'unbekannt', grund: 'Name der Leiste, keine Aktion.' },
  { key: /^(?:publicPage|publicFeatures|landing)\./, regel: ['Komplettanalyse', 'Strang', 'Fundstück', 'Schauplatz'], grund: 'Werbetexte sprechen Leute an, die die App noch nicht kennen.' },
  { key: /^privacy\./, regel: '*', grund: 'Rechtstext, Wortlaut abgestimmt.' },
  { key: /^rueckblick\.|^tile\.tagebuchRueckblick|^help\.feat\.tagebuchRueckblick/, regel: 'Schauplatz', grund: 'Im Tagebuch sind es wirkliche Orte.' },
  { key: /^orte\.map\.(?:search\.|onboarding|approxTip|placeTip|dragHint)|^job\.phase\.geocodeResolving$|^book\.settings\.(?:orteReal|weltfaktenRealPruefen|schauplatzLand)|^weltfakten\.(?:factcheck\.hint|kategorie\.ort)/, regel: 'Schauplatz', grund: 'Meint den realen Ort auf der Landkarte.' },
  { key: /^ideenBoard\.|^overview\.ideenOhneOrt|^help\.extra\.ideenChat|^chat\.ideeAtBook/, regel: 'Schauplatz', grund: 'Stelle einer Idee im Buch.' },
  { key: /^(?:sources\.field\.place|headline\.placeholder\.dachzeile|figuren\.stationen\.feld\.ort)$/, regel: 'Schauplatz', grund: 'Verlagsort, Dachzeile, Arbeitsort.' },
  { key: /^(?:help\.feat\.kontinuitaet|pdfExport\.pagination\.hint|recherche\.chat\.starter\.fakten)$|^finetune\.stats\.placeSuspect/, regel: 'Schauplatz', grund: 'Ort im Wortsinn, nicht das Katalog-Objekt.' },
  { key: /^(?:book\.settings\.(?:staleCleanup|weltfakten|orte)|admin\.|help\.extra\.series|shortcuts\.item\.formSave)/, regel: 'Schauplatz', grund: '«settings» sind hier die Einstellungen.' },
  { key: /^recherche\.crosscheck\./, regel: 'Fundstück', grund: '«findings» sind hier die Befunde des Abgleichs.' },
  { key: /^(?:werkstatt\.bookSwitch|sprint)\.retry$/, regel: 'fest', grund: 'Nennt, was wiederholt wird: speichern.' },
  { key: /\.action\.resolveConflict$|^edit\.conflict\.resolveBtn$/, regel: 'entfernen', grund: 'Einen Konflikt löst man; abgelöst wird nichts.' },
  { key: 'docxReview.reportTitle', regel: 'zuordnen', grund: 'Meldung, keine Aktion.' },
  { key: 'export.heading.numberTracking', regel: 'setzen', grund: '«Gesperrt setzen» ist Schriftsatz.' },
  { key: 'buchlandkarte.axes.title', regel: 'trennen', grund: 'Überschrift, keine Aktion.' },
  { key: 'plot.beat.zeitTip', regel: 'Schauplatz', grund: '«takes place» ist hier das Verb.' },
  { key: /^shortcuts\.item\.(?:undo|redo)$/, regel: 'fest', grund: 'Zählt die Karten auf, in denen das Kürzel gilt.' },
];

// Texte, die keine Beschriftung einer Aktion sind: Werbe- und Rechtstexte,
// Kennzahlen, Phasen-Status, Hilfeabsätze, Chat-Startfragen.
const KEINE_BESCHRIFTUNG = /^(?:landing|publicPage|publicFeatures|privacy|metrics|help|error|job|phase|toast|fehlerHeatmap\.typ|finetune\.(?:task|family|type|stats)|admin\.(?:usage|settings\.help)|editor\.slash\.alias)\.|\.starter\.|^chat\.(?:tool|toolError|quick)\.|\.error\./;
// Kleingeschriebene Schlusswörter auf -en, die kein Infinitiv einer Aktion sind.
const KEIN_VERB = /(?:^|\W)(?:ge\w+|\w+ge[a-zäöüß]+[te]n|\w*(?:gangen|geben|worden|funden|nommen|brochen|worfen|schlossen|laufen|sprungen|halten|strichen|laden|geladen)|werden|waren|sein|offen|oben|unten|vorhanden|eigen|neben|gegen|hinten|draussen|seiten|zeiten|kern|extern|modern|gestern|anderen|ersten|allen|einen|keinen|können|müssen|dürfen|sollen|lassen|bleiben|liegen|gelten|wissen|sprachen|enthalten|vergangen|zwischen|vergessen|ausgewogen|verglichen|verschoben|nächsten|behoben|empfohlen|lohnen)$/;

function verbAm(text) {
  if (text.length > 60 || /[.!]$|<br>|\n/.test(text)) return null;
  const kern = text.replace(/\s*\([^)]*\)/g, '').replace(/[\s…?:]+$/, '');
  const wort = kern.split(/\s+/).pop() || '';
  const einWort = !/\s/.test(kern);
  if (!/(?:en|ern|eln)$/.test(wort)) return null;
  if (!einWort && !/^[a-zäöü]/.test(wort)) return null;
  return { wort: wort.toLowerCase(), einWort };
}

const ausgenommen = (key, regel, ausnahmen) => ausnahmen.some((a) =>
  [].concat(a.regel).some((r) => r === '*' || r === regel)
  && (a.key instanceof RegExp ? a.key.test(key) : a.key === key));

/** Verstösse als `{ key, regel, text, hinweis }`. */
function pruefe(de, en, { ausnahmen = AUSNAHMEN } = {}) {
  const out = [];
  const melde = (key, regel, text, hinweis) => {
    if (!ausgenommen(key, regel, ausnahmen)) out.push({ key, regel, text, hinweis });
  };
  const verben = VERBEN.filter((v) => v.de);
  const nachDe = new Map(verben.map((v) => [v.de, v]));
  const synonym = new Map(verben.flatMap((v) => (v.statt || []).map((s) => [s, v.de])));

  for (const [key, text] of Object.entries(de)) {
    const enText = en[key] ?? '';
    const enWorte = enText.replace(/\{[^}]*\}/g, '{}'); // Platzhalter-Namen sind kein Text
    const v = KEINE_BESCHRIFTUNG.test(key) ? null : verbAm(text);
    if (v) {
      const eintrag = nachDe.get(v.wort);
      if (synonym.has(v.wort)) melde(key, synonym.get(v.wort), text, `«${synonym.get(v.wort)}» statt «${v.wort}»`);
      else if (eintrag) {
        if (!eintrag.en.some((w) => new RegExp(`(?:^|[^\\w-])${w}(?![\\w-])`, 'i').test(enText))) {
          melde(key, v.wort, `${text} | ${enText}`, `englisch mit ${eintrag.en.join(' / ')}`);
        }
        if (eintrag.nurMit && !eintrag.nurMit.test(text)) melde(key, v.wort, text, `«${v.wort}» nur mit Ort, sonst «anzeigen» oder «einblenden»`);
      } else if (!v.einWort && !KEIN_VERB.test(v.wort) && !EINZELVERBEN.includes(v.wort)) {
        melde(key, 'unbekannt', text, `Verb «${v.wort}» steht nicht im Verzeichnis`);
      }
    }
    for (const o of OBJEKTE) {
      if (o.nicht?.test(text)) melde(key, o.de, text, `«${o.de}» statt «${text.match(o.nicht)[0]}»`);
      if (o.nichtEn && o.muster.test(text) && o.nichtEn.test(enWorte)) melde(key, o.de, enText, `«${o.en}» statt «${enWorte.match(o.nichtEn)[0]}»`);
      if (o.nichtEnImmer?.test(enText)) melde(key, o.de, enText, `«${o.en}» statt «${enText.match(o.nichtEnImmer)[0]}»`);
    }
    for (const r of NICHT_EN) if (r.muster.test(enText)) melde(key, 'englisch', enText, `«${r.statt}» statt «${enText.match(r.muster)[0]}»`);
    if (ICH_FORM.test(text)) melde(key, 'ich', text, '«Wird … …» statt der Ich-Form');
    for (const f of FESTE_TEXTE) {
      if (key.endsWith('.' + f.endung) && (text !== f.de || enText !== f.en)) melde(key, 'fest', `${text} | ${enText}`, `«${f.de}» / «${f.en}»`);
    }
  }
  return out;
}

/** Ausnahmen, die nichts mehr ausnehmen. */
function toteAusnahmen(de, en) {
  const alle = pruefe(de, en, { ausnahmen: [] });
  return AUSNAHMEN.filter((a) => !alle.some((v) => ausgenommen(v.key, v.regel, [a])));
}

function ladeTexte(root = ROOT) {
  const lies = (l) => JSON.parse(fs.readFileSync(path.join(root, 'public', 'js', 'i18n', `${l}.json`), 'utf8'));
  return { de: lies('de'), en: lies('en') };
}

function alsDoc() {
  const zelle = (s) => String(s).replace(/\|/g, '\\|');
  const z = ['# UI-Wortschatz', '',
    '<!-- Erzeugt aus scripts/ui-wortschatz.js — nicht von Hand ändern, danach `npm run wortschatz:doc` -->', '',
    'Wie Aktionen und Dinge in der Oberfläche heissen. Gleiche Aktion, gleiches Wort, in jeder Karte. Quelle und Prüfung: [scripts/ui-wortschatz.js](../scripts/ui-wortschatz.js); gegated durch [ui-wortschatz.test.mjs](../tests/unit/ui-wortschatz.test.mjs). Von Hand prüfen: `npm run wortschatz`.', '',
    '## Verben'];
  for (const v of VERBEN) {
    if (v.gruppe) { z.push('', `### ${v.gruppe}`, '', '| Deutsch | Englisch | Wann | Nicht |', '|---|---|---|---|'); continue; }
    z.push(`| **${v.de}** | ${v.en.join(', ')} | ${zelle(v.wann)} | ${(v.statt || []).join(', ')} |`);
  }
  z.push('', '### Feste Texte', '', '| Schlüssel endet auf | Deutsch | Englisch |', '|---|---|---|');
  for (const f of FESTE_TEXTE) z.push(`| \`.${f.endung}\` | ${f.de} | ${f.en} |`);
  z.push('', 'Ein Lauf, der ein vorhandenes Ergebnis ersetzt, heisst «Neu …» / «… again» («Neu prüfen», «Neu bewerten»). «Erneut …» wiederholt denselben Schritt nach einem Fehler oder nach dem Zurücknehmen.', '',
    'Status während eines Laufs steht im Passiv: «Wird gespeichert …», «Abschnitte werden geladen …».', '',
    '## Objekte', '', '| Deutsch | Englisch | Was |', '|---|---|---|');
  for (const o of OBJEKTE) z.push(`| **${o.de}** | ${o.en} | ${zelle(o.was)} |`);
  z.push('', 'Englische Texte sind britisch geschrieben (analyse, colour, catalogue).', '');
  return z.join('\n');
}

module.exports = { VERBEN, EINZELVERBEN, OBJEKTE, AUSNAHMEN, FESTE_TEXTE, DOC, pruefe, toteAusnahmen, ladeTexte, alsDoc };

if (require.main === module) {
  if (process.argv.includes('--doc')) {
    fs.writeFileSync(path.join(ROOT, DOC), alsDoc());
    console.log(`${DOC} geschrieben`);
  } else {
    const { de, en } = ladeTexte();
    const v = pruefe(de, en);
    for (const x of v) console.log(`${x.key}\n    ${x.text.replace(/\n/g, ' ').slice(0, 160)}\n    → ${x.hinweis}`);
    console.log(v.length ? `\n${v.length} Verstösse` : 'UI-Wortschatz: keine Verstösse');
    process.exitCode = v.length ? 1 : 0;
  }
}
