// Profil-Verwaltung der Datei-Export-Karten mit eigenen Profilen (PDF, DOCX):
// Laden (erstes Öffnen legt ein Standard-Profil an), Wählen, Anlegen (auch als
// Klon oder aus einer Teilkonfiguration), Löschen, als Standard setzen.
// Server-Gegenstück: routes/export-profiles.js. Speichern bleibt in der Karte — PDF
// speichert Umschlag-Daten mit und führt eine Ungespeichert-Marke.
//
// Optionen:
//   base       URL-Präfix (`/pdf-export`, `/docx-export`)
//   prefix     i18n-Präfix (`pdfExport`, `docxExport`): defaultProfileName,
//              confirmDelete, deleteProfile, error.createFailed
//   errorText  (self, body, fallbackKey) → Meldung für einen Fehler-Body
//
// Hooks der Karte (optional):
//   _onProfileSelected(profile)  nach dem Mount des gewählten Profils
//   _onProfileCleared()          gewähltes Profil liess sich nicht laden
//   _confirmDiscard()            vor dem Anlegen: ungespeicherte Änderung verwerfen?
// Erwartet von der Karte den State profiles, activeProfileId, activeProfile,
// newProfileName, cloneFromId, creating, exportError, `_selectSeq`, `_formMounted`
// und `_unmountFormThen(fn)`.

import { settleUnsaved, unsavedBlocks } from '../unsaved.js';
import { fetchJson } from '../utils/net.js';

export function exportProfileSlice({ base, prefix, errorText }) {
  const t = (key) => window.__app.t(key);
  return {
    async loadProfiles() {
      try {
        // 5xx/Netzfehler ≠ „noch keine Profile" (fetchJson wirft) — sonst legte
        // jedes Öffnen ein weiteres Standard-Profil an.
        const d = await fetchJson(`${base}/profiles`);
        this.profiles = d.profiles || [];
        if (!this.profiles.length) {
          // Erstes Öffnen: ein Standard-Profil anlegen (Server nutzt defaultConfig).
          await this._createProfileNamed(t(`${prefix}.defaultProfileName`));
          return;
        }
        const def = this.profiles.find(p => p.is_default) || this.profiles[0];
        const target = this.profiles.some(p => p.id === this.activeProfileId) ? this.activeProfileId : def.id;
        await this.selectProfile(target);
      } catch (e) {
        console.error('loadProfiles', e);
      }
    },

    // Erst laden, dann Form unmounten, State wechseln und neu mounten. Der
    // Wechsel läuft so ohne Netzwerk-Runde dazwischen in Microtasks — kein
    // Frame ohne Formular, die Karte fällt nicht zusammen und der Scroll bleibt.
    async selectProfile(id) {
      const seq = ++this._selectSeq;
      let profile = null;
      try {
        const r = await fetch(`${base}/profiles/${id}`);
        if (r.ok) profile = await r.json();
      } catch {}
      if (seq !== this._selectSeq) return; // ein späterer Wechsel hat übernommen
      await this._unmountFormThen(() => { this.activeProfileId = id; });
      if (!profile) { this.activeProfile = null; this._onProfileCleared?.(); return; }
      this.activeProfile = profile;
      this._formMounted = true;
      await this._onProfileSelected?.(profile);
    },

    // Profil anlegen (optional als Klon). Profile sind user-scoped — kein
    // book_id im Payload. Nach dem Anlegen wird genau einmal selectProfile
    // gerufen (ein Form-Mount-Zyklus, keine Race mit laufenden Klicks).
    // `config` (optional) legt das Profil auf einer mitgegebenen Teilkonfiguration
    // an; der Server füllt sie über validateConfig aus den Defaults auf.
    async _createProfileNamed(name, cloneFromId, config) {
      const body = { name: String(name || '').trim() };
      if (!body.name) return;
      if (cloneFromId) body.clone_from = cloneFromId;
      else if (config) body.config = config;
      this.creating = true;
      try {
        const r = await fetch(`${base}/profiles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = errorText(this, d, `${prefix}.error.createFailed`);
          return;
        }
        const profile = await r.json();
        this.profiles.push(profile);
        this.newProfileName = '';
        this.cloneFromId = null;
        this._profileRow = null;
        await this.selectProfile(profile.id);
      } catch {
        this.exportError = t(`${prefix}.error.createFailed`);
      } finally {
        this.creating = false;
      }
    },

    // Profil über die Auswahl wechseln: offene Änderungen zuerst klären. Bleibt
    // der User, zeigt die Auswahl wieder das offene Profil.
    async pickProfile(id) {
      if (String(id) === String(this.activeProfile?.id)) return;
      if (unsavedBlocks() && !(await settleUnsaved())) {
        this.activeProfileId = this.activeProfile?.id ?? null;
        return;
      }
      await this.selectProfile(id);
    },

    async createProfile() {
      if (this._confirmDiscard && !(await this._confirmDiscard())) return;
      if (unsavedBlocks() && !(await settleUnsaved())) return;
      await this._createProfileNamed(this.newProfileName, this.cloneFromId);
    },

    async deleteProfile(id) {
      if (this.profiles.length <= 1) return; // letztes Profil nicht löschen
      const ok = await window.__app.appConfirm({
        message: t(`${prefix}.confirmDelete`), confirmLabel: t(`${prefix}.deleteProfile`), danger: true,
      });
      if (!ok) return;
      const wasDefault = !!this.profiles.find(p => p.id === id)?.is_default;
      this.exportError = '';
      let deleted = false;
      try { deleted = (await fetch(`${base}/profiles/${id}`, { method: 'DELETE' })).ok; } catch { /* Meldung unten */ }
      if (!deleted) { this.exportError = t(`${prefix}.error.saveFailed`); return; }
      this.profiles = this.profiles.filter(p => p.id !== id);
      // Ohne Standard fiele das nächste Öffnen auf ein beliebiges Profil —
      // das erste verbleibende übernimmt die Rolle.
      if (wasDefault && this.profiles.length && !this.profiles.some(p => p.is_default)) {
        await this.setDefaultProfile(this.profiles[0].id);
      }
      if (this.activeProfileId === id) await this.selectProfile(this.profiles[0].id);
    },

    async setDefaultProfile(id) {
      this.exportError = '';
      let ok = false;
      try { ok = (await fetch(`${base}/profiles/${id}/default`, { method: 'POST' })).ok; } catch { /* Meldung unten */ }
      if (!ok) { this.exportError = t(`${prefix}.error.saveFailed`); return; }
      this.profiles.forEach(p => { p.is_default = p.id === id; });
      // Aktives (separat geladenes) Profil mitziehen, sonst bleibt der
      // „Als Standard"-Button sichtbar, obwohl das Profil schon Standard ist.
      if (this.activeProfile && this.activeProfile.id === id) this.activeProfile.is_default = true;
    },
  };
}
