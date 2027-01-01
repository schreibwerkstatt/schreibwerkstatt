# UI-Wortschatz

<!-- Erzeugt aus scripts/ui-wortschatz.js — nicht von Hand ändern, danach `npm run wortschatz:doc` -->

Wie Aktionen und Dinge in der Oberfläche heissen. Gleiche Aktion, gleiches Wort, in jeder Karte. Quelle und Prüfung: [scripts/ui-wortschatz.js](../scripts/ui-wortschatz.js); gegated durch [ui-wortschatz.test.mjs](../tests/unit/ui-wortschatz.test.mjs). Von Hand prüfen: `npm run wortschatz`.

## Verben

### Neu und weg

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **anlegen** | Create, New | Du legst ein eigenes, eigenständiges Objekt an: Buch, Kapitel, Abschnitt, Figur, Beat, Motiv, Idee, Quelle, Profil. |  |
| **erstellen** | Create, Creating, Rebuild | Die App oder die KI produziert etwas: PDF, Exposé, Rückblick, Inhaltsangabe, Link, Token. | generieren, erzeugen |
| **hinzufügen** | Add | Ein Teil kommt an etwas Bestehendes: Zeile, Schlagwort, Person, Notiz, Knoten. | ergänzen |
| **eintragen** | Add, Join | Eine Zeile kommt in einen Verlauf, einen Kalender oder eine Liste. |  |
| **festhalten** | Save as | Aus einem Befund oder einer Chat-Antwort wird eine Idee («Als Idee festhalten»). | erfassen |
| **löschen** | Delete | Das Objekt ist danach weg. |  |
| **streichen** | Delete, Suggestion | Text im Manuskript fällt weg, als Vorschlag eines Lesers: «Stelle streichen». |  |
| **entfernen** | Remove | Etwas wird abgelöst: Verknüpfung, Bild, Zeile, Zugriff. Das Objekt, an dem es hing, bleibt. | lösen |
| **leeren** | Clear | Ein Suchfeld oder ein Cache hat danach keinen Inhalt mehr. |  |

### Ändern

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **bearbeiten** | Edit | Öffnet ein Objekt zum Ändern. |  |
| **ändern** | Change | Setzt einen einzelnen Wert neu, oder ein Chat-Vorschlag ändert ein Objekt. |  |
| **ersetzen** | Replace, Replace all, replace nothing | Eines kommt an die Stelle des anderen. |  |
| **verwalten** | Manage | Öffnet die Liste, in der du Einträge anlegst, bearbeitest und löschst. | pflegen |
| **umbenennen** | Rename | Nur der Name. |  |
| **speichern** | Save | Schreibt deine Eingabe. |  |
| **verwerfen** | Discard, Discarding | Ungespeichertes oder ein Vorschlag fällt weg. |  |
| **abbrechen** | Cancel | Beendet eine Eingabe oder einen Lauf ohne Ergebnis. |  |
| **zurücksetzen** | Reset | Zurück auf den Ausgangszustand: Filter, Ansicht, Standardwert. |  |
| **wiederherstellen** | Restore, Back up and restore | Ein früherer Stand oder etwas Gelöschtes kommt zurück. |  |
| **wiederholen** | Redo, Repeat | Gegenstück zu «Rückgängig». |  |
| **duplizieren** | Duplicate | Eine zweite Ausgabe desselben Objekts in der App. |  |
| **kopieren** | Copy | In die Zwischenablage oder die Ablage. |  |

### Vorschläge

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **vorschlagen** | Suggest, AI: suggest | Die KI oder ein Leser schlägt etwas vor; nichts ist geändert. |  |
| **übernehmen** | Apply, Use, Carry over | Ein Vorschlag, ein Wert oder ein fremder Stand gilt ab jetzt. | akzeptieren |
| **ablehnen** | Decline | Die Anfrage oder der Vorschlag einer anderen Person; sie erfährt es. |  |
| **annehmen** | Accept | Die Zugangsanfrage einer anderen Person. |  |

### Ansehen und bewegen

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **öffnen** | Open, Reopen | Wechselt zu einer Karte, einem Objekt oder einem Dokument. |  |
| **schliessen** | Close | Gegenstück zu «öffnen». |  |
| **beenden** | Exit, End, Finish, Stop | Ein Modus oder ein laufender Vorgang hört auf: Vollbild, Sprint, Vorlesen. | stoppen |
| **zeigen** | Show | Springt zu einer Stelle und hebt sie hervor, immer mit Ort: «Im Text zeigen», «Im Board zeigen», «Auf der Karte zeigen». |  |
| **anzeigen** | Show | Lädt oder enthüllt mehr vom selben Inhalt. |  |
| **ansehen** | View, See | Öffnet etwas nur zum Lesen. |  |
| **einblenden** | Show | Schaltet einen Teil der Ansicht ein. |  |
| **ausblenden** | Hide | Gegenstück zu «einblenden». | verbergen, verstecken |
| **aufklappen** | Expand | Klappt eine Gruppe oder Zeile auf. | ausklappen |
| **zuklappen** | Collapse | Gegenstück zu «aufklappen». | einklappen |
| **springen** | Jump, Skip | Rückt den Blick innerhalb derselben Ansicht weiter: Hauptinhalt, Aufnahme. Zu einer Textstelle heisst es «Im Text zeigen». |  |
| **verlassen** | Leave | Du gehst aus einem Editor, einer Reihe oder einer Kette heraus. |  |
| **verschieben** | Move, Reschedule | Das Objekt wechselt seinen Platz. |  |

