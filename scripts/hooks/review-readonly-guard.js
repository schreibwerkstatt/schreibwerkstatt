#!/usr/bin/env node
'use strict';
// PreToolUse-Hook (Bash) für die Prüf-Agenten (.claude/agents/*-review.md), erkannt
// am `agent_type` der Hook-Eingabe; Sitzung und übrige Agenten behalten ihre Rechte.
// Verdrahtet in .claude/settings.json statt im Kopf der Agenten: dort fehlt er still,
// wenn die Sitzung den Kopf nicht neu gelesen hat. Die Agenten brauchen Bash zum Suchen
// und Nachstellen, und Bash hebt die Beschränkung auf Read sonst auf. Blockt:
//   • Zugriff auf andere Rechner (ssh, scp, sftp, rsync)
//   • git ausser lesenden Unterbefehlen — in DIESEM Repo, ein Wegwerf-Repo ist frei
//   • pkill/killall (parallele Sitzungen haben eigene Server), kill <pid> ist frei
//   • Testsuiten und npm-Skripte; `node --test <datei>` ist frei
//   • Schreiben in den Checkout: Umleitung, sed -i, tee, rm, mv, cp, curl -o, xargs rm …
//   • sqlite3 auf eine DB im Checkout ohne -readonly
// Es ist eine Sperre gegen Versehen, keine Sandbox: was ein Node-/Python-Skript
// selbst schreibt, sieht sie nicht. Ziele mit Variablen gelten als Wegwerf-Pfade.
// Block via Exit 2 + stderr.

const path = require('path');
const { insideRepo, REPO_ROOT } = require('./release-guard');
const { dropHeredocText } = require('./main-only-guard');

/** Index des schliessenden `"` zu dem an `open`; Ersatz darin zählt nicht. */
function closingQuote(text, open) {
  let i = open + 1;
  while (i < text.length && text[i] !== '"') {
    if (text[i] === '\\') i++;
    else if (text[i] === '$' && text[i + 1] === '(') i = closingParen(text, i + 1);
    i++;
  }
  return i;
}

/** Index der schliessenden Klammer zu der öffnenden an `open` (Quotes und Escapes
 *  übersprungen), sonst das Textende. */
function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { i = text.indexOf("'", i + 1); if (i < 0) break; continue; }
    if (c === '"') { i = closingQuote(text, i); continue; }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return text.length;
}

/** `$(…)`, `$((…))` oder Backticks an Position i: { inner, end } oder null.
 *  `inner` ist der Befehlstext, leer bei Arithmetik. */
function substitution(text, i) {
  if (text[i] === '`') {
    let end = i + 1;
    while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1;
    return { inner: text.slice(i + 1, end), end };
  }
  if (text[i] !== '$' || text[i + 1] !== '(') return null;
  const end = closingParen(text, i + 1);
  const inner = text.slice(i + 2, end);
  return { inner: inner.startsWith('(') && inner.endsWith(')') ? '' : inner, end };
}

/** Zerlegt einen Bash-Text in einfache Befehle: { args, out } — `out` sind die
 *  Ziele von Umleitungen. Der Befehl in einem Ersatz `$(…)` steht vor dem
 *  umgebenden, an seiner Stelle bleibt `$` stehen (= Wert unbekannt).
 *  { scope: 1 | -1 } rahmt Unterschalen: ein `cd` darin gilt nur bis zu ihrem Ende. */
