'use strict';
// Phase «Erzählprofil»: pro Kapitel Erzählperspektive/-zeit + Erzähler-/Fokusfigur,
// POV-Konfidenz/Beleg und Spannungs-Intensität (Pacing).
// Single-Pass (Claude, ganzes Buch → ein Call gegen den gecachten Buchtext-Block wie P8) bzw.
// Multi-Pass (lokal/grosses Buch → ein Call pro Kapitel, concurrency wie Coverage-Audit).
// Non-critical, read-only Endphase: ein Fehler darf den bereits gespeicherten Katalog nicht
// kippen (Kapselung im Aufrufer via runNonCritical).
//
// Teil-Degradierungen landen als `ctx.warnings` (job.warn.*) im Job-Result statt nur im Log:
// gescheiterte oder vom Modell ausgelassene Kapitel (ihr bisheriges Profil bleibt stehen) und ein
// gescheiterter Autoren-Befund (der alte wird dann gelöscht — er beschriebe ein Profil,
// das es so nicht mehr gibt).
const { saveChapterNarrativeProfiles, getBookSettings } = require('../../../../db/schema');
const { getNarrativeReport, saveAutorenBefund, deleteAutorenBefund } = require('../../../../db/narrative-report');
const { updateJob, toSystemBlocks, fitsSinglePass, systemChars, retryOnTransientAi, settledAll, i18nError, i18nErrText } = require('../../shared');
const { formatAbschnitte } = require('../../shared/book-text-format');
const { bookSystemBlock: buildBookBlock } = require('../book-text');
const { komplettMaxTokens } = require('../phases/tokens');
const { COST_LABEL, costTier } = require('../cost-labels');
const { providerClass } = require('../../../../lib/ai');
const { POV_LABELS, TEMPUS_LABELS, narrativeLabels } = require('../../narrative-labels');
const { werkstandFor, trailingUnwrittenChapters } = require('../../review-context');
const { buildFigNameLookup } = require('../namen');
const { chapterIdByName } = require('../../../../db/write-helpers');

/** Prompt + System des einen Calls über das ganze Buch (Antwort: Array pro Kapitel).
 *  Buchtext im gecachten System-Block, byte-identisch zu P1/P3b der Komplettanalyse und zur
 *  Kontinuität (geteilter 1h-Präfix, kein Schema) → Cache-Read statt Neuübertragung.
 *  Kapitel-Liste (ID + eindeutiger Pfad) im User-Prompt: die Antwort trägt die ID als
 *  Bezug, weil Kapitelnamen nicht eindeutig sind (chapterNameMap verwirft Doppel). */
function _wholeBookCall({ bookName, pageContents, fullBookText, groups, prompts, sys }, chapterOrder) {
  const kapitelListe = chapterOrder.map(id => ({ id, pfad: groups.get(String(id))?.name || '' }));
  return {
    prompt: prompts.buildErzaehlprofilSinglePassPrompt(bookName, null, kapitelListe),
    system: [buildBookBlock(bookName, pageContents.length, fullBookText), ...toSystemBlocks(sys.SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS, '1h')],
  };
}

