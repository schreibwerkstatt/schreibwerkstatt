// Figuren-Block der Chat-Prompts (Abschnitts-, Buch- und Recherche-Chat) — gebudgetet.
// Re-exportiert über ./chat.js; Regel und Stufen: docs/chats.md (Geteiltes).
import { toolMentions } from './chat-tools/index.js';


/**
 * Figuren-Block der Chat-Prompts — gebudgetet.
 *
 * `getFiguren` (routes/jobs/shared/queries.js) liefert VOLLDOSSIERS: neben den
 * Stammdaten auch Lebensereignisse, Beziehungen, Schauplätze und Szenen jeder
 * Figur. Das ist die grösste unkontrollierte Grösse im Chat-Prompt — bei einem
 * ausanalysierten Buch mit über hundert Figuren sind das mehrere Hunderttausend
 * Zeichen. Ungekappt sprengt allein dieser Block das Kontextfenster, bevor eine
 * einzige Zeile Buchtext oder ein Werkzeug-Ergebnis im Prompt steht; der Call
 * scheitert dann am Preflight (lib/ai/shared.js#assertPromptFitsContext) — und
 * zwar bei JEDEM Provider, ein 200k-Fenster reicht dafür genauso wenig.
 *
 * Drei Stufen, in dieser Reihenfolge:
 *   'voll'    — die Dossiers passen ins Budget (kleines Ensemble: unverändert)
 *   'stamm'   — nur Stammdaten je Figur, die Detaillisten als ANZAHL
 *   'gekappt' — Stammdaten bis zum Budget, der Rest offengelegt
 *
 * GERATEN WIRD NICHTS: was der Block nicht trägt, wird als fehlend AUSGEWIESEN —
 * sonst hält das Modell ein gekapptes Ensemble für das ganze. `detailTools: true`
 * (agentischer Pfad) nennt die Werkzeuge, über die die Details einzeln nachzuladen
 * sind; ohne Werkzeuge bleibt es beim Hinweis.
 *
 * Reihenfolge ist die von `getFiguren` (figures.sort_order, Hauptfiguren zuerst) —
 * beim Kappen fällt damit das Nebenpersonal weg, nicht die Hauptfigur.
 *
 * @param {Array}  figuren  Ergebnis von getFiguren (kann leer/null sein)
 * @param {Object} opts     { maxChars, detailTools, compact, dropLists }
 *   compact   — Volldossiers eine Figur pro Zeile statt eingerückt (gleicher Inhalt,
 *               ~20 % kleiner; Abschnitts-Chat-Modus `kompakt`)
 *   dropLists — Detaillisten, die im Volldossier fehlen sollen (Abschnitts-Chat-Modus
 *               `ohne_listen`: ['szenen', 'schauplätze']); ihre Anzahl steht als
 *               `weggelassen` an der Figur, wie im Stammdaten-Modus
 * @returns {{ text, mode, shown, total, chars }|null}  null = kein Block
 */
export const FIGUREN_BLOCK_DEFAULT_MAX_CHARS = 40000;
const FIGUREN_DETAIL_KEYS = ['lebensereignisse', 'beziehungen', 'schauplätze', 'szenen'];
const FIGUREN_HEAD = '=== FIGUREN DES BUCHS ===';

function _figurStamm(f, keys = FIGUREN_DETAIL_KEYS) {
  const out = {};
  for (const [k, v] of Object.entries(f)) {
    if (!keys.includes(k)) out[k] = v;
  }
  const details = {};
  for (const k of keys) {
    const n = Array.isArray(f[k]) ? f[k].length : 0;
    if (n > 0) details[k] = n;
  }
  if (Object.keys(details).length) out.weggelassen = details;
  return out;
}

