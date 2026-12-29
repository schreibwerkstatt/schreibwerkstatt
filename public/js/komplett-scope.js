// Lauf-Umfang der Komplettanalyse — Frontend-Spiegel von lib/komplett-scope.js.
// Begruendung des Katalogs (was abwaehlbar ist und warum) steht dort; hier nur die
// Daten, die das Modal braucht. Drift gegated: tests/unit/komplett-scope.test.mjs.
//
// Bewusste Kopie statt Import: der Server ist CJS und muss den Umfang synchron im
// Route-Handler normalisieren, der Browser braucht ihn zur Render-Zeit des Modals.

export const KOMPLETT_STEPS = [
  { key: 'orte',          group: 'katalog',  cloudOnly: false },
  { key: 'szenen',        group: 'katalog',  cloudOnly: false },
  { key: 'ereignisse',    group: 'katalog',  cloudOnly: false },
  { key: 'beziehungen',   group: 'katalog',  cloudOnly: false },
  { key: 'songs',         group: 'katalog',  cloudOnly: false },
  { key: 'kontinuitaet',  group: 'pruefung', cloudOnly: true  },
  { key: 'erzaehlprofil', group: 'pruefung', cloudOnly: true  },
  { key: 'coverage',      group: 'pruefung', cloudOnly: true  },
  { key: 'figurAlter',    group: 'pruefung', cloudOnly: false },
  { key: 'schulweg',      group: 'pruefung', cloudOnly: false },
  { key: 'stationen',     group: 'pruefung', cloudOnly: false },
];

// Job-Typen, die den Katalog schreiben: Volllauf und Delta-Lauf («Nur Änderungen»).
export const KATALOG_JOB_TYPES = ['komplett-analyse', 'komplett-delta'];

export const KOMPLETT_CORE_STEPS = ['seiten', 'extraktion', 'figuren', 'weltfakten'];

export const KOMPLETT_STEP_KEYS = KOMPLETT_STEPS.map(s => s.key);

// Phasen der Fortschrittsanzeige; `end` = Progress-Wert, den der Job am Phasenende meldet.
export const KOMPLETT_PHASES = [
  { key: 'loadPages',          end: 12 },
  { key: 'extract',            end: 30 },
  { key: 'figurenConsolidate', end: 43 },
  { key: 'orteConsolidate',    end: 55, scope: ['orte'] },
  { key: 'songsConsolidate',   end: 56, scope: ['songs'] },
  { key: 'chapterRelations',   end: 58, scope: ['beziehungen'], onlyMulti: true },
  { key: 'szenenEvents',       end: 78, scope: ['szenen', 'ereignisse'] },
  { key: 'timeline',           end: 97, scope: ['ereignisse'] },
];

export const KOMPLETT_DELTA_PHASES = [
  { key: 'loadPages',   end: 12 },
  { key: 'deltaBlocks', end: 78 },
  { key: 'timeline',    end: 97 },
];

// Zuschaltbare Prüfungen des Delta-Laufs; Fehlendes ist AUS (Gegenstück: Volllauf).
export const DELTA_STEPS = KOMPLETT_STEPS.filter(s => s.group === 'pruefung' && s.key !== 'coverage');

export const DELTA_FULL_RUN_RATIO = 0.4;

export function normalizeDeltaScope(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  return Object.fromEntries(DELTA_STEPS.map(s => [s.key, src[s.key] === true]));
}

/** Rohen Umfang auf die bekannten Schluessel normalisieren. Fehlendes ist AN. */
export function normalizeKomplettScope(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const out = {};
  for (const key of KOMPLETT_STEP_KEYS) out[key] = src[key] !== false;
  return out;
}

/** Laeuft alles? Steuert die Beschriftung des Start-Knopfs. */
export function isFullKomplettScope(scope) {
  const s = normalizeKomplettScope(scope);
  return KOMPLETT_STEP_KEYS.every(k => s[k] === true);
}
