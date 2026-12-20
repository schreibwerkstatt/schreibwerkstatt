'use strict';
// Lazy-Zugriff auf die Indexe, die der Content-Store nach jedem Body-Write
// nachzieht (FTS, Quellen-Belege, Querverweise). Lazy, damit ein Ladefehler
// den Content-Store nicht mitnimmt. Geteilt von index.js und merge-page.js.

const logger = require('../../logger');

function _lazy(path, label) {
  let cached = null;
  return function load() {
    if (cached !== null) return cached || null;
    try { cached = require(path); }
    catch (e) {
      logger.warn(`[content-store] ${label} nicht verfuegbar: ${e.message}`);
      cached = false;
    }
    return cached || null;
  };
}

module.exports = {
  searchIndex: _lazy('../search', 'searchIndex'),
  citeIndex: _lazy('../cite-index', 'citeIndex'),
  xrefIndex: _lazy('../xref-index', 'xrefIndex'),
};
