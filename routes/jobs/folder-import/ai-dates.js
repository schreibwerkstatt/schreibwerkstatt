'use strict';

// Folder-Import, Pass 2: KI-Datumserkennung fuer Dateien ohne Datum aus
// Dateiname/erster Zeile. Teil von routes/jobs/folder-import.js.

const { aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, throwIfCancelled } = require('../shared');
const { isValidIsoDate } = require('../../../lib/import-parsers/date-detect');
const { isPlausibleYear } = require('../../../lib/import-parsers/diary-path');

// Bis zu so viele unklare Dateien bekommt die KI je Aufruf; mehr Pakete,
// bis MAX_AI_FILES erreicht ist. Jede Datei bekommt so ein eigenes Datum, nicht
// nur die ersten eines Archivs.
const AI_BATCH_SIZE = 40;
const MAX_AI_FILES = 2000;

// Ein erkanntes Datum (Dateiname, erste Zeile, KI) zaehlt nur mit plausiblem
// Jahr — sonst legte ein Tippfehler wie «0001-03-05.docx» oder ein halluziniertes
// «2999-…» ein Jahreskapitel «1» bzw. «2999» an. Unplausibel → naechste Quelle,
// am Ende das Pfadjahr (Pass 3).
function _plausibleIso(iso) {
  return !!iso && isPlausibleYear(parseInt(String(iso).slice(0, 4), 10));
}

/** KI-Datumserkennung fuer die Dateien in `pending` (Paketweise). Liefert
 *  Map relativePath → ISO; nur echte Kalendertage. Schluessel ist der volle
 *  Archivpfad: `fullPath` beginnt erst beim Jahresordner und ist bei zwei
 *  Praefixen mit gleichem Rest (A/2020/x.docx, B/2020/x.docx) doppelt.
 *  Reisst eine Antwort ab (`aiTruncated`), wird das Paket halbiert und jede
 *  Haelfte neu gefragt (Muster source-detect.js); eine einzelne Datei, deren
 *  Antwort abreisst, faellt allein zurueck. Ein harter Fehler beendet die
 *  KI-Runde: der Rest faellt auf mtime/Monat/Jahr zurueck. */
async function _aiDates(jobId, pending, userEmail, audit, log) {
  const map = new Map();
  const todo = pending.slice(0, MAX_AI_FILES);
  if (pending.length > todo.length) audit('warn', 'importLog.aiCapped', { n: todo.length, total: pending.length });
  const { buildDateDetectPrompt, buildDateDetectSystem, SCHEMA_DATE_DETECT } = await getPrompts(userEmail);
  const tok = { in: 0, out: 0, ms: 0 };
  const batches = Math.ceil(todo.length / AI_BATCH_SIZE);

  async function detect(batch, from, to, label) {
    throwIfCancelled(jobId);
    try {
      const result = await aiCall(
        jobId, tok,
        buildDateDetectPrompt(batch),
        buildDateDetectSystem(),
        from, to, 80 * batch.length, 0.2, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_DATE_DETECT,
      );
      if (!Array.isArray(result?.dateien)) throw new Error('Pflichtfeld «dateien» fehlt');
      for (const d of result.dateien) {
        if (d && typeof d.path === 'string' && isValidIsoDate(d.iso) && _plausibleIso(d.iso)) map.set(d.path, d.iso);
      }
    } catch (e) {
      if (e?.message !== 'job.error.aiTruncated') throw e;
      if (batch.length <= 1) {
        log.warn(`AI date-detect (Paket ${label}) abgeschnitten bei einer Datei — ${batch[0]?.path} faellt zurueck`);
        return;
      }
      const mid = Math.ceil(batch.length / 2);
      const midPct = from + Math.floor((to - from) / 2);
      log.warn(`AI date-detect (Paket ${label}) abgeschnitten bei ${batch.length} Dateien — halbiert`);
      await detect(batch.slice(0, mid), from, midPct, `${label}a`);
      await detect(batch.slice(mid), midPct, to, `${label}b`);
    }
  }

  for (let b = 0; b < batches; b += 1) {
    const batch = todo.slice(b * AI_BATCH_SIZE, (b + 1) * AI_BATCH_SIZE)
      .map(f => ({ path: f.relativePath, year: f.year, month: f.month }));
    const from = 40 + Math.round(10 * (b / batches));
    const to = 40 + Math.round(10 * ((b + 1) / batches));
    try {
      await detect(batch, from, to, `${b + 1}/${batches}`);
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      log.warn(`AI date-detect (Paket ${b + 1}/${batches}) failed: ${e.message}`);
      audit('warn', 'importLog.aiFailed');
      break;
    }
  }
  audit('info', 'importLog.aiResolved', { n: map.size, total: pending.length });
  return map;
}

module.exports = { aiDates: _aiDates, plausibleIso: _plausibleIso };