function parse(command) {
  const cmds = [];
  let cur = { args: [], out: [] };
  let tok = null;
  let redirect = null; // 'out' | 'in': wohin das nächste Wort gehört
  let cond = false;    // in `[[ … ]]`: `>` und `<` vergleichen
  const word = () => {
    if (tok === null) return;
    if (tok === '[[' && cur.args.every((a) => KEYWORDS.has(a))) cond = true;
    if (tok === ']]') cond = false;
    if (redirect === 'out') cur.out.push(tok);
    else if (!redirect) cur.args.push(tok);
    tok = null;
    redirect = null;
  };
  const end = () => {
    word();
    redirect = null;
    if (cur.args.length || cur.out.length) cmds.push(cur);
    cur = { args: [], out: [] };
  };
  const nested = (sub) => cmds.push({ scope: 1 }, ...parse(sub.inner), { scope: -1 });
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '\\') { if (command[i + 1] !== '\n') tok = (tok || '') + (command[i + 1] || ''); i++; continue; }
    if (c === "'") {
      const close = command.indexOf("'", i + 1);
      tok = (tok || '') + command.slice(i + 1, close < 0 ? undefined : close);
      i = close < 0 ? command.length : close;
      continue;
    }
    if (c === '"') {
      let s = '';
      for (i++; i < command.length && command[i] !== '"'; i++) {
        const sub = substitution(command, i);
        if (sub) { nested(sub); s += '$'; i = sub.end; continue; }
        if (command[i] === '\\') i++;
        s += command[i] || '';
      }
      tok = (tok || '') + s;
      continue;
    }
    if (c === '#' && tok === null) { while (i + 1 < command.length && command[i + 1] !== '\n') i++; continue; }
    const sub = substitution(command, i);
    if (sub) { nested(sub); tok = (tok || '') + '$'; i = sub.end; continue; }
    if (cond && '<>&|()'.includes(c)) { word(); continue; }
    if (c === '(' && command[i + 1] === '(' && tok === null) { // (( … )): Arithmetik
      i = closingParen(command, i);
      continue;
    }
    if (c === '>' || c === '<') {
      if (tok !== null && /^\d+$/.test(tok)) tok = null; else word();
      while (command[i + 1] === c || command[i + 1] === '|') i++;
      redirect = c === '>' ? 'out' : 'in';
      if (command[i + 1] === '&') { i++; redirect = 'in'; } // 2>&1: kein Dateiziel
      continue;
    }
    if (c === '&' && command[i + 1] === '>') { word(); continue; } // &> datei
    if (c === '(' || c === ')') { end(); cmds.push({ scope: c === '(' ? 1 : -1 }); continue; }
    if (';&|\n'.includes(c)) { end(); continue; }
    if (/\s/.test(c)) { word(); continue; }
    tok = (tok || '') + c;
  }
  end();
  return cmds;
}

const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}',
  'time', 'command', 'exec', 'nohup', 'env', 'sudo', 'nice', 'setsid']);
// Hüllen mit eigenen Optionen; dahinter die, deren Wert als eigenes Wort folgt.
const WRAPPERS = {
  timeout: /^-[ks]$/, xargs: /^-[nPILdsEa]$/, env: /^-[uCS]$/, sudo: /^-[ugChpD]$/, nice: /^-n$/,
};

/** Zuweisungen, Schlüsselwörter und Hüllen (timeout, xargs, sudo -u …) vor dem
 *  Befehl weglassen. `xargs`: weitere Operanden kommen aus der Pipe. */
function unwrap(args) {
  let a = args;
  let xargs = false;
  for (;;) {
    const before = a.length;
    while (a.length && (/^\w+=/.test(a[0]) || (KEYWORDS.has(a[0]) && !WRAPPERS[a[0]]))) a = a.slice(1);
    const withValue = Object.hasOwn(WRAPPERS, a[0] || '') ? WRAPPERS[a[0]] : null;
    if (withValue) {
      const wrapper = a[0];
      if (wrapper === 'xargs') xargs = true;
      a = a.slice(1);
      while (a[0]?.startsWith('-')) a = a.slice(withValue.test(a[0]) ? 2 : 1);
      if (wrapper === 'timeout') a = a.slice(1);
    }
    if (a.length === before) return { args: a, xargs };
  }
}

const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'blame', 'grep', 'ls-files', 'ls-tree', 'ls-remote',
  'cat-file', 'rev-parse', 'rev-list', 'describe', 'merge-base', 'shortlog', 'name-rev', 'for-each-ref',
  'show-ref', 'diff-tree', 'diff-index', 'diff-files', 'check-ignore', 'check-attr', 'count-objects',
  'archive', 'whatchanged', 'range-diff', 'cherry', 'help', 'version', 'var']);

function gitReads(sub, rest) {
  if (GIT_READ.has(sub)) return true;
  const [first] = rest;
  if (sub === 'stash') return first === 'list' || first === 'show';
  if (sub === 'reflog') return !first || first === 'show' || first.startsWith('-');
  if (sub === 'worktree') return first === 'list';
  if (sub === 'remote') return !first || first === '-v' || first === 'show' || first === 'get-url';
  if (sub === 'config') return rest.some((a) => /^(?:--get.*|--list|-l|get|list)$/.test(a));
  if (sub === 'tag' || sub === 'branch') {
    if (rest.some((a) => /^(?:-[dDmMcCafsFu]|--(?:delete|move|copy|annotate|force|sign|edit-description|set-upstream-to.*|unset-upstream))$/.test(a) && !(sub === 'branch' && a === '-a'))) return false;
    return !first || first.startsWith('-');
  }
  return false;
}

const operands = (args) => args.filter((a) => !a.startsWith('-'));

