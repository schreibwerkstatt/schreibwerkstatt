// Pflege-Formular der Schauplatz-Karte: anlegen, Stammdaten korrigieren, Elternort
// setzen; dazu Zeilen-Mechanik (Titel öffnet das Bearbeiten, Chevron/Zeilenkörper
// klappen auf) und Aktionsmenü. Zusammenführen läuft über den geteilten Merge-Picker
// (entity-merge-picker.js) aus dem Menü. In Alpine.data('orteCard')
// gespreadet; die Server-Calls liegen am Root (book/orte.js), hier nur Formular-
// State und Optionslisten. Geschickt werden nur geänderte Felder; der Server schützt
// genau diese (`manual_fields`) — die nächste Komplettanalyse überschreibt sie nicht.

import { ORT_TYPEN, ortTypLabel } from './ort-typen.js';
import { countryOptions } from '../country-codes.js';
import { compareText } from '../i18n.js';
import { isRowBodyClick, isFloatingLayerClick } from '../row-click.js';

const EMPTY_DRAFT = { name: '', aliases: [], typ: '', beschreibung: '', stimmung: '', land: '', parent: '' };

// Geschlossenes Formular. `ortEdit` ist nie null: Alpine wertet die Ausdrücke eines
// `x-if`-Blocks beim Schliessen noch einmal aus, bevor es ihn entfernt —
// `ortEdit.draft.name` auf null würfe dann in jedem Feld.
// `rowId` ist die Zeile beim Öffnen: Vorbedingung des Speicherns und Anker, wenn ein
// Analyse-Lauf die loc_id neu vergibt (orte-identity.js).
const emptyDraft = () => ({ ...EMPTY_DRAFT, aliases: [] });
export function closedOrtEdit() {
  return { mode: null, id: null, rowId: null, draft: emptyDraft(), orig: emptyDraft(), busy: false, error: '' };
}

// Feldwert zum Vergleich mit dem Formularstart (Listen: weitere Namen).
const cmp = (v) => (Array.isArray(v) ? v.join('\n') : String(v ?? '').trim());

const normName = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Pure: anderer Schauplatz, der `name` schon trägt (als Name oder weiterer Name). */
export function findOrtNameTwin(orte, name, selfId) {
  const n = normName(name);
  if (!n) return null;
  return (orte || []).find(o => o.id !== selfId
    && [o.name, ...(o.aliases || [])].some(x => normName(x) === n)) || null;
}

