#!/usr/bin/env node
'use strict';
// PostToolUse-/PostToolUseFailure-Hook (Edit|Write|MultiEdit|Bash): prueft die
// eben geschriebenen Dateien und meldet Befunde sofort an den Agenten.
//   • Syntax (node --check bzw. JSON.parse)
//   • sw-manifest neu erzeugen         (regen-sw-manifest.js, still)
//   • i18n-Paritaet, LOC-Caps, Drift-Artefakte (i18n-check.js, loc-limits-check.js,
//     drift-reminders.js)
//   • Style-/SQL-Regeln fuer per Bash geschriebene Dateien (style-guard.js; bei
//     Edit/Write laeuft er schon vorher als PreToolUse)
//
// Ausgabe IMMER als hookSpecificOutput.additionalContext: blosses stdout eines
// PostToolUse-Hooks landet nur im Transkript, der Agent sieht es nie.
// PostToolUseFailure gehoert dazu, weil `sed … && node --test …` mit rotem Test
// als Fehlschlag endet, die Datei aber geschrieben ist.
// Reine Warnung, kein Block. Dieselbe Meldung kommt je Sitzung nur einmal,
// ausser bei Syntax/i18n: die gelten, bis sie behoben sind.

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ROOT, touchedFiles } = require('./_touched');
const { checkFile: loc } = require('./loc-limits-check');
const { checkFile: drift } = require('./drift-reminders');
const { checkFile: i18n } = require('./i18n-check');
const { checkText: style } = require('./style-guard');
const { regenFor } = require('./regen-sw-manifest');
const { record, noteCall } = require('./_session-ledger');
const { mayWriteRepo } = require('./_bash-writes');

// Mehr Dateien auf einmal sind ein Skriptlauf ueber den Bestand; die Syntax
// prueft dann das Import-Gate am Turn-Ende.
const MAX_SYNTAX = 25;

function syntaxError(rel, root = ROOT) {
  const abs = path.join(root, rel);
  if (/\.json$/.test(rel)) {
    if (/(^|\/)(tsconfig|jsconfig)[^/]*\.json$/.test(rel)) return null; // JSONC erlaubt
    try { JSON.parse(fs.readFileSync(abs, 'utf8')); return null; }
    catch (e) { return `${rel}: kein gueltiges JSON — ${e.message}`; }
  }
  if (!/\.(js|mjs|cjs)$/.test(rel) || /(^|\/)vendor\//.test(rel)) return null;
  const res = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
  if (res.status === 0 || res.error) return null;
  return `${rel}: Syntaxfehler\n` + (res.stderr || '').split('\n').slice(0, 6).join('\n');
}

/** Von HEAD aus neu hinzugekommene Zeilen (untracked: ganze Datei). */
function addedText(rel, root = ROOT) {
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root }).status === 0;
  if (!tracked) {
    try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; }
  }
  const diff = spawnSync('git', ['diff', '-U0', 'HEAD', '--', rel], { cwd: root, encoding: 'utf8' }).stdout || '';
  return diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
}

function collect(files, { viaBash = false, root = ROOT } = {}) {
  const urgent = [];
  const hints = [];
  for (const rel of files.slice(0, MAX_SYNTAX)) {
    const err = syntaxError(rel, root);
    if (err) urgent.push('[syntax] ' + err);
  }
  if (files.some((f) => /^public\/js\/i18n\/(de|en)\.json$/.test(f))) {
    const m = i18n('public/js/i18n/de.json', root);
    if (m) urgent.push(m);
  }
  for (const rel of files) {
    for (const m of [loc(rel, root), drift(rel, root)]) if (m) hints.push(m);
    if (viaBash && /\.(js|html)$/.test(rel)) {
      const { blocks, warns } = style('/' + rel, addedText(rel, root));
      if (blocks.length) urgent.push(`[style-guard] ${rel}: ${blocks.join(' | ')}`);
      if (warns.length) hints.push(`[style-guard] ${rel}: ${warns.join(' | ')}`);
    }
  }
  return { urgent: [...new Set(urgent)], hints: [...new Set(hints)] };
}

/** Nur Meldungen, die diese Sitzung noch nicht gesehen hat. */
function unseen(messages, sessionId, dir = os.tmpdir()) {
  if (!messages.length || !sessionId) return messages;
  const file = path.join(dir, `claude-hook-seen-${String(sessionId).replace(/[^\w-]/g, '')}`);
  let seen = new Set();
  try { seen = new Set(fs.readFileSync(file, 'utf8').split('\n')); } catch { /* erste Meldung */ }
  const key = (m) => crypto.createHash('sha1').update(m).digest('hex').slice(0, 16);
  const fresh = messages.filter((m) => !seen.has(key(m)));
  if (fresh.length) {
    try { fs.appendFileSync(file, fresh.map(key).join('\n') + '\n'); } catch { /* dann eben doppelt */ }
  }
  return fresh;
}

module.exports = { collect, syntaxError, unseen };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    let payload;
    try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    // Ein lesender Aufruf hat nichts geschrieben; was derweil entstand, prueft sein Urheber.
    if (payload.tool_name === 'Bash') {
      let writes = true;
      try { writes = mayWriteRepo(payload.tool_input?.command, payload.cwd, ROOT); } catch { /* im Zweifel ja */ }
      try { noteCall(ROOT, payload.session_id, writes ? 'ran' : 'read'); } catch { /* siehe unten */ }
      if (!writes) process.exit(0);
    }
    const files = touchedFiles(payload);
    if (!files.length) process.exit(0);
    try {
      record(ROOT, payload.session_id, files, payload.tool_name === 'Bash'
        ? { command: String(payload.tool_input?.command || ''), ms: Number(payload.duration_ms) || 0 } : {});
    } catch { /* ohne Protokoll gilt die Datei am Turn-Ende als eigene */ }
    regenFor(files);
    const { urgent, hints } = collect(files, { viaBash: payload.tool_name === 'Bash' });
    const out = [...urgent, ...unseen(hints, payload.session_id)];
    if (out.length) {
      if (payload.tool_name === 'Bash') {
        out.push(`(Waehrend dieses Bash-Aufrufs geschrieben: ${files.slice(0, 8).join(', ')}${files.length > 8 ? ` … +${files.length - 8}` : ''}. `
          + 'Nicht von dir? Dann stammt es aus einer parallelen Sitzung — nicht anfassen.)');
      }
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: payload.hook_event_name || 'PostToolUse',
          additionalContext: out.join('\n\n'),
        },
      }));
    }
    process.exit(0);
  });
}