/** Wert einer Option: `-o x`, `-ox`, `-sSo x`, `--output x`, `--output=x`. */
function optionValue(args, short, long) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === long) return args[i + 1] || null;
    if (a.startsWith(`${long}=`)) return a.slice(long.length + 1);
    const m = new RegExp(`^-[a-zA-Z]*?${short}(.*)$`).exec(a);
    if (m) return m[1] || args[i + 1] || null;
  }
  return null;
}

const WRITES_OPERANDS = new Set(['tee', 'rm', 'rmdir', 'mv', 'touch', 'truncate', 'mkdir', 'chmod', 'patch', 'unlink']);

/** Pfade, die ein Befehl beschreibt oder löscht. `xargs`: ohne eigenen Operanden
 *  sind die Ziele unbekannt und gelten als Arbeitsordner. */
function writeTargets(name, args, xargs = false) {
  const orCwd = (list) => (xargs && !list.length ? ['.'] : list);
  if (name === 'sed' || name === 'perl') {
    const inPlace = args.some((a) => (name === 'sed' ? /^(?:-[nErsuz]*i|--in-place)/ : /^-[a-z0-9]*i/).test(a));
    if (!inPlace) return [];
    // Das Skript ist kein Dateiziel: der Wert von -e/-f, sonst das erste Wort.
    const isExpr = (a) => /^-[a-zA-Z]*[ef]$/.test(a || '');
    const files = args.filter((a, i) => !a.startsWith('-') && !isExpr(args[i - 1]));
    return orCwd(args.some(isExpr) ? files : files.slice(1));
  }
  if (WRITES_OPERANDS.has(name)) return orCwd(operands(args));
  if (['cp', 'ln', 'install'].includes(name)) {
    const dir = optionValue(args, 't', '--target-directory');
    return dir ? [dir] : operands(args).slice(-1);
  }
  if (name === 'sort') return [optionValue(args, 'o', '--output')].filter(Boolean);
  if (name === 'curl') {
    if (args.some((a) => /^(?:-[a-zA-Z]*O|--remote-name.*)$/.test(a))) return ['.'];
    return [optionValue(args, 'o', '--output')].filter(Boolean);
  }
  if (name === 'wget') {
    const file = optionValue(args, 'O', '--output-document') || optionValue(args, 'P', '--directory-prefix') || '.';
    return file === '-' ? [] : [file];
  }
  if (name === 'awk' || name === 'gawk') {
    const at = args.findIndex((a, i) => a === 'inplace' && args[i - 1] === '-i');
    return at < 0 ? [] : operands(args.slice(at + 1)).slice(1);
  }
  if (name === 'tar') {
    const mode = args.find((a, i) => /^--(?:extract|create)$/.test(a) || (i === 0 ? /^-?[a-zA-Z]*[xc]/ : /^-[a-zA-Z]*[xc]/).test(a)) || '';
    if (/^--extract|^-?[a-zA-Z]*x/.test(mode)) return [optionValue(args, 'C', '--directory') || '.'];
    const at = args.indexOf(mode);
    return mode && /f$/.test(mode) && args[at + 1] !== '-' ? [args[at + 1]] : [];
  }
  if (name === 'dd') return args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3));
  return [];
}

