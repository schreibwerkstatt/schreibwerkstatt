'use strict';
// Lange Abschnitte prüft das Lektorat in Stücken (routes/jobs/lektorat-split.js):
// je Stück Objektiv- und Stil-Pass, dazu ein Bewertungs-Pass über den ganzen
// Abschnitt. Hier steht, WANN zerlegt wird und WIE.
//
// Why: auf Prod fiel die Fundrate pro 10'000 Zeichen mit der Abschnittslänge auf
// ein Drittel (objektive wie stilistische Befunde, gleiche Autorin) — das Modell
// liest einen 30'000-Zeichen-Abschnitt nicht so gründlich wie einen kurzen. In
// Stücken fand derselbe Prompt dort Fehler, die zehn Läufe über den ganzen Text
// nie gemeldet hatten. Die Stil-Obergrenze war dabei nicht der Engpass.

const appSettings = require('./app-settings');

// Zielgrösse eines Stücks (Zeichen Prompt-Text). Ein Stück endet an der ersten
// Absatzgrenze nach dieser Länge; ein Rest unter einem Drittel hängt am letzten.
const CHUNK_TARGET_CHARS = 7000;
// Lesekontext je Seite eines Stücks: höchstens so viele Zeichen, geschnitten an
// einer Absatz-, sonst Satzgrenze (_tail/_head).
const CHUNK_CONTEXT_CHARS = 1500;

/** Ab dieser Länge (Zeichen) wird zerlegt; 0 = nie. Admin: `ai.lektorat_chunk_chars`. */
function chunkThreshold() {
  const n = parseInt(appSettings.get('ai.lektorat_chunk_chars'), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Längen- und Provider-Tor fürs Zerlegen: nur über der Schwelle und nie lokal (der
 * lokale Slim-Pfad prüft am Stück). Claude zerlegt nur im Split — ohne Split bleibt
 * es beim Kombi-Call am Stück. Andere Provider der Cloud-Klasse splitten nie
 * (routes/jobs/lektorat-split.js#splitApplies) und zerlegen trotzdem: ein langer
 * Abschnitt am Stück liest sich auch dort weniger gründlich, und ein lokaler
 * Endpunkt gerät darauf eher in eine Ausgabeschleife. Ob wirklich zerlegt wird,
 * entscheidet chunksFor (zusätzlich mindestens zwei Stücke).
 * @param {number} textLen  Länge des Prompt-Texts
 * @param {{ local?: boolean, split?: boolean, provider?: string }} o
 */
function chunkingApplies(textLen, { local = false, split = false, provider = 'claude' } = {}) {
  const t = chunkThreshold();
  return !local && (split || provider !== 'claude') && t > 0 && textLen > t;
}

/**
 * Die Stücke, in denen dieser Text geprüft wird, oder null = am Stück. SSoT für
 * Lauf (lektoratAnalyze), Job-Ergebnis (`chunked`), Stil-Obergrenze und Signatur
 * (`ck`). Zerlegt ist ein Text nur, wenn chunkText mindestens zwei Stücke liefert:
 * ein einzelner Riesenabsatz über der Schwelle bleibt ein Stück, und ein Stück
 * plus Bewertungs-Pass kostete einen Call mehr für dasselbe Ergebnis.
 * @returns {{ start: number, text: string }[] | null}
 */
function chunksFor(text, opts = {}) {
  const t = String(text || '');
  if (!chunkingApplies(t.length, opts)) return null;
  const chunks = chunkText(t);
  return chunks.length >= 2 ? chunks : null;
}

/**
 * Zerlegt an Absatzgrenzen (`\n\n`, wie htmlToTextForPrompt sie setzt). Jedes
 * Stück ist ein exakter Teilstring: `text.slice(start, start + c.text.length) === c.text`.
 * Ein einzelner Absatz über der Zielgrösse bleibt ein (grösseres) Stück — mitten
 * im Absatz wird nicht geschnitten.
 * @returns {{ start: number, text: string }[]}
 */
function chunkText(text, target = CHUNK_TARGET_CHARS) {
  const src = String(text || '');
  const parts = src.split(/(\n{2,})/);
  const raw = [];
  let cur = '';
  let start = 0;
  let pos = 0;
  for (const p of parts) {
    if (cur.length >= target && !/^\n+$/.test(p)) { raw.push({ start, raw: cur }); start = pos; cur = ''; }
    cur += p;
    pos += p.length;
  }
  if (cur.trim()) {
    if (raw.length && cur.trim().length < target / 3) raw[raw.length - 1].raw += cur;
    else raw.push({ start, raw: cur });
  }
  return raw
    .map(c => ({ start: c.start + (c.raw.length - c.raw.trimStart().length), text: c.raw.trim() }))
    .filter(c => c.text);
}

// Satzende: Satzzeichen, optional schliessendes Anführungszeichen, dann Leerraum.
const SENTENCE_END_RE = /[.!?…][»«"“”'’)]*(?=\s)/g;

// Ende von `s` als Lesekontext: höchstens CHUNK_CONTEXT_CHARS. Geschnitten an der
// ersten Absatzgrenze im Fenster, sonst am ersten Satzanfang, sonst an einem
// Wortanfang — der Kontext beginnt nie mitten im Wort.
function _tail(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  if (t.length <= CHUNK_CONTEXT_CHARS) return t;
  const from = t.length - CHUNK_CONTEXT_CHARS;
  const win = t.slice(from);
  const para = win.indexOf('\n\n');
  if (para >= 0 && win.slice(para).trim()) return win.slice(para).trim();
  SENTENCE_END_RE.lastIndex = 0;
  const sent = SENTENCE_END_RE.exec(win);
  if (sent && win.slice(sent.index + sent[0].length).trim()) return win.slice(sent.index + sent[0].length).trim();
  const ws = win.search(/\s/);
  return (ws >= 0 ? win.slice(ws) : win).trim();
}

// Anfang von `s` als Lesekontext: höchstens CHUNK_CONTEXT_CHARS. Geschnitten an der
// letzten Absatzgrenze im Fenster, sonst am letzten Satzende, sonst an einem Wortende.
function _head(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  if (t.length <= CHUNK_CONTEXT_CHARS) return t;
  // Das Zeichen hinter dem Fenster mitlesen: endet ein Satz genau am Fensterrand,
  // zählt er noch.
  const win = t.slice(0, CHUNK_CONTEXT_CHARS);
  const probe = t.slice(0, CHUNK_CONTEXT_CHARS + 1);
  const para = win.lastIndexOf('\n\n');
  if (para > 0) return win.slice(0, para).trim();
  let end = -1;
  SENTENCE_END_RE.lastIndex = 0;
  for (let m; (m = SENTENCE_END_RE.exec(probe));) {
    if (m.index + m[0].length <= CHUNK_CONTEXT_CHARS) end = m.index + m[0].length;
  }
  if (end > 0) return win.slice(0, end).trim();
  const ws = win.search(/\s\S*$/);
  return (ws > 0 ? win.slice(0, ws) : win).trim();
}

/** Text vor und nach einem Stück desselben Abschnitts, als Lesekontext gekürzt. */
function chunkContext(text, chunk) {
  return {
    before: _tail(text.slice(0, chunk.start)),
    after: _head(text.slice(chunk.start + chunk.text.length)),
  };
}

module.exports = {
  CHUNK_TARGET_CHARS, CHUNK_CONTEXT_CHARS,
  chunkThreshold, chunkingApplies, chunksFor, chunkText, chunkContext,
};
