// Nacht-Komplettanalyse (runKomplettAnalyseAll): Provider und Host-Prüfung je
// User über sein KI-Profil, nicht über den globalen ai.provider — sonst liefe ein
// User mit LocalAI-Profil nachts gegen den globalen Provider bzw. fiele weg, weil
// der globale Host fehlt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('komplett-night-cron');
const schema = require('../../db/schema');
const shared = require('../../routes/jobs/shared');

// job-komplett.js zieht createJob/enqueueJob/findActiveJobId beim Laden aus shared.
const created = [];
shared.createJob = (type, bookId, email) => { created.push({ type, bookId, email }); return `job-${created.length}`; };
shared.enqueueJob = () => {};
shared.findActiveJobId = () => null;

const appUsers = require('../../db/app-users');
const aiProfiles = require('../../db/ai-profiles');
const bookAccess = require('../../db/book-access');
const appSettings = require('../../lib/app-settings');
const { runKomplettAnalyseAll } = require('../../routes/jobs/komplett/job-komplett.js');

const BOOK = 913;
schema.upsertBookByName(BOOK, 'Nachtbuch');

const LOCAL = 'local@test.dev';
const CLOUD = 'cloud@test.dev';
appUsers.createUser({ email: LOCAL });
appUsers.createUser({ email: CLOUD });
bookAccess.grantAccess(BOOK, LOCAL, 'owner', LOCAL);
bookAccess.grantAccess(BOOK, CLOUD, 'editor', LOCAL);

test('Nacht-Analyse: User mit eigenem Profil läuft, auch wenn dem globalen Provider der Host fehlt', async () => {
  appSettings.set('ai.provider', 'openai-compat');
  appSettings.set('ai.openai-compat.host', '');
  const p = aiProfiles.createProfile({ name: 'Claude', provider: 'claude' });
  appUsers.setAiProfile(CLOUD, p.id);
  appUsers.setAiProfile(LOCAL, null);
  created.length = 0;

  await runKomplettAnalyseAll();

  assert.deepEqual(created.map(c => c.email), [CLOUD]);
});

test('Nacht-Analyse: Profil ohne Host fällt weg, die übrigen User laufen', async () => {
  appSettings.set('ai.provider', 'claude');
  appSettings.set('ai.openai-compat.host', '');
  const p = aiProfiles.createProfile({ name: 'LocalAI ohne Host', provider: 'openai-compat' });
  appUsers.setAiProfile(LOCAL, p.id);
  appUsers.setAiProfile(CLOUD, null);
  created.length = 0;

  await runKomplettAnalyseAll();

  assert.deepEqual(created.map(c => c.email), [CLOUD]);
});
