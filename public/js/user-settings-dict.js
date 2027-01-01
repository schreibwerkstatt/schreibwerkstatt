// Reiter «Wörterbuch» im Profil: eigene Wörter anlegen, bearbeiten (Schreibweise,
// Geltungsbereich), importieren/exportieren und überflüssige Einträge aufräumen.
// Methoden werden in Alpine.data('userSettingsCard') gespreadet. Server:
// routes/dictionary.js. Wirkt im LanguageTool-Filter und im KI-Lektorat.

import { fetchJson, sendJson } from './utils.js';
import { EVT } from './events.js';
import { downloadBlob } from './utils/download.js';
import { tFetchError, compareText } from './i18n.js';
import { rankByQuery } from './search-rank.js';
import { pickerPopoverState, pickerPopoverMethods } from './picker-popover.js';

// Wortliste aus einer Textdatei: eine Zeile je Wort, `#` = Kommentar. Hunspell-
// `.dic` geht mit: erste Zeile ist die Wortzahl, `/FLAGS` am Wortende fällt weg.
export function parseWordList(text) {
  const lines = String(text || '').split(/\r?\n/);
  if (/^\s*\d+\s*$/.test(lines[0] || '')) lines.shift();
  const out = [];
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const word = line.split('/')[0].trim();
    if (word) out.push(word);
  }
  return out;
}

export const dictState = () => ({
  dictEntries: [],
  dictFilter: '',
  dictNewWord: '',
  // Geltungsbereich fürs Anlegen und Importieren: '0' = alle Bücher, sonst Buch-ID.
  dictNewScope: '0',
  dictBusy: false,
  dictError: '',
  dictNotice: '',
  // Bearbeiten-Popover: der offene Eintrag und seine Entwurfswerte.
  dictEditEntry: null,
  dictEditWord: '',
  dictEditScope: '0',
  ...pickerPopoverState(),
});

export const dictMethods = {
  ...pickerPopoverMethods,

  // Methoden statt Getter: ein Getter überlebte das Spreaden in die Karte nicht.
  dictEntriesFiltered() {
    const q = (this.dictFilter || '').trim().toLowerCase();
    if (!q) return this.dictEntries;
    return rankByQuery(this.dictEntries.filter(e => (e.word || '').toLowerCase().includes(q)), q, e => [[e.word]]);
  },

  dictRedundant() {
    return this.dictEntries.filter(e => e.covered_by);
  },

  async loadDictEntries() {
    try {
      const j = await fetchJson('/dictionary');
      this.dictEntries = Array.isArray(j.entries) ? j.entries : [];
      // Jede Änderung (Hinzufügen, Umbenennen, Löschen, Import) lädt hier neu.
      window.dispatchEvent(new CustomEvent(EVT.USER_DICTIONARY_CHANGED));
    } catch (e) {
      this.dictEntries = [];
      this._reportLoadError(e);
    }
  },

  async removeDictEntry(entry) {
    if (!entry || !entry.word) return;
    await this._deleteLtEntry('/dictionary', { word: entry.word, bookId: entry.book_id, lang: entry.lang });
    await this.loadDictEntries();
  },

  async _dictRun(fn) {
    if (this.dictBusy) return;
    this.dictBusy = true;
    this.dictError = '';
    this.dictNotice = '';
    try { await fn(); }
    catch (e) {
      this.dictError = tFetchError(e);
      // Eintrag inzwischen weg (anderer Tab): Liste nachziehen.
      if (e?.code === 'DICT_ENTRY_NOT_FOUND') await this.loadDictEntries();
    }
    finally { this.dictBusy = false; }
  },

  async addDictWord() {
    const word = (this.dictNewWord || '').trim();
    if (!word) return;
    await this._dictRun(async () => {
      await sendJson('/dictionary', 'POST', { word, bookId: Number(this.dictNewScope) || 0, lang: '*' });
      this.dictNewWord = '';
      await this.loadDictEntries();
    });
  },

  openDictEdit(ev, entry) {
    this.dictEditEntry = entry;
    this.dictEditWord = entry.word;
    this.dictEditScope = String(entry.book_id || 0);
    this.dictError = '';
    this._openPickerPopover(ev, 'dictEditPopover', () => this.cancelDictEdit());
  },

  cancelDictEdit() {
    this.dictEditEntry = null;
    this._releasePickerPopover();
  },

  async saveDictEdit() {
    const e = this.dictEditEntry;
    const newWord = (this.dictEditWord || '').trim();
    // Leere Schreibweise verwerfen statt Fehler zeigen (Edit-Formular-Regel).
    if (!e || !newWord) { this.cancelDictEdit(); return; }
    await this._dictRun(async () => {
      await sendJson('/dictionary', 'PUT', {
        word: e.word, bookId: e.book_id || 0, lang: e.lang,
        newWord, newBookId: Number(this.dictEditScope) || 0,
      });
      if (this.dictEditEntry === e) this.cancelDictEdit();
      await this.loadDictEntries();
    });
  },

  exportDict() {
    const words = [...new Set(this.dictEntries.map(e => e.word))].sort(compareText);
    downloadBlob(new Blob([words.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }),
      this.$app.t('spellcheck.dict.exportFilename'));
  },

  async importDictFile(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    await this._dictRun(async () => {
      const words = parseWordList(await file.text());
      const r = await sendJson('/dictionary/import', 'POST', { words, bookId: Number(this.dictNewScope) || 0 });
      this.dictNotice = this.$app.tn('spellcheck.dict.importDone', r.added,
        { skipped: r.skipped, invalid: r.invalid });
      await this.loadDictEntries();
    });
  },

  // Überflüssige Einträge (Genitiv neben dem Nomen, Buch-Eintrag neben
  // demselben Wort für alle Bücher) löschen — sie wirken ohnehin schon.
  async cleanupDict() {
    const list = this.dictRedundant();
    if (!list.length) return;
    const ok = await this.$app.appConfirm({
      message: this.$app.tn('spellcheck.dict.cleanupConfirm', list.length),
      danger: true,
    });
    if (!ok) return;
    await this._dictRun(async () => {
      for (const e of list) {
        await sendJson('/dictionary', 'DELETE', { word: e.word, bookId: e.book_id || 0, lang: e.lang });
      }
      await this.loadDictEntries();
    });
  },
};
