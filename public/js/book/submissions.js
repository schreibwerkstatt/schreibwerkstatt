// Einreichungen (docs/einreichungen.md) — reine Helfer ohne Alpine: Werte-
// Listen, Formular-Entwurf, Fälligkeit des Nachfassens, Status-Plakette.
// Die Werte-Listen spiegeln db/book-submissions.js (Server-SSoT); der Gleichlauf
// ist gegated in tests/unit/book-submissions.test.mjs.

export const SUBMISSION_KINDS = ['agentur', 'verlag', 'wettbewerb', 'stipendium', 'sonstiges'];
export const SUBMISSION_STATUSES = ['geplant', 'gesendet', 'angefordert', 'zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];
export const SUBMISSION_MATERIALS = ['anschreiben', 'expose', 'synopsis', 'leseprobe', 'manuskript', 'vita'];
// Status ohne ausstehende Antwort: Nachfassen ist dort gegenstandslos.
export const CLOSED_SUBMISSION_STATUSES = ['zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];

// Plakette je Status (DESIGN.md «Badges»): Erfolg grün, Absage rot, eine
// Anforderung (Agentur will mehr lesen) ist die gute Nachricht unterwegs.
const STATUS_BADGE = {
  geplant: 'badge-neutral',
  gesendet: 'badge-info',
  angefordert: 'badge-warn',
  zusage: 'badge-ok',
  absage: 'badge-err',
  keine_antwort: 'badge-neutral',
  zurueckgezogen: 'badge-neutral',
};

export function submissionStatusBadge(status) {
  return STATUS_BADGE[status] || 'badge-neutral';
}

/** Antwort steht noch aus (gesendet oder angefordert). */
export function isSubmissionOpen(s) {
  return !!s && s.status !== 'geplant' && !CLOSED_SUBMISSION_STATUSES.includes(s.status);
}

/** Nachfass-Datum erreicht und die Antwort steht noch aus. ISO-Tage vergleichen
 *  sich lexikographisch. */
export function isFollowUpDue(s, todayIso) {
  return isSubmissionOpen(s) && !!s.follow_up_on && s.follow_up_on <= todayIso;
}

export function emptySubmissionDraft(todayIso) {
  return {
    recipient: '',
    kind: 'agentur',
    contact: '',
    status: 'gesendet',
    materials: [],
    sent_on: todayIso || '',
    follow_up_on: '',
    response_on: '',
    notes: '',
    freeze: true,
  };
}

export function draftFromSubmission(s) {
  return {
    recipient: s.recipient || '',
    kind: s.kind || 'agentur',
    contact: s.contact || '',
    status: s.status || 'gesendet',
    materials: Array.isArray(s.materials) ? [...s.materials] : [],
    sent_on: s.sent_on || '',
    follow_up_on: s.follow_up_on || '',
    response_on: s.response_on || '',
    notes: s.notes || '',
    // Eingefroren wird nur der Text, der gerade hinausgeht: eine geplante
    // Einreichung ohne Fassung, die jetzt auf «gesendet» o. ä. wechselt
    // (submissionBody sendet `freeze` nur ohne «geplant»). Eine längst gesendete
    // Einreichung ohne Fassung bekäme sonst still den heutigen Text — der Haken
    // im Formular bleibt für den bewussten Fall.
    freeze: s.status === 'geplant' && !s.snapshot_id,
  };
}

/** Formular → Request-Body: Leerstrings werden null, Unterlagen in
 *  Katalog-Reihenfolge. `freeze` nur, wenn es etwas einzufrieren gibt. */
export function submissionBody(d) {
  const opt = (v) => {
    const s = String(v ?? '').trim();
    return s === '' ? null : s;
  };
  return {
    recipient: String(d.recipient ?? '').trim(),
    kind: d.kind,
    contact: opt(d.contact),
    status: d.status,
    materials: SUBMISSION_MATERIALS.filter(m => (d.materials || []).includes(m)),
    sent_on: opt(d.sent_on),
    follow_up_on: opt(d.follow_up_on),
    response_on: opt(d.response_on),
    notes: opt(d.notes),
    freeze: !!d.freeze && d.status !== 'geplant',
  };
}

/** Kopfzahlen der Karte: gesamt, offen, nachzufassen, Zusagen. */
export function submissionCounts(list, todayIso) {
  const out = { total: 0, open: 0, due: 0, zusage: 0 };
  for (const s of list || []) {
    out.total += 1;
    if (isSubmissionOpen(s)) out.open += 1;
    if (isFollowUpDue(s, todayIso)) out.due += 1;
    if (s.status === 'zusage') out.zusage += 1;
  }
  return out;
}