### Suchen und auswählen

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **suchen** | Search, Find, Locate, Rescan, Look for | Jedes Suchfeld («Quelle suchen …») und jeder Suchlauf («Im Text suchen»). | durchsuchen, aufspüren, finden |
| **filtern** | Filter | Schränkt eine sichtbare Liste über feste Kriterien ein. Ein Textfeld heisst «… suchen …». |  |
| **wählen** | Choose | Genau ein Wert aus mehreren: Datei, Kapitel, Farbe. |  |
| **auswählen** | Select | Einträge markieren, um sie gemeinsam zu bearbeiten. |  |

### Verbinden und ordnen

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **aufheben** | Clear, Unpublish, Remove | Ein gesetzter Zustand gilt nicht mehr: Auswahl, Zeitraum, Veröffentlichung. |  |
| **markieren** | Mark | Setzt einen Vermerk: «Als erledigt markieren» / «Mark as done». |  |
| **setzen** | Set, Add | Gibt einem Feld einen Wert: Stand, Ziel, Fälligkeit, Beleg. |  |
| **sortieren** | Sort | Ändert nur die Reihenfolge der Anzeige. |  |
| **gruppieren** | Group | Ordnet eine Liste unter Zwischenköpfe: «Nach Kapitel gruppieren». |  |
| **einschliessen** | Include | Nimmt etwas in Export oder Auswertung auf. | einbinden, einbeziehen |
| **ausschliessen** | Exclude | Gegenstück zu «einschliessen». |  |
| **verknüpfen** | Link | Zwei Objekte werden verbunden. |  |
| **zuordnen** | Assign, Link, Map | Ein Objekt bekommt seinen Platz: Kapitel, Abschnitt, Buch, Besitzer. | zuweisen |
| **verbinden** | Connect | Zugang zu einem fremden Dienst (WordPress, HubSpot). |  |
| **trennen** | Disconnect | Gegenstück zu «verbinden». |  |
| **zusammenführen** | Merge | Aus mehreren Objekten wird eines. |  |
| **aufteilen** | Split | Aus einem Objekt werden mehrere. |  |
| **archivieren** | Archive | Legt beiseite, ohne zu löschen. Gegenstück: «Aus dem Archiv holen». |  |
| **teilen** | Share | Gibt anderen Zugang. Nicht für «aufteilen». |  |

### Rechnen und prüfen

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **starten** | Start, Restart, Run | Setzt einen benannten Lauf in Gang: «Komplettanalyse starten». |  |
| **prüfen** | Check, Fact-check, Test | Sucht Fehler oder Widersprüche und meldet Befunde. Wiederholung: «Neu prüfen». |  |
| **testen** | Test | Probiert die Verbindung zu einem Dienst aus. |  |
| **lektorieren** | Copy-edit | Startet das KI-Lektorat. |  |
| **bewerten** | Review, Rate | Die KI beurteilt Buch oder Kapitel. Wiederholung: «Neu bewerten». |  |
| **berechnen** | Compute | Kennzahlen ohne KI. Wiederholung: «Neu berechnen». |  |
| **vergleichen** | Compare | Stellt zwei Stände oder Objekte nebeneinander. |  |
| **nachprüfen** | Re-check | Prüft nur einen bestehenden Befund am aktuellen Text. |  |
| **analysieren** | Analyse, Re-analyse | Ermittelt Kennzahlen oder Merkmale. Wiederholung: «Neu analysieren». |  |
| **aktualisieren** | Update, Refresh | Bringt Abgeleitetes auf den Stand des Textes: Index, Verankerung, Katalog. |  |
| **laden** | Load, Loading, Reload, Get, Download | Holt Daten in die Ansicht. Von vorn: «Neu laden». |  |

### Rein und raus