export function buildFigurenBlock(figuren, opts = {}) {
  const list = Array.isArray(figuren) ? figuren.filter(Boolean) : [];
  if (!list.length) return null;
  const maxChars = Number(opts.maxChars) > 0 ? Number(opts.maxChars) : FIGUREN_BLOCK_DEFAULT_MAX_CHARS;
  const m = toolMentions(opts.toolNames);
  const withTools = opts.detailTools === true && m.has('get_figure_profile');
  // opts.head: Kopfzeile(n) statt `=== FIGUREN DES BUCHS ===` — der Abschnitts-Chat
  // sagt so, ob der Block nur das Kapitel oder das ganze Buch trägt.
  const head = Array.isArray(opts.head) && opts.head.length ? opts.head.join('\n') : FIGUREN_HEAD;
  const dropLists = Array.isArray(opts.dropLists) ? opts.dropLists.filter(k => FIGUREN_DETAIL_KEYS.includes(k)) : [];
  const wrap = (lines, body) => [...lines, '[', body.join(',\n'), ']'].join('\n');

  // Mit Detail-Werkzeugen (agentischer Buch-Chat) nie die Volldossiers: Szenen,
  // Schauplätze, Beziehungen und Lebensereignisse aller Figuren stünden sonst in
  // jeder Iteration im Prompt, obwohl eine Frage meist eine Figur betrifft — die
  // holt `get_figure_profile` gezielt.
  if (!withTools) {
    const listsNote = dropLists.length
      ? [`(Volldossiers ohne die Listen ${dropLists.map(k => `\`${k}\``).join(' und ')}; \`weggelassen\` nennt deren Anzahl. Schliesse aus ihrem Fehlen nichts.)`]
      : [];
    const text = dropLists.length
      ? wrap([head, ...listsNote], list.map(f => JSON.stringify(_figurStamm(f, dropLists))))
      : opts.compact
        ? wrap([head], list.map(f => JSON.stringify(f)))
        : [head, JSON.stringify(list, null, 2)].join('\n');
    if (text.length - head.length - 1 <= maxChars) {
      const mode = dropLists.length ? 'ohne_listen' : opts.compact ? 'kompakt' : 'voll';
      return { text, mode, shown: list.length, total: list.length, chars: text.length };
    }
  }

  const hint = withTools
    ? `Details je Figur (Beziehungen, Szenen, Schauplätze, Lebensereignisse) über ${m.list(['get_figure_profile', 'get_figure_relations'], ' / ')} nachladen.`
    : 'Die Detaillisten je Figur sind hier nicht enthalten — schliesse aus ihrem Fehlen nichts.';
  const lead = [
    head,
    `(Stammdaten je Figur; \`weggelassen\` nennt die Anzahl der nicht enthaltenen Detaileinträge. ${hint})`,
  ];
  // Eine Figur pro Zeile: kein Pretty-Print-Aufschlag, aber lesbar — und zeilenweise
  // füllbar, weshalb das Kappen immer an einer Figurengrenze endet.
  const rows = list.map(f => JSON.stringify(_figurStamm(f)));

  const stamm = wrap(lead, rows);
  if (stamm.length <= maxChars) {
    return { text: stamm, mode: 'stamm', shown: list.length, total: list.length, chars: stamm.length };
  }

  const overhead = wrap([...lead, ''], []).length + 120;   // Kopf + Kappungs-Hinweis
  const shownRows = [];
  let used = 0;
  for (const row of rows) {
    if (used + row.length + overhead > maxChars) break;
    shownRows.push(row);
    used += row.length + 2;
  }
  const rest = list.length - shownRows.length;
  const capped = [
    ...lead,
    `(NUR ${shownRows.length} von ${list.length} Figuren aufgeführt — ${rest} weitere fehlen in diesem Block. `
    + (withTools
      ? [m.fullList('list_figures', 'Figuren mit Rolle'), 'Eine fehlende Figur gezielt via `get_figure_profile`.)'].filter(Boolean).join(' ')
      : 'Behandle die Liste NICHT als vollständiges Ensemble.)'),
  ];
  const text = wrap(capped, shownRows);
  return { text, mode: 'gekappt', shown: shownRows.length, total: list.length, chars: text.length };
}
