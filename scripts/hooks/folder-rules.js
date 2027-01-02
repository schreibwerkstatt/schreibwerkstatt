#!/usr/bin/env node
'use strict';
// PreToolUse-Hook (Bash): liefert die CLAUDE.md der Ordner nach, deren Dateien ein
// Befehl nennt. Claude Code laedt verschachtelte CLAUDE.md nur bei Read/Edit; wer per
// Bash liest und schreibt, arbeitet sonst ohne die Regeln des Ordners.
//   • je Sitzung (bzw. Subagent) und Datei einmal, tiefster Ordner zuerst
//   • Claude Code kappt additionalContext bei 10 000 Zeichen: was nicht mehr passt, kommt
//     beim naechsten Aufruf; eine Datei ueber MAX kommt als Uebersicht (Ueberschriften +
//     fette Regelnamen) mit dem Hinweis, sie ganz zu lesen
//   • SessionStart nach einer Kompaktierung: von vorn, die Regeln sind aus dem Kontext weg
// Blockt nie.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const MAX = 9500;
const MAX_DIGEST = 4500;
const LEAD = 150;

const seenFile = (p, dir = os.tmpdir()) => path.join(dir, `claude-rules-${[p.session_id, p.agent_id].filter(Boolean).join('-').replace(/[^\w-]/g, '')}`);

/** Repo-relative Dateien, die der Befehl nennt (auch neue in einem vorhandenen Ordner). */
function namedFiles(command, cwd, root = ROOT) {
  const bases = [...command.matchAll(/(?:^|[;&|\n(]\s*)cd\s+["']?([^\s;&|"')]+)/g)].map((m) => path.resolve(cwd || root, m[1]));
  if (!bases.length) bases.push(cwd || root);
  const out = new Set();
  for (const [tok] of command.matchAll(/(?<![\w$}*.-])\/?(?:[\w.@-]+\/)*[\w.@-]+\.(?:js|mjs|cjs|css|html|json)\b/g)) {
    for (const base of bases) {
      const abs = path.resolve(base, tok);
      if (abs.startsWith(root + path.sep) && (fs.existsSync(abs) || (tok.includes('/') && fs.existsSync(path.dirname(abs))))) out.add(path.relative(root, abs));
    }
  }
  return [...out];
}

/** CLAUDE.md-Dateien ueber diesen Dateien, tiefste zuerst; die im Wurzelordner kennt Claude schon. */
function rulesFor(files, root = ROOT) {
  const out = new Set();
  for (const f of files) {
    for (let d = path.dirname(f); d !== '.'; d = path.dirname(d)) {
      const rel = path.join(d, 'CLAUDE.md');
      if (fs.existsSync(path.join(root, rel))) out.add(rel);
    }
  }
  return [...out].sort((a, b) => b.split(path.sep).length - a.split(path.sep).length || a.localeCompare(b));
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Ueberschriften und der fette Anfang jeder Regel. */
function digest(text) {
  const lines = [];
  for (const l of text.split('\n')) {
    if (/^#{2,} /.test(l)) lines.push(l);
    else {
      const m = /^\s{0,3}(?:[-*]|\d+\.)?\s*\*\*(.+?)\*\*(.*)$/.exec(l);
      if (m) lines.push(cut(`- ${m[1]}${m[2]}`.replace(/\]\([^)]*\)/g, ']'), LEAD));
    }
  }
  return cut(lines.join('\n'), MAX_DIGEST);
}

/** { text, delivered }: so viele Regeldateien, wie in eine Meldung passen. */
function build(rules, root = ROOT) {
  let text = '';
  const delivered = [];
  for (const rel of rules) {
    const full = fs.readFileSync(path.join(root, rel), 'utf8').trim();
    const block = full.length + rel.length + 60 <= MAX
      ? `[Ordner-Regeln] ${rel}\n\n${full}`
      : `[Ordner-Regeln] ${rel} — nur Übersicht. Vor einer Aenderung in diesem Ordner die Datei ganz lesen (Read-Werkzeug, \`cat\` wird gekappt).\n\n${digest(full)}`;
    if (text && text.length + block.length + 2 > MAX) break;
    text += (text ? '\n\n' : '') + block;
    delivered.push(rel);
  }
  return { text, delivered };
}

module.exports = { namedFiles, rulesFor, digest, build, MAX };

function main(payload) {
  const file = seenFile(payload);
  if (payload.hook_event_name === 'SessionStart') { fs.rmSync(file, { force: true }); return; }
  const command = payload.tool_input?.command;
  if (typeof command !== 'string' || !payload.session_id) return;
  let seen = [];
  try { seen = fs.readFileSync(file, 'utf8').split('\n'); } catch { /* erster Aufruf */ }
  const { text, delivered } = build(rulesFor(namedFiles(command, payload.cwd)).filter((r) => !seen.includes(r)));
  if (!text) return;
  fs.appendFileSync(file, delivered.join('\n') + '\n');
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } }));
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    try { main(JSON.parse(raw || '{}')); } catch { /* Regeln sind eine Hilfe, nie ein Hindernis */ }
  });
}
