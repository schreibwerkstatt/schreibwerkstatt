// Diary-Kalender: Anlage eines Eintrags (Jahr-Kapitel, Monats-Unterkapitel,
// Abschnitt) aus Kalender-Klick oder «Heute eintragen». Teil von
// book/diary-calendar.js (Facade), ins Root gespreadet.

import { contentRepo } from '../../repo/content.js';
import { fetchJson } from '../../utils.js';
import { insertChapterItem } from '../tree/load.js';
import { dateInsertIndex } from '../diary-date.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { isChapterItem, findChapterItem } from '../tree/chapter-items.js';
import { monthFromChapterName, monthNames } from '../../shared/month-name.js';
import { _ensureCache } from './pure.js';

// Abbruch-Signal der Anlage-Kette in _createDiaryEntry: Buch während eines
// awaits gewechselt. Kein Fehler für den User (er hat das Buch selbst gewechselt).
class DiaryBookSwitched extends Error {}
function _assertDiaryBook(bookId) {
  if (!isSelectedBook(bookId)) throw new DiaryBookSwitched();
}

export const diaryCreateMethods = {
  // Heute-Button-Handler. Öffnet bestehenden Eintrag oder legt neuen an.
  createDiaryEntryToday() {
    this._createDiaryEntry(this._diaryToday());
  },

  diaryHasTodayEntry() {
    return this.diaryCalendarPagesMap().has(this._diaryToday());
  },

  // «Heute eintragen» zeigen? Erst, wenn der Baum des Buchs da ist.
  diaryCanCreateToday() {
    return this._diaryReady() && !!this.canEdit?.() && !this.diaryHasTodayEntry();
  },

  // Lädt Buchsprache (de/en) aus /booksettings. Bewusst ohne Cache: gebraucht
  // nur beim Anlegen eines Monatskapitels (selten), und eine in den
  // Bucheinstellungen geänderte Sprache gilt so sofort. Default 'de'.
  async _getDiaryBookLanguage(bookId = this.$store.nav.selectedBookId) {
    const id = String(bookId || '');
    if (!id) return 'de';
    try {
      const data = await fetchJson(`/booksettings/${id}`);
      return data?.language === 'en' ? 'en' : 'de';
    } catch {
      return 'de';
    }
  },

  // Liefert Chapter-ID, in die ein neuer Diary-Eintrag für `monthNum` im
  // `year` gehört. Heuristik: Hat das Jahr-Kapitel Sub-Kapitel, die nach ihrem
  // Namen Monate sind (shared/month-name.js#monthFromChapterName, dieselbe
  // Erkennung wie der Ordner-Import; die Position zählt nicht)?
  // - keine Sub-Kapitel, aber eigene Einträge → Jahr-Kapitel selbst
  // - ganz leeres Jahr → Gliederung des nächstgelegenen Jahres übernehmen
  //   (_diaryEmptyYearWantsMonths)
  // - Sub-Kapitel existieren, aber keine month-style → Jahr-Kapitel (User
  //   organisiert nach anderem Schema; nicht überschreiben)
  // - month-style Sub-Kapitel vorhanden, gesuchter Monat dabei → matching Sub
  // - month-style Sub-Kapitel vorhanden, Monat fehlt → neu anlegen
  //   (Name "YYYY <Monatsname>" in Buchsprache, position = monthNum)
  async _resolveDiaryEntryChapter(yearChapterId, year, monthNum, bookId) {
    const subs = (this.$store.nav.tree || []).filter(it =>
      isChapterItem(it)
        && String(it.parent_id) === String(yearChapterId)
    );
    if (!subs.length && !this._diaryEmptyYearWantsMonths(yearChapterId, year)) return yearChapterId;

    const monthSubs = subs
      .map(s => ({ sub: s, month: monthFromChapterName(s.name, year) }))
      .filter(x => x.month);
    if (subs.length && !monthSubs.length) return yearChapterId;

    const match = monthSubs.find(x => x.month === monthNum);
    if (match) return match.sub.id;

    const lang = await this._getDiaryBookLanguage(bookId);
    _assertDiaryBook(bookId);
    const subName = `${year} ${monthNames(lang)[monthNum - 1]}`;
    const created = await contentRepo.createChapter({
      book_id: parseInt(bookId, 10),
      name: subName,
      parent_chapter_id: yearChapterId,
      position: monthNum,
      by_date: true,
    });
    if (!created?.id) throw new Error('createChapter (month) returned no id');
    _assertDiaryBook(bookId);
    // Sub-Kapitel-Mutation: granularer Tree-Mirror deckt das nicht zuverlässig
    // ab. wake-Reload behält Selektion + State, erneuert nur Tree/Pages.
    await this.loadPages({ source: 'wake' });
    _assertDiaryBook(bookId);
    return created.id;
  },

  // Ein frisches Jahr-Kapitel hat noch keine Unterkapitel; ohne diesen Blick
  // landete am 1. Januar das ganze Jahr flach im Jahr-Kapitel, obwohl der User
  // nach Monaten gliedert. Massgeblich ist das jüngste frühere Jahr mit Inhalt,
  // sonst das früheste spätere.
  _diaryEmptyYearWantsMonths(yearChapterId, year) {
    const tree = this.$store.nav.tree || [];
    if (findChapterItem(tree, yearChapterId)?.pages?.length) return false;
    const childrenOf = (id) => tree.filter(it => isChapterItem(it) && String(it.parent_id) === String(id));
    const years = new Map(); // Jahr → nach Monaten gegliedert?
    for (const it of tree) {
      if (!isChapterItem(it) || it.parent_id || !/^\d{4}$/.test(it.name) || Number(it.name) === year) continue;
      const kids = childrenOf(it.id);
      if (!kids.length && !it.pages?.length) continue;
      const y = Number(it.name);
      years.set(y, !!years.get(y) || kids.some(k => monthFromChapterName(k.name, y)));
    }
    const sorted = [...years.keys()].sort((a, b) => a - b);
    const ref = sorted.filter(y => y < year).pop() ?? sorted[0];
    return ref != null && years.get(ref);
  },

  // Sichert Jahr-Kapitel `YYYY` (Name = Jahrzahl, position = Jahrzahl).
  // Pattern stammt aus folder-import (routes/jobs/folder-import.js): ein
  // Top-Level-Kapitel pro Jahr. Liefert Chapter-ID.
  async _ensureDiaryYearChapter(year, bookId) {
    const yearStr = String(year);
    const existing = this.$store.nav.tree.find(
      it => isChapterItem(it) && it.name === yearStr
    );
    if (existing) return existing.id;
    const created = await contentRepo.createChapter({
      book_id: parseInt(bookId, 10),
      name: yearStr,
      position: parseInt(yearStr, 10),
      by_date: true,
    });
    if (!created?.id) throw new Error('createChapter returned no id');
    _assertDiaryBook(bookId);
    const chapterItem = {
      type: 'chapter',
      id: created.id,
      name: created.name,
      priority: created.position ?? parseInt(yearStr, 10),
      depth: 1,
      parent_id: null,
      hasChildren: false,
      open: true,
      solo: false,
      pages: [],
    };
    // Jahr-Kapitel sind chronologisch sortiert: hinter das letzte frühere Jahr
    // einfuegen, sonst vor das erste spaetere — nach dem Namen, wie der Server
    // (`by_date`). `priority` taugt nicht: sie ist die Position im Buch, keine
    // Jahrzahl. Kein globaler Sort, er risse Sub-Kapitel aus ihrem Parent.
    const topLevel = this.$store.nav.tree.filter(
      i => isChapterItem(i) && (i.depth || 1) === 1);
    const at = dateInsertIndex(topLevel.map(i => (/^\d{4}$/.test(i.name) ? i.name : null)), yearStr);
    this.$store.nav.tree = insertChapterItem(this.$store.nav.tree, chapterItem, {
      afterChapterId: topLevel[at - 1]?.id ?? null,
      beforeChapterId: topLevel[at]?.id ?? null,
    });
    return created.id;
  },

  // Erstellt Diary-Page mit Name = dateIso (`YYYY-MM-DD`) im passenden
  // Jahr-Kapitel und öffnet sie. Existiert bereits eine Page für dieses
  // Datum, wird sie geöffnet statt dupliziert.
  // Einhängen über tree/structure.js; dessen neue Array-Identität verwirft den
  // Diary-Cache (pagesRef).
  //
  // Anlagen laufen nacheinander (Kette im Cache): zwei schnelle Klicks auf
  // verschiedene leere Tage fänden sonst beide kein Jahr-/Monatskapitel und
  // legten es doppelt an. Ein Klick auf denselben Tag während der Anlage
  // verpufft.
  async _createDiaryEntry(dateIso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso || '')) return;
    if (!this.canEdit?.() || !this._diaryReady()) return;
    const pending = this._diaryPendingDates || (this._diaryPendingDates = new Set());
    if (this._diaryCreatingDate === dateIso || pending.has(dateIso)) return;
    // Buch-ID EINMAL beim Klick lesen: die Kette legt bis zu drei Objekte an
    // (Jahr, Monat, Seite). Wechselt der User dazwischen das Buch, darf der
    // Rest weder im neuen Buch landen noch dessen Tree/Pages mutieren → Abbruch.
    const bookId = this.$store.nav.selectedBookId;
    const cache = _ensureCache(this);
    const prev = cache.createChain;
    pending.add(dateIso);
    const run = (async () => {
      if (prev) await prev.catch(() => {});
      pending.delete(dateIso);
      if (!isSelectedBook(bookId) || !this._diaryReady()) return;
      await this._createDiaryEntryNow(dateIso, bookId);
    })();
    cache.createChain = run;
    try { await run; } finally {
      if (cache.createChain === run) cache.createChain = null;
    }
  },

  async _createDiaryEntryNow(dateIso, bookId) {
    const existing = this.diaryCalendarPagesMap().get(dateIso);
    if (existing) { this.selectPage(existing); return; }
    this._diaryCreatingDate = dateIso;
    try {
      const year = parseInt(dateIso.slice(0, 4), 10);
      const monthNum = parseInt(dateIso.slice(5, 7), 10);
      const yearChapterId = await this._ensureDiaryYearChapter(year, bookId);
      const chapterId = await this._resolveDiaryEntryChapter(yearChapterId, year, monthNum, bookId);
      const created = await contentRepo.createPage({
        book_id: parseInt(bookId, 10),
        chapter_id: chapterId,
        name: dateIso,
        html: '<p></p>',
        by_date: true, // nachgetragene Tage zwischen ihre Nachbarn
      });
      if (!created?.id) throw new Error('createPage returned no id');
      _assertDiaryBook(bookId);
      const treeCh = findChapterItem(this.$store.nav.tree, chapterId);
      // Ohne Kapitel im Baum (Nachladen nach der Monatsanlage gescheitert) wenigstens
      // in die Flat-Liste: der Kalender zeigt den Tag, der Baum folgt beim Reload.
      const page = treeCh ? this._insertCreatedPageIntoTree(treeCh, created, { byDate: true }) : created;
      if (!treeCh) this.$store.nav.pages = [...this.$store.nav.pages, created];
      this.diaryCalendarYearMonth = { year, month: monthNum };
      this.openNewSectionForWriting(page);
    } catch (e) {
      if (e instanceof DiaryBookSwitched) return;
      console.error('[_createDiaryEntry]', e);
      this.setStatus(this.t('calendar.createError'));
    } finally {
      this._diaryCreatingDate = null;
    }
  },
};
