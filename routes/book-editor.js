'use strict';
// Liefert alle Kapitel + Seiten eines Buchs in Lesereihenfolge mit vollem HTML.
// Frontend rendert daraus den durchgehend scrollbaren Bucheditor.
//
// Server-Side-Aggregation statt N Client-Requests: eine Anfrage statt 50+,
// die Abschnitts-Bodies kommen in EINER Abfrage (content-store#loadPagesBatch).
//
// Frische Reads: gleicher Vertrag wie selectPage(p) — Cache-Lieferung okay,
// Save-Pfad pro Block macht `checkPageConflict`/`savePage` mit Stale-Schutz.

const express = require('express');
const contentStore = require('../lib/content-store');
const { aclParamGuard } = require('../lib/acl');
const logger = require('../logger');

const router = express.Router();
// Bucheditor liefert Volltext-Buch; viewer reicht.
router.param('book_id', aclParamGuard('viewer'));

// Messzeile je Aufruf (INFO): wo die Zeit eines grossen Buchs bleibt — Server
// (Baum, Abschnitts-Bodies, JSON) oder Übertragung bis `finish`. `finish`
// heisst: die letzten Bytes liegen im Socket-Puffer Richtung Reverse-Proxy;
// puffert der Proxy, ist die Strecke zum Browser darin nicht enthalten.
// «gesendet» ist der Socket-Zuwachs (komprimiert, inkl. Header).
function _mb(bytes) { return `${(bytes / 1e6).toFixed(1)} MB`; }

function logContentsTiming(res, bookId, m) {
  const sock = res.socket;
  const wire0 = sock ? sock.bytesWritten : 0;
  const tSend = process.hrtime.bigint();
  let done = false;
  const emit = (aborted) => {
    if (done) return;
    done = true;
    const transferMs = Number((process.hrtime.bigint() - tSend) / 1_000_000n);
    const wire = sock ? sock.bytesWritten - wire0 : 0;
    logger.info(
      `book-editor/contents Buch ${bookId}: ${m.pages} Abschnitte, ${m.chapters} Kapitel, `
      + `${_mb(m.rawBytes)} roh / ${_mb(wire)} gesendet · Baum ${m.treeMs}ms · Bodies ${m.bodiesMs}ms · `
      + `JSON ${m.jsonMs}ms · ${aborted ? 'ABGEBROCHEN nach' : 'Übertragung'} ${transferMs}ms `
      + `(gesamt ${m.serverMs + transferMs}ms)`,
    );
  };
  res.on('finish', () => emit(false));
  res.on('close', () => emit(!res.writableFinished));
}

router.get('/:book_id/contents', async (req, res) => {
  const bookId = req.bookId;
  const t0 = process.hrtime.bigint();
  const since = (t) => Number((process.hrtime.bigint() - t) / 1_000_000n);

  try {
    const tree = await contentStore.bookTree(bookId, req);
    const treeMs = since(t0);

    // Flat-Liste in Lesereihenfolge: Seiten ohne Kapitel zuerst, dann Kapitel
    // depth-first (gleiche Reihenfolge wie pagetree, siehe public/js/book/tree.js).
    // _chapterName ist das direkt umschliessende Kapitel.
    const solos = [];
    const inChapters = [];
    for (const { page, chapterId, chapterName } of contentStore.flattenTree(tree)) {
      (chapterId == null ? solos : inChapters).push({ ...page, _chapterName: chapterName });
    }
    const flatMetas = [...solos, ...inChapters];

    const tBodies = process.hrtime.bigint();
    const details = await contentStore.loadPagesBatch(flatMetas, req, { onError: () => null });
    const bodiesMs = since(tBodies);

    // loadPagesBatch liefert in Meta-Reihenfolge und laesst fehlende Seiten aus;
    // die Zuordnung per id haelt die Meta-Felder (_chapterName) am Detail.
    // Feldliste bewusst schmal — bei einem grossen Buch geht jedes zusätzliche
    // Feld mal Seitenzahl über die Leitung. Konsumenten: Bucheditor
    // (public/js/cards/book-editor-card.js) und der Fassungen-Reader als
    // Diff-Basis (public/js/cards/snapshots-card.js, liest pageId + html).
    const byId = new Map(details.map(d => [d.id, d]));
    const ordered = flatMetas
      .map(meta => {
        const d = byId.get(meta.id);
        if (!d) return null;
        return {
          pageId: d.id,
          pageName: d.name,
          pagePriority: d.position,
          chapterId: d.chapter_id || null,
          chapterName: meta._chapterName,
          html: d.html || '',
          updated_at: d.updated_at,
        };
      })
      .filter(Boolean);

    // Elternkette fuer die Kapitel-Header (public/js/manuscript-stream.js#fromPages):
    // EINMAL je Kapitel statt je Seite — so bekommt auch ein Kapitel ohne
    // eigenen Abschnitt («Teil I» nur mit Unterkapiteln) seinen Header, und
    // Unterkapitel tragen ihre echte Tiefe.
    const chapters = [];
    (function walk(list, parentId) {
      for (const c of (list || [])) {
        chapters.push({ id: c.id, name: c.name, parentId });
        walk(c.subchapters, c.id);
      }
    })(tree.chapters, null);

    // Selbst serialisieren statt res.json(): gleiche Ausgabe, aber Grösse und
    // Dauer werden messbar.
    const tJson = process.hrtime.bigint();
    const body = JSON.stringify({
      bookId,
      chapters,
      pages: ordered,
      missing: flatMetas.length - ordered.length,
    });
    const jsonMs = since(tJson);
    logContentsTiming(res, bookId, {
      pages: ordered.length, chapters: chapters.length, rawBytes: Buffer.byteLength(body),
      treeMs, bodiesMs, jsonMs, serverMs: since(t0),
    });
    res.type('application/json').send(body);
  } catch (e) {
    // Interne Meldung nur ins Log: der Client zeigt den übersetzten error_code.
    logger.error(`[book-editor/contents] ${e.message}`);
    res.status(500).json({ error_code: 'LOAD_FAILED' });
  }
});

module.exports = router;