/** @returns {number} Anzahl gespeicherter Kapitel-Profile (0 wenn nichts erzeugt). */
async function runErzaehlprofil(ctx, opts = {}) {
  const {
    jobId, bookIdInt, bookName, email, call, tok, log, effectiveProvider,
    singlePassLimit, inputBudget, totalChars, fullBookText, pageContents, groups, groupOrder, idMaps, prompts, sys,
  } = ctx;
  const { figuren = [], fromPct = 98, toPct = 99 } = opts;
  if (!groupOrder?.length) return 0;

  const cap = komplettMaxTokens(effectiveProvider);
  updateJob(jobId, { progress: fromPct, statusText: 'job.phase.narrativeProfile' });

  const warn = (w) => { if (Array.isArray(ctx.warnings)) ctx.warnings.push(w); };
  // Buchreihenfolge der Kapitel (SSoT für sort_order — nicht die Array-Position der
  // Modell-Antwort, die im Single-Pass vertauschen oder auslassen kann).
  const chapterOrder = groupOrder.filter(k => k !== '__ungrouped__').map(Number).filter(Number.isFinite);
  // Kapitel, deren Multi-Pass-Call scheiterte: ihr bisheriges Profil bleibt erhalten.
  let keepChapterIds = [];
  let profiles = [];
  const whole = providerClass(effectiveProvider) === 'cloud' ? _wholeBookCall(ctx, chapterOrder) : null;
  const singlePass = !!whole && fitsSinglePass(effectiveProvider, { singlePass: singlePassLimit, inputBudget }, {
    textChars: totalChars, promptChars: whole.prompt.length + systemChars(whole.system),
  });
  log.info(`Erzählprofil ${singlePass ? 'Single-Pass' : 'Multi-Pass'}: Buch ${totalChars} Zeichen (Schwelle ${singlePassLimit}, Budget ${inputBudget}).`);
  if (singlePass) {
    const res = await retryOnTransientAi(() => call(jobId, tok,
      whole.prompt, whole.system, fromPct, toPct, undefined, 0.2, cap, prompts.SCHEMA_ERZAEHLPROFIL, costTier(COST_LABEL.erzaehlprofil),
    ), { log, label: 'Erzählprofil Single-Pass' });
    if (!Array.isArray(res?.kapitel)) throw i18nError('job.error.narrativeProfileMissing');
    // Zuordnung per kapitel_id, sofern sie ein Kapitel dieses Laufs nennt; sonst Rückfall
    // auf den Namen (chNameToId löst nur eindeutige Namen/Pfade auf). Eine fremde ID
    // zählt nicht — sie bekäme sonst eine Profilzeile an einem falschen Kapitel.
    const runChapterIds = new Set(chapterOrder);
    profiles = res.kapitel.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const { kapitel_id: rawId, ...rest } = p;
      const byId = Number(rawId);
      const chapterId = Number.isInteger(byId) && runChapterIds.has(byId)
        ? byId
        : chapterIdByName(idMaps.chNameToId, p.kapitel);
      return chapterId != null ? { ...rest, chapter_id: Number(chapterId) } : rest;
    });
    // Kapitel, die das Modell ausgelassen (oder verschrieben) hat, behalten ihr
    // bisheriges Profil wie ein gescheiterter Multi-Pass-Call — sonst löschte sie
    // der Full-Replace ohne Meldung.
    const answered = new Set(profiles.map(p => p?.chapter_id).filter(id => id != null).map(Number));
    const missingKeys = groupOrder.filter(k => k !== '__ungrouped__' && !answered.has(Number(k)));
    if (missingKeys.length) {
      keepChapterIds = missingKeys.map(Number);
      const names = missingKeys.map(k => groups.get(k)?.name).filter(Boolean);
      log.warn(`Erzählprofil Single-Pass: ${missingKeys.length}/${chapterOrder.length} Kapitel fehlen in der Antwort (bisheriges Profil bleibt): ${names.join(', ')}`);
      warn({ key: 'job.warn.narrativeProfileChaptersSkipped', params: { chapters: names.join(', '), count: missingKeys.length } });
    }
  } else {
    // Ein Call pro Kapitel, parallel (concurrency 3 wie Coverage-Audit). Kapitel ist
    // bekannt → Schema ohne kapitel-Feld; wir hängen Name + ID selbst an. Abschnitte
    // ohne Kapitel (`__ungrouped__`) bekommen kein Profil.
    const keys = groupOrder.filter(k => k !== '__ungrouped__');
    const results = await settledAll(keys.map((key, gi) => () => {
      const group = groups.get(key);
      const chText = formatAbschnitte(group.pages);
      const fp = fromPct + Math.round(((gi) / keys.length) * (toPct - fromPct));
      const tp = fromPct + Math.round(((gi + 1) / keys.length) * (toPct - fromPct));
      return retryOnTransientAi(() => call(jobId, tok,
        prompts.buildErzaehlprofilChapterPrompt(bookName, group.name, chText),
        toSystemBlocks(sys.SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS),
        fp, tp, undefined, 0.2, cap, prompts.SCHEMA_ERZAEHLPROFIL_CHAPTER, costTier(COST_LABEL.erzaehlprofil),
      ), { log, label: `Erzählprofil «${group.name}»` })
        .then(r => (r ? { ...r, kapitel: group.name, chapter_id: Number(key) } : null));
    }), { concurrency: 3 });
    profiles = results.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
    const aborted = results.find(r => r.status === 'rejected' && r.reason?.name === 'AbortError');
    if (aborted) throw aborted.reason;
    // Gescheitert = Call verworfen ODER leere Antwort: beide behalten das bisherige Profil.
    const failedIdx = results.map((r, i) => (r.status === 'rejected' || !r.value ? i : -1)).filter(i => i >= 0);
    if (failedIdx.length && !profiles.length) {
      const firstRejected = results.find(r => r.status === 'rejected');
      if (firstRejected) throw firstRejected.reason;
      throw i18nError('job.error.narrativeProfileMissing');
    }
    if (failedIdx.length) {
      keepChapterIds = failedIdx.map(i => Number(keys[i]));
      const names = failedIdx.map(i => groups.get(keys[i])?.name).filter(Boolean);
      log.warn(`Erzählprofil: ${failedIdx.length}/${keys.length} Kapitel übersprungen (bisheriges Profil bleibt): ${names.join(', ')}`);
      warn({ key: 'job.warn.narrativeProfileChaptersSkipped', params: { chapters: names.join(', '), count: failedIdx.length } });
    }
  }

  if (!profiles.length) { log.warn('Erzählprofil: keine auswertbaren Kapitel.'); return 0; }
  profiles = profiles.map(_normalizeProfileKeys);
  const figNameToId = resolveNarratorNames(figuren, profiles, { log, jobId });
  // Lesbare Bezeichnung wie in Kontinuität/Lektorat (narrative-labels.js), nicht der Schlüssel.
  const { erzaehlperspektive, erzaehlzeit } = narrativeLabels(getBookSettings(bookIdInt, email));
  const declared = { erzaehlperspektive, erzaehlzeit };
  const saved = saveChapterNarrativeProfiles(bookIdInt, email, profiles, idMaps.chNameToId, figNameToId,
    { chapterOrder, keepChapterIds });
  if (saved < profiles.length) log.info(`Erzählprofil: ${profiles.length - saved} Einträge ohne Kapitel-Zuordnung verworfen.`);
  log.info(`Erzählprofil gespeichert: ${saved} Kapitel${singlePass ? ' (Single-Pass)' : ' (Multi-Pass)'}.`);

  // KI-Dach-Befund (Autoren-Befund) über die jetzt frisch berechenbaren, DETERMINISTISCHEN
  // Struktur-Befunde. Nur Cloud-Klasse, non-critical (Fehler kippt das Kapitel-Profil nicht).
  // Ohne neuen Befund darf der alte nicht neben dem frischen Profil als aktuell stehen:
  // er verdichtet Struktur-Befunde eines Profils, das so nicht mehr existiert.
  if (saved > 0 && providerClass(effectiveProvider) === 'cloud') {
    try {
      await runAutorenBefund(ctx, { declared, fromPct: toPct, toPct });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      log.warn(`Autoren-Befund übersprungen, alter Befund entfernt: ${i18nErrText(e)}`);
      deleteAutorenBefund(bookIdInt, email);
      warn({ key: 'job.warn.autorenBefundFailed' });
    }
  } else if (saved > 0) {
    deleteAutorenBefund(bookIdInt, email);
  }
  return saved;
}

