'use strict';
// Seitenpositionen und Kapitelzugehörigkeit für Redundanz-Features. Scan,
// Lese- und Backfill-Pfade verwenden dieselbe Content-Store-Lesereihenfolge.

const contentStore = require('./content-store');

async function redundancyPageOrder(bookId, userEmail) {
  const tree = await contentStore.bookTree(bookId, { userEmail });
  const order = new Map();
  contentStore.flattenTree(tree).forEach((row, pos) => {
    order.set(Number(row.page.id), { pos, chapterId: row.chapterId ?? null });
  });
  return order;
}

module.exports = { redundancyPageOrder };