| Deutsch | Englisch | Wann | Nicht |
|---|---|---|---|
| **importieren** | Import, Re-import | Fremde Datei oder fremder Dienst wird zu Inhalt der App. | einlesen |
| **exportieren** | Export, Also export | Inhalt der App wird zu einer Datei. |  |
| **hochladen** | Upload | Eine Datei kommt als Anhang oder Bild dazu. |  |
| **herunterladen** | Download | Eine fertige Datei wird gespeichert. |  |
| **senden** | Send, Submit | Nachricht, Kommentar, Einladung. | absenden, schicken |
| **holen** | Fetch, Restore | Änderungen aus WordPress oder HubSpot; ausserdem «Aus dem Archiv holen». | pullen, zurückholen |
| **pushen** | Push | Schickt einen Beitrag an WordPress oder HubSpot. |  |
| **widerrufen** | Revoke, Revoked | Ein Link, ein Token oder eine Einladung gilt nicht mehr. |  |
| **einschalten** | Turn on, Enable | Eine Funktion ist ab jetzt aktiv. | aktivieren |
| **ausschalten** | Turn off, Disable | Gegenstück zu «einschalten». | deaktivieren |

### Feste Texte

| Schlüssel endet auf | Deutsch | Englisch |
|---|---|---|
| `.unarchive` | Aus dem Archiv holen | Restore from archive |
| `.undo` | Rückgängig | Undo |
| `.redo` | Wiederholen | Redo |
| `.retry` | Erneut versuchen | Try again |

Ein Lauf, der ein vorhandenes Ergebnis ersetzt, heisst «Neu …» / «… again» («Neu prüfen», «Neu bewerten»). «Erneut …» wiederholt denselben Schritt nach einem Fehler oder nach dem Zurücknehmen.

Status während eines Laufs steht im Passiv: «Wird gespeichert …», «Abschnitte werden geladen …».

## Objekte

| Deutsch | Englisch | Was |
|---|---|---|
| **Abschnitt** | section | Die Gliederungseinheit. Je Buchtyp «Beitrag» oder «Eintrag», siehe i18n.md. |
| **Version** | revision | Früherer Stand eines Abschnitts. |
| **Fassung** | version | Gespeicherter Stand des ganzen Buchs. |
| **Figur** | character | Person im Buch, auch in der Figuren-Werkstatt. |
| **Katalogfigur** | catalogue character | Figur aus der Komplettanalyse, im Gegensatz zur Werkstatt-Figur. |
| **Schauplatz** | location | Ort der Handlung im Katalog. «Ort» bleibt für reale Orte auf der Landkarte, den Verlagsort und die Stelle einer Idee. |
| **Buchfakt** | book fact | Aussage, die der Text festhält: zu Figur, Schauplatz, Objekt, Regel, Technik oder Kultur. «Welt-Fakt» passt nicht, die meisten betreffen Figuren. |
| **Seitenbaum** | page tree | Der Bereich links mit Kapiteln und Abschnitten, im Tagebuch mit dem Kalender. |
| **Zeitstrahl** | timeline | Die Ereignisse in ihrer Reihenfolge. |
| **Strang** | thread | Handlungsstrang im Plot-Board. |
| **Idee** | idea | Eintrag im Ideen-Board, auch wenn er eine Aufgabe ist. |
| **Fundstück** | item | Element im Recherche-Board. «Eintrag» heisst im Tagebuch der Abschnitt. |
| **Quelle** | source | Werk in der Bibliothek, das sich belegen lässt. |
| **Beleg** | citation | Quellenangabe im Text. |
| **Quellenverzeichnis** | bibliography | Die Karte mit den Quellen eines Buchs. Im gedruckten Buch heisst die Liste «Literaturverzeichnis». |
| **Schlagwort** | tag | Freies Merkmal an Fundstück, Quelle oder Beitrag. Mehrzahl «Schlagwörter». |
| **Befund** | finding | Was eine Prüfung meldet, in jeder Karte. |
| **Doppelung** | duplicate | Doppelte Textstelle. «Dublette» meint ein doppeltes Objekt (Figur, Idee). |
| **Lektorat** | copy-edit | KI-Durchgang über einen Abschnitt. «Proofread» heisst «gegengelesen». |
| **Komplettanalyse** | full analysis | Der Lauf über das ganze Buch. |
| **Bewertung** | review | KI-Urteil über Buch oder Kapitel. |
| **Gespräch** | conversation | Ein Chat-Verlauf. |
| **Verlauf** | history | Frühere Läufe, Ereignisse, Gespräche. |
| **Übersicht** | overview | Startkarte eines Buchs, im Satz «Buchübersicht». |
| **Benutzer** | user | Person mit Konto. |
| **Besitzer** | owner | Wem ein Buch oder eine Quelle gehört. |
| **E-Mail** | email | Nachricht oder Adresse. In Zusammensetzungen kurz: «Test-Mail». |
| **Katalog** | catalogue | Figuren, Schauplätze, Szenen und Buchfakten aus der Komplettanalyse. |

Englische Texte sind britisch geschrieben (analyse, colour, catalogue).
