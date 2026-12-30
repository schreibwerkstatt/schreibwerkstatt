'use strict';
// Reihenfolge-Helfer fuer Importe und den Tagebuch-Kalender (placeByDate).
//
// appendImportedTree: eine frisch angelegte Gliederung (Manuskript-Import) in
// book_order ans Ende des Buchs haengen — in genau der Reihenfolge, in der sie
// im Dokument stand.
// Ohne diesen Schritt rekonstruiert ensureTree die Reihenfolge aus
// chapters.position/pages.position: Kapitel zaehlen dort pro Geschwisterliste,
// Abschnitte buchweit, und ein Kapitel schlaegt bei gleicher Position den
// Abschnitt — ein Vorwort landet so hinter Kapitel 1, eine Kapiteleinleitung
// hinter den Unterkapiteln.

const { db } = require('../../db/connection');
const logger = require('../../logger');
const bookOrder = require('../../db/book-order');
const { diaryDayKey, dateInsertIndex } = require('../../public/js/book/diary-date.js');
const { monthFromChapterName } = require('../../public/js/shared/month-name.js');

/**
 * @param {number} bookId
 * @param {Array<{type:'chapter',id:number,children:Array}|{type:'page',id:number}>} nodes
 *   Neu angelegte Knoten in Dokument-Reihenfolge (ids existieren bereits).
 */
function appendImportedTree(bookId, nodes) {
  if (!Array.isArray(nodes) || !nodes.length) return;
  const ids = { chapter: new Set(), page: new Set() };
  (function collect(ns) {
    for (const n of ns) {
      ids[n.type].add(n.id);
      if (n.children) collect(n.children);
    }
  })(nodes);
  const ordered = bookOrder.ensureTree(bookId);
  const strip = (ns) => ns
    .filter(n => !ids[n.type]?.has(n.id))
    .map(n => (n.type === 'chapter' ? { ...n, children: strip(n.children || []) } : n));
  // updated_by bleibt beim letzten echten Umsortierer — Anlegen ist kein Reorder.
  bookOrder.putOrder(bookId, [...strip(ordered?.tree || []), ...nodes], ordered?.updated_by ?? null);
}

/**
 * Kapitel mit Sortierschluessel innerhalb ihrer Geschwisterliste ordnen, ohne
 * die uebrigen Eintraege zu bewegen: die Kapitel mit Schluessel tauschen nur
 * untereinander ihre Plaetze (Ordner-Import: Jahres- und Monatskapitel
 * chronologisch, auch wenn ein Merge ein frueheres Jahr nachliefert).
 * @param {number} bookId
 * @param {Map<number, number>} keyById  chapter_id → Sortierschluessel
 */
function sortChapterSlots(bookId, keyById) {
  if (!keyById?.size) return;
  const ordered = bookOrder.ensureTree(bookId);
  let changed = false;
  const sortLevel = (ns) => {
    const slots = [];
    ns.forEach((n, i) => { if (n.type === 'chapter' && keyById.has(n.id)) slots.push(i); });
    const sorted = slots.map(i => ns[i]).sort((a, b) => keyById.get(a.id) - keyById.get(b.id));
    slots.forEach((slot, k) => { if (ns[slot] !== sorted[k]) changed = true; ns[slot] = sorted[k]; });
    for (const n of ns) if (n.type === 'chapter') sortLevel(n.children || (n.children = []));
  };
  const tree = JSON.parse(JSON.stringify(ordered?.tree || []));
  sortLevel(tree);
  if (changed) bookOrder.putOrder(bookId, tree, ordered?.updated_by ?? null);
}

// Namen der Geschwister gleichen Typs; die Kapitel-/Buchgrenze hält die Liste klein.
const _pageNamesStmt = db.prepare(
  'SELECT page_id AS id, page_name AS name FROM pages WHERE book_id = ? AND chapter_id IS ?');
const _chapterNamesStmt = db.prepare(
  'SELECT chapter_id AS id, chapter_name AS name FROM chapters WHERE book_id = ? AND parent_chapter_id IS ?');
const _chapterNameStmt = db.prepare('SELECT chapter_name AS name FROM chapters WHERE chapter_id = ?');

/**
 * Frisch angelegten Knoten chronologisch in seine Geschwisterliste stellen
 * (Tagebuch-Kalender, `by_date`): Abschnitte nach Tag, oberste Kapitel nach Jahr,
 * Unterkapitel eines Jahres nach Monat. Ohne erkennbares Datum bleibt er am Ende.
 * Bestehende Knoten behalten ihre Reihenfolge untereinander.
 * @param {number} bookId
 * @param {'page'|'chapter'} type
 * @param {number} id  liegt schon in pages/chapters
 */
function _placeByDate(bookId, type, id) {
  const ordered = bookOrder.ensureTree(bookId);
  const tree = JSON.parse(JSON.stringify(ordered?.tree || []));
  const find = (nodes, parentId) => {
    if (nodes.some(n => n.type === type && n.id === id)) return { list: nodes, parentId };
    for (const n of nodes) {
      const hit = n.type === 'chapter' && n.children ? find(n.children, n.id) : null;
      if (hit) return hit;
    }
    return null;
  };
  const hit = find(tree, null);
  if (!hit) return;
  const { list, parentId } = hit;
  const names = new Map((type === 'page' ? _pageNamesStmt : _chapterNamesStmt)
    .all(bookId, parentId).map(r => [r.id, r.name]));
  const parentName = parentId == null ? null : _chapterNameStmt.get(parentId)?.name;
  const keyOf = (n) => {
    if (n.type !== type) return null;
    const name = names.get(n.id);
    if (type === 'page') return diaryDayKey(name);
    if (parentId == null) return /^\d{4}$/.test(name || '') ? Number(name) : null;
    return monthFromChapterName(name, parentName);
  };
  const from = list.findIndex(n => n.type === type && n.id === id);
  const [node] = list.splice(from, 1);
  const key = keyOf(node);
  if (key == null) return;
  const to = dateInsertIndex(list.map(keyOf), key);
  if (to === from) return;
  list.splice(to, 0, node);
  bookOrder.putOrder(bookId, tree, ordered?.updated_by ?? null);
}

/** Wie oben; ein Fehler blockiert die Anlage nicht (Knoten bleibt am Ende) → false. */
function placeByDate(bookId, type, id) {
  try { _placeByDate(bookId, type, id); return true; }
  catch (e) {
    logger.warn(`[content-store] Einsortieren nach Datum fehlgeschlagen (book=${bookId}, ${type}=${id}): ${e.message}`);
    return false;
  }
}

module.exports = { appendImportedTree, sortChapterSlots, placeByDate };
