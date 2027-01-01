'use strict';
// Liefert alle Kapitel + Seiten eines Buchs in Lesereihenfolge mit vollem HTML.
// Frontend rendert daraus den durchgehend scrollbaren Bucheditor.
//
// Server-Side-Aggregation statt N Client-Requests: eine Anfrage statt 50+. Laden,
// Serialisieren und Senden laufen in kurzen Stücken (lib/yield-loop.js): ein Tagebuch
// mit 16 MB HTML hielte sonst jeden anderen User rund 200 ms an.
//
// Frische Reads: gleicher Vertrag wie selectPage(p) — Cache-Lieferung okay,
// Save-Pfad pro Block macht `checkPageConflict`/`savePage` mit Stale-Schutz.

const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const express = require('express');
const contentStore = require('../lib/content-store');
const { aclParamGuard } = require('../lib/acl');
const logger = require('../logger');
const { manuscriptStream } = require('../lib/esm-bridge');
const { createPacer } = require('../lib/yield-loop');

// Abschnitte je Abfrage und Puffer der Antwort.
const BATCH = 40;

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

// Feldliste bewusst schmal — bei einem grossen Buch geht jedes zusätzliche
// Feld mal Seitenzahl über die Leitung. Konsumenten: Bucheditor
// (public/js/cards/book-editor-card.js) und der Fassungen-Reader als
// Diff-Basis (public/js/cards/snapshots-card.js, liest pageId + html).
function pageJson(d, meta) {
  return {
    pageId: d.id,
    pageName: d.name,
    pagePriority: d.position,
    chapterId: d.chapter_id || null,
    chapterName: meta._chapterName,
    html: d.html || '',
    updated_at: d.updated_at,
  };
}

router.get('/:book_id/contents', async (req, res) => {
  const bookId = req.bookId;
  const t0 = process.hrtime.bigint();
  const ms = (t) => Number(process.hrtime.bigint() - t) / 1e6;
  const since = (t) => Math.round(ms(t));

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

    // Elternkette fuer die Kapitel-Header (public/js/manuscript-stream.js#fromPages):
    // EINMAL je Kapitel statt je Seite — so bekommt auch ein Kapitel ohne
    // eigenen Abschnitt («Teil I» nur mit Unterkapiteln) seinen Header, und
    // Unterkapitel tragen ihre echte Tiefe.
    const { chaptersFromTree } = await manuscriptStream();
    const chapters = chaptersFromTree(tree);

    // Selbst serialisieren statt res.json(): gleiche Ausgabe, aber in Stücken, und
    // Grösse und Dauer werden messbar. Gesendet wird erst, wenn alles geladen ist —
    // ein Fehler beim Laden bleibt ein sauberes 500.
    const pace = createPacer();
    const chunks = [Buffer.from(`{"bookId":${JSON.stringify(bookId)},"chapters":${JSON.stringify(chapters)},"pages":[`)];
    let count = 0;
    let bodiesMs = 0;
    let jsonMs = 0;
    for (let i = 0; i < flatMetas.length; i += BATCH) {
      await pace();
      const metas = flatMetas.slice(i, i + BATCH);
      const tBodies = process.hrtime.bigint();
      // loadPagesBatch laesst fehlende Seiten aus; die Zuordnung per id haelt die
      // Meta-Felder (_chapterName) am Detail.
      const details = await contentStore.loadPagesBatch(metas, req, { onError: () => null });
      bodiesMs += ms(tBodies);
      const tJson = process.hrtime.bigint();
      const metaById = new Map(metas.map(m => [m.id, m]));
      let part = '';
      for (const d of details) part += (count++ ? ',' : '') + JSON.stringify(pageJson(d, metaById.get(d.id)));
      if (part) chunks.push(Buffer.from(part));
      jsonMs += ms(tJson);
    }
    chunks.push(Buffer.from(`],"missing":${flatMetas.length - count}}`));

    // ETag wie bei res.send(): ein unverändertes Buch geht als 304 zurück.
    const hash = createHash('sha1');
    let rawBytes = 0;
    for (const c of chunks) { await pace(); hash.update(c); rawBytes += c.length; }
    res.set('ETag', `W/"${rawBytes.toString(16)}-${hash.digest('base64').slice(0, 27)}"`);
    logContentsTiming(res, bookId, {
      pages: count, chapters: chapters.length, rawBytes,
      treeMs, bodiesMs: Math.round(bodiesMs), jsonMs: Math.round(jsonMs), serverMs: since(t0),
    });
    res.type('application/json');
    if (req.fresh) return res.status(304).end();
    // Abbruch durch den Browser: die Messzeile meldet ihn bereits.
    await pipeline(Readable.from(chunks, { objectMode: false }), res).catch(() => {});
  } catch (e) {
    // Interne Meldung nur ins Log: der Client zeigt den übersetzten error_code.
    logger.error(`[book-editor/contents] ${e.message}`);
    res.status(500).json({ error_code: 'LOAD_FAILED' });
  }
});

module.exports = router;