export const orteEditMethods = {
  ortTypLabel(typ) { return ortTypLabel(typ, (k, p) => window.__app.t(k, p)); },

  ortTypOptions() {
    return ORT_TYPEN.map(v => ({ value: v, label: this.ortTypLabel(v) }));
  },

  ortLandOptions() {
    return countryOptions(this._geoLang || 'de');
  },

  // Elternort-Kandidaten: alle aktiven Orte ausser dem Ort selbst und seinen
  // Nachfahren (sonst entstünde ein Zyklus; der Server prüft das zusätzlich).
  ortParentOptions(selfId) {
    const orte = Alpine.store('catalog').orte;
    const blocked = new Set();
    if (selfId) {
      blocked.add(selfId);
      let grew = true;
      while (grew) {
        grew = false;
        for (const o of orte) {
          if (o.parent && blocked.has(o.parent) && !blocked.has(o.id)) { blocked.add(o.id); grew = true; }
        }
      }
    }
    return orte.filter(o => !o.stale && !blocked.has(o.id))
      .map(o => ({ value: o.id, label: o.name }))
      .sort((a, b) => compareText(a.label, b.label));
  },

  ortChildren(o) {
    return Alpine.store('catalog').orte.filter(c => c.parent === o.id);
  },

  startOrtCreate() {
    this.ortIdentityNotice = '';
    this.ortEdit = { ...closedOrtEdit(), mode: 'new' };
    if (this.viewMode === 'map') this.viewMode = 'list';
    this.$nextTick(() => this.$refs.ortEditName?.focus());
  },

  // Titel-Klick (DESIGN.md «Listen-Anriss»): Zeile aufklappen und direkt ins
  // Bearbeiten. Ein offenes Formular eines anderen Orts wird vorher gespeichert.
  async openOrtEdit(o) {
    if (this.isEditingOrt(o.id)) return;
    if (!await this._commitOtherOrtEdit(o)) return;
    if (this.ortEdit.mode === 'new') return;
    Alpine.store('catalogUi').selectedOrtId = o.id;
    this.startOrtEdit(o);
  },

  async ortToggleOpen(o) {
    if (this.isEditingOrt(o.id)) return;
    if (!await this._commitOtherOrtEdit(o)) return;
    const ui = Alpine.store('catalogUi');
    ui.selectedOrtId = ui.selectedOrtId === o.id ? null : o.id;
  },

  ortRowBodyClick(o, ev) {
    if (isRowBodyClick(ev)) this.ortToggleOpen(o);
  },

  // false = Speichern gescheitert, das offene Formular bleibt stehen.
  async _commitOtherOrtEdit(o) {
    const ed = this.ortEdit;
    if (ed.mode !== 'edit' || ed.id === o.id) return true;
    await this.commitOrtEdit();
    return this.ortEdit.mode !== 'edit';
  },

  // Klick daneben (Inline-Edit, public/CLAUDE.md «Edit-Formulare») — nur im
  // Bearbeiten einer Zeile, nicht bei der Neuanlage: kein Request läuft, leerer
  // Name verwirft. Klicks in schwebende Ebenen (Rechtschreib-Popover, Dialog,
  // Menü) zählen nicht.
  async commitOrtEdit(ev) {
    if (ev && isFloatingLayerClick(ev)) return;
    const ed = this.ortEdit;
    if (ed.mode !== 'edit' || ed.busy) return;
    if (!ed.draft.name.trim()) { this.cancelOrtEdit(); return; }
    await this.saveOrtEdit();
  },

  // Aktionsmenü einer Schauplatz-Zeile (action-menu.js); Ziel = loc_id.
  ortOpenMenu(ev, o) {
    if (this.isEditingOrt(o.id)) return;
    this.openActionMenu(ev, 'ort:' + o.id, o.id);
  },
  ortMenuOrt() {
    return Alpine.store('catalog').orte.find(o => o.id === this.actionMenuTarget) || null;
  },

  // Marker auf der Karte (orte-map.js#_addOrtMarker): dasselbe Menue,
  // Schluessel `ortmap:`. Long-Press liefert Leaflet selbst als `contextmenu`
  // (Safari mobil per TapHold, sonst der Browser).
  ortMarkerOpenMenu(ev, id) {
    if (!Alpine.store('catalog').orte.some(o => o.id === id)) return;
    this.openActionMenu(ev, 'ortmap:' + id, id, { mark: false });
  },

  // Bearbeiten aus Menue, Tabelle oder Karte: das Formular steht nur in der Liste —
  // erst dorthin (Filter weg, Zeile in den Blick), dann oeffnen.
  async ortMenuEdit(o) {
    if (!o) return;
    if (this.viewMode !== 'list') await window.__app.openOrtById(o.id);
    return this.openOrtEdit(o);
  },

  startOrtEdit(o) {
    const draft = {
      name: o.name || '', typ: o.typ || '', beschreibung: o.beschreibung || '',
      stimmung: o.stimmung || '', land: o.land || '', parent: o.parent || '', aliases: [...(o.aliases || [])],
    };
    this.ortIdentityNotice = '';
    this.ortEdit = {
      mode: 'edit', id: o.id, rowId: o.row_id ?? null, busy: false, error: '',
      draft, orig: { ...draft, aliases: [...draft.aliases] },
    };
  },

  cancelOrtEdit() { this.ortEdit = closedOrtEdit(); },

  isEditingOrt(id) { return this.ortEdit?.mode === 'edit' && this.ortEdit.id === id; },

  // Geänderte Eingaben im Bearbeiten-Formular — auch dann erkennbar, wenn die Zeile nach
  // einem Analyse-Lauf neu gebaut wurde und `x-unsaved` von vorn zu vergleichen beginnt.
  ortEditDirty() {
    const { mode, draft, orig } = this.ortEdit;
    return mode === 'edit' && Object.keys(draft).some(k => cmp(draft[k]) !== cmp(orig[k]));
  },

  // Trägt den eingetippten Namen schon ein anderer Schauplatz? Hinweis im Formular, keine
  // Sperre: zwei Orte dürfen gleich heissen.
  ortNameTwin() {
    const { mode, id, draft, orig } = this.ortEdit;
    if (!mode || (mode === 'edit' && normName(draft.name) === normName(orig.name))) return null;
    return findOrtNameTwin(Alpine.store('catalog').orte, draft.name, id);
  },

  // `jump`: nach dem Anlegen zur neuen Zeile. Ein stehender Filter blendete sie sonst aus.
  // Nicht beim Speichern vor einem Wechsel (x-unsaved): der User will gerade weg.
  async saveOrtEdit({ jump = true } = {}) {
    const ed = this.ortEdit;
    if (!ed.mode || ed.busy) return;
    const d = ed.draft;
    if (!d.name.trim()) { ed.error = window.__app.t('orte.edit.error.NAME_REQUIRED'); return; }
    const all = {
      name: d.name, typ: d.typ || null, beschreibung: d.beschreibung, stimmung: d.stimmung,
      land: d.land || null, parent: d.parent || null, aliases: [...d.aliases],
    };
    // Bearbeiten: nur Felder, die sich gegenüber dem Formularstart geändert haben —
    // ein mitgeschicktes, unverändertes Feld würde sonst als «vom Autor korrigiert»
    // gegen die Analyse geschützt. Anlegen schickt alles.
    const fields = ed.mode === 'new' ? all : Object.fromEntries(
      Object.entries(all).filter(([k]) => cmp(d[k]) !== cmp(ed.orig[k])));
    if (ed.mode === 'edit' && !Object.keys(fields).length) { this.ortEdit = closedOrtEdit(); return; }
    ed.busy = true;
    ed.error = '';
    try {
      const app = window.__app;
      if (ed.mode === 'new') {
        const id = await app.createOrt(fields);
        this.ortEdit = closedOrtEdit();
        if (jump) await app.openOrtById(id);
        return;
      }
      await app.updateOrt(ed.id, fields, ed.rowId);
      this.ortEdit = closedOrtEdit();
    } catch (e) {
      ed.error = window.__app.ortEditErrorText(e);
      ed.busy = false;
    }
  },

  async restoreOrtAnalysis(o, key = null) {
    try {
      await window.__app.restoreOrtAnalysis(o, key);
    } catch (e) {
      console.error('[restoreOrtAnalysis]', e);
      await window.__app.appAlert({ message: window.__app.ortEditErrorText(e) });
    }
  },
};
