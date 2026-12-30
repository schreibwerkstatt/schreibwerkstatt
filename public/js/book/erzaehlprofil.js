// Kapitel-Erzählprofil-Methoden (in Alpine.data('erzaehlprofilCard') gespreadet).
// Ergebnisse stammen aus der Komplettanalyse-Phase «Erzählprofil» und werden via
// _loadErzaehlprofil (GET) angezeigt: POV/Erzählzeit pro Kapitel (+ Abweichung von
// der deklarierten Soll-Perspektive) und Spannungskurve (Intensität 1–5).
// Rein lesend, nie generativ im Buchtext.

import { fetchJson, formatLastRun } from '../utils.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { compareText } from '../i18n.js';

const _POV_KEYS = ['ich', 'du', 'er_sie_personal', 'er_sie_auktorial', 'wir', 'gemischt'];
const _TEMPUS_KEYS = ['praeteritum', 'praesens', 'gemischt'];

export const erzaehlprofilMethods = {
  async _loadErzaehlprofil() {
    const bookId = Alpine.store('nav').selectedBookId;
    try {
      const data = await fetchJson('/jobs/erzaehlprofil/' + bookId);
      if (!isSelectedBook(bookId)) return;
      this.erzaehlprofilResult = data;
    } catch (e) {
      console.error('[_loadErzaehlprofil]', e);
    }
  },

  erzaehlprofilChapters() {
    return this.erzaehlprofilResult?.chapters || [];
  },

  // Alle Beleg-Zitate mit ihrem Kapitel — die Karte verlinkt sie auf den Abschnitt.
  erzaehlprofilQuotes() {
    return this.erzaehlprofilChapters().filter(c => c.pov_beleg)
      .map(c => ({ zitat: c.pov_beleg, chapter_id: c.chapter_id }));
  },

  erzaehlprofilUpdatedLabel() {
    const app = window.__app;
    return formatLastRun(this.erzaehlprofilResult?.updated_at, (k, p) => app.t(k, p), app.$store.shell.uiLocale);
  },

  erzaehlprofilHasData() {
    return this.erzaehlprofilChapters().length > 0;
  },

  // Kapitel mit Text, die (noch) kein Profil haben — Anstoss zum Neuberechnen.
  erzaehlprofilMissingChapters() {
    return this.erzaehlprofilResult?.missingChapters || [];
  },

  erzaehlprofilCurveLabel(pt) {
    const key = pt.geplant ? 'curveItemPlanned' : (pt.intensitaet ? 'curveItem' : 'curveItemEmpty');
    return window.__app.t('erzaehlprofil.' + key, { kapitel: pt.kapitel, n: pt.intensitaet });
  },

  // Label-Helfer (i18n mit Fallback auf den Rohwert für unbekannte Keys).
  erzaehlprofilPovLabel(key) {
    if (!key) return '';
    const t = window.__app.t('erzaehlprofil.pov.' + key);
    return t === 'erzaehlprofil.pov.' + key ? key : t;
  },
  erzaehlprofilTempusLabel(key) {
    if (!key) return '';
    const t = window.__app.t('erzaehlprofil.tempus.' + key);
    return t === 'erzaehlprofil.tempus.' + key ? key : t;
  },

  // Deklarierte Soll-Perspektive/-zeit (aus book_settings) als lesbare Labels –
  // Baseline für die Abweichungs-Anzeige. Null wenn nichts deklariert.
  erzaehlprofilDeclaredLabel() {
    const d = this.erzaehlprofilResult?.declared || {};
    const parts = [];
    if (d.erzaehlperspektive) parts.push(this.erzaehlprofilPovLabel(d.erzaehlperspektive));
    if (d.erzaehlzeit) parts.push(this.erzaehlprofilTempusLabel(d.erzaehlzeit));
    return parts.join(', ');
  },

  // Kapitel, die von der deklarierten Soll-Erzählform abweichen, getrennt nach
  // Perspektive und Erzählzeit (`key` = Zähl-Text). Danach als Hinweis die Kapitel,
  // in denen sie wechselt.
  erzaehlprofilDeviationGroups() {
    const chapters = this.erzaehlprofilChapters();
    return [
      { key: 'erzaehlprofil.deviationPov', chapters: chapters.filter(c => c.pov_abweichung) },
      { key: 'erzaehlprofil.deviationTempus', chapters: chapters.filter(c => c.tempus_abweichung) },
      { key: 'erzaehlprofil.mixedPov', hinweis: true, chapters: chapters.filter(c => c.pov_gemischt) },
      { key: 'erzaehlprofil.mixedTempus', hinweis: true, chapters: chapters.filter(c => c.tempus_gemischt) },
    ].filter(g => g.chapters.length);
  },

  // POV-Konfidenz als Prozent (0–100) bzw. null, wenn nicht bestimmt.
  erzaehlprofilKonfidenzPct(ch) {
    const k = ch?.pov_konfidenz;
    return (typeof k === 'number' && isFinite(k)) ? Math.round(k * 100) : null;
  },
  // Wackelnde/uneindeutige Erzählhaltung: die interessanten Stellen fürs Lektorat.
  erzaehlprofilKonfidenzLow(ch) {
    const k = ch?.pov_konfidenz;
    return typeof k === 'number' && isFinite(k) && k < 0.6;
  },

  // Erzähler-/Fokusfiguren übers Buch aggregiert: je Figur Anzahl Kapitel + Liste,
  // sortiert nach Häufigkeit. Bei Multi-POV-Romanen die zentrale Kennzahl («aus wessen
  // Sicht wird wie oft erzählt»). `fig_id` = Katalog-Kennung für die Entitäts-Referenz.
  erzaehlprofilFigurenVerteilung() {
    const byKey = new Map();
    for (const ch of this.erzaehlprofilChapters()) {
      const name = (ch.erzaehler_figur || '').trim();
      if (!name) continue;
      const key = ch.erzaehler_figur_id != null ? 'id:' + ch.erzaehler_figur_id : 'n:' + name.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, { name, fig_id: ch.erzaehler_fig_id ?? null, count: 0, kapitel: [] });
      const e = byKey.get(key);
      e.count++;
      if (ch.kapitel && !e.kapitel.includes(ch.kapitel)) e.kapitel.push(ch.kapitel);
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count || compareText(a.name, b.name));
  },

  // Spannungskurven-Punkte: pro Kapitel { kapitel, chapter_id, intensitaet(1–5),
  // begruendung, geplant }. Kapitel ohne Intensität → 0 (keine Balkenhöhe). Angelegte,
  // noch leere Kapitel stehen an ihrem Platz im Buch (`geplant`).
  erzaehlprofilCurve() {
    const geplant = (this.erzaehlprofilResult?.plannedChapters || []).map(c => ({ ...c, geplant: true }));
    return [...this.erzaehlprofilChapters(), ...geplant].sort((a, b) => a.pos - b.pos).map(c => ({
      geplant: !!c.geplant,
      kapitel: c.kapitel,
      chapter_id: c.chapter_id,
      intensitaet: Number.isFinite(c.intensitaet) ? c.intensitaet : 0,
      begruendung: c.intensitaet_begruendung || '',
    }));
  },

  erzaehlprofilChapterKey(ch, i) {
    return ch?.chapter_id != null ? 'ch:' + ch.chapter_id : 'i:' + i;
  },

  // ── Buch-Befund ────────────────────────────────────────────────────────────
  // Deterministischer Struktur-Befund (read-time server-berechnet) + KI-Dach-Befund
  // (Autoren-Befund). Beide hängen an der GET-Antwort. Rein diagnostisch.
  erzaehlprofilBefund() {
    const b = this.erzaehlprofilResult?.befund || null;
    return (b && !b.tooFewChapters) ? b : null;
  },
  // Buch unter der Kapitel-Schwelle: kein Befund, nur ein Hinweis mit der Schwelle.
  erzaehlprofilBefundTooFew() {
    const b = this.erzaehlprofilResult?.befund;
    return b?.tooFewChapters ? b : null;
  },
  erzaehlprofilAutorenBefund() {
    const a = this.erzaehlprofilResult?.autorenBefund || null;
    return (a && Array.isArray(a.befunde) && a.befunde.length) ? a : null;
  },
  // Ganze Report-Sektion sichtbar? (Befunde ODER KI-Dach-Befund vorhanden.)
  erzaehlprofilHasReport() {
    return !!this.erzaehlprofilAutorenBefund() || this.erzaehlprofilHasBefund();
  },
  // Gibt es überhaupt etwas Auffälliges zu zeigen? Steuert die Sichtbarkeit der Sektion.
  erzaehlprofilHasBefund() {
    const b = this.erzaehlprofilBefund();
    if (!b) return false;
    return (b.pacing?.sags || []).length > 0
      || (b.pacing?.flags || []).length > 0
      || (b.eventDeserts || []).length > 0
      || (b.pov?.lowConfidenceRuns || []).length > 0;
  },

  // «Als Pendenz festhalten» (book/idee-capture.js). `group`:
  //   autor  — KI-Dach-Befund (Titel, Text, Beleg) → Buch-Idee
  //   sag | desert | pov — Struktur-Befund über eine Kapitelstrecke → Idee am
  //   ersten Kapitel der Strecke; Text = Gruppentitel + Zeile wie angezeigt.
  // Schlüssel: Hash aus Anker und Text (Kern), ein neuer Lauf mit gleicher
  // Aussage bleibt damit dieselbe Pendenz.
  erzaehlprofilIdeeSpec(group, item) {
    const t = (k, p) => window.__app.t(k, p);
    if (group === 'autor') {
      const beleg = item?.beleg ? `${t('erzaehlprofil.befundEvidence')}: ${item.beleg}` : '';
      return { kind: 'narrative_profile', text: [item?.titel, item?.text, beleg].filter(Boolean).join('\n') };
    }
    const keys = {
      sag:    ['erzaehlprofil.pacingBefundTitle', 'erzaehlprofil.pacingSag'],
      desert: ['erzaehlprofil.eventDesertsTitle', 'erzaehlprofil.eventDesert'],
      pov:    ['erzaehlprofil.povRunsTitle', 'erzaehlprofil.povRun'],
    }[group];
    if (!keys) return null;
    const line = t(keys[1], { from: item?.fromKap, to: item?.toKap, n: item?.len });
    return { kind: 'narrative_profile', text: `${t(keys[0])}: ${line}`, chapterId: item?.fromChapterId ?? null };
  },

  // Label-Helfer für die Flags (i18n mit Fallback auf den Rohschlüssel).
  erzaehlprofilPacingFlagLabel(flag) {
    const t = window.__app.t('erzaehlprofil.pacingFlag.' + flag);
    return t === 'erzaehlprofil.pacingFlag.' + flag ? flag : t;
  },
  // Schweregrad einer Autoren-Befund-Zeile → CSS-Klasse (hoch/mittel/niedrig).
  erzaehlprofilBefundPrioClass(prio) {
    return 'erzaehlprofil-befund-item--' + (['hoch', 'mittel', 'niedrig'].includes(prio) ? prio : 'mittel');
  },
  erzaehlprofilBefundKatLabel(kat) {
    if (!kat) return '';
    const t = window.__app.t('erzaehlprofil.befundKat.' + kat);
    return t === 'erzaehlprofil.befundKat.' + kat ? kat : t;
  },
  erzaehlprofilBefundPrioLabel(prio) {
    const t = window.__app.t('erzaehlprofil.befundPrio.' + prio);
    return t === 'erzaehlprofil.befundPrio.' + prio ? prio : t;
  },
};

export { _POV_KEYS, _TEMPUS_KEYS };