/** Verdichtet die deterministischen Struktur-Befunde zu einer priorisierten
 *  Autoren-Einschätzung (ein Claude-Call, non-critical). Persistiert in narrative_report. */
async function runAutorenBefund(ctx, { declared, fromPct, toPct }) {
  const { jobId, bookIdInt, bookName, email, call, tok, log, prompts, sys, groupOrder, totalChars, chaptersFlat = [] } = ctx;
  const befund = getNarrativeReport(bookIdInt, email);
  if (!befund || befund.tooFewChapters || !befund.chapterCount) {
    // Unter der Kapitel-Schwelle gibt es keinen Befund — ein älterer Autoren-Befund
    // würde sonst neben einem Profil stehen bleiben, zu dem er nicht mehr passt.
    deleteAutorenBefund(bookIdInt, email);
    return;
  }
  // Werkstand wie in der Buchbewertung: ohne ihn liest das Modell das letzte
  // geschriebene Kapitel als Buchschluss.
  const werkstand = werkstandFor(getBookSettings(bookIdInt, email), totalChars, {
    ungeschrieben: trailingUnwrittenChapters(chaptersFlat, new Set(groupOrder)),
  });
  updateJob(jobId, { progress: fromPct, statusText: 'job.phase.narrativeProfile' });
  const res = await retryOnTransientAi(() => call(jobId, tok,
    prompts.buildAutorenBefundPrompt(bookName, _withoutInternals(_computedOnly(befund)), declared, werkstand),
    toSystemBlocks(sys.SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS),
    fromPct, toPct, 4000, 0.5, null, prompts.SCHEMA_AUTOREN_BEFUND, costTier(COST_LABEL.erzaehlprofil),
  ), { log, label: 'Autoren-Befund' });
  if (!Array.isArray(res?.befunde)) throw i18nError('job.error.autorenBefundMissing');
  const befunde = res.befunde;
  saveAutorenBefund(bookIdInt, email, { zusammenfassung: res?.zusammenfassung || '', befunde });
  log.info(`Autoren-Befund gespeichert: ${befunde.length} Einträge.`);
}

