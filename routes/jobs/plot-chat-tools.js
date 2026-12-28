'use strict';
// Werkzeug-Executor des Plot-Chats. Zwei Arten:
//   - Lese-Werkzeuge: die Handler des gemeinsamen Katalogs (chat-tools) —
//     eine Quelle, kein zweiter Board-/Figuren-/Text-Leser.
//   - Vorschlags-Werkzeuge (propose_*): validieren gegen den Board-Stand und
//     sammeln EINEN normalisierten Vorschlag in ctx.proposals. Sie schreiben
//     NICHTS — der User übernimmt jeden Vorschlag einzeln im Frontend, über
//     dieselben /plot-Routen wie jede Board-Bearbeitung (inkl. Undo).
//
// Ein ungültiger Vorschlag (fremde id, Akt passt nicht zum Strang, unbekannte
// Figur) kommt als { error } ans Modell zurück, damit es den Aufruf korrigiert —
// das Frontend sieht nur Vorschläge, die beim Erzeugen gültig waren.
//
// Gespeichertes Format (context_info.proposals[i]), Felder je `type`:
//   beat_create   { act_id|act_ref, thread_id|thread_ref|null, after_beat_id?, at_start?, fields }
//   beat_update   { beat_id, fields, before }                 — nur geänderte Felder;
//                 geleerte (`leeren`) stehen als ''/null/[] in fields
//   beat_move     { beat_id, act_id|act_ref, thread_id|thread_ref|null, after_beat_id?, at_start?, before }
//   act_create    { name, thread_id|null, after_act_id?, at_start? }
//   act_update    { act_id, name, before }
//   thread_create { name, figure_id?|draft_figure_id? }
//   thread_update { thread_id, fields, before }
//   relation_create { from_beat_id|from_beat_ref, to_beat_id|to_beat_ref, typ }
//                 — gerichtete Beat-Kante (Setup/Payoff, Kausalität); *_ref
//                 zeigt auf einen beat_create derselben Antwort
//   idee_create   { fields: { content, page_id?|chapter_id? }, labels }   — Idee (Pendenz)
//                 wie im Ideen-Chat (idee-create-proposal.js); Status über
//                 PATCH /ideen/chat-proposal, nicht /plot/chat-proposal
//   link_create   { idee_id|idee_ref, target_kind: 'beat', target_id|target_ref } — plot-chat-ideen.js
// Position (beat_create/beat_move): after_beat_id (bestehender Beat; liegt er
// erst durch eine Verschiebung dieser Antwort in der Zelle, steht deren ref als
// after_move_ref daneben), after_beat_ref (neuer Beat dieser Antwort), at_start.
// Beat-Felder (fields): titel, beschreibung, status, intensitaet, zeit,
// chapter_id, figure_ids/draft_figure_ids, location_ids (loc_id), motif_ids,
// verworfen — dieselben Namen wie POST/PATCH /plot/beats.
// Gemeinsam: { type, ref, begruendung, labels }. `ref` ist 1-basiert über alle
// Vorschläge DIESER Antwort (= Index + 1); act_ref/thread_ref zeigen darauf.
// Persistierter Status (vom User gesetzt, PATCH /plot/chat-proposal):
// applied_at + applied_id bzw. status='discarded'.

const { executeTool: executeCatalogTool } = require('./chat-tools');
const { loadBoardState, threadHasOwnActs } = require('./plot-chat-context');
const { str: _str, posInt: _int } = require('../../lib/proposal-input');
const { err: _err, pushProposal: _push, refProposal, makeProposalToolExecutor } = require('./proposal-chat-shared');
const { proposeIdeeCreate } = require('./idee-create-proposal');
const { proposeIdeeLink } = require('./plot-chat-ideen');
const { validAfter: _validAfter, posFields: _posFields, inferThread: _inferThread } = require('./plot/proposal-position');

const MAX_PROPOSALS = 30;
const { PLOT_LIMITS } = require('../../lib/plot-limits');
const MAX_TITEL = PLOT_LIMITS.beatTitel;
const MAX_BESCHREIBUNG = PLOT_LIMITS.beschreibung;
const MAX_ZEIT = PLOT_LIMITS.zeit;
const MAX_NAME = Math.min(PLOT_LIMITS.actName, PLOT_LIMITS.threadName);

