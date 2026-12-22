#!/usr/bin/env node
'use strict';
// GlitchTip-Issues der Prod lesen (nur lesend).
//
//   npm run glitchtip                 offene Issues, neuestes zuerst
//   npm run glitchtip -- --all        auch erledigte/ignorierte
//   npm run glitchtip -- 4 12         Detail (letztes Event) je Issue-ID
//   npm run glitchtip -- --json …     Rohdaten statt Text
//
// Token: GLITCHTIP_API_TOKEN in der lokalen .env (Scope event:read). Der
// SENTRY_AUTH_TOKEN der Prod ist nur der Deploy-Token und liest keine Events.
// Instanz/Org/Projekt per GLITCHTIP_URL/GLITCHTIP_ORG/GLITCHTIP_PROJECT
// übersteuerbar. Zeiten in der Ausgabe: UTC (das Prod-Log schreibt Lokalzeit).

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const BASE = (process.env.GLITCHTIP_URL || 'https://errors.dotag.ch').replace(/\/$/, '');
const ORG = process.env.GLITCHTIP_ORG || 'homelab';
const PROJECT = process.env.GLITCHTIP_PROJECT || 'schreibwerkstatt';
const TOKEN = process.env.GLITCHTIP_API_TOKEN;

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const all = args.includes('--all');
const ids = args.filter((a) => /^\d+$/.test(a));

async function api(p) {
  const res = await fetch(`${BASE}/api/0${p}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${p}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

const ts = (s) => (s ? String(s).slice(0, 19).replace('T', ' ') : '-');

async function listIssues() {
  const query = encodeURIComponent(all ? '' : 'is:unresolved');
  const issues = await api(`/projects/${ORG}/${PROJECT}/issues/?query=${query}&limit=100`);
  issues.sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
  if (asJson) return console.log(JSON.stringify(issues, null, 2));
  console.log(`${issues.length} Issue(s) ${all ? '(alle)' : '(offen)'} — ${BASE}/${ORG}/issues?project=${PROJECT}  [UTC]`);
  for (const i of issues) {
    const status = all ? ` ${i.status}` : '';
    console.log(`#${i.id}${status} ${i.level} ×${i.count} users=${i.userCount ?? 0} first=${ts(i.firstSeen)} last=${ts(i.lastSeen)}`);
    console.log(`    ${i.title}${i.culprit ? `  @ ${i.culprit}` : ''}`);
  }
}

function frames(exc) {
  const st = exc.stacktrace?.frames || [];
  return st.slice(-12).reverse().map((f) =>
    `      at ${f.function || '?'} (${f.filename || f.absPath || '?'}:${f.lineNo ?? '?'}:${f.colNo ?? '?'})${f.inApp ? '' : ' [lib]'}`);
}

async function showIssue(id) {
  const [issue, ev] = await Promise.all([api(`/issues/${id}/`), api(`/issues/${id}/events/latest/`)]);
  if (asJson) return console.log(JSON.stringify({ issue, latestEvent: ev }, null, 2));
  console.log(`\n#${issue.id} [${issue.status}] ${issue.level} ×${issue.count} users=${issue.userCount ?? 0}`);
  console.log(`  ${issue.title}`);
  console.log(`  first=${ts(issue.firstSeen)} last=${ts(issue.lastSeen)} UTC  ${BASE}/${ORG}/issues/${issue.id}`);
  const tags = Object.fromEntries((ev.tags || []).map((t) => [t.key, t.value]));
  console.log(`  Event ${ts(ev.dateCreated)} UTC  tags: ${JSON.stringify(tags)}`);
  const app = ev.contexts?.app;
  if (app?.app_start_time) console.log(`  Server-Start: ${ts(app.app_start_time)} UTC (Event kurz danach ⇒ Neustart/Deploy-Fenster)`);
  const br = ev.contexts?.browser;
  if (br?.name) console.log(`  Browser: ${br.name} ${br.version || ''}`);
  for (const en of ev.entries || []) {
    if (en.type === 'message') console.log(`  Meldung: ${en.data?.formatted || en.data?.message}`);
    else if (en.type === 'request') console.log(`  Request: ${en.data?.method || ''} ${en.data?.url || ''}`);
    else if (en.type === 'exception') {
      for (const ex of en.data?.values || []) {
        console.log(`  ${ex.type}: ${ex.value}`);
        console.log(frames(ex).join('\n'));
      }
    } else if (en.type === 'breadcrumbs') {
      const crumbs = (en.data?.values || []).slice(-8);
      if (crumbs.length) console.log('  Letzte Breadcrumbs:');
      for (const c of crumbs) console.log(`      ${ts(c.timestamp)} ${c.category || ''} ${c.message || JSON.stringify(c.data || {}).slice(0, 160)}`);
    }
  }
}

(async () => {
  if (!TOKEN) {
    console.error('GLITCHTIP_API_TOKEN fehlt in .env (Lese-Token aus ~/homelab/.env, Scope event:read).');
    process.exit(2);
  }
  if (ids.length) for (const id of ids) await showIssue(id);
  else await listIssues();
})().catch((e) => { console.error(e.message); process.exit(1); });
