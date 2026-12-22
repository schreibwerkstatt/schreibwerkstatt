# Formenlexikon Deutsch (Grundformen der Wortschatz-Analyse)

`german.dict` ist das morphologische Vollformen-Lexikon von LanguageTool
(Maven `de.danielnaber:german-pos-dict:1.2.4`, Datei
`org/languagetool/resource/de/german.dict`), unverändert. Rund 5 Mio Wortformen
mit Grundform und Wortart, als Morfologik-Automat (CFSA2, Grundform SUFFIX-kodiert,
Trenner `_`, UTF-8).

- **Lizenz:** [Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/)
- **Urheber:** Daniel Naber und die LanguageTool-Mitwirkenden; die Daten beruhen
  ursprünglich auf Morphy (Wolfgang Lezius, http://morphy.wolfganglezius.de).
- **Quelle:** https://github.com/languagetool-org/german-pos-dict

Die Lizenz gilt für diese Datei; der Code, der sie liest
([lib/lexicon/morfologik.js](../../lib/lexicon/morfologik.js),
[lib/lexicon/lemma.js](../../lib/lexicon/lemma.js)), steht unter der Lizenz des
Repositorys. Gelesen wird ausschliesslich nachschlagend, die App gibt die Daten
nicht weiter.

Aktualisieren: neue Version des Maven-Artefakts holen, `german.dict` ersetzen,
`LEXICON_VERSION` in [lib/lexicon/analyze.js](../../lib/lexicon/analyze.js) erhöhen
(die Grundformen ändern sich mit dem Lexikon) und `tests/unit/lexicon-lemma.test.js`
laufen lassen.
