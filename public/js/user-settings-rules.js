// Reiter «Ausgeschaltete Regeln» in «Mein Profil»: EINE Liste für alles, was der Notebook-
// Editor nicht mehr markiert — ausgeschaltete LanguageTool-Regeln
// (routes/languagetool.js#/rules) und ausgeblendete Kategorien der
// Stilmarkierungen, global (Benutzereinstellung, PATCH /me/settings) und je
// Buch (book_shelf.writing_aids, shared/writing-aids.js), dazu die je Buch
// ignorierten Wörter der Wortwiederholung (`repeatIgnore`). Jede Zeile lässt
// sich in ihrem Geltungsbereich wieder einschalten. Methoden werden in
// Alpine.data('userSettingsCard') gespreadet (ltScopeLabel/ltEntryDate/
// _deleteLtEntry teilt die Karte mit dem Wörterbuch).

import { fetchJson } from './utils.js';
import { tFetchError } from './i18n.js';
import { isSpellerRuleId } from './cards/editor-spellcheck/categories.js';
import { STYLE_KINDS, normalizeStyleMarkPrefs } from './shared/style-analysis.js';
import { normalizeWritingAids } from './shared/writing-aids.js';
import { saveGlobalStyleMarkPrefs, saveBookStyleMarkPrefs } from './editor/notebook/style-marks-prefs.js';
import { setRepeatIgnored } from './writing-aids.js';
import { styleKindLtHintKey } from './style-marks-form.js';

