// Einreichungen (docs/einreichungen.md) — reine Helfer ohne Alpine: Werte-
// Listen, Formular-Entwurf, Fälligkeit des Nachfassens, Status-Plakette.
// Die Werte-Listen spiegeln db/book-submissions.js (Server-SSoT); der Gleichlauf
// ist gegated in tests/unit/book-submissions.test.mjs.

export const SUBMISSION_KINDS = ['agentur', 'verlag', 'wettbewerb', 'stipendium', 'sonstiges'];
export const SUBMISSION_STATUSES = ['geplant', 'gesendet', 'angefordert', 'zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];
export const SUBMISSION_MATERIALS = ['anschreiben', 'expose', 'synopsis', 'leseprobe', 'manuskript', 'vita'];
// Einheiten der verlangten Leseprobe (lib/leseprobe.js#UNITS) und die Vorgabe
// des Pakets ohne Angabe (routes/jobs/submission-package.js#DEFAULT_LESEPROBE).
export const LESEPROBE_UNITS = ['chapters', 'normseiten'];
export const LESEPROBE_MAX_N = 5000;
export const DEFAULT_LESEPROBE = Object.freeze({ unit: 'normseiten', n: 30 });
// Zähl-Text je Einheit («die ersten 3 Kapitel»), für tn().
export const LESEPROBE_COUNT_KEY = Object.freeze({
  chapters: 'submissions.leseprobe.unitCount.chapters',
  normseiten: 'submissions.leseprobe.unitCount.normseiten',
});
// Status ohne ausstehende Antwort: Nachfassen ist dort gegenstandslos.
export const CLOSED_SUBMISSION_STATUSES = ['zusage', 'absage', 'keine_antwort', 'zurueckgezogen'];
// Status, mit denen der Text gerade hinausgeht bzw. hinausging: nur sie belegen
// ein leeres Versanddatum mit heute vor und frieren eine Fassung ein. Nicht
// «zurückgezogen» (oft vor dem Versand) und nicht «keine Antwort» (der Versand
// liegt lange zurück, der heutige Text ist nicht der verschickte).
export const SENT_SUBMISSION_STATUSES = ['gesendet', 'angefordert', 'zusage', 'absage'];

export function isSentSubmissionStatus(status) {
  return SENT_SUBMISSION_STATUSES.includes(status);
}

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

// So viele Tage vorher gilt ein Einsendeschluss als nah.
export const DEADLINE_SOON_DAYS = 14;

/** Geplant, und der Einsendeschluss ist nah oder schon vorbei. */
export function isDeadlineDue(s, todayIso) {
  if (s?.status !== 'geplant') return false;
  const d = daysBetween(todayIso, s.deadline_on);
  return d != null && d <= DEADLINE_SOON_DAYS;
}

/** Es steht etwas an: Nachfassen oder ein naher Einsendeschluss. */
export function isSubmissionDue(s, todayIso) {
  return isFollowUpDue(s, todayIso) || isDeadlineDue(s, todayIso);
}

/** Nächster Termin der Zeile: vor dem Versand der Einsendeschluss, danach Nachfassen. */
export function submissionNextDate(s) {
  return (s.status === 'geplant' ? s.deadline_on : s.follow_up_on) || null;
}

// Tag, seit dem eine fällige Einreichung ansteht: beim Einsendeschluss der
// Beginn der Vorwarnzeit, beim Nachfassen das Datum selbst — frühestens ihre
// letzte Änderung (eine schon nahe Frist, erst heute eingetragen).
function dueSince(s) {
  const at = s.status === 'geplant'
    ? new Date(Date.parse(s.deadline_on + 'T00:00:00Z') - DEADLINE_SOON_DAYS * 86400000).toISOString().slice(0, 10)
    : s.follow_up_on;
  const changed = String(s.updated_at || s.created_at || '');
  return changed > at ? changed : at;
}

/** Für die Buch-Übersicht (routes/overview.js): wie viele fällig sind und seit
 *  wann die jüngste davon ansteht. `latest` steht im Tipp-Key: ein weggeklickter
 *  Hinweis erscheint wieder, sobald die nächste Einreichung fällig WIRD — am
 *  Termin selbst ginge das nicht, eine ferne Frist verdeckte jedes frühere
 *  Nachfassen. */
export function submissionDueSummary(list, todayIso) {
  const due = (list || []).filter(s => isSubmissionDue(s, todayIso));
  return { due: due.length, latest: due.map(dueSince).sort().at(-1) || null };
}

export function emptySubmissionDraft(todayIso) {
  return {
    recipient: '',
    kind: 'agentur',
    contact: '',
    status: 'gesendet',
    materials: [],
    sent_on: todayIso || '',
    // Vorbelegter (nicht getippter) Wert von sent_on: statusDraftDates nimmt nur ihn zurück.
    sent_auto: todayIso || '',
    follow_up_on: '',
    response_on: '',
    deadline_on: '',
    url: '',
    email: '',
    notes: '',
    leseprobe_unit: '',
    leseprobe_n: 0,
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
    deadline_on: s.deadline_on || '',
    url: s.url || '',
    email: s.email || '',
    sent_auto: '',
    notes: s.notes || '',
    leseprobe_unit: s.leseprobe?.unit || '',
    leseprobe_n: s.leseprobe?.n || 0,
    // Stand, den das Formular bearbeitet: der Server lehnt das Speichern ab,
    // wenn die Einreichung inzwischen anders aussieht (409 SUBMISSION_CONFLICT).
    expected_updated_at: s.updated_at || null,
    // Eingefroren wird nur der Text, der gerade hinausgeht: eine geplante
    // Einreichung ohne Fassung, die jetzt auf «gesendet» o. ä. wechselt
    // (submissionBody sendet `freeze` nur bei SENT_SUBMISSION_STATUSES). Eine längst gesendete
    // Einreichung ohne Fassung bekäme sonst still den heutigen Text — der Haken
    // im Formular bleibt für den bewussten Fall.
    freeze: s.status === 'geplant' && !s.snapshot_id,
  };
}

/** Verlangte Leseprobe aus dem Formular: `{ unit, n }` oder null (keine
 *  Vorgabe — auch, wenn die Leseprobe gar nicht angekreuzt ist). */
export function submissionLeseprobe(d) {
  if (!(d.materials || []).includes('leseprobe')) return null;
  const n = Math.round(Number(d.leseprobe_n) || 0);
  if (!LESEPROBE_UNITS.includes(d.leseprobe_unit) || n < 1) return null;
  return { unit: d.leseprobe_unit, n: Math.min(n, LESEPROBE_MAX_N) };
}

/** Link aus dem Formular: ohne Schema getippt («verlag.ch/manuskripte») wird https
 *  ergänzt; leer → null. Gültigkeit prüft der Server. */
export function submissionUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  return /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
}

