#!/usr/bin/env node
'use strict';
// Word-Rücklauf zum Ausprobieren (docs/word-review.md).
//
//   node scripts/docx-review-demo.js <book-id> <ziel.docx> [--ohne-lesezeichen]
//
// Exportiert das Buch aus der lokalen DB wie der Word-Export (echte Block-IDs als
// Lesezeichen) und überarbeitet die Datei so, wie Word sie mit eingeschalteter
// Änderungsverfolgung speichert: Ersetzungen zweier Urheber, ein neuer Absatz,
// ein Kommentar mit Antwort (DEMO_EDITS aus tests/fixtures/docx-review-fixture.js).
// Die Fundstellen stammen aus dem Demo-Buch «Die Verwandlung» (lib/demo-book.js);
// in einem anderen Buch fehlen sie, dann bricht das Skript mit Hinweis ab.
//
// Die Datei danach in der Word-Export-Karte unter «Änderungen mit Word
// austauschen» einlesen. Schreibt nur die Zieldatei, nichts in die DB.
// Zieldatei ausserhalb des Checkouts ablegen (Repo ist öffentlich).

const fs = require('fs');
const path = require('path');

async function main() {
  const [idArg, out, flag] = process.argv.slice(2);
  const bookId = parseInt(idArg, 10);
  if (!Number.isInteger(bookId) || bookId <= 0 || !out) {
    console.error('Aufruf: node scripts/docx-review-demo.js <book-id> <ziel.docx> [--ohne-lesezeichen]');
    process.exit(2);
  }
  const { loadContents } = require('../lib/load-contents');
  const { makeReviewedDocx } = require('../tests/fixtures/docx-review-fixture');
  const bundle = await loadContents({ scope: 'book', id: bookId });
  let buf;
  try {
    buf = await makeReviewedDocx({ bundle, stripBookmarks: flag === '--ohne-lesezeichen' });
  } catch (e) {
    console.error(`Überarbeitung nicht möglich (${e.message}). Ist Buch ${bookId} das Demo-Buch «Die Verwandlung»?`);
    process.exit(1);
  }
  fs.writeFileSync(path.resolve(out), buf);
  console.log(`Geschrieben: ${path.resolve(out)} (${Math.round(buf.length / 1024)} KB)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