const PROPOSE_TOOLS = new Set(['propose_beat', 'propose_beat_move', 'propose_act', 'propose_thread', 'propose_beat_relation', 'propose_idee', 'propose_idee_link']);
// Neue Ideen pro Antwort — gleicher Deckel wie in Abschnitts-, Buch- und Recherche-Chat
// (lib/chat-idee-proposals.js, Prompt-Zahl CHAT_IDEEN_MAX).
const { MAX_CHAT_IDEE_PROPOSALS: MAX_IDEEN } = require('../../lib/chat-idee-proposals');
// Felder, die ein Änderungs-Vorschlag ausdrücklich leeren darf (`leeren`).
const CLEARABLE = new Set(['beschreibung', 'zeit', 'kapitel', 'intensitaet', 'figuren', 'orte', 'motive']);
// `leeren`-Schlüssel → Feld in `fields` (Listen-Felder: leere Liste).
const CLEAR_FIELD = { kapitel: 'chapter_id', figuren: 'figure_ids', orte: 'location_ids', motive: 'motif_ids' };
// Status und kuratierte Beziehungs-Typen kommen aus der Plot-SSoT
// (public/js/book/plot/constants.js, STATUSES / BEAT_REL_TYPES) — executePlotChatTool
// legt sie am Board-Stand ab (state.plotConst). Die Plot-Route nimmt beim Typ Freitext; der
// Chat bleibt bei der Auswahl, die auch der Beat-Edit anbietet.
const { plotConstants } = require('../../lib/esm-bridge');
const { resolveBeatRefs } = require('./plot/beat-refs');

// Board-Stand pro Antwort einmal laden; Vorschläge ändern ihn nicht.
function _state(ctx) {
  if (!ctx._board) ctx._board = loadBoardState(ctx.bookId, ctx.userEmail, ctx.chapterNames || new Map());
  return ctx._board;
}

// Akt aus act_id oder act_ref (Vorschlag dieser Antwort) auflösen.
// → { act_id, act } | { act_ref, refThread, refThreadRef } | { error }
function _resolveAct(input, ctx, state) {
  const n = _int(input.act_ref);
  if (n) {
    const r = refProposal(ctx, n, 'act_create', 'act_ref');
    if (r.error) return r;
    const { ref, p } = r;
    return { act_ref: ref, refThread: p.thread_id ?? null, refThreadRef: p.thread_ref ?? null, label: p.name };
  }
  const id = _int(input.act_id);
  if (!id) return null;
  const act = state.actById.get(id);
  if (!act) return _err(`Akt #${id} gibt es nicht. Nutze eine Akt-id aus dem Board.`, 'unknown');
  return { act_id: id, act, label: act.name };
}

// Strang aus thread_id oder thread_ref auflösen. undefined = nicht angegeben.
function _resolveThread(input, ctx, state) {
  const n = _int(input.thread_ref);
  if (n) {
    const r = refProposal(ctx, n, 'thread_create', 'thread_ref');
    if (r.error) return r;
    return { thread_ref: r.ref, label: r.p.name };
  }
  const id = _int(input.thread_id);
  if (!id) return undefined;
  const t = state.threadById.get(id);
  if (!t) return _err(`Strang #${id} gibt es nicht. Nutze eine Strang-id aus dem Board.`, 'unknown');
  return { thread_id: id, label: t.name };
}

// Hybrid-Akt-Regel (db/plot#actFitsThread): ein Strang MIT eigenen Akten liegt nur
// auf seinen eigenen Akten, ein Strang ohne eigene Akte und «ohne Strang» nur auf
// geteilten. Für Referenzen auf neue Akte gilt dasselbe gegen deren
// vorgeschlagenen thread_id (strang-eigene Akte nur für Stränge, die schon eigene
// Akte haben — _proposeAct).
function _actFits(actRes, threadRes, ctx, state) {
  if (actRes.act_ref) {
    const p = ctx.proposals[actRes.act_ref - 1];
    if (p?.thread_id != null) return !!threadRes && threadRes.thread_id === p.thread_id;
    return !threadRes || threadRes.thread_ref != null || !threadHasOwnActs(state, threadRes.thread_id);
  }
  const actThread = actRes.act ? (actRes.act.thread_id ?? null) : null;
  if (actThread != null) return !!threadRes && threadRes.thread_id === actThread;
  // Geteilter Akt: nicht für einen Strang mit eigener Aktstruktur.
  if (threadRes?.thread_id != null && threadHasOwnActs(state, threadRes.thread_id)) return false;
  return true;
}

