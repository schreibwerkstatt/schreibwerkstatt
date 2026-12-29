'use strict';
// Delta-Lauf: Songs entfernen, die aus dem Text gestrichen wurden (docs/komplett.md
// «Songs»). Kein KI-Call: der Titel stand in der früheren Fassung eines geänderten
// Abschnitts und steht heute nicht mehr da. Im Zweifel bleibt der Song.
const { listDeltaSongs, detachSongs } = require('../../../../db/komplett-delta-songs');
const { listPageNamesForBook } = require('../../../../db/content-names');
const { songTitleKey } = require('../../../../db/songs');
const { createPacer } = require('../../../../lib/yield-loop');
const { geleseneFassungen } = require('../textstand');
const searchIndex = require('../../../../lib/search');

const _WORT = /[\p{L}\p{N}]/u;
/** Steht der Titel als eigenes Wort im Text? «Air» nicht in «Airline». Beide normalisiert. */
function _enthaelt(text, titel) {
  for (let i = text.indexOf(titel); i >= 0; i = text.indexOf(titel, i + 1)) {
    const vor = text[i - 1], nach = text[i + titel.length];
    if (!(vor && _WORT.test(vor)) && !(nach && _WORT.test(nach))) return true;
  }
  return false;
}

/** Welche Kapitel-Bezüge haben ihren Text verloren? Rein bis auf die Atempausen.
 *  @param {Array} p.songs    listDeltaSongs
 *  @param {Array} p.vorher   [{ chapterId, text }] frühere Fassung der geänderten Abschnitte
 *  @param {Array} p.heute    [{ chapterId, text }] das ganze Buch
 *  @param {Set}   p.gesehen  Songs, die das Modell im heutigen Text erkannt hat */
async function verschwundeneSongs({ songs, vorher, heute, gesehen }) {
  const pace = createPacer();
  // Dieselbe Normalform für Titel und Text (Anführungszeichen, Gross/klein, Leerraum).
  const prep = async (list) => {
    const out = [];
    for (const p of list) { out.push({ chapterId: p.chapterId, text: songTitleKey({ titel: p.text }) || '' }); await pace(); }
    return out;
  };
  const alt = await prep(vorher), neu = await prep(heute);
  const weg = [];
  for (const s of songs) {
    const titel = songTitleKey(s);
    if (!titel || gesehen.has(s.id)) continue;
    const frueher = new Set();
    for (const p of alt) { if (s.kapitel.includes(p.chapterId) && _enthaelt(p.text, titel)) frueher.add(p.chapterId); await pace(); }
    if (!frueher.size) continue;
    const jetzt = new Set();
    for (const p of neu) { if (_enthaelt(p.text, titel)) jetzt.add(p.chapterId); await pace(); }
    const kapitel = [...frueher].filter(c => !jetzt.has(c));
    // Ohne Kapitel fiele der Song weg. Steht der Titel noch irgendwo, bleibt er samt Bezug.
    if (!kapitel.length || (jetzt.size && kapitel.length === s.kapitel.length)) continue;
    weg.push({ id: s.id, titel: s.titel, kapitel });
  }
  return weg;
}

/** Nach dem letzten Block. `skipIds`: Abschnitte ausgefallener Blöcke, sie gelten weiter
 *  als geändert und kommen im nächsten Lauf dran. → Anzahl gelöschter Songs */
async function retireVanishedSongs({ bookId, userEmail, changes, skipIds, gesehen, log }) {
  const songs = listDeltaSongs(bookId, userEmail);
  if (!songs.length) return 0;
  const ids = new Set([...changes.changed.map(p => p.id), ...changes.removedIds].filter(id => !skipIds.has(id)));
  const fassungen = await geleseneFassungen(bookId, userEmail, changes, ids);
  const vorher = listPageNamesForBook(bookId)
    .filter(p => p.chapter_id != null && fassungen.get(p.page_id)?.text != null)
    .map(p => ({ chapterId: p.chapter_id, text: fassungen.get(p.page_id).text }));
  const heute = changes.contents.map(p => ({ chapterId: p.chapter_id, text: p.text }));
  const weg = await verschwundeneSongs({ songs, vorher, heute, gesehen });
  if (!weg.length) return 0;
  const { geloescht, geaendert } = detachSongs(bookId, userEmail, weg);
  for (const id of [...geloescht, ...geaendert]) searchIndex.upsertSong(id);
  log.info(`Songs nicht mehr im Text: ${geloescht.length} entfernt, ${geaendert.length} in einzelnen Kapiteln gelöst (${weg.map(s => `«${s.titel}»`).slice(0, 8).join(', ')}).`);
  return geloescht.length;
}

module.exports = { retireVanishedSongs, verschwundeneSongs };