/** Offenes Formular nachziehen, wenn dieser Tab dieselbe Einreichung an anderer
 *  Stelle geändert hat (Verlaufs-Eintrag): neuer Stand und neuer Nachfass-Termin,
 *  ausser der User hat dort selbst einen getippt. Hat sich sonst noch etwas
 *  geändert, war es ein anderer Tab — dann bleibt der Konflikt beim Speichern
 *  sichtbar. `before`/`after` = die Zeile vor und nach der eigenen Änderung. */
export function draftAfterOwnChange(draft, before, after) {
  if (!before || !after || draft.expected_updated_at !== before.updated_at) return {};
  const rest = (s) => JSON.stringify({ ...submissionBody(draftFromSubmission(s)), follow_up_on: null, expected_updated_at: null });
  if (rest(before) !== rest(after)) return {};
  const out = { expected_updated_at: after.updated_at };
  if ((draft.follow_up_on || '') === (before.follow_up_on || '')) out.follow_up_on = after.follow_up_on || '';
  if (draft.dates_before && (draft.dates_before.follow_up_on || '') === (before.follow_up_on || '')) {
    out.dates_before = { ...draft.dates_before, follow_up_on: after.follow_up_on || '' };
  }
  return out;
}

/** Wie `draftAfterOwnChange`, aber nach einem Schnellwechsel (Status, Nachfass-Termin):
 *  der Server hat ihn nur auf dem Stand `before` angenommen, also ist jeder Unterschied
 *  der eigene. Felder, die im Formular noch so stehen wie vorher, ziehen mit. */