/** Kern: Grund für eine Blockade oder null. Exportiert für den Unit-Test. */
function decide(command, cwd, root = REPO_ROOT) {
  let dir = cwd || root;
  const known = (p) => !/[$~]/.test(p);
  let prev = dir;    // für `cd -`
  const pushed = []; // pushd/popd
  const target = (p) => path.resolve(dir, p.replace(/^~(?=$|\/)/, process.env.HOME || '~'));
  const inCheckout = (p) => {
    if (p.startsWith('$')) return false; // `$D/x`: Wegwerf-Ordner; `lib/$f` nicht
    const abs = target(p);
    return (known(dir) || path.isAbsolute(p)) && (abs === root || abs.startsWith(root + path.sep));
  };

  const outer = []; // Arbeitsordner der umgebenden Schalen
  for (const { args: rawArgs, out, scope } of parse(dropHeredocText(command))) {
    if (scope) {
      if (scope > 0) outer.push(dir);
      else if (outer.length) dir = outer.pop();
      continue;
    }
    const hit = out.find(inCheckout);
    if (hit) return `Umleitung nach \`${hit}\` schreibt in den Checkout.`;
    const { args: [cmd, ...args], xargs } = unwrap(rawArgs);
    if (!cmd) continue;
    const name = path.basename(cmd);

    if (name === 'cd' || name === 'pushd' || name === 'popd') {
      const from = dir;
      if (name === 'pushd') pushed.push(dir);
      if (name === 'popd') dir = pushed.pop() || dir;
      else if (args[0] === '-') dir = prev;
      else dir = args[0] ? target(args[0]) : process.env.HOME || '/';
      prev = from;
      continue;
    }
    if (['ssh', 'scp', 'sftp', 'rsync'].includes(name)) return `\`${name}\`: kein Zugriff auf andere Rechner, auch nicht auf Prod.`;
    if (name === 'pkill' || name === 'killall') return `\`${name}\` trifft Server paralleler Sitzungen — nur die eigene PID mit \`kill\` beenden.`;
    if (['bash', 'sh', 'zsh'].includes(name)) {
      const at = args.findIndex((a) => /^-\w*c$/.test(a));
      const reason = at >= 0 && args[at + 1] ? decide(args[at + 1], dir, root) : null;
      if (reason) return reason;
      continue;
    }
    if (name === 'eval') {
      const reason = decide(args.join(' '), dir, root);
      if (reason) return reason;
      continue;
    }
    if (name === 'git') {
      let rest = args;
      let gitDir = dir;
      while (rest[0]?.startsWith('-')) {
        if (rest[0] === '-C' && rest[1]) gitDir = target(rest[1]);
        rest = rest.slice(rest[0] === '-C' || rest[0] === '-c' ? 2 : 1);
      }
      if (rest.length && insideRepo(gitDir, root) && !gitReads(rest[0], rest.slice(1))) {
        return `\`git ${rest.slice(0, 3).join(' ')}\` ist kein lesender Git-Befehl.`;
      }
      const file = optionValue(rest.slice(1).filter((a) => rest[0] === 'archive' || a.startsWith('--') || !a.startsWith('-')), 'o', '--output');
      if (file && inCheckout(file)) return `\`git ${rest[0]}\` schreibt \`${file}\` in den Checkout.`;
      continue;
    }
    const npmArgs = name === 'npm' ? args.filter((a, i) => !a.startsWith('-') && !/^(?:--prefix|--workspace|--loglevel|-w|-C)$/.test(args[i - 1] || '')) : [];
    if (/^(?:t|test|tst|run|run-script|i|install|ci|uninstall|update)$/.test(npmArgs[0] || '') && insideRepo(dir, root)) {
      return `\`npm ${npmArgs.slice(0, 2).join(' ')}\`: Testsuiten und npm-Skripte fährt die aufrufende Sitzung.`;
    }
    if (['npx', 'playwright'].includes(name) && args.concat(name).includes('playwright') && args.includes('test')) {
      return 'Playwright-Suiten fährt die aufrufende Sitzung — zum Ansehen ein eigenes Skript mit `require(\'playwright\')`.';
    }
    if (name === 'node' && args.includes('--test') && !operands(args).some((a) => /\.[cm]?js$/.test(a) && !a.includes('*'))) {
      return '`node --test` ohne einzelne Datei ist die ganze Suite.';
    }
    if (name === 'sqlite3' && !args.some((a) => /^--?readonly$/.test(a) || a.startsWith('file:')) && operands(args).slice(0, 1).some(inCheckout)) {
      return '`sqlite3` auf die lokale App-DB nur mit `-readonly`.';
    }
    if (name === 'find' && (inCheckout(args[0] || '.') || args[0]?.startsWith('-'))) {
      if (args.includes('-delete')) return '`find … -delete` löscht im Checkout.';
      const at = args.findIndex((a) => /^-(?:exec|ok)(?:dir)?$/.test(a));
      if (at >= 0 && writeTargets(path.basename(args[at + 1] || ''), args.slice(at + 2)).length) return '`find … -exec` schreibt im Checkout.';
    }
    const written = writeTargets(name, args, xargs).find(inCheckout);
    if (written) return `\`${name}\` ändert \`${written}\` im Checkout.`;
  }
  return null;
}

const isReviewer = (agentType) => /-review$/.test(agentType || '');

module.exports = { decide, parse, unwrap, writeTargets, gitReads };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    let payload;
    try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    if (payload.tool_name !== 'Bash' || !isReviewer(payload.agent_type)) process.exit(0);
    // Im Prüf-Agenten im Zweifel zu: jeder andere Exit als 2 liesse den Befehl durch.
    let reason;
    try {
      reason = decide(payload.tool_input.command, payload.cwd);
    } catch (e) {
      reason = `Prüfung fehlgeschlagen (${e.message}).`;
    }
    if (!reason) process.exit(0);
    process.stderr.write(`[review-readonly-guard] blockiert: ${reason}\n`
      + 'Prüf-Agenten lesen nur. Zum Nachstellen nach $(mktemp -d) schreiben; was so nicht belegbar ist, als Verdacht melden.\n');
    process.exit(2);
  });
}
