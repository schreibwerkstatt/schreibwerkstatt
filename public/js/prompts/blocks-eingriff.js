// Kleinstmöglicher Eingriff: gilt für die «korrektur» aller Typen im Stil- und
// Kombi-Pass (cloud wie lokal). Der Objektiv-Pass braucht ihn nicht, er ersetzt
// ohnehin nur Wörter und Phrasen (lektorat-objektiv.js).
// Why: eine Korrektur, die mehr ändert als den Mangel, ersetzt die Stimme des
// Autors durch die des Modells — Satz für Satz, Lauf für Lauf.
export function _buildEingriffBlock() {
  return `
KLEINSTER EINGRIFF (zwingend für jede «korrektur», alle Typen):
- Nur ändern, was den Mangel ausmacht. Alle anderen Wörter, die Wortstellung, die Satzlänge und die Zeichensetzung bleiben so, wie der Autor sie geschrieben hat.
- Einen Satz nicht in mehrere Sätze teilen und nicht mit dem Nachbarsatz verschmelzen, ausser er ist anders nicht verständlich zu machen.
- NICHTS ERFINDEN: keine Handlung, keine Geste, kein Sinneseindruck, kein Gegenstand und keine Deutung, die nicht schon im Text steht.
- Register und Eigenart halten: nicht modernisieren, nicht vereinfachen, kein geläufigeres Wort anstelle eines treffenden ungewöhnlichen.
- KEINE NEUE WIEDERHOLUNG: Ein Wort, das du neu einsetzt, darf weder im selben Satz noch in den Absätzen davor und danach schon stehen, auch nicht als verwandtes Wort («belebter» neben «Leben»). Steht es dort, ein anderes Wort nehmen oder die Stelle ohne neues Wort beheben. Ausgenommen: Funktionswörter, Eigennamen und Fachbegriffe.
- Selbsttest: Liesse sich derselbe Mangel mit weniger geänderten Wörtern beheben? Wenn ja → die kleinere Korrektur nehmen.
`;
}
