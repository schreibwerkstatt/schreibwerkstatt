'use strict';
// Rueckbau eines abgebrochenen oder gescheiterten Imports in ein BESTEHENDES
// Buch (Modus `merge`). Ein neu angelegtes Buch nimmt `discardImportedBook`
// ([lib/book-create.js]) als Ganzes zurueck; beim Einfuegen in ein bestehendes
// Buch blieben sonst die bis zum Abbruch angelegten Abschnitte und Kapitel als
// halber Import zwischen den eigenen Texten des Users stehen.
//
// Entfernt wird nur, was DIESER Import angelegt hat: zuerst die Abschnitte (sie
// landen im Papierkorb, wie jede geloeschte Seite), dann die Kapitel von innen
// nach aussen — die sind danach leer. Ein Fehler beim Rueckbau wird geloggt;
// der Job-Fehler bleibt der, den der User sieht.

const contentStore = require('./content-store');

/**
 * @param {string} userEmail
 * @param {{ info: Function, warn: Function }} log  Job-Logger
 */
function makeImportRollback(userEmail, log) {
  const ctx = { session: { user: { email: userEmail } } };
  const pages = [];
  const chapters = [];
  let armed = true;
  return {
    page(id) { if (id) pages.push(id); },
    chapter(id) { if (id) chapters.push(id); },
    /** Import steht vollstaendig — ab jetzt nichts mehr zuruecknehmen. */
    commit() { armed = false; },
    /** @returns {Promise<{ pages: number, chapters: number }>} entfernte Knoten */
    async undo() {
      const removed = { pages: 0, chapters: 0 };
      if (!armed) return removed;
      armed = false;
      for (const id of [...pages].reverse()) {
        try { await contentStore.deletePage(id, ctx); removed.pages += 1; }
        catch (e) { log.warn(`Import-Rueckbau: Abschnitt ${id} nicht entfernt: ${e.message}`); }
      }
      for (const id of [...chapters].reverse()) {
        try { await contentStore.deleteChapter(id, ctx); removed.chapters += 1; }
        catch (e) { log.warn(`Import-Rueckbau: Kapitel ${id} nicht entfernt: ${e.message}`); }
      }
      if (removed.pages || removed.chapters) {
        log.info(`Import-Rueckbau: ${removed.pages} Abschnitte, ${removed.chapters} Kapitel entfernt`);
      }
      return removed;
    },
  };
}

module.exports = { makeImportRollback };
