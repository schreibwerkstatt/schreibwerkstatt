# Hilfe- und Landing-Texte

Teil des UI-Pattern-Katalogs; Verzeichnis und Grundregeln: [DESIGN.md](../../DESIGN.md).

## Feature-Text (Landing)

**Use:** Die Kurzbeschreibung eines Features als Kachel auf der öffentlichen Landing-Page, i18n-Keys `landing.feat<N>Title` / `landing.feat<N>Desc`. Werbetext für Unbekannte — die In-App-Hilfe hat ihren eigenen Textsatz ([Hilfetext](#hilfetext-hilfe-katalog)).

**Markup:** Kachel in einem Raster — [landing.html](../../public/landing.html) `li.public-feature`, `<h3>` + `<p>`, kein Markdown, keine Links, keine Icons. Jede vorhandene Nummer steht auf der Landing-Page — kein Vorrat unbenutzter Keys, der ungesehen veraltet. Die Auswahl ist kuratiert und klein: die Kacheln tragen die Kernfunktionen (Lektorat, Manuskript-Überblick, Testleser), weitere Funktionen stehen darunter im bildlosen Textraster «Und ausserdem» (`landing.more<N>Title/Desc`, ein Satz, `.public-more-grid`, je Eintrag eine feine Akzentlinie links, keine Icons); was es sonst noch gibt, beschreibt die Hilfe. Links zu den Themenseiten stehen unter dem Raster (`.public-topic-links`), nicht in der Kachel.

**Regeln:**
- **Titel: 1–3 Wörter, höchstens 26 Zeichen.** Der Name des Features, nicht seine Erklärung — kein „und", kein Klammerzusatz, kein Doppelpunkt-Anhang. Steht auf einer Zeile, auch mobil.
- **Beschreibung: 160–200 Zeichen, ein bis zwei Sätze.** Das ist der harte Rahmen; **Why:** die Kacheln liegen im selben Raster nebeneinander, und ein 700-Zeichen-Block neben einem 80-Zeichen-Block lässt das Raster zerfallen und die kurzen Features nebensächlich wirken. Der Rahmen gilt **für alle Features gleich** — ein neues, komplexes Feature bekommt keinen längeren Text als „Export", es bekommt einen schärferen.
- **Inhalt: was es tut, dann der eine Unterschied.** Satz 1 nennt die Sache in der Sprache des Autors (nicht der Architektur). Satz 2 nennt genau **eine** Eigenschaft, die das Feature von der naheliegenden Erwartung abhebt. Kein dritter Gedanke — der gehört in die Deep-Doc unter [docs/](..).
- **Nicht hineinschreiben:** Tabellen-/Spalten-/Routen-/Job-Namen, Dateipfade, Konfigurations-Keys, Begründungen im **Why:**-Stil, Aufzählungen mit mehr als vier Gliedern, Zukunftsversprechen.
- **Beide Locales im selben Commit**, in derselben Länge — `de` ist nicht die Langfassung von `en`.
- **Reihenfolge = Erscheinungsreihenfolge**: `<N>` hängt hinten an, das neueste Feature steht unten. Umnummeriert wird nur, wenn eine Kachel bewusst nach vorn rückt — dann Landing-Block (trägt die Nummern hartcodiert), `LANDING_TEXT_KEYS` in [routes/public.js](../../routes/public.js) und beide Locales im selben Zug.
- **Das Prinzip steht über dem Raster.** Der Kasten «Die KI schreibt nicht für dich» (`landing.principleTitle` / `landing.principleText`) ist die Kernaussage der Seite: die KI prüft, sie schreibt nicht. Kein Feature-Text beschreibt die KI als Autorin.

**Beispiele:** `landing.feat2Desc` (Lektorat — Satz 1 was geprüft wird, Satz 2 dass der Autor entscheidet), `landing.feat4Desc` (Testleser — Satz 1 sagt was es tut, Satz 2 wo es sich von einem Mail-Anhang unterscheidet).

---

## Feature-Screenshot (Landing)

**Use:** Das Produktbild in einer Feature-Kachel der öffentlichen Landing-Page — eine Aufnahme je Kachel, je ein Ausschnitt aus der echten App mit dem Beispielbuch.

**Markup:** `<img class="public-feature-shot" src="/img/landing/<name>.webp" alt="" width="920" height="614" loading="lazy" decoding="async">` vor dem Textblock der Kachel. `alt=""`, weil das Bild illustrativ neben dem Kacheltitel (`<h3>`) steht — ein Alt-Text mit dem Titel liesse den Screenreader jeden Titel zweimal vorlesen.

**Regeln:**
- **Ein Screenshot je Kachel, in Reihenfolge der Nummern, kein Feature ohne Bild.** Der Pfad ist im HTML hart kodiert (Assets, keine Inhalte) — es gibt keinen i18n-Key dafür. Kein Bild von Hand nachbauen.
- **Exakt 920 × 614 Pixel (460 × 307 CSS px, 2× gerendert, 3:2).** Auf der Landing-Page erscheint das Bild in Originalgrösse, die Oberflächenschrift bleibt lesbar. Ein heruntergerechnetes Bild der ganzen Karte wäre Schrift in 5 px. Das Raster hat darum zwei Spalten: die Kachel muss so breit sein wie das Bild. Ist das Ziel-Element schmaler als der Ausschnitt, nimmt das Skript den nächsten Vorfahren auf, der den Ausschnitt ganz enthält; enthält keiner ihn, bricht der Lauf ab statt ein schmaleres Bild zu schreiben.
- **Pre-auth nur `/img/landing/`.** Die Landing wird ohne Session ausgeliefert; [server.js](../../server.js) gibt dafür genau diesen Unterordner frei (`PUBLIC_ASSET_PREFIXES`), nicht ganz `/img/`.
- **Ausschnitt statt Vollkarte.** Der Screenshot zeigt den Ausschnitt, auf dem die Funktion erkennbar ist (die Befundliste, die Vorschläge, das Beat-Board) — nie die halbe App in Miniatur.
- **Kein Satz mitten im Wort abschneiden.** Der Aufnahme-Modus begrenzt die Inhaltsspalten der Karten auf Kachelbreite (scripts/landing-shots/shots.js, `CAPTURE_CSS`), sonst laufen die Zeilen über den Ausschnitt hinaus.
- **Herkunft:** echte Oberfläche, echtes Beispielbuch („Beispiel: Die Verwandlung", [lib/demo-book.js](../../lib/demo-book.js)). Die KI-Antworten kommen aus einem Stub — ohne API-Key gäbe es keine Befunde, keine Bewertung und keinen Chat.
- **Neu erzeugen:** `npm run shots:landing` ([scripts/landing-shots.js](../../scripts/landing-shots.js)). Der Lauf bootet die echte App auf einer Wegwerf-DB, seedet das Beispielbuch samt geteilten Abschnitten, fährt das Lektorat gegen den Stub und legt die Bilder unter [public/img/landing/](../../public/img/landing) ab: `lektorat`, `ueberblick` (Stil-Heatmap), `testleser` für die Kacheln; je Bereich eines für `/funktionen` (`FEATURE_GROUPS`); für die Themenseiten zusätzlich `lektorat-text` (Befunde im Text), `teilen` (Liste der geteilten Links) und `kommentare` (Kommentar-Leiste des Autors) — welche Seite welches Bild zeigt, steht in `TOPICS` ([routes/public-pages.js](../../routes/public-pages.js)); `schreiben` auch fürs README. Er scheitert bei einem Browser-Fehler (`pageerror`/`console.error`) und wenn der Seed keinen geteilten Abschnitt für die Testleser-Aufnahme liefert.
- **Gezeigt wird der Normalzustand, nicht ein Zwischenzustand.** Aufgenommen wird erst nach geladenen Schriften und abgeschlossenen Animationen; Lektorat-Befunde stehen angehakt (abgewählte sind auf 0.55 abgeblendet und sähen deaktiviert aus); Bedienknöpfe, die nur Platz kosten («Antworten» im Reader), blendet der Aufnahme-Modus aus. Jede neue Aufnahme einmal ansehen, bevor sie die alte ersetzt.

**Gate:** [tests/unit/landing-screenshots.test.mjs](../../tests/unit/landing-screenshots.test.mjs) — je Kachel genau ein Screenshot, jede referenzierte Datei existiert, `alt=""`, Markup-Verhältnis 3:2, und die Datei selbst misst 920 × 614 (gelesen mit `sharp`). Pre-Auth-Freigabe und Pfad-Traversal: [tests/integration/public-assets-pre-auth.test.js](../../tests/integration/public-assets-pre-auth.test.js).

---

## Hilfetext (Hilfe-Katalog)

**Use:** Der Eintrag einer Funktion im Reiter „Funktionen" der Hilfe-Karte. Katalog: [help-catalog.js](../../public/js/cards/help-catalog.js)#`buildHelpSections` — jede Karte aus `FEATURES` (Titel = `labelKey`, Text = `help.feat.<key>`), die Aktionen aus `HELP_ACTION_KEYS` und die Funktionen ohne eigene Karte aus `HELP_EXTRAS` (`help.extra.<key>.title`/`.desc`), gruppiert nach `HELP_GROUPS`. Bei offenem Buch gefiltert nach Buchtyp und Rolle wie die Palette; Voraussetzungen (Buchtyp, Komplettanalyse, Cloud-Modell, Semantik-Index, Admin-Dienst, Claude) stehen als `badge-neutral`-Plaketten am Kachelfuss.

**Regeln:**
- **Text: 60–320 Zeichen, ein bis drei Sätze.** Was die Funktion tut und — wo sie nicht offensichtlich ist — **wo** man sie findet („Rechtsklick auf ein Wort", „im Avatar-Menü"). Hilfe erklärt, sie wirbt nicht.
- **Voraussetzungen nicht in den Text**, sondern in die Registry (`requiresBuchtyp`, `hiddenForBuchtyp`, `dependsOnKomplett`, `requiresCloudModel`) bzw. `EXTRA_NEEDS`/`needs` im Katalog — dann erscheinen sie als Plakette und bleiben mit dem Gate synchron.
- **Nicht hineinschreiben:** Tabellen-/Routen-/Job-Namen, Dateipfade, Konfigurations-Keys.
- **Beide Locales im selben Commit.**

**Gate:** [tests/unit/help-catalog.test.mjs](../../tests/unit/help-catalog.test.mjs) — jede Registry-Karte hat einen Eintrag, alle Keys in de + en, keine verwaisten `help.feat.*`/`help.extra.*`-Keys, Längenrahmen, Buchtyp-/Rollen-Filter.

---