/** Perspektive/Erzählzeit auf die bekannten Schlüssel (narrative-labels.js) bringen.
 *  Ohne Schema-Zwang (geteilter Buch-Präfix) kommt gelegentlich «Ich» oder ein
 *  erfundener Schlüssel zurück — ein unbekannter Wert zählte sonst als Abweichung
 *  von der Soll-Erzählform und stünde roh in der Karte. Unbekannt ⇒ leer. */
function _normalizeProfileKeys(p) {
  if (!p || typeof p !== 'object') return p;
  const norm = (v, labels) => {
    const k = String(v ?? '').trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(labels, k) ? k : null;
  };
  return { ...p, perspektive: norm(p.perspektive, POV_LABELS), erzaehlzeit: norm(p.erzaehlzeit, TEMPUS_LABELS) };
}

/** Erzähler-/Fokusfigur-Namen der Antwort → Katalog-fig_id. Gleiche Auflösung wie die
 *  Szenen/Ereignisse der Pipeline (namen.js#buildFigNameLookup): Vollname, Kurzname,
 *  weitere Namen, Gross/Klein, eindeutiger Namensteil. `figuren`: [{ id: fig_id, name,
 *  kurzname, weitere_namen, geschlecht }]. @returns {Object<string,string>} Name → fig_id */
function resolveNarratorNames(figuren, profiles, { log, jobId }) {
  if (!figuren?.length) return {};
  const names = [...new Set(profiles.map(p => (p?.erzaehler_figur ? String(p.erzaehler_figur).trim() : '')).filter(Boolean))];
  if (!names.length) return {};
  const figNamen = buildFigNameLookup(figuren, { chapterFiguren: [{ figuren: names.map(name => ({ name })) }] }, log);
  const out = {};
  for (const n of names) {
    const id = figNamen.finde(n);
    if (id) out[n] = id;
  }
  return out;
}

/** Befund ohne die mangels Daten nicht berechneten Abschnitte: ein leeres Array liest
 *  das Modell sonst als «geprüft, nichts gefunden» und baut daraus einen Befund. */
function _computedOnly(befund) {
  const { computed = {}, ...rest } = befund;
  const out = { ...rest };
  if (!computed.eventDeserts) delete out.eventDeserts;
  return out;
}

/** Kennungen heraus: das Modell zitiert sonst Feldnamen als Beleg
 *  («fromChapterId 15»), und der Beleg steht so in der Karte. */
function _withoutInternals(v) {
  if (Array.isArray(v)) return v.map(_withoutInternals);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v)
    .filter(([k]) => !/^(?:id|chapter_id)$|Id$/.test(k))
    .map(([k, x]) => [k, _withoutInternals(x)]));
}

module.exports = { runErzaehlprofil, _computedOnly };
