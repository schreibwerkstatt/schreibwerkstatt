// Schullaufbahn in der Figuren-Karte (docs/figur-lebenslauf.md «Schullaufbahn»),
// gespreadet in cards/figuren-card.js:
//   * Steckbrief: Schulweg der Figur pflegen (Weg, Einschulungsjahr, Repetitionen)
//     über PUT /figures/:book_id/schulwege/:fig_id (Vorbedingung `expect_id`,
//     book/figuren-pflege.js «Kennungswechsel»); KI-Vorschlag mit Beleg
//     übernehmen / verwerfen; Klassenangaben aus dem Text gegen die Rechnung;
//     Klassenstufe im Handlungsjahr des Buchs.
//   * Lebenslauf: Klassenstufe in den Zellen, Jahr-Abfrage über die gewählten
//     Figuren und Knopf für den Job `schulweg-vorschlag`.
//
// Gerechnet wird ausschliesslich in book/school-path.js — dieselbe Rechnung wie im
// Buch-Chat-Werkzeug `get_figure_age`, mit derselben Geburt: die liefert der
// Server (`geburten` in GET …/schulwege, lib/figure-birth.js), der Browser leitet
// sie nicht selbst her. Kein `get x()` (Spread-Getter-Falle).

import { sameData } from '../utils/same-data.js';
import { afterUnsaved } from '../unsaved.js';
import { fetchJson, sendJson } from '../utils.js';
import { tFetchError, jobErrorText, tLive } from '../i18n.js';
import { startPoll } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { figurExpectQuery } from './figuren-pflege.js';
import { totAm } from './age-at.js';
import {
  resolveSchulsystem, aktivesSchulsystem, figurWeg, wegGueltig, schoolStageAt, schoolStagesForYear,
  einschulungsJahre, repetitionsKlassen, pruefeKlassenangabe, SCHUL_GRENZEN,
  stufeLabelKey, klasseLabelKey, wegLabelKey,
} from './school-path.js';

// Zähl-Texte (`<key>One` bei Einzahl) — Name `tn`, damit der Drift-Guard in
// tests/unit/i18n-plural.test.mjs die Keys sieht.
const tn = (key, n, params) => window.__app?.tn?.(key, n, params) ?? key;

const _repKey = (r) => `${r.stufe}:${r.klasse}`;

/** Pure: Kurzlabel einer Stufen-Position („1. Bez"), '' ausserhalb der Schulzeit. */
export function schulStufeKurz(r, t = tLive) {
  if (!r || r.status !== 'schule') return '';
  const main = t(klasseLabelKey(r.stufe), { n: r.klasse });
  if (!r.unsicher || r.alternative?.status !== 'schule') return main;
  return t('schule.oder', { a: main, b: t(klasseLabelKey(r.alternative.stufe), { n: r.alternative.klasse }) });
}

/** Pure: Stufen-Label für ein Lebensereignis (Jahr, optional Monat). Ohne Monat
 *  und mit Wechsel im Jahr: „6. Primar → 1. Bez". */
export function schulStufeFuerEreignis({ system, geburt, figur, jahr, monat }, t = tLive) {
  if (!system || !Number.isInteger(jahr)) return '';
  if (Number.isInteger(monat) && monat >= 1) return schulStufeKurz(schoolStageAt({ geburt, system, figur, jahr, monat }), t);
  const r = schoolStagesForYear({ geburt, system, figur, jahr });
  if (!r) return '';
  const herbst = schulStufeKurz(r.herbst, t);
  const frueh = r.fruehjahr ? schulStufeKurz(r.fruehjahr, t) : '';
  if (frueh && herbst) return t('schule.wechsel', { a: frueh, b: herbst });
  return herbst || frueh;
}

/** Pure: Stand in einem Kalenderjahr als Text — in der Schule die Stufe, sonst
 *  «noch nicht eingeschult» bzw. «Schule abgeschlossen». '' ohne Rechnung. */
export function schulStandImJahr({ system, geburt, figur, jahr }, t = tLive) {
  const stufe = schulStufeFuerEreignis({ system, geburt, figur, jahr }, t);
  if (stufe) return stufe;
  const r = schoolStagesForYear({ geburt, system, figur, jahr })?.herbst;
  if (r?.status === 'vor_einschulung') return t('figuren.schule.vorEinschulung');
  if (r?.status === 'abgeschlossen') return t('figuren.schule.abgeschlossen', { jahr: r.abschluss_jahr });
  return '';
}

