// Teil von appViewMethods (siehe Facade app-view.js): das Banner «Ungespeicherter
// Entwurf gefunden» über der Leseansicht (partials/editor-notebook.html).
import { clearDraft, readDraft } from './_shared.js';
import { isNoChange } from '../../editor/shared/save-pipeline.js';
import { isForeignDraft, isForeignLiveDraft } from '../../editor/draft-storage.js';
import { isLiveEditedElsewhere, probeLiveEdit } from '../../editor/live-edit.js';

// So lange darf ein anderer Tab auf die Nachfrage antworten (live-edit.js).
const PROBE_ANSWER_MS = 400;

export const draftBannerMethods = {
  // Draft-Recovery: nach Page-Load prüfen, ob lokaler Entwurf im localStorage
  // vom Server-HTML abweicht (z. B. nach Server-Crash mid-write + Tab-Reopen).
  // Wenn ja: `pendingDraft`-Banner zeigt User Wiederaufnahme-Option an. Im
  // editMode überspringen — `startEdit` hat den Draft bereits geladen.
  _refreshPendingDraft(pageId, originalHtml) {
    probeLiveEdit(pageId);
    if (this.editMode) { this.pendingDraft = null; return; }
    const draft = readDraft(pageId);
    // Gleiche Normalform wie `startEdit`, sonst böte das Banner einen Entwurf
    // an, den der Editor danach als unverändert verwirft.
    if (draft?.html && !isNoChange(draft.html, originalHtml)) {
      const offer = { savedAt: draft.savedAt || Date.now() };
      if (!isForeignDraft(draft) || !isLiveEditedElsewhere(pageId)) { this.pendingDraft = offer; return; }
      // Ein anderer Tab hält den Abschnitt laut Marker: erst seine Antwort
      // abwarten. Schreibt er noch, ist es sein Text und kein Fund; ist er
      // abgestürzt, bietet das Banner den Entwurf an.
      this.pendingDraft = null;
      setTimeout(() => {
        if (this.currentPage?.id !== pageId || this.editMode) return;
        if (readDraft(pageId)?.html && !isForeignLiveDraft(pageId)) this.pendingDraft = offer;
      }, PROBE_ANSWER_MS);
    } else {
      // Stale-Draft (= identisch zu Server-HTML) räumen, damit alter Eintrag
      // bei nächster Visit nicht wieder triggert.
      if (draft) { try { clearDraft(pageId); } catch {} }
      this.pendingDraft = null;
    }
  },


  // Banner-Action „Weiterbearbeiten": startEdit lädt den Draft, setzt
  // `editDirty=true` und räumt das Banner — erst, wenn er wirklich öffnet.
  resumeDraft() {
    if (this.canStartEdit()) this.startEdit();
  },


  // Banner-Action „Verwerfen": lokalen Entwurf löschen, Banner schliessen.
  async discardDraft() {
    const pageId = this.currentPage?.id;
    if (pageId == null) return;
    const ok = await this.appConfirm({
      message: this.t('edit.draftRecovery.discardConfirm'),
      confirmLabel: this.t('edit.draftRecovery.discard'),
      danger: true,
    });
    if (!ok) return;
    if (!isForeignLiveDraft(pageId)) clearDraft(pageId);
    if (this.currentPage?.id === pageId) this.pendingDraft = null;
  },
};
