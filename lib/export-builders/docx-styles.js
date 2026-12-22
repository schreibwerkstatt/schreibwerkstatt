'use strict';
// Word-Styles des Exports (Standard, Ueberschriften, benannte Absatzformate).
// Ausgelagert aus lib/export-builders/docx.js (LOC-Obergrenze).
//
// Benannte Formate statt Inline-Formatierung, wo das Lektorat umformatieren
// will: Verzeichnis, Anmerkungsapparat, Dachzeile, Lead, Inhaltsverzeichnis-Titel
// — einmal im Format geaendert statt Absatz fuer Absatz.

const { LineRuleType, convertMillimetersToTwip } = require('docx');

// Benannter Word-Style der Verzeichniseinträge (hängender Einzug).
const BIB_STYLE_ID = 'Bibliography';
// Eigener Style statt Wiederverwendung von `Bibliography`: der Apparat steht
// mehrfach im Dokument und soll in Word unabhaengig vom Verzeichnis
// umformatierbar sein (andere Groesse, anderer Einzug).
const NOTES_STYLE_ID = 'Endnotes';
// Titel-Kopf eines Beitrags (Titel-Werkstatt).
const KICKER_STYLE_ID = 'ArticleKicker';
const LEAD_STYLE_ID = 'ArticleLead';
// Titel des Inhaltsverzeichnisses: gross wie Heading 1, aber OHNE Gliederungs-
// ebene — sonst nimmt das TOC-Feld seinen eigenen Titel als ersten Eintrag auf.
// Name wie Words eingebautes Format, damit Word es als solches erkennt.
const TOC_HEADING_STYLE_ID = 'TOCHeading';
const BIB_HANG_MM = 5;

const LINE_MULT = { single: 240, oneAndHalf: 360, double: 480 };

function buildStyles(cfg) {
  const line = LINE_MULT[cfg.font.lineSpacing] || LINE_MULT.double;
  const sizeHp = cfg.font.sizePt * 2; // docx-Grössen sind Halbpunkte
  return {
    default: {
      document: {
        run: { font: cfg.font.family, size: sizeHp },
        paragraph: { spacing: { line, lineRule: LineRuleType.AUTO } },
      },
      title: { run: { font: cfg.font.family, size: (cfg.font.sizePt + 14) * 2, bold: true } },
      heading1: { run: { font: cfg.font.family, size: (cfg.font.sizePt + 6) * 2, bold: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 0 } },
      heading2: { run: { font: cfg.font.family, size: (cfg.font.sizePt + 3) * 2, bold: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 1 } },
      heading3: { run: { font: cfg.font.family, size: (cfg.font.sizePt + 1) * 2, bold: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 2 } },
      // Seitentitel: dieselbe Groesse wie der Fliesstext, nur fett. Die
      // vierte Stufe soll die Seite markieren, nicht mit den Kapiteln
      // konkurrieren.
      heading4: { run: { font: cfg.font.family, size: cfg.font.sizePt * 2, bold: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 3 } },
      // Ueberschriften, die der Autor im Seitentext gesetzt hat: unter dem
      // Seitentitel und ausserhalb des TOC-Feld-Bereichs (outlineLevel 4/5).
      heading5: { run: { font: cfg.font.family, size: cfg.font.sizePt * 2, bold: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 4 } },
      heading6: { run: { font: cfg.font.family, size: cfg.font.sizePt * 2, bold: true, italics: true }, paragraph: { spacing: { line, lineRule: LineRuleType.AUTO }, outlineLevel: 5 } },
    },
    // Quellenverzeichnis: hängender Einzug (erste Zeile am Rand, Folgezeilen
    // eingerückt) und einfacher Zeilenabstand — ein Verzeichnis wird gelesen,
    // nicht lektoriert, und braucht den doppelten Manuskript-Durchschuss nicht.
    paragraphStyles: [{
      id: BIB_STYLE_ID,
      name: BIB_STYLE_ID,
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: cfg.font.family, size: sizeHp },
      paragraph: {
        spacing: { line: LINE_MULT.single, lineRule: LineRuleType.AUTO, after: 80 },
        indent: {
          left: convertMillimetersToTwip(BIB_HANG_MM),
          hanging: convertMillimetersToTwip(BIB_HANG_MM),
        },
      },
    }, {
      // Anmerkungsapparat: wie das Verzeichnis hängend eingerückt und einfach
      // durchschossen, aber eine Stufe kleiner — er ist Beiwerk zum Kapitel,
      // nicht dessen Fortsetzung. Eigener Style, damit er in Word unabhaengig
      // vom Verzeichnis umformatierbar bleibt.
      id: NOTES_STYLE_ID,
      name: NOTES_STYLE_ID,
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: cfg.font.family, size: Math.max(2, sizeHp - 4) },
      paragraph: {
        spacing: { line: LINE_MULT.single, lineRule: LineRuleType.AUTO, after: 60 },
        indent: {
          left: convertMillimetersToTwip(BIB_HANG_MM),
          hanging: convertMillimetersToTwip(BIB_HANG_MM),
        },
      },
    }, {
      // Dachzeile: klein, gesperrt, in Versalien — die Versalien setzt Word
      // ueber `allCaps`, der gespeicherte Wortlaut bleibt unangetastet (ein
      // Export darf den Text des Autors nicht umschreiben).
      id: KICKER_STYLE_ID,
      name: KICKER_STYLE_ID,
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: cfg.font.family, size: Math.max(2, sizeHp - 4), bold: true, allCaps: true, characterSpacing: 20 },
      paragraph: { spacing: { line: LINE_MULT.single, lineRule: LineRuleType.AUTO, before: 360, after: 40 } },
    }, {
      // Lead: eine Stufe groesser als der Fliesstext, ohne Erstzeilen-Einzug —
      // er ist der Einstieg in den Beitrag, nicht dessen erster Absatz.
      id: LEAD_STYLE_ID,
      name: LEAD_STYLE_ID,
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: cfg.font.family, size: sizeHp + 2 },
      paragraph: {
        spacing: { line, lineRule: LineRuleType.AUTO, after: 200 },
        indent: { firstLine: 0 },
      },
    }, {
      id: TOC_HEADING_STYLE_ID,
      name: 'TOC Heading',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: cfg.font.family, size: (cfg.font.sizePt + 6) * 2, bold: true },
      paragraph: { spacing: { line, lineRule: LineRuleType.AUTO, before: 480, after: 240 } },
    }],
  };
}

module.exports = {
  buildStyles, LINE_MULT,
  BIB_STYLE_ID, NOTES_STYLE_ID, KICKER_STYLE_ID, LEAD_STYLE_ID, TOC_HEADING_STYLE_ID,
};