export const figurenSchulwegMethods = {
  // ── Laden ─────────────────────────────────────────────────────────────────
  async loadFigurenSchulwege() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) { this.figurSchulData = null; return; }
    try {
      const data = await fetchJson(`/figures/${encodeURIComponent(bookId)}/schulwege`);
      if (!isSelectedBook(bookId)) return;
      if (sameData(this.figurSchulData, data)) return;
      this.figurSchulData = data;
      this._memos = {};
    } catch { /* bisheriger Stand bleibt; den Buchwechsel leert der Karten-Reset */ }
    finally { if (isSelectedBook(bookId)) this.figurSchulBereit = true; }
  },

  _resetFigurSchulweg({ keepJob = false } = {}) {
    if (!keepJob || !this.figurSchulJobLoading) {
      if (this._figurSchulPollTimer) { clearInterval(this._figurSchulPollTimer); this._figurSchulPollTimer = null; }
      this._figurSchulJobId = null;
      this.figurSchulJobLoading = false;
      this.figurSchulJobProgress = 0;
      this.figurSchulJobStatus = '';
    }
    this.figurSchulData = null;
    this.figurSchulBereit = false;
    this.figurSchulEditId = null;
    this.figurSchulDraft = {};
    this.figurSchulBusy = false;
    this.figurSchulError = '';
    this.figurSchulMessage = '';
    this.figurSchulAbfrageJahr = null;
  },

  // Aufgelöstes System des Buchs (memoized: die Lebenslauf-Zellen lesen es je Ereignis).
  figurSchulSystem() {
    // Der Server filtert nach Buchtyp schon; hier noch einmal, damit ein eben
    // geänderter Buchtyp ohne Neuladen der Schulwege greift.
    const raw = aktivesSchulsystem(this.figurSchulData?.schulsystem, window.__app?.currentBuchtyp?.());
    return this._memo('schulSystem', [raw], () => resolveSchulsystem(raw));
  },

  figurSchulweg(f) {
    return this.figurSchulData?.wege?.[f?.id] || null;
  },

  // Geburt vom Server (Vorrang Steckbrief › Geburts-Ereignis › Alters-Index) —
  // dieselbe, mit der Job und Buch-Chat rechnen.
  _figurSchulGeburt(figId) {
    return this.figurSchulData?.geburten?.[figId] || null;
  },

  _figurSchulRechnung(f) {
    const sp = this.figurSchulweg(f);
    return {
      system: this.figurSchulSystem(),
      geburt: this._figurSchulGeburt(f?.id),
      figur: sp ? { weg: sp.weg, einschulung_jahr: sp.einschulung_jahr, repetitionen: sp.repetitionen } : null,
    };
  },

  // ── Steckbrief-Anzeige ────────────────────────────────────────────────────
  figurSchulWegLabel(f) {
    const sys = this.figurSchulSystem();
    if (!sys) return '';
    const sp = this.figurSchulweg(f);
    const label = tLive(wegLabelKey(figurWeg(sys, sp)));
    if (sp?.weg && !wegGueltig(sys, sp)) return tLive('figuren.schule.wegUngueltig', { weg: label });
    return sp?.weg ? label : tLive('figuren.schule.standardWeg', { weg: label });
  },

  /** Gespeicherter Weg passt nicht zum Schulsystem (Vorlage gewechselt). */
  figurSchulWegUngueltig(f) {
    const sys = this.figurSchulSystem();
    return !!sys && !wegGueltig(sys, this.figurSchulweg(f));
  },

  figurSchulEinschulung(f) {
    const sys = this.figurSchulSystem();
    if (!sys) return '';
    const sp = this.figurSchulweg(f);
    if (sp?.einschulung_jahr != null) return String(sp.einschulung_jahr);
    const jahre = einschulungsJahre(this._figurSchulGeburt(f?.id), sys);
    if (!jahre.length) return tLive('figuren.schule.einschulungUnbekannt');
    if (jahre.length === 1) return tLive('figuren.schule.einschulungGerechnet', { jahr: jahre[0] });
    return tLive('figuren.schule.einschulungSpanne', { a: Math.min(...jahre), b: Math.max(...jahre) });
  },

  figurSchulRepetitionen(f) {
    const reps = this.figurSchulweg(f)?.repetitionen || [];
    return reps.map(r => tLive('figuren.schule.repetition', { klasse: tLive(klasseLabelKey(r.stufe), { n: r.klasse }) })).join(', ');
  },

  figurSchulHandlungsjahr() {
    const j = this.figurSchulData?.handlungsjahr;
    return Number.isInteger(j) ? j : null;
  },

  /** Stand der Figur im Handlungsjahr des Buchs ('' ohne Handlungsjahr/Rechnung). */
  figurSchulImHandlungsjahr(f) {
    const jahr = this.figurSchulHandlungsjahr();
    const r = this._figurSchulRechnung(f);
    if (jahr == null || !r.system) return '';
    return schulStandImJahr({ ...r, jahr });
  },

  // ── Klassenangaben aus dem Text ───────────────────────────────────────────
  /** Klassenangaben mit Urteil der Rechnung: [{ ...angabe, urteil, label, gerechnet }]. */
  figurSchulKlassenangaben(f) {
    const angaben = this.figurSchulweg(f)?.klassenangaben || [];
    if (!angaben.length) return [];
    const r = this._figurSchulRechnung(f);
    if (!r.system) return [];
    return angaben.map(a => {
      const p = pruefeKlassenangabe({ ...r, angabe: a });
      const gerechnet = (p?.gerechnet || []).map(x => schulStufeKurz(x) || this._figurSchulStatusLabel(x)).filter(Boolean);
      return {
        ...a,
        urteil: p?.urteil || 'offen',
        label: tLive('figuren.schule.angabe', { jahr: a.jahr, klasse: tLive(klasseLabelKey(a.stufe), { n: a.klasse }) }),
        gerechnet: [...new Set(gerechnet)].join(' / '),
      };
    });
  },

  _figurSchulStatusLabel(x) {
    if (x?.status === 'vor_einschulung') return tLive('figuren.schule.vorEinschulung');
    if (x?.status === 'abgeschlossen') return tLive('figuren.schule.abgeschlossen', { jahr: x.abschluss_jahr });
    return '';
  },

  figurSchulWiderspruchZahl(f) {
    return this.figurSchulKlassenangaben(f).filter(a => a.urteil === 'widerspruch').length;
  },

  // ── Bearbeiten ────────────────────────────────────────────────────────────
  figurSchulWegOptionen() {
    const sys = this.figurSchulSystem();
    return (sys?.wege || []).map(w => ({ value: w.key, label: tLive(wegLabelKey(w.key)) }));
  },

  // Wirksamer Weg des Entwurfs (eigener oder Standardweg) — nur dessen Klassen
  // lassen sich repetieren.
  _figurSchulDraftWeg() {
    return figurWeg(this.figurSchulSystem(), { weg: this.figurSchulDraft.weg || null });
  },

  /** Klassen zum Hinzufügen einer Repetition: die des gewählten Wegs, ohne die
   *  schon eingetragenen. Wert «stufe:klasse». */
  figurSchulRepOptionen() {
    const sys = this.figurSchulSystem();
    if (!sys) return [];
    const schon = new Set((this.figurSchulDraft.repetitionen || []).map(_repKey));
    return repetitionsKlassen(sys, this._figurSchulDraftWeg())
      .filter(r => !schon.has(_repKey(r)))
      .map(r => ({ value: _repKey(r), label: tLive(klasseLabelKey(r.stufe), { n: r.klasse }) }));
  },

  figurSchulRepVoll() {
    return (this.figurSchulDraft.repetitionen || []).length >= SCHUL_GRENZEN.repetitionen;
  },

  figurSchulRepLabel(r) {
    return tLive(klasseLabelKey(r.stufe), { n: r.klasse });
  },

  /** Eingetragene Repetition, die der gewählte Weg nicht durchläuft (Weg geändert). */
  figurSchulRepUngueltig(r) {
    const sys = this.figurSchulSystem();
    if (!sys) return false;
    return !repetitionsKlassen(sys, this._figurSchulDraftWeg()).some(k => _repKey(k) === _repKey(r));
  },

  addFigurSchulRepetition(value) {
    const [stufe, klasse] = String(value || '').split(':');
    if (!stufe || !klasse || this.figurSchulRepVoll()) return;
    this.figurSchulDraft.repetitionen = [...(this.figurSchulDraft.repetitionen || []), { stufe, klasse: Number(klasse) }];
    this.figurSchulDraft.rep_neu = '';
  },

  removeFigurSchulRepetition(r) {
    this.figurSchulDraft.repetitionen = (this.figurSchulDraft.repetitionen || []).filter(x => _repKey(x) !== _repKey(r));
  },

  startFigurSchulEdit(f) {
    return afterUnsaved(() => {
      const sp = this.figurSchulweg(f);
      this.figurSchulEditId = f.id;
      this.figurSchulDraft = {
        // Ein ungültiger Weg-Key steht nicht in der Auswahl — der Entwurf beginnt beim Standardweg.
        weg: sp?.weg && wegGueltig(this.figurSchulSystem(), sp) ? sp.weg : '',
        einschulung_jahr: sp?.einschulung_jahr ?? null,
        repetitionen: [...(sp?.repetitionen || [])],
        rep_neu: '',
      };
      this.figurSchulError = '';
      this.figurSchulMessage = '';
      this.figurIdentityNotice = '';
    });
  },

  cancelFigurSchulEdit() {
    this.figurSchulEditId = null;
    this.figurSchulDraft = {};
    this.figurSchulError = '';
  },

  async saveFigurSchulEdit(f) {
    if (this.figurSchulBusy || this.figurSchulEditId !== f.id) return;
    const bookId = Alpine.store('nav').selectedBookId;
    const d = this.figurSchulDraft;
    if ((d.repetitionen || []).some(r => this.figurSchulRepUngueltig(r))) {
      this.figurSchulError = tLive('figuren.schule.repetition.ungueltig');
      return;
    }
    this.figurSchulBusy = true;
    this.figurSchulError = '';
    try {
      const r = await this._figurSchulRequest(bookId, f, '', 'PUT', {
        weg: d.weg || null,
        einschulung_jahr: d.einschulung_jahr ?? null,
        repetitionen: d.repetitionen || [],
      });
      if (!isSelectedBook(bookId)) return;
      this._applyFigurSchulweg(f.id, r.schulweg);
      this.cancelFigurSchulEdit();
    } catch (e) {
      if (this._figurChangedHandled(e, bookId) || !isSelectedBook(bookId)) return;
      this.figurSchulError = tFetchError(e);
    } finally {
      this.figurSchulBusy = false;
    }
  },

  async acceptFigurSchulVorschlag(f) {
    const r = await this._figurSchulVorschlagAction(f, '/uebernehmen', 'POST');
    if (r?.repetitionen_entfernt) {
      this.figurSchulMessage = tn('figuren.schule.repetitionenEntfernt', r.repetitionen_entfernt);
    }
  },

  async rejectFigurSchulVorschlag(f) {
    await this._figurSchulVorschlagAction(f, '/vorschlag', 'DELETE');
  },

  async _figurSchulVorschlagAction(f, suffix, method) {
    if (this.figurSchulBusy) return null;
    const bookId = Alpine.store('nav').selectedBookId;
    this.figurSchulBusy = true;
    this.figurSchulError = '';
    this.figurSchulMessage = '';
    try {
      const r = await this._figurSchulRequest(bookId, f, suffix, method);
      if (!isSelectedBook(bookId)) return null;
      this._applyFigurSchulweg(f.id, r.schulweg);
      return r;
    } catch (e) {
      if (this._figurChangedHandled(e, bookId) || !isSelectedBook(bookId)) return null;
      this.figurSchulError = tFetchError(e);
      return null;
    } finally {
      this.figurSchulBusy = false;
    }
  },

  // `expect_id` = Zeilen-ID der Figur (routes/figure-expect.js): hat die Analyse
  // die fig_id inzwischen neu vergeben, antwortet der Server 409 statt zu schreiben.
  _figurSchulRequest(bookId, f, suffix, method, body = null) {
    return sendJson(`/figures/${encodeURIComponent(bookId)}/schulwege/${encodeURIComponent(f.id)}${suffix}${figurExpectQuery(f)}`, method, body);
  },

  // Neues Objekt statt Mutation: die Memos hängen an der Identität von figurSchulData.
  _applyFigurSchulweg(figId, schulweg) {
    const data = this.figurSchulData || { schulsystem: null, wege: {}, geburten: {} };
    this.figurSchulData = { ...data, wege: { ...data.wege, [figId]: schulweg } };
  },

  figurSchulVorschlagWeg(f) {
    const v = this.figurSchulweg(f)?.vorschlag;
    return v ? tLive(wegLabelKey(v.weg)) : '';
  },

  figurSchulVorschlagDetails(f) {
    const v = this.figurSchulweg(f)?.vorschlag;
    if (!v) return '';
    const parts = [];
    if (v.einschulung_jahr != null) parts.push(tLive('figuren.schule.vorschlagEinschulung', { jahr: v.einschulung_jahr }));
    if (v.repetition) parts.push(tLive('figuren.schule.repetition', { klasse: tLive(klasseLabelKey(v.repetition.stufe), { n: v.repetition.klasse }) }));
    return parts.join(', ');
  },

  // ── Lebenslauf ────────────────────────────────────────────────────────────
  /** Klassenstufe eines Ereignisses in einer Lebenslauf-Spalte ('' ohne System). */
  figurSchulStufeFuerEreignis(spalte, evt) {
    if (evt?.jahr == null || !spalte) return '';
    const r = this._figurSchulRechnung({ id: spalte.id });
    if (!r.system) return '';
    return schulStufeFuerEreignis({ ...r, jahr: evt.jahr, monat: evt.monat ?? null });
  },

  /** Jahr-Abfrage: Stand jeder gewählten Lebenslauf-Spalte im eingegebenen Jahr. */
  figurSchulJahrUebersicht() {
    const jahr = this.figurSchulAbfrageJahr;
    if (!Number.isInteger(jahr) || !this.figurSchulSystem()) return [];
    return this.figurenLebenslaufMatrix().spalten.map(sp => {
      if (totAm(sp.tod, { y: jahr })) return { id: sp.id, name: sp.name, typ: sp.typ, stand: tLive('figuren.alter.tod.jahr', { jahr: sp.tod.y }) };
      const r = this._figurSchulRechnung({ id: sp.id });
      return { id: sp.id, name: sp.name, typ: sp.typ, stand: schulStandImJahr({ ...r, jahr }) || tLive('figuren.schule.keineRechnung') };
    });
  },

  // ── KI-Vorschlag (Job) ────────────────────────────────────────────────────
  _figurSchulJobDoneText(res) {
    const parts = [tn('figuren.schule.jobDone', res?.vorschlaege ?? 0)];
    if (res?.klassenangaben) parts.push(tn('figuren.schule.jobKlassenangaben', res.klassenangaben, { w: res.widersprueche ?? 0 }));
    const verworfen = Object.values(res?.verworfen || {}).reduce((n, x) => n + (x || 0), 0);
    if (verworfen) parts.push(tn('figuren.schule.jobVerworfen', verworfen));
    if (res?.ohneJahr) parts.push(tn('figuren.schule.jobOhneJahr', res.ohneJahr));
    const ohneStellen = (res?.figuren ?? 0) - (res?.mitStellen ?? 0);
    if (ohneStellen > 0) parts.push(tn('figuren.schule.jobOhneStellen', ohneStellen));
    return parts.join(', ');
  },

  async runFigurSchulVorschlag() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.figurSchulJobLoading) return;
    this.figurSchulJobLoading = true;
    this.figurSchulJobProgress = 0;
    this.figurSchulJobStatus = tLive('figuren.schule.jobRunning');
    try {
      const j = await sendJson('/jobs/schulweg-vorschlag', 'POST', { book_id: bookId });
      if (!j?.jobId) throw new Error(tLive('figuren.schule.jobError'));
      if (!isSelectedBook(bookId)) return;
      this._figurSchulJobId = j.jobId;
      const finish = (status) => {
        this.figurSchulJobLoading = false;
        this.figurSchulJobProgress = 0;
        this.figurSchulJobStatus = status;
      };
      startPoll(this, {
        timerProp: '_figurSchulPollTimer',
        jobId: j.jobId,
        progressProp: 'figurSchulJobProgress',
        intervalMs: 1200,
        onDone: async (job) => {
          finish(this._figurSchulJobDoneText(job?.result));
          await this.loadFigurenSchulwege();
        },
        onError: (job) => finish(jobErrorText(job, 'figuren.schule.jobError')),
        onNotFound: () => finish(tLive('figuren.schule.jobError')),
      });
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.figurSchulJobLoading = false;
      this.figurSchulJobStatus = tFetchError(e);
    }
  },
};
