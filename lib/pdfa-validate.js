'use strict';
// veraPDF-CLI-Wrapper. Spawnt das Binary mit JSON-Report-Output und gibt einen
// strukturierten Bericht zurück.
//
// Wenn das Binary nicht verfügbar ist (Dev-Setups ohne veraPDF), liefert die
// Funktion `{ available: false }`. Der Job-Wrapper interpretiert das als
// „Validation skipped" und liefert das PDF trotzdem aus, mit einem Hinweis im
// Job-Result. Ist veraPDF da, die Prüfung scheitert aber (Timeout, Ausgabe zu
// gross, Absturz, kein lesbarer Bericht), kommt `{ available: true,
// checkFailed: true, reason }` — eine eigene Warnung, kein „nicht konform".
//
// Konfiguration:
//   VERAPDF_BIN  → ENV Boot-Layer: Pfad zum verapdf-Binary (Default: 'verapdf' im PATH)
//   pdfa.flavour → app_settings: '2b' Default
//   pdfa.disabled → app_settings: true überspringt Validierung komplett.

const { execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const logger = require('../logger');
const appSettings = require('./app-settings');
const { abortError } = require('./http-util');

const BIN = process.env.VERAPDF_BIN || 'verapdf';
const TIMEOUT_MS = 60_000;

function _flavour() {
  return appSettings.get('pdfa.flavour') || '2b';
}
function _isDisabled() {
  return appSettings.get('pdfa.disabled') === true;
}

// Ergebnis eines veraPDF-Laufs: stdout/stderr + Exit-Code. Zusaetzlich
// `failure`, wenn der Lauf selbst kaputt war (Timeout, Ausgabe zu gross,
// Absturz per Signal) — dann ist stdout kein vollstaendiger Bericht.
function _run(args, signal, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const child = execFile(BIN, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal }, (err, stdout, stderr) => {
      if (err && err.name === 'AbortError') return reject(err);
      if (err && err.code === 'ENOENT') {
        const e = new Error('verapdf-not-installed');
        e.code = 'VERAPDF_MISSING';
        return reject(e);
      }
      let failure = null;
      if (err) {
        if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') failure = 'output-too-large';
        else if (err.killed) failure = 'timeout';
        else if (err.signal) failure = 'crashed';
        else if (typeof err.code !== 'number') failure = 'spawn-error';
      }
      resolve({ stdout, stderr, code: err ? err.code : 0, failure });
    });
    child.on('error', () => {});
  });
}

/**
 * Validiert einen PDF-Buffer gegen PDF/A-2B (oder konfigurierten Flavour).
 *
 * Returns:
 *   { available: false, reason }                         — Binary fehlt / disabled
 *   { available: true, passed: boolean, report }         — veraPDF hat geprueft
 *   { available: true, checkFailed: true, reason }       — veraPDF ist da, die
 *       Pruefung lief aber nicht durch (reason: 'timeout' | 'output-too-large' |
 *       'crashed' | 'spawn-error' | 'unparseable-output' | 'no-result'); der
 *       Job meldet das als «Pruefung fehlgeschlagen», nicht als «kein Validator»
 *       und nicht als «nicht konform»
 *   wirft AbortError bei `opts.signal`-Abbruch. `opts.timeoutMs` ist ein Test-Hook.
 */
async function validatePdfa(buffer, opts = {}) {
  if (_isDisabled()) {
    return { available: false, reason: 'disabled' };
  }
  if (opts.signal?.aborted) throw abortError();
  // veraPDF-CLI liest nicht von stdin (`-` wird als Filename interpretiert).
  // Buffer in Tempdatei mit .pdf-Extension schreiben, in eigenem 0700-
  // Verzeichnis (Manuskript-Inhalt), danach das ganze Verzeichnis entfernen —
  // auch wenn schon das Schreiben scheitert (Disk voll → Teil-Datei).
  let dir = null;
  let result;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'verapdf-'));
    await fs.chmod(dir, 0o700);
    const tmpPath = path.join(dir, 'document.pdf');
    await fs.writeFile(tmpPath, buffer, { mode: 0o600 });
    result = await _run(['--flavour', _flavour(), '--format', 'json', tmpPath], opts.signal, opts.timeoutMs);
  } catch (e) {
    if (e.code === 'VERAPDF_MISSING') {
      logger.warn('veraPDF binary not found — PDF/A-Validierung übersprungen.');
      return { available: false, reason: 'binary-missing' };
    }
    throw e;
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  const stderrTail = String(result.stderr || '').slice(0, 500);
  if (result.failure) {
    logger.warn(`veraPDF-Lauf fehlgeschlagen (${result.failure}, exit=${result.code}) — PDF/A-Pruefung ohne Ergebnis.`, { stderr: stderrTail });
    return { available: true, checkFailed: true, reason: result.failure };
  }
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    logger.warn(`veraPDF: stdout nicht JSON (exit=${result.code}) — PDF/A-Pruefung ohne Ergebnis.`, { stderr: stderrTail });
    return { available: true, checkFailed: true, reason: 'unparseable-output' };
  }
  // veraPDF-JSON: jobs[0].validationResult ist seit 1.30 ein Array (ein Eintrag
  // pro angefordertem Flavour); ältere Versionen lieferten ein Objekt.
  let vr = report?.report?.jobs?.[0]?.validationResult
        ?? report?.jobs?.[0]?.validationResult
        ?? null;
  if (Array.isArray(vr)) vr = vr[0] || null;
  // Kein Validierungsergebnis (z.B. Exit != 0 mit JSON ohne jobs, Parse-Fehler
  // im PDF): das ist keine Aussage «nicht konform», sondern keine Aussage.
  if (!vr || typeof vr.compliant !== 'boolean') {
    logger.warn(`veraPDF: Bericht ohne Validierungsergebnis (exit=${result.code}) — PDF/A-Pruefung ohne Ergebnis.`, { stderr: stderrTail });
    return { available: true, checkFailed: true, reason: 'no-result' };
  }
  return { available: true, passed: vr.compliant, report };
}

module.exports = { validatePdfa };