export function draftAfterOwnPatch(draft, before, after) {
  if (!before || !after?.updated_at || draft.expected_updated_at !== before.updated_at) return {};
  const was = draftFromSubmission(before), now = draftFromSubmission(after);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = {};
  for (const k of Object.keys(now)) {
    if (k !== 'sent_auto' && same(draft[k], was[k])) out[k] = now[k];
  }
  if (draft.dates_before) {
    out.dates_before = { ...draft.dates_before };
    for (const k of Object.keys(out.dates_before)) if (same(out.dates_before[k], was[k])) out.dates_before[k] = now[k];
  }
  return out;
}

/** Formular → Request-Body: Leerstrings werden null, Unterlagen in
 *  Katalog-Reihenfolge. `freeze` nur, wenn es etwas einzufrieren gibt. */
export function submissionBody(d) {
  const opt = (v) => {
    const s = String(v ?? '').trim();
    return s === '' ? null : s;
  };
  // Geplant: noch nichts hinaus, also auch keine Versand- und Antwortdaten.
  const planned = d.status === 'geplant';
  return {
    recipient: String(d.recipient ?? '').trim(),
    kind: d.kind,
    contact: opt(d.contact),
    status: d.status,
    materials: SUBMISSION_MATERIALS.filter(m => (d.materials || []).includes(m)),
    sent_on: planned ? null : opt(d.sent_on),
    follow_up_on: planned ? null : opt(d.follow_up_on),
    response_on: planned ? null : opt(d.response_on),
    deadline_on: opt(d.deadline_on),
    url: submissionUrl(d.url),
    email: opt(d.email),
    notes: opt(d.notes),
    leseprobe: submissionLeseprobe(d),
    freeze: !!d.freeze && isSentSubmissionStatus(d.status),
    ...(d.expected_updated_at ? { expected_updated_at: d.expected_updated_at } : {}),
  };
}

/** Kopfzahlen der Karte: gesamt, offen, nachzufassen, je Status, Antwortzeit.
 *  `responseDays` = Median der Tage von «gesendet» bis zur ERSTEN Antwort über
 *  alle beantworteten mit beiden Daten (null ohne solche); `oldestOpenDays` = die
 *  längste Wartezeit einer offenen Einreichung. */
export function submissionCounts(list, todayIso) {
  const byStatus = Object.fromEntries(SUBMISSION_STATUSES.map(s => [s, 0]));
  const out = { total: 0, open: 0, due: 0, deadlines: 0, zusage: 0, absage: 0, closed: 0, byStatus,
    responseDays: null, oldestOpenDays: null };
  const answered = [];
  for (const s of list || []) {
    out.total += 1;
    if (s.status in byStatus) byStatus[s.status] += 1;
    if (isSubmissionOpen(s)) {
      out.open += 1;
      const wait = daysBetween(s.sent_on, todayIso);
      if (wait != null && (out.oldestOpenDays == null || wait > out.oldestOpenDays)) out.oldestOpenDays = wait;
    }
    if (CLOSED_SUBMISSION_STATUSES.includes(s.status)) out.closed += 1;
    if (isFollowUpDue(s, todayIso)) out.due += 1;
    if (isDeadlineDue(s, todayIso)) out.deadlines += 1;
    if (s.status === 'zusage') out.zusage += 1;
    if (s.status === 'absage') out.absage += 1;
    const d = RESPONSE_STATUSES.includes(s.status) ? daysBetween(s.sent_on, s.first_response_on || s.response_on) : null;
    if (d != null) answered.push(d);
  }
  if (answered.length) {
    answered.sort((a, b) => a - b);
    const m = answered.length >> 1;
    out.responseDays = answered.length % 2 ? answered[m] : Math.round((answered[m - 1] + answered[m]) / 2);
  }
  return out;
}