// Figuren: fig_id (Katalog), `draft#<id>` (Werkstatt) oder ein Name/Kurzname.
// Ein Name, der auf mehrere Figuren passt, wird nicht geraten → ambiguous.
function _resolveFiguren(list, state) {
  const figure_ids = [];
  const draft_figure_ids = [];
  const names = [];
  const unknown = [];
  const ambiguous = [];
  const norm = (s) => String(s || '').trim().toLowerCase();
  const addCat = (f) => { if (!figure_ids.includes(f.fig_id)) { figure_ids.push(f.fig_id); names.push(f.name || f.kurzname || f.fig_id); } };
  const addDraft = (d) => { if (!draft_figure_ids.includes(d.id)) { draft_figure_ids.push(d.id); names.push(d.name); } };
  for (const raw of list) {
    const q = String(raw ?? '').trim();
    if (!q) continue;
    const dm = /^draft#(\d+)$/i.exec(q);
    if (dm) {
      const d = state.drafts.find(x => x.id === Number(dm[1]));
      if (d) addDraft(d); else unknown.push(q);
      continue;
    }
    const byId = state.figures.find(f => f.fig_id === q);
    if (byId) { addCat(byId); continue; }
    const key = norm(q);
    const cats = state.figures.filter(f => norm(f.name) === key || norm(f.kurzname) === key);
    const drs = state.drafts.filter(d => norm(d.name) === key);
    if (cats.length + drs.length > 1) {
      ambiguous.push(`«${q}» (${[...cats.map(c => `fig_id ${c.fig_id}`), ...drs.map(d => `draft#${d.id}`)].join(', ')})`);
    } else if (cats.length) addCat(cats[0]);
    else if (drs.length) addDraft(drs[0]);
    else unknown.push(q);
  }
  return { figure_ids, draft_figure_ids, names, unknown, ambiguous };
}

function _figurenError(r) {
  if (r.ambiguous.length) return _err(`Mehrdeutige Figur(en): ${r.ambiguous.join('; ')}. Gib die Kennung (fig_id bzw. draft#id) aus der Figurenliste an.`, 'ambiguous');
  if (r.unknown.length) return _err(`Unbekannte Figur(en): ${r.unknown.join(', ')}. Nutze fig_id, draft#id oder Namen aus der Figurenliste.`, 'unknown');
  return null;
}

// Schauplätze (loc_id oder Name) bzw. Motive (motiv_id oder Name) auflösen.
// Wie bei Figuren: ein Name, der auf mehrere passt, wird nicht geraten.
function _resolveCatalog(list, items, { idOf, isId, what, kennung }) {
  const ids = [];
  const names = [];
  const unknown = [];
  const ambiguous = [];
  const norm = (x) => String(x || '').trim().toLowerCase();
  for (const raw of list) {
    const q = String(raw ?? '').trim();
    if (!q) continue;
    let hit = isId(q) ? items.find(it => String(idOf(it)) === q) : null;
    if (!hit) {
      const byName = items.filter(it => norm(it.name) === norm(q));
      if (byName.length > 1) { ambiguous.push(`«${q}» (${byName.map(it => `${kennung} ${idOf(it)}`).join(', ')})`); continue; }
      hit = byName[0];
    }
    if (!hit) { unknown.push(q); continue; }
    if (!ids.includes(idOf(hit))) { ids.push(idOf(hit)); names.push(hit.name); }
  }
  if (ambiguous.length) return _err(`Mehrdeutige ${what}: ${ambiguous.join('; ')}. Gib die Kennung (${kennung}) an.`, 'ambiguous');
  if (unknown.length) return _err(`Unbekannte ${what}: ${unknown.join(', ')}. Nutze ${kennung} oder Namen aus der Liste im Vorspann.`, 'unknown');
  return { ids, names };
}
const _resolveOrte = (list, state) => _resolveCatalog(list, state.locations || [], {
  idOf: l => l.loc_id, isId: () => true, what: 'Schauplätze', kennung: 'loc_id',
});
const _resolveMotive = (list, state) => _resolveCatalog(list, state.motifs || [], {
  idOf: m => m.id, isId: q => /^\d+$/.test(q), what: 'Motive', kennung: 'motiv_id',
});

function _validChapter(raw, state) {
  const id = _int(raw);
  if (!id) return { id: null };
  if (!state.chapterNames.has(id)) return _err(`Kapitel #${id} gehört nicht zu diesem Buch. Nutze eine chapter_id aus Board oder Gliederung.`, 'notInBook');
  return { id, label: state.chapterNames.get(id) };
}

// Leere Strings heissen «nicht angegeben» (beide Pfade, proposal-chat-shared.js);
// geleert wird nur über `leeren` (nur bei Änderungen).
function _beatFieldsFromInput(input, state, { isUpdate }) {
  const fields = {};
  const labels = {};
  const t = _str(input.titel, MAX_TITEL);
  if (t) fields.titel = t;
  const desc = _str(input.beschreibung, MAX_BESCHREIBUNG);
  if (desc) fields.beschreibung = desc;
  if (input.status != null) {
    const STATUSES = state.plotConst.STATUSES;
    if (!STATUSES.includes(input.status)) return _err(`status kennt nur: ${STATUSES.join(', ')}.`, 'invalid');
    fields.status = input.status;
  }
  if (input.intensitaet != null) {
    const n = Number(input.intensitaet);
    if (!Number.isInteger(n) || n < 1 || n > 5) return _err('intensitaet muss 1–5 sein.', 'invalid');
    fields.intensitaet = n;
  }
  const zeit = _str(input.zeit, MAX_ZEIT);
  if (zeit) fields.zeit = zeit;
  if (input.chapter_id != null) {
    const ch = _validChapter(input.chapter_id, state);
    if (ch.error) return ch;
    if (ch.id) {
      fields.chapter_id = ch.id;
      labels.chapter = ch.label;
    }
  }
  if (Array.isArray(input.figuren) && input.figuren.length) {
    const r = _resolveFiguren(input.figuren, state);
    const e = _figurenError(r);
    if (e) return e;
    fields.figure_ids = r.figure_ids;
    fields.draft_figure_ids = r.draft_figure_ids;
    labels.figuren = r.names;
  }
  if (Array.isArray(input.orte) && input.orte.length) {
    const r = _resolveOrte(input.orte, state);
    if (r.error) return r;
    fields.location_ids = r.ids;
    labels.orte = r.names;
  }
  if (Array.isArray(input.motive) && input.motive.length) {
    const r = _resolveMotive(input.motive, state);
    if (r.error) return r;
    fields.motif_ids = r.ids;
    labels.motive = r.names;
  }
  if (isUpdate && typeof input.verworfen === 'boolean') fields.verworfen = input.verworfen ? 1 : 0;

  const clear = Array.isArray(input.leeren) ? [...new Set(input.leeren.map(x => String(x)))] : [];
  if (clear.length && !isUpdate) return _err('leeren gibt es nur bei Änderungen bestehender Beats.', 'conflict');
  for (const k of clear) {
    if (!CLEARABLE.has(k)) return _err(`leeren kennt nur: ${[...CLEARABLE].join(', ')}.`, 'invalid');
    const field = CLEAR_FIELD[k] || k;
    if (field in fields) return _err(`${k} kann nicht zugleich gesetzt und geleert werden.`, 'conflict');
    if (k === 'beschreibung') fields.beschreibung = '';
    else if (k === 'figuren') { fields.figure_ids = []; fields.draft_figure_ids = []; labels.figuren = []; }
    else if (k === 'orte' || k === 'motive') { fields[field] = []; labels[k] = []; }
    else fields[field] = null;
  }
  return { fields, labels };
}

// Gleicher Wert? Leere Texte ('' / null) sind gleich, Listen ohne Reihenfolge.
function _same(a, b) {
  const n = (v) => (Array.isArray(v) ? JSON.stringify([...v].sort()) : JSON.stringify(v === '' || v === undefined ? null : v));
  return n(a) === n(b);
}

// Vorher-Werte der geänderten Felder (Diff-Anzeige + Stale-Erkennung im Frontend).
function _beatBefore(beat, fields, state) {
  const before = {};
  const labels = {};
  for (const k of Object.keys(fields)) {
    if (k === 'figure_ids') before.figure_ids = [...(beat.fig_ids || [])];
    else if (k === 'draft_figure_ids') before.draft_figure_ids = [...(beat.draft_fig_ids || [])];
    else if (k === 'verworfen') before.verworfen = beat.verworfen ? 1 : 0;
    else if (k === 'location_ids') before.location_ids = (beat.locations || []).map(l => l.id);
    else if (k === 'motif_ids') before.motif_ids = (beat.motifs || []).map(m => m.id);
    else before[k] = beat[k] ?? null;
  }
  if ('location_ids' in fields) labels.orte_before = (beat.locations || []).map(l => l.name);
  if ('motif_ids' in fields) labels.motive_before = (beat.motifs || []).map(m => m.name);
  if ('figure_ids' in fields || 'draft_figure_ids' in fields) {
    labels.figuren_before = [
      ...(beat.fig_ids || []).map(id => state.figNameById.get(id) || id),
      ...(beat.draft_fig_ids || []).map(id => state.draftNameById.get(id)).filter(Boolean),
    ];
  }
  if ('chapter_id' in fields && beat.chapter_id) labels.chapter_before = state.chapterNames.get(beat.chapter_id) || beat.chapter_name || null;
  return { before, labels };
}

function _proposeBeat(input, ctx) {
  const state = _state(ctx);
  const beatId = _int(input.beat_id);
  if (beatId) {
    const beat = state.beatById.get(beatId);
    if (!beat) return _err(`Beat #${beatId} gibt es nicht. Nutze eine Beat-id aus dem Board.`, 'unknown');
    // Klassischer Pfad: das Schema ist die Vereinigung aller Werkzeugfelder, das
    // Modell füllt act_id/thread_id gern mit der Zelle, in der der Beat schon liegt.
    // Das ist keine Verschiebung — nur eine abweichende Zelle oder ein Bezug ist eine.
    const moves = input.act_ref != null || input.thread_ref != null
      || (input.act_id != null && _int(input.act_id) !== beat.act_id)
      || (input.thread_id != null && _int(input.thread_id) !== (beat.thread_id ?? null));
    if (moves) {
      return _err('Zum Verschieben eines bestehenden Beats propose_beat_move verwenden; propose_beat ändert nur Inhalt/Felder.', 'conflict');
    }
    const r = _beatFieldsFromInput(input, state, { isUpdate: true });
    if (r.error) return r;
    // No-Op-Felder fallen weg — ein Vorschlag, der nichts ändert, ist keiner.
    const { before, labels: beforeLabels } = _beatBefore(beat, r.fields, state);
    for (const k of Object.keys(r.fields)) {
      if (_same(r.fields[k], before[k])) { delete r.fields[k]; delete before[k]; }
    }
    // Klassischer Pfad: manche Provider schicken `verworfen: false` als Standardwert
    // mit. Neben anderen Änderungen heisst das nicht «wieder aufnehmen» — ein
    // umbenannter verworfener Beat käme sonst aufs Board zurück. Ein Vorschlag, der
    // NUR verworfen:false trägt, bleibt das ausdrückliche Wiederaufnehmen.
    if (ctx.classic && input.verworfen === false && 'verworfen' in r.fields && Object.keys(r.fields).length > 1) {
      delete r.fields.verworfen; delete before.verworfen;
    }
    if (!Object.keys(r.fields).length) return _err(`Der Vorschlag ändert an Beat #${beatId} nichts.`, 'noChange');
    return _push(ctx, {
      type: 'beat_update', beat_id: beatId, fields: r.fields, before,
      labels: { beat: beat.titel, ...r.labels, ...beforeLabels },
    }, input);
  }

  const actRes = _resolveAct(input, ctx, state);
  if (!actRes) return _err('Neuer Beat braucht act_id (oder act_ref auf einen neuen Akt dieser Antwort).', 'missing');
  if (actRes.error) return actRes;
  // `verworfen: false` ist bei einem neuen Beat der Normalfall (Constrained Decoding
  // schickt den Boolean im klassischen Pfad mit) — nur `true` widerspricht.
  if (input.verworfen === true) return _err('verworfen gibt es nur bei Änderungen bestehender Beats.', 'conflict');
  const r = _beatFieldsFromInput(input, state, { isUpdate: false });
  if (r.error) return r;
  if (!r.fields.titel) return _err('Neuer Beat braucht einen titel.', 'missing');
  if (input.ohne_strang === true && (input.thread_id != null || input.thread_ref != null)) {
    return _err('ohne_strang und thread_id/thread_ref schliessen sich aus.', 'conflict');
  }
  let threadRes = input.ohne_strang === true ? null : _resolveThread(input, ctx, state);
  if (threadRes?.error) return threadRes;
  if (threadRes === undefined) threadRes = _inferThread(input, actRes, ctx, state);
  if (threadRes?.error) return threadRes;
  if (!_actFits(actRes, threadRes, ctx, state)) {
    return _err('Akt und Strang passen nicht: ein Strang mit eigener Aktstruktur liegt nur auf seinen eigenen Akten, alle anderen Beats auf geteilten Akten. Wähle einen passenden Akt bzw. thread_id.', 'wrongCell');
  }
  const cell = {
    act_id: actRes.act_id ?? null, act_ref: actRes.act_ref ?? null,
    thread_id: threadRes?.thread_id ?? null, thread_ref: threadRes?.thread_ref ?? null,
  };
  const pos = _validAfter(input, cell, ctx, state);
  if (pos.error) return pos;
  return _push(ctx, {
    type: 'beat_create',
    ...(actRes.act_ref ? { act_ref: actRes.act_ref } : { act_id: actRes.act_id }),
    ...(threadRes?.thread_ref ? { thread_ref: threadRes.thread_ref } : { thread_id: threadRes?.thread_id ?? null }),
    ..._posFields(pos),
    fields: r.fields,
    labels: { act: actRes.label, ...(threadRes ? { thread: threadRes.label } : {}), ...(pos.label ? { after: pos.label } : {}), ...r.labels },
  }, input);
}

function _proposeBeatMove(input, ctx) {
  const state = _state(ctx);
  const beatId = _int(input.beat_id);
  const beat = beatId ? state.beatById.get(beatId) : null;
  if (!beat) return _err(`Beat #${input.beat_id} gibt es nicht. Nutze eine Beat-id aus dem Board.`, 'unknown');
  const curAct = state.actById.get(beat.act_id);
  const actRes = _resolveAct(input, ctx, state) || { act_id: beat.act_id, act: curAct, label: curAct?.name };
  if (actRes.error) return actRes;
  let threadRes;
  if (input.ohne_strang === true) threadRes = null;
  else {
    threadRes = _resolveThread(input, ctx, state);
    if (threadRes?.error) return threadRes;
    if (threadRes === undefined) {
      threadRes = beat.thread_id != null
        ? { thread_id: beat.thread_id, label: state.threadById.get(beat.thread_id)?.name }
        : null;
    }
  }
  if (!_actFits(actRes, threadRes, ctx, state)) {
    return _err('Ziel-Akt und Ziel-Strang passen nicht: ein Strang mit eigener Aktstruktur liegt nur auf seinen eigenen Akten, alle anderen Beats auf geteilten Akten.', 'wrongCell');
  }
  const cell = {
    act_id: actRes.act_id ?? null, act_ref: actRes.act_ref ?? null,
    thread_id: threadRes?.thread_id ?? null, thread_ref: threadRes?.thread_ref ?? null,
  };
  const pos = _validAfter(input, cell, ctx, state, beatId);
  if (pos.error) return pos;
  const sameCell = !actRes.act_ref && !threadRes?.thread_ref
    && cell.act_id === beat.act_id && cell.thread_id === (beat.thread_id ?? null);
  if (sameCell && !pos.after_beat_id && !pos.after_beat_ref && !pos.at_start) return _err(`Der Vorschlag verschiebt Beat #${beatId} nicht.`, 'noChange');
  return _push(ctx, {
    type: 'beat_move', beat_id: beatId,
    ...(actRes.act_ref ? { act_ref: actRes.act_ref } : { act_id: actRes.act_id }),
    ...(threadRes?.thread_ref ? { thread_ref: threadRes.thread_ref } : { thread_id: threadRes?.thread_id ?? null }),
    ..._posFields(pos),
    before: { act_id: beat.act_id, thread_id: beat.thread_id ?? null },
    labels: {
      beat: beat.titel,
      act: actRes.label,
      ...(threadRes ? { thread: threadRes.label } : {}),
      from_act: curAct?.name || null,
      ...(beat.thread_id != null ? { from_thread: state.threadById.get(beat.thread_id)?.name || null } : {}),
      ...(pos.label ? { after: pos.label } : {}),
    },
  }, input);
}

// Neuer Akt (geteilt oder strang-eigen) bzw. Umbenennung. Ein strang-eigener Akt
// nur für einen Strang, der SCHON eigene Akte hat (= POST /plot/acts, sonst
// THREAD_NOT_FORKED): eine eigene Aktstruktur entsteht ausschliesslich über den
// Fork im Strang-Menü, nie durch einen Chat-Vorschlag. Ein neuer Strang dieser
// Antwort (thread_ref) hat nie eigene Akte → derselbe Fehler.
const ACT_NOT_FORKED = 'Ein Akt nur für diesen Strang lässt sich nicht vorschlagen: der Strang hat keine eigene Aktstruktur (die legt nur der User im Strang-Menü an). Schlage stattdessen einen geteilten Akt (ohne thread_id) oder eine Änderung am Strang vor.';
function _proposeAct(input, ctx) {
  const state = _state(ctx);
  const name = _str(input.name, MAX_NAME);
  if (!name) return _err('name ist Pflicht.', 'missing');
  const actId = _int(input.act_id);
  if (actId) {
    const act = state.actById.get(actId);
    if (!act) return _err(`Akt #${actId} gibt es nicht.`, 'unknown');
    if (act.name === name) return _err(`Akt #${actId} heisst schon so.`, 'noChange');
    return _push(ctx, { type: 'act_update', act_id: actId, name, before: { name: act.name }, labels: { act: act.name } }, input);
  }
  const t = _resolveThread(input, ctx, state);
  if (t?.error) return t;
  if (t && (t.thread_ref != null || !threadHasOwnActs(state, t.thread_id))) {
    return { error: ACT_NOT_FORKED, errorKey: 'chat.toolError.plotActNotForked' };
  }
  const threadId = t?.thread_id ?? null;
  const after = _int(input.after_act_id);
  let afterLabel = null;
  if (after) {
    const a = state.actById.get(after);
    if (!a) return _err(`Akt #${after} gibt es nicht.`, 'unknown');
    if ((a.thread_id ?? null) !== threadId) return _err('after_act_id muss im selben Bereich liegen (geteilte Akte bzw. Akte desselben Strangs).', 'wrongCell');
    afterLabel = a.name;
  }
  return _push(ctx, {
    type: 'act_create', name,
    thread_id: threadId,
    ...(after ? { after_act_id: after } : {}),
    ...(!after && input.at_start === true ? { at_start: true } : {}),
    labels: { ...(t ? { thread: t.label } : {}), ...(afterLabel ? { after: afterLabel } : {}) },
  }, input);
}

function _proposeThread(input, ctx) {
  const state = _state(ctx);
  const name = _str(input.name, MAX_NAME);
  if (!name) return _err('name ist Pflicht.', 'missing');
  let fig = null;
  const figQ = _str(input.figur, MAX_NAME);
  if (figQ) {
    const r = _resolveFiguren([figQ], state);
    const e = _figurenError(r);
    if (e) return e;
    fig = r.figure_ids.length
      ? { figure_id: r.figure_ids[0], draft_figure_id: null, label: r.names[0] }
      : { figure_id: null, draft_figure_id: r.draft_figure_ids[0], label: r.names[0] };
  }
  const threadId = _int(input.thread_id);
  if (threadId) {
    const t = state.threadById.get(threadId);
    if (!t) return _err(`Strang #${threadId} gibt es nicht.`, 'unknown');
    const fields = {};
    const before = {};
    if (name !== t.name) { fields.name = name; before.name = t.name; }
    if (fig && (fig.figure_id !== (t.fig_id || null) || fig.draft_figure_id !== (t.draft_figure_id || null))) {
      fields.figure_id = fig.figure_id;
      fields.draft_figure_id = fig.draft_figure_id;
      before.figure_id = t.fig_id || null;
      before.draft_figure_id = t.draft_figure_id || null;
    }
    if (!Object.keys(fields).length) return _err(`Der Vorschlag ändert an Strang #${threadId} nichts.`, 'noChange');
    const figBefore = t.fig_id ? state.figNameById.get(t.fig_id) : (t.draft_figure_id ? state.draftNameById.get(t.draft_figure_id) : null);
    return _push(ctx, {
      type: 'thread_update', thread_id: threadId, fields, before,
      labels: { thread: t.name, ...(fig ? { figur: fig.label } : {}), ...(figBefore ? { figur_before: figBefore } : {}) },
    }, input);
  }
  return _push(ctx, {
    type: 'thread_create', name,
    ...(fig?.figure_id ? { figure_id: fig.figure_id } : {}),
    ...(fig?.draft_figure_id ? { draft_figure_id: fig.draft_figure_id } : {}),
    labels: fig ? { figur: fig.label } : {},
  }, input);
}

// Beat aus <prefix>_beat_id oder <prefix>_beat_ref (neuer Beat dieser Antwort).
function _resolveRelBeat(input, prefix, ctx, state) {
  const n = _int(input[`${prefix}_beat_ref`]);
  if (n) {
    const r = refProposal(ctx, n, 'beat_create', `${prefix}_beat_ref`);
    if (r.error) return r;
    return { ref: r.ref, label: r.p.fields?.titel || '' };
  }
  const id = _int(input[`${prefix}_beat_id`]);
  if (!id) return _err(`${prefix}_beat_id (oder ${prefix}_beat_ref) ist Pflicht.`, 'missing');
  const b = state.beatById.get(id);
  if (!b) return _err(`Beat #${id} gibt es nicht. Nutze eine Beat-id aus dem Board.`, 'unknown');
  return { id, label: b.titel, verworfen: !!b.verworfen };
}

// Gerichtete Beat-Kante (Setup/Payoff, Kausalität). Kein Löschen: eine falsche
// Kante benennt der Chat in der Antwort, entfernt wird sie von Hand.
function _proposeBeatRelation(input, ctx) {
  const state = _state(ctx);
  const typ = String(input.typ || '').trim();
  const REL_TYPES = state.plotConst.BEAT_REL_TYPES;
  if (!REL_TYPES.includes(typ)) return _err(`typ kennt nur: ${REL_TYPES.join(', ')}.`, 'invalid');
  const from = _resolveRelBeat(input, 'from', ctx, state);
  if (from.error) return from;
  const to = _resolveRelBeat(input, 'to', ctx, state);
  if (to.error) return to;
  if ((from.id && from.id === to.id) || (from.ref && from.ref === to.ref)) return _err('Ein Beat kann nicht auf sich selbst zeigen.', 'conflict');
  if (from.verworfen || to.verworfen) return _err('Verworfene Beats bekommen keine neuen Beziehungen — schlage zuerst vor, den Beat wieder aufzunehmen, oder wähle einen anderen.', 'notAllowed');
  // Dublette auch in Gegenrichtung (bereitet-vor ↔ zahlt-ein, sameBeatRelation).
  const same = state.plotConst.sameBeatRelation;
  const edge = { from: from.id ? `#${from.id}` : `r${from.ref}`, to: to.id ? `#${to.id}` : `r${to.ref}`, typ };
  const had = from.id && to.id && (state.relations || []).find(r => same(edge, { from: `#${r.from_beat_id}`, to: `#${r.to_beat_id}`, typ: r.typ }));
  if (had) return _err(`Die Beziehung steht schon im Board: #${had.from_beat_id} ${had.typ} #${had.to_beat_id}.`, 'duplicate');
  const key = (p, side) => (p[`${side}_beat_id`] != null ? `#${p[`${side}_beat_id`]}` : `r${p[`${side}_beat_ref`]}`);
  const dup = ctx.proposals.some(p => p.type === 'relation_create' && same(edge, { from: key(p, 'from'), to: key(p, 'to'), typ: p.typ }));
  if (dup) return _err('Diese Beziehung hast du in dieser Antwort schon vorgeschlagen.', 'duplicate');
  return _push(ctx, {
    type: 'relation_create', typ,
    ...(from.ref ? { from_beat_ref: from.ref } : { from_beat_id: from.id }),
    ...(to.ref ? { to_beat_ref: to.ref } : { to_beat_id: to.id }),
    labels: { from: from.label, to: to.label },
  }, input);
}

// Freitextfelder eines Vorschlags: [#id]-Marker aus dem Board-Prompt durch
// «Titel» ersetzen (plot/beat-refs.js) — sie würden sonst als Nummer im Beat oder
// in der Vorschlagskarte stehen.
const FREE_TEXT_FIELDS = ['titel', 'beschreibung', 'begruendung', 'name'];
function _withBeatRefsResolved(input, state) {
  const out = { ...input };
  const titleOf = id => state.beatById.get(id)?.titel;
  for (const k of FREE_TEXT_FIELDS) {
    if (typeof out[k] === 'string') out[k] = resolveBeatRefs(out[k], titleOf);
  }
  return out;
}

// Offener Punkt, den das Board nicht trägt (Fakt nachprüfen, Widerspruch im
// Text, ausstehende Entscheidung) → Idee am Abschnitt/Kapitel oder am Buch.
// Abschnitte kommen über die Content-Store-Facade (plotChatContext reicht sie als
// ctx.pageById herein; sonst einmal je Antwort nachgeladen).
async function _proposeIdee(input, ctx) {
  const state = _state(ctx);
  if (!ctx.pageById) {
    const { loadOrderedBookContents } = require('./shared');
    const { pages } = await loadOrderedBookContents(ctx.bookId, { includeExcluded: true });
    ctx.pageById = new Map((pages || []).map(p => [p.id, { name: p.name || p.page_name || '' }]));
  }
  return proposeIdeeCreate(input, ctx, { pageById: ctx.pageById, chapterNames: state.chapterNames }, { maxPerAnswer: MAX_IDEEN });
}

const PROPOSE_HANDLERS = {
  propose_beat: _proposeBeat,
  propose_beat_move: _proposeBeatMove,
  propose_act: _proposeAct,
  propose_thread: _proposeThread,
  propose_beat_relation: _proposeBeatRelation,
  propose_idee: _proposeIdee,
  propose_idee_link: (input, ctx) => proposeIdeeLink(input, ctx, _state(ctx)),
};

const executePlotChatTool = makeProposalToolExecutor({
  proposeTools: PROPOSE_TOOLS, handlers: PROPOSE_HANDLERS, maxProposals: MAX_PROPOSALS,
  executeCatalog: executeCatalogTool,
  prepareInput: async (input, ctx) => {
    const state = _state(ctx);
    if (!state.plotConst) state.plotConst = await plotConstants();
    return _withBeatRefsResolved(input, state);
  },
});

module.exports = { executePlotChatTool, MAX_PROPOSALS, PROPOSE_TOOLS };