export const rulesMethods = {
  async loadLtRules() {
    if (!this.$store.config.languagetoolEnabled) { this.ltRuleEntries = []; return; }
    try {
      const j = await fetchJson('/languagetool/rules');
      this.ltRuleEntries = Array.isArray(j.entries) ? j.entries : [];
    } catch (e) {
      this.ltRuleEntries = [];
      this._reportLoadError(e);
    }
  },

  async removeLtRule(entry) {
    if (!entry || !entry.rule_id) return;
    await this._deleteLtEntry('/languagetool/rules', { ruleId: entry.rule_id, bookId: entry.book_id });
    await this.loadLtRules();
  },

  ltIsSpellerRule(ruleId) { return isSpellerRuleId(ruleId); },

  // Was das Ausschalten bewirkt: bei der Rechtschreibregel die ganze
  // Rechtschreibprüfung, sonst nur die Befunde dieser einen Regel.
  ltRuleMeaning(e) {
    const where = e.book_id
      ? this.$app.t('spellcheck.rules.whereBook', { book: this.ltScopeLabel(e.book_id) })
      : this.$app.t('spellcheck.rules.whereAll');
    if (e.source === 'style') {
      const text = this.$app.t('spellcheck.rules.meaningStyle', { where });
      const lt = this.$store.config.languagetoolEnabled ? styleKindLtHintKey(e.kind) : null;
      return lt ? `${text} ${this.$app.t(lt)}` : text;
    }
    if (e.source === 'repeat-word') return this.$app.t('spellcheck.rules.meaningRepeatWord', { where });
    return isSpellerRuleId(e.rule_id)
      ? this.$app.t('spellcheck.rules.meaningSpeller', { where })
      : this.$app.t('spellcheck.rules.meaning', { where });
  },

  /** Übersteuerungen mit eigenem Stilmarkierungs-Block, je Buch. Fürs offene
   *  Buch gilt der Store-Stand: «Kategorie ausblenden» im Editor erscheint so
   *  sofort, auch wenn die Karte warm offen steht. */
  _styleMarkOverrides() {
    return this._bookWritingAids().filter(o => o.aids.styleMarks);
  },

  /** Alle Übersteuerungen je Buch (normalisiert); fürs offene Buch der Store-
   *  Stand, auch wenn es in der geladenen Liste noch fehlt (erstes ignoriertes
   *  Wort nach dem Laden der Karte). */
  _bookWritingAids() {
    const shell = this.$store.shell;
    const openId = String(this.$store.nav?.selectedBookId ?? '');
    const byId = new Map((this.userSettingsWritingAids || [])
      .map(o => [String(o.book_id), normalizeWritingAids(o.writing_aids)]));
    if (openId) {
      const open = normalizeWritingAids(shell.writingAids);
      if (byId.has(openId) || Object.keys(open).length) byId.set(openId, open);
    }
    return [...byId].map(([id, aids]) => ({ bookId: Number(id), aids }));
  },

  /** Zeilen der Liste: LanguageTool-Regeln + ausgeblendete Stilmarkierungs-
   *  Kategorien (`cats[k] === false`). Der Hauptschalter der Stilmarkierungen
   *  zählt nicht: aus ist die Vorgabe, keine ausgeschaltete Regel. */
  disabledRuleRows() {
    const rows = (this.ltRuleEntries || []).map(e => ({ ...e, source: 'lt', rowKey: `lt|${e.rule_id}|${e.book_id}` }));
    const push = (sm, bookId) => {
      for (const kind of STYLE_KINDS) {
        if (sm?.cats?.[kind] !== false) continue;
        rows.push({
          source: 'style', kind, book_id: bookId, created_at: null,
          rule_id: `style:${kind}`,
          rule_label: this.$app.t('spellcheck.rules.styleLabel', { kind: this.$app.t('styleMarks.kind.' + kind) }),
          rowKey: `style|${kind}|${bookId}`,
        });
      }
    };
    push(normalizeStyleMarkPrefs(this.$store.shell.styleMarksGlobal), 0);
    for (const o of this._styleMarkOverrides()) push(o.aids.styleMarks, o.bookId);
    // Je Buch ignorierte Wörter der Wortwiederholung (Grundform).
    for (const o of this._bookWritingAids()) {
      for (const word of o.aids.repeatIgnore || []) {
        rows.push({
          source: 'repeat-word', word, book_id: o.bookId, created_at: null,
          rule_id: `repeat-word:${word}`,
          rule_label: this.$app.t('spellcheck.rules.repeatWordLabel', { word }),
          rowKey: `repeat-word|${word}|${o.bookId}`,
        });
      }
    }
    return rows;
  },

  async enableDisabledRule(row) {
    if (row?.source === 'style') return this._enableStyleKind(row);
    if (row?.source === 'repeat-word') return this._enableRepeatWord(row);
    return this.removeLtRule(row);
  },

  // Wort in diesem Buch wieder als Wiederholung markieren.
  async _enableRepeatWord(row) {
    this.userSettingsError = '';
    try {
      const saved = await setRepeatIgnored(row.book_id, row.word, false);
      this.userSettingsWritingAids = (this.userSettingsWritingAids || []).map(x =>
        String(x.book_id) === String(row.book_id) ? { ...x, writing_aids: saved } : x);
    } catch (e) {
      this.userSettingsError = this.$app.t('spellcheck.rules.enableFailed', { msg: tFetchError(e) });
    }
  },

  // Kategorie wieder einschalten, genau im Geltungsbereich der Zeile: global
  // die Benutzereinstellung, sonst die Übersteuerung dieses Buchs.
  async _enableStyleKind(row) {
    this.userSettingsError = '';
    const patch = { cats: { [row.kind]: true } };
    try {
      if (!row.book_id) {
        await saveGlobalStyleMarkPrefs(patch);
        // Formular «Allgemein» nachziehen; war es sauber, bleibt es sauber.
        const clean = !this.userSettingsDirty();
        if (this.userSettingsStyleMarks?.cats) this.userSettingsStyleMarks.cats[row.kind] = true;
        if (clean) this._markGeneralClean();
        return;
      }
      const saved = await saveBookStyleMarkPrefs(row.book_id, patch);
      this.userSettingsWritingAids = (this.userSettingsWritingAids || []).map(x =>
        String(x.book_id) === String(row.book_id) ? { ...x, writing_aids: saved } : x);
    } catch (e) {
      this.userSettingsError = this.$app.t('spellcheck.rules.enableFailed', { msg: tFetchError(e) });
    }
  },
};