// ── Reihenfolge, Daten, Schnellwechsel ────────────────────────────────────

// Status, mit denen eine Antwort eingegangen ist: dort gehört ein «Antwort am».
// «Keine Antwort» und «Zurückgezogen» schliessen ohne Antwort.
export const RESPONSE_STATUSES = ['angefordert', 'zusage', 'absage'];

/** Position im Ablauf (Sortierschlüssel der Status-Spalte statt Alphabet). */
export function submissionStatusOrder(status) {
  const i = SUBMISSION_STATUSES.indexOf(status);
  return i < 0 ? SUBMISSION_STATUSES.length : i;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const _dayMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** Ganze Kalendertage von `fromIso` bis `toIso` (beide YYYY-MM-DD), sonst null. */
export function daysBetween(fromIso, toIso) {
  if (!ISO_DAY.test(fromIso || '') || !ISO_DAY.test(toIso || '')) return null;
  return Math.round((_dayMs(toIso) - _dayMs(fromIso)) / 86400000);
}

/** Kalendertag `weeks` Wochen nach `iso` (YYYY-MM-DD). */
export function addWeeksIso(iso, weeks) {
  if (!ISO_DAY.test(iso || '')) return '';
  return new Date(_dayMs(iso) + weeks * 7 * 86400000).toISOString().slice(0, 10);
}

/** Datumsreihenfolge: Nachfassen und Antwort liegen nicht vor dem Versand.
 *  Liefert das widersprechende Feld oder null. Der Server prüft dasselbe
 *  (routes/submissions.js#dateOrderIssue). */
export function submissionDateIssue(d) {
  const sent = d?.sent_on || '';
  if (!sent) return null;
  if (d.follow_up_on && d.follow_up_on < sent) return 'follow_up_on';
  if (d.response_on && d.response_on < sent) return 'response_on';
  return null;
}

/** Felder, die ein Statuswechsel mitbringt: wer auf einen Versand-Status
 *  (SENT_SUBMISSION_STATUSES) stellt, hat heute verschickt; wer eine Antwort
 *  einträgt, hat sie heute bekommen. Vorhandene Daten bleiben — ausser das
 *  Antwortdatum gehört zu einer FRÜHEREN Antwort (mehr angefordert → Zusage), dann
 *  ist die neue von heute. Kommt eine Antwort, ist der alte Nachfass-Termin
 *  erledigt. `s` = der Stand vor dem Wechsel. */
export function statusDateDefaults(s, status, todayIso) {
  const out = {};
  if (isSentSubmissionStatus(status) && !s.sent_on) out.sent_on = todayIso;
  if (RESPONSE_STATUSES.includes(status)) {
    // `first_response_on` (Verlauf): auch wer nach einer Nachreichung wieder auf
    // «gesendet» stand, hatte schon eine Antwort.
    const newAnswer = s.status !== status && (RESPONSE_STATUSES.includes(s.status) || !!s.first_response_on);
    if (!s.response_on || newAnswer) out.response_on = todayIso;
    if (status === 'angefordert' && s.status !== status && s.follow_up_on) out.follow_up_on = null;
  }
  return out;
}

/** Daten des Formular-Entwurfs nach einer Statuswahl. `saved` = gespeicherte Zeile
 *  (null beim Anlegen). Ein nur vorbelegtes «gesendet am» geht wieder weg, wenn
 *  der neue Status keinen Versand von heute bedeutet; Getipptes bleibt.
 *  Wer nur ausprobiert und zum gespeicherten Status zurückkehrt, bekommt die Daten
 *  von vor dem Wechsel zurück (`draft.dates_before`, nicht Teil des Request-Bodys). */
export function statusDraftDates(draft, saved, status, todayIso) {
  if (saved && status === saved.status) {
    const before = draft.dates_before;
    if (!before) return {};
    const typed = draft.sent_on && draft.sent_on !== draft.sent_auto;
    return { ...before, sent_on: typed ? draft.sent_on : before.sent_on, sent_auto: '', dates_before: null };
  }
  const out = {};
  if (saved && !draft.dates_before) {
    out.dates_before = { sent_on: draft.sent_on, follow_up_on: draft.follow_up_on, response_on: draft.response_on };
  }
  if (status === 'geplant') return { ...out, sent_on: '', sent_auto: '', follow_up_on: '', response_on: '' };
  if (draft.sent_on && draft.sent_on === draft.sent_auto && !isSentSubmissionStatus(status)) {
    Object.assign(out, { sent_on: '', sent_auto: '' });
  }
  // Nur ein noch unverändertes Datum der Zeile gehört zur früheren Antwort.
  const same = (k) => !!saved && (draft[k] || '') === (saved[k] || '');
  const base = { ...draft, status: same('response_on') ? saved.status : status, first_response_on: saved?.first_response_on };
  const d = statusDateDefaults(base, status, todayIso);
  if (d.sent_on) Object.assign(out, { sent_on: d.sent_on, sent_auto: d.sent_on });
  if (d.response_on) out.response_on = d.response_on;
  if (saved && status === 'angefordert' && saved.status !== status && same('follow_up_on')) out.follow_up_on = '';
  return out;
}

/** PATCH-Body für den Statuswechsel aus dem Aktionsmenü: Status, leere Daten
 *  laut statusDateDefaults und — wie im Formular — Einfrieren, wenn eine
 *  geplante Einreichung ohne Fassung jetzt hinausgeht. */
export function quickStatusBody(s, status, todayIso) {
  const body = { status, ...statusDateDefaults(s, status, todayIso) };
  // Zurück auf «geplant»: Daten und Textstand räumt der Server (routes/submissions.js#normalize).
  if (s.status === 'geplant' && isSentSubmissionStatus(status) && !s.snapshot_id) body.freeze = true;
  if (s.updated_at) body.expected_updated_at = s.updated_at;
  return body;
}

// ── Filter der Liste ──────────────────────────────────────────────────────

export const SUBMISSION_FILTERS = ['all', 'open', 'due', 'closed', 'planned'];

export function matchesSubmissionFilter(s, filter, todayIso) {
  switch (filter) {
    case 'open': return isSubmissionOpen(s);
    case 'due': return isSubmissionDue(s, todayIso);
    case 'closed': return CLOSED_SUBMISSION_STATUSES.includes(s.status);
    case 'planned': return s.status === 'geplant';
    default: return true;
  }
}

/** Zählung je Filter (Chip-Zähler). */
export function submissionFilterCounts(list, todayIso) {
  const out = Object.fromEntries(SUBMISSION_FILTERS.map(f => [f, 0]));
  for (const s of list || []) for (const f of SUBMISSION_FILTERS) if (matchesSubmissionFilter(s, f, todayIso)) out[f] += 1;
  return out;
}

// ── Verlauf (docs/einreichungen.md#verlauf) ───────────────────────────────

// Von Hand eintragbare Schritte; Spiegel von db/submission-events.js#MANUAL_EVENT_KINDS.
export const SUBMISSION_EVENT_KINDS = ['nachgefasst', 'nachgereicht', 'notiz'];

/** Eintragbar am jetzigen Stand: vor dem Versand nur Notizen. */
export function submissionEventKinds(s) {
  return s?.status === 'geplant' ? ['notiz'] : SUBMISSION_EVENT_KINDS;
}

/** Fragt das Unterlagen-Paket nach dem Textstand? Nur, wenn es Text enthält und
 *  eine Fassung festgehalten ist. */
export function packageNeedsTextChoice(s) {
  return !!s?.snapshot_id && (s.materials || []).some(m => m === 'leseprobe' || m === 'manuskript');
}

/** Vorauswahl: wer nach «mehr angefordert» packt, reicht den heutigen Text nach. */
export function packageDefaultText(s) {
  return s?.status === 'angefordert' ? 'live' : 'snapshot';
}

// Icon je Art (icons.svg).
const KIND_ICON = {
  agentur: 'briefcase',
  verlag: 'book-open',
  wettbewerb: 'trophy',
  stipendium: 'award',
  sonstiges: 'package',
};
export function submissionKindIcon(kind) {
  return KIND_ICON[kind] || 'package';
}
