# Formenlexikon Deutsch (Grundformen)

`public/vendor/german-pos-dict-1.2.4.dict` ist das morphologische Vollformen-Lexikon von LanguageTool
(Maven `de.danielnaber:german-pos-dict:1.2.4`, Datei
`org/languagetool/resource/de/german.dict`), unverändert. Rund 5 Mio Wortformen
mit Grundform und Wortart, als Morfologik-Automat (CFSA2, Grundform SUFFIX-kodiert,
Trenner `_`, UTF-8).

- **Lizenz:** [Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/)
- **Urheber:** Daniel Naber und die LanguageTool-Mitwirkenden; die Daten beruhen
  ursprünglich auf Morphy (Wolfgang Lezius, http://morphy.wolfganglezius.de).
- **Quelle:** https://github.com/languagetool-org/german-pos-dict

Die Lizenz gilt für diese Datei; der Code, der sie liest
([public/js/shared/morfologik.js](../../js/shared/morfologik.js),
[public/js/shared/lemma.js](../../js/shared/lemma.js)), steht unter der Lizenz des
Repositorys. Gelesen wird ausschliesslich nachschlagend: der Server für Wortschatz
und Stil-Heatmap, der Browser für die Wortwiederholung der Stilmarkierungen — dafür
liefert die App die Datei unverändert aus (CC BY-SA 4.0 erlaubt die Weitergabe mit
diesem Nachweis).

Aktualisieren: neue Version des Maven-Artefakts holen, als
`german-pos-dict-<version>.dict` ablegen (neuer Name, damit der Vendor-Cache des
Service Workers sie neu lädt), `LEXICON_DICT` in
[public/js/shared/lemma.js](../../js/shared/lemma.js) umstellen, `LEXICON_VERSION` in
[lib/lexicon/analyze.js](../../../lib/lexicon/analyze.js) und `METRICS_VERSION` in
[lib/page-index.js](../../../lib/page-index.js) erhöhen (die Grundformen ändern sich mit
dem Lexikon) und `tests/unit/lexicon-lemma.test.js` laufen lassen.
