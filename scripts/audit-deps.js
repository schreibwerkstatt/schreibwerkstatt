#!/usr/bin/env node
'use strict';
// Meldet bekannte Sicherheitslücken in den Produktionspaketen (`npm audit
// --omit=dev`), die nicht in scripts/audit-deps.allow.json stehen.
//   npm run audit:deps
// Exit 1 bei neuen Meldungen. In CI ist der Schritt `continue-on-error`: eine
// heute veröffentlichte Lücke hat mit dem Commit nichts zu tun und darf keinen
// Hotfix aufhalten. Ist die Registry nicht erreichbar, wird nur gewarnt.
//
// Ausnahme eintragen: { id, package, reason, until }. Nach `until` meldet sich
// die Lücke wieder. NICHT `npm audit fix --force` verwenden: es setzt linkedom
// und epub-gen-memory auf uralte Versionen zurück.

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** Einzelne Advisories aus dem npm-Bericht, je ID einmal, ohne «low»/«info». */
function advisories(report) {
  const byId = new Map();
  for (const vuln of Object.values(report.vulnerabilities || {})) {
    for (const via of vuln.via || []) {
      if (typeof via !== 'object' || ['low', 'info'].includes(via.severity)) continue;
      const id = String(via.url || via.source).split('/').pop();
      byId.set(id, { id, package: via.name, severity: via.severity, title: via.title, url: via.url });
    }
  }
  return [...byId.values()];
}

/** Trennt in neue Meldungen und Ausnahmen, die nicht mehr gebraucht werden. */
function evaluate(report, allow, today) {
  const found = advisories(report);
  const valid = new Set(allow.filter((a) => a.until >= today).map((a) => a.id));
  return {
    fresh: found.filter((f) => !valid.has(f.id)),
    unused: allow.filter((a) => !found.some((f) => f.id === a.id)),
  };
}

module.exports = { advisories, evaluate };

if (require.main === module) {
  const res = spawnSync('npm', ['audit', '--omit=dev', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024 });
  let report = null;
  try { report = JSON.parse(res.stdout); } catch { /* unten */ }
  if (!report?.vulnerabilities) {
    console.log('::warning::audit-deps: npm audit nicht auswertbar (Registry nicht erreichbar?) — nicht geprüft.');
    process.exit(0);
  }
  const allow = require('./audit-deps.allow.json');
  const { fresh, unused } = evaluate(report, allow, new Date().toISOString().slice(0, 10));
  for (const f of fresh) console.log(`::warning::${f.package} (${f.severity}): ${f.title} — ${f.url}`);
  for (const u of unused) console.log(`[audit-deps] Ausnahme ${u.id} (${u.package}) trifft nichts mehr — aus audit-deps.allow.json entfernen.`);
  console.log(`[audit-deps] ${fresh.length} neue Meldung(en), ${allow.length - unused.length} bekannte Ausnahme(n).`);
  process.exit(fresh.length ? 1 : 0);
}
