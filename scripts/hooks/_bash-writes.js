'use strict';
// Kann dieser Bash-Aufruf eine Datei im Checkout schreiben? _touched.js schliesst nur
// aus der Uhrzeit auf den Urheber; ein lesender Aufruf bekaeme sonst zugeschrieben, was
// eine Nachbar-Sitzung derweil schreibt, und am Turn-Ende deren Rot.
// Im Zweifel ja: nur bekannte Leser, Testlaeufe (schreiben nach tests/.tmp bzw. in eine
// Kopie) und Skripttext ohne Schreibaufruf gelten als lesend.

const fs = require('node:fs');
const path = require('node:path');
const { parse, unwrap, writeTargets, gitReads } = require('./review-readonly-guard');
const { dropHeredocText } = require('./main-only-guard');

const READERS = new Set(['cat', 'head', 'tail', 'less', 'grep', 'egrep', 'fgrep', 'rg', 'ugrep', 'ls', 'tree', 'wc', 'sort', 'uniq',
  'cut', 'tr', 'sed', 'awk', 'gawk', 'jq', 'diff', 'cmp', 'comm', 'paste', 'column', 'nl', 'tac', 'rev', 'fold', 'file', 'stat', 'du', 'df',
  'echo', 'printf', 'date', 'pwd', 'true', 'false', 'test', '[', '[[', 'seq', 'sleep', 'basename', 'dirname', 'realpath', 'readlink',
  'which', 'type', 'env', 'export', 'set', 'unset', 'local', 'read', 'return', 'exit', 'break', 'continue', 'wait', 'kill', 'pkill', 'ps',
  'pgrep', 'free', 'uptime', 'nproc', 'id', 'whoami', 'hostname', 'md5sum', 'sha1sum', 'sha256sum', 'base64', 'xxd', 'od', 'strings',
  'ssh', 'curl', 'wget', 'sqlite3', 'for', 'case', 'esac', 'done', 'fi', 'shopt', 'ulimit', 'trap', 'flock', 'tee', 'rm', 'rmdir', 'mv',
  'touch', 'truncate', 'mkdir', 'chmod', 'unlink', 'cp', 'ln', 'install', 'mktemp', 'dd']); // ab `tee`: nur mit Ziel ausserhalb
const WRITE_CODE = /write|append|\bopen\([^)]*,\s*(?:mode\s*=\s*)?['"][^'"]*[wax+]|unlink|rename|\brm|remove|copy|\bcp|mkdir|shutil|subprocess|child_process|os\.system|exec|spawn|truncate|\b(?:require|import)\(\s*['"]\.{1,2}\/(?![^'"]*\.json['"])|from\s+['"]\./i;

function mayWriteRepo(command, cwd, root) {
  const text = String(command || '');
  const vars = {};
  const fill = (s) => s.replace(/\$\{?(\w+)\}?/g, (m, k) => vars[k] ?? m);
  let dir = cwd || root;
  // Unbekannter Wert → im Zweifel der Checkout.
  const inRepo = (p) => {
    const f = fill(p);
    if (f.startsWith('/dev/')) return false;
    if (/[$`]/.test(f)) return true;
    const abs = path.resolve(dir, f.replace(/^~(?=$|\/)/, process.env.HOME || '~'));
    return abs === root || abs.startsWith(root + path.sep);
  };
  const scriptWrites = (p) => {
    if (inRepo(p)) return true;
    try { return WRITE_CODE.test(fs.readFileSync(path.resolve(dir, fill(p)), 'utf8')); } catch { return true; }
  };
  const outer = [];
  for (const { args: raw, out, scope } of parse(dropHeredocText(text))) {
    if (scope) {
      if (scope > 0) outer.push(dir); else if (outer.length) dir = outer.pop();
      continue;
    }
    if (out.some(inRepo)) return true;
    for (const a of raw) {
      const m = /^(\w+)=(.*)$/s.exec(a);
      if (!m) break;
      vars[m[1]] = fill(m[2]);
    }
    const { args: [cmd, ...args], xargs } = unwrap(raw);
    if (!cmd) continue;
    const name = path.basename(cmd);
    if (name === 'cd') {
      const to = fill(args[0] || process.env.HOME || '/');
      if (/[$`]/.test(to) || to === '-') return true;
      dir = path.resolve(dir, to.replace(/^~(?=$|\/)/, process.env.HOME || '~'));
    } else if (name === 'git') {
      let rest = args;
      while (rest[0]?.startsWith('-')) rest = rest.slice(rest[0] === '-C' || rest[0] === '-c' ? 2 : 1);
      if (rest.length && (!gitReads(rest[0], rest.slice(1)) || rest.some((a) => /^(?:-o|--output)/.test(a)))) return true;
    } else if (name === 'npm') {
      const script = args.filter((a) => !a.startsWith('-'));
      if (!(script[0] === 'test' || (script[0] === 'run' && /^test(?::|$)/.test(script[1] || '')))) return true;
    } else if (['bash', 'sh', 'zsh'].includes(name)) {
      const at = args.findIndex((a) => /^-\w*c$/.test(a));
      if (at < 0 || mayWriteRepo(fill(args[at + 1] || ''), dir, root)) return true;
    } else if (['node', 'python', 'python3'].includes(name)) {
      if (name === 'node' && (args.includes('--test') || args.includes('--check'))) continue;
      const file = args.find((a) => !a.startsWith('-'));
      // Skripttext im Befehl (-e, -c, Heredoc): den ganzen Befehl ansehen.
      const inline = !file || args.some((a) => /^(?:-\w*[ce]|-p|--eval|--print)$/.test(a));
      if (inline ? WRITE_CODE.test(text) : scriptWrites(file)) return true;
    } else if (name === 'find') {
      if (args.some((a) => /^-(?:delete|exec|execdir|ok|okdir|fprint\w*)$/.test(a))) return true;
    } else if (!READERS.has(name)) return true;
    else if (writeTargets(name, args, xargs).some(inRepo)) return true;
    else if (/^g?awk$/.test(name) && args.some((a) => /print[^;}]*>|\bsystem\(/.test(a))) return true;
  }
  return false;
}

module.exports = { mayWriteRepo };
