#!/usr/bin/env node
'use strict';
// PreToolUse-Hook (Agent|EnterWorktree|Bash): entwickelt wird ausschliesslich auf
// main, und mehrere Sitzungen teilen sich diesen einen Checkout. Blockt darum:
//   • Agent mit isolation: "worktree"  → jeder Subagent bekaeme einen eigenen
//     worktree-agent-*-Branch, der nach dem Aufraeumen des Worktrees liegen bleibt
//   • EnterWorktree
//   • Bash: git checkout -b/-B, git switch -c/-C/--create, git worktree add,
//     git branch <name> (Anlegen; -d/-D/-a/--list usw. beginnen mit '-' und bleiben frei)
//   • Bash: git stash (push/save) ohne Pfadangabe — zoege auch die ungespeicherte
//     Arbeit der parallelen Sitzungen aus dem Baum. Mit Pfaden, list, show, pop … frei.
// Bash-Befehle in anderen Repos (cd/-C/cwd ausserhalb) sind nicht gemeint.
// Block via Exit 2 + stderr. Die Regeln stehen in CLAUDE.md unter „Arbeitsweise".

const { gitCalls, insideRepo, REPO_ROOT } = require('./release-guard');

/** Heredoc-Texte entfernen: eine geschriebene Datei, die „git branch foo" enthaelt,
 *  ist kein Befehl. Geht der Text an eine Shell, bleibt er stehen. */
function dropHeredocText(command) {
  const out = [];
  let end = null;
  for (const line of command.split('\n')) {
    if (end !== null) {
      if (line.trim() === end) end = null;
      continue;
    }
    out.push(line);
    const m = line.match(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/);
    if (m && !/\b(?:ba|z|da)?sh\b(?!\.)[^|;&]*<</.test(line)) end = m[2];
  }
  return out.join('\n');
}

/** Umleitungen (`2>&1`, `> datei`) sind keine Argumente von git. */
function withoutRedirects(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (!/^(?:\d*|&)[<>]/.test(args[i])) out.push(args[i]);
    else if (/^(?:\d*|&)[<>]+$/.test(args[i])) i++; // Ziel steht als eigenes Token dahinter
  }
  return out;
}

const WHOLE_TREE = new Set(['.', './', ':/', '*']);

/** true, wenn der Aufruf den ganzen Arbeitsbaum wegstashen wuerde. */
function stashesWholeTree(args) {
  const [first] = args;
  if (first && !first.startsWith('-') && first !== 'push' && first !== 'save') return false; // list, pop …
  if (first === 'save') return true; // kennt keine Pfade
  const paths = [];
  for (let i = first === 'push' ? 1 : 0; i < args.length; i++) {
    if (args[i] === '--') { paths.push(...args.slice(i + 1)); break; }
    if (args[i] === '-m' || args[i] === '--message') i++;
    else if (args[i].startsWith('--pathspec-from-file')) return false;
    else if (!args[i].startsWith('-')) paths.push(args[i]);
  }
  return !paths.length || paths.some((p) => WHOLE_TREE.has(p));
}

function checkCall({ sub, args: rawArgs }) {
  const args = withoutRedirects(rawArgs);
  const shown = `\`git ${[sub, ...args].join(' ')}\``;
  if ((sub === 'checkout' && args.some((a) => /^-[bB]$/.test(a)))
    || (sub === 'switch' && args.some((a) => /^(?:-[cC]|--create|--force-create)(?:=|$)/.test(a)))
    || (sub === 'worktree' && args[0] === 'add')
    || (sub === 'branch' && args[0] && !args[0].startsWith('-'))) {
    return `${shown} legt einen Branch/Worktree an — hier wird nur auf main committet.`;
  }
  if (sub === 'stash' && stashesWholeTree(args)) {
    return `${shown} raeumt den ganzen Arbeitsbaum weg, auch die Arbeit paralleler Sitzungen — `
      + 'nur die eigenen Dateien stashen: git stash push -- <pfade>.';
  }
  return null;
}

/** Kern: Grund fuer eine Blockade oder null. Exportiert fuer den Unit-Test. */
function decide(payload, root = REPO_ROOT) {
  const input = payload.tool_input || {};
  if (payload.tool_name === 'Agent' && input.isolation === 'worktree') {
    return 'Subagent mit isolation: "worktree" — ohne isolation starten, der Agent arbeitet direkt auf main.';
  }
  if (payload.tool_name === 'EnterWorktree') {
    return 'EnterWorktree — hier wird nur auf main gearbeitet, kein Worktree.';
  }
  if (payload.tool_name !== 'Bash' || typeof input.command !== 'string') return null;
  for (const call of gitCalls(dropHeredocText(input.command), payload.cwd || root)) {
    const reason = insideRepo(call.dir, root) ? checkCall(call) : null;
    if (reason) return reason;
  }
  return null;
}

module.exports = { decide, dropHeredocText };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    let payload;
    try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    const reason = decide(payload);
    if (reason) {
      process.stderr.write('[main-only-guard] blockiert: ' + reason +
        '\nRegel: CLAUDE.md, „Arbeitsweise".\n');
      process.exit(2);
    }
    process.exit(0);
  });
}
