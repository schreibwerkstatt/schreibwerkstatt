'use strict';
// Namensvettern vor dem Zusammenführen trennen (Phase 2). Zwei Einträge mit demselben blossen
// Rufnamen in verschiedenen Kapiteln («Thomas», Vater von Tobias, und «Thomas», Fabios
// Schulfreund) sind meist dieselbe Figur, aber nicht immer. Die Regel in figuren-merge/dedup.js
// führt sie zusammen, solange nichts widerspricht, und füllt dabei leere Felder: der Freund
// erbt Jahrgang und Beziehungen des Vaters.
//
// Fehlt jedes verbindende Indiz, fragt dieser Schritt die KI. Lautet das Urteil «verschieden»,
// bekommt die seltenere Figur das Kapitel als Zusatz («Thomas (Der Nihilist)»), und alles, was
// sie in ihrem Kapitel beim Namen nennt, zieht mit. Jeder spätere Merge vergleicht Namen und
// lässt die beiden damit getrennt.
//
// Nicht kritisch: ohne Urteil (lokales Modell, Setting aus, Call ausgefallen) gilt die Regel.
const { normName, nameTokens } = require('../../../lib/name-normalize');
const { figureEvidence, figureDistinctive, FIGURE_CONTRADICTION } = require('../../../lib/entity-match');
const { updateJob } = require('../shared');
const { isJudgeEnabled, askPairs, judgePairs } = require('./paar-urteil');
const { annotateBeziehungenNames } = require('./figuren-merge');

const PRO_CALL = 24;
const MAX_CALLS = 5;

const _anker = (f) => (f?.katalog_id ? String(f.katalog_id) : null);

function _kapitelVon(f, chunkName) {
  const eigene = (f.kapitel || []).map(k => k?.name ?? k).filter(Boolean);
  return eigene.length ? eigene : (chunkName && chunkName !== 'Gesamtbuch' ? [chunkName] : []);
}

function _indizien(e) {
  return { ...e.f, chapters: e.kapitel, relations: (e.f.beziehungen || []).map(b => normName(b?.name)).filter(Boolean) };
}

// Was zwei gleichnamige Einträge sicher zu einer Figur macht: gleicher Anker, gemeinsames
// Kapitel oder ein unterscheidendes Indiz (Beruf, Geburtsjahr, Beziehung).
function _verbunden(a, b) {
  if (_anker(a.f) && _anker(a.f) === _anker(b.f)) return true;
  const x = _indizien(a), y = _indizien(b);
  if (figureEvidence(x, y) <= FIGURE_CONTRADICTION) return false;
  return a.kapitel.some(k => b.kapitel.includes(k)) || figureDistinctive(x, y) > 0;
}
// Diese Paare hält der Merge selbst auseinander.
function _getrennt(a, b) {
  return !!(_anker(a.f) && _anker(b.f) && _anker(a.f) !== _anker(b.f))
    || figureEvidence(_indizien(a), _indizien(b)) <= FIGURE_CONTRADICTION;
}

const _gewicht = (gruppe) => gruppe.reduce((s, e) => s + (e.f.kapitel || []).reduce((n, k) => n + (k?.haeufigkeit || 1), 0), 0);
const _laenge = (gruppe) => Math.max(...gruppe.map(e => (e.f.beschreibung || '').length));

/** Fragliche Paare: je Rufname die gewichtigste Gruppe (`haupt`) gegen jede andere (`neben`).
 *  Eine Gruppe sind Einträge, die ein Indiz verbindet. Vor- und Nachname zusammen gelten als
 *  Beweis (gleiche Haltung wie der Teilnamen-Merge). Braucht `beziehungen.name`. Rein. */
function namensvetterPaare(chapterFiguren) {
  const proName = new Map();
  (chapterFiguren || []).forEach((c, chunk) => {
    for (const f of (c.figuren || [])) {
      const key = normName(f?.name);
      if (!key || nameTokens(f.name).length !== 1) continue;
      const kapitel = _kapitelVon(f, c.kapitel);
      // Ohne Kapitel ist nicht erkennbar, ob die Einträge auseinanderliegen.
      if (!kapitel.length) continue;
      if (!proName.has(key)) proName.set(key, []);
      proName.get(key).push({ f, chunk, kapitel });
    }
  });
  const paare = [];
  for (const [basis, eintraege] of proName) {
    let gruppen = [];
    for (const e of eintraege) {
      const treffer = gruppen.filter(g => g.some(x => _verbunden(x, e)));
      gruppen = [...gruppen.filter(g => !treffer.includes(g)), [...treffer.flat(), e]];
    }
    if (gruppen.length < 2) continue;
    gruppen.sort((a, b) => (_gewicht(b) - _gewicht(a)) || (_laenge(b) - _laenge(a)));
    const [haupt, ...rest] = gruppen;
    for (const neben of rest) {
      if (neben.some(n => haupt.some(h => _getrennt(h, n)))) continue;
      paare.push({ nr: paare.length + 1, basis, haupt, neben });
    }
  }
  return paare;
}

function _steckbrief(gruppe) {
  const voll = [...gruppe].sort((a, b) => (b.f.beschreibung || '').length - (a.f.beschreibung || '').length);
  const feld = (k) => voll.map(e => e.f[k]).find(Boolean);
  const beziehungen = [...new Set(gruppe.flatMap(e => (e.f.beziehungen || []).filter(b => b?.name).map(b => `${b.name} (${b.typ})`)))];
  return {
    name: voll[0].f.name, typ: feld('typ'), beruf: feld('beruf'), geburtstag: feld('geburtstag'),
    kapitel: [...new Set(gruppe.flatMap(e => e.kapitel))].slice(0, 6).join(', '),
    beziehungen: beziehungen.slice(0, 8).join(', '),
    beschreibung: [feld('beschreibung'), feld('hintergrund')].filter(Boolean).join(' ').slice(0, 500),
  };
}

// Name oder { name } an seiner Stelle umschreiben.
function _umbenannt(ref, basis, neu) {
  if (typeof ref === 'string') return normName(ref) === basis ? neu : ref;
  return ref && normName(ref.name) === basis ? { ...ref, name: neu } : ref;
}

function _trenne(p1, { basis, haupt, neben }) {
  const kapitel = neben[0].kapitel[0];
  const ruf = neben[0].f.name;
  // Klammern im Kapitelnamen («Rückblick (1994)») machten den Zusatz unlesbar (nameQualifier).
  const neu = `${ruf} (${kapitel.replace(/[()]/g, '').replace(/\s+/g, ' ').trim()})`;
  const hauptChunks = new Set(haupt.map(e => e.chunk));
  for (const { f, chunk } of neben) {
    // Nennt derselbe Chunk beide, sagt der blosse Name nicht, wer gemeint ist: dort folgt nur,
    // was die ID trägt.
    const eindeutig = !hauptChunks.has(chunk);
    for (const g of (p1.chapterFiguren[chunk].figuren || [])) for (const bz of (g.beziehungen || [])) {
      if (bz && normName(bz.name) === basis && (eindeutig || String(bz.figur_id) === String(f.id))) bz.name = neu;
    }
    if (eindeutig) {
      for (const [liste, feld] of [['chapterSzenen', 'szenen'], ['chapterOrte', 'orte'], ['chapterSongs', 'songs']]) {
        for (const x of (p1[liste]?.[chunk]?.[feld] || [])) {
          if (Array.isArray(x?.figuren_namen)) x.figuren_namen = x.figuren_namen.map(n => _umbenannt(n, basis, neu));
        }
      }
      for (const a of (p1.chapterAssignments?.[chunk]?.assignments || [])) {
        if (a) a.figur_name = _umbenannt(a.figur_name, basis, neu);
      }
    }
  }
  for (const { f } of neben) {
    f.name = neu;
    if (normName(f.kurzname) === basis) f.kurzname = '';
    // Kennzeichen für die KI-Konsolidierung (Prompt-Hinweis, bindeNamensvettern).
    f.__namensvetter = { basis, kapitel, ruf };
  }
  return neu;
}

/** Gibt abgetrennten Figuren ohne Kurznamen ihren Rufnamen zurück. Erst vor dem Speichern:
 *  vorher führte er sie im Merge wieder zusammen. Ohne ihn gingen ihre Nennungen in ihrem
 *  Kapitel an die Hauptfigur (lib/figure-mentions.js). Mutiert `figuren`. */
function rufnamenZurueck(figuren) {
  for (const f of figuren) if (f.__namensvetter && !f.kurzname) f.kurzname = f.__namensvetter.ruf;
}

/** Verändert die Listen aus Phase 1 (`p1`) an Ort und Stelle; deren Einträge gleicher Position
 *  stammen aus demselben Chunk. Läuft vor P2 und P3, nach der Konsolidierungs-Signatur.
 *  @returns {Promise<number>} Zahl der abgetrennten Figuren */
async function trenneNamensvettern(ctx, p1) {
  const { jobId, bookName, call, tok, log, prompts, sys, effectiveProvider, warnings } = ctx;
  if (!isJudgeEnabled(effectiveProvider)) return 0;
  annotateBeziehungenNames(p1.chapterFiguren);
  const paare = namensvetterPaare(p1.chapterFiguren);
  if (!paare.length) return 0;
  updateJob(jobId, { statusText: 'job.phase.entityMatchJudge' });
  const { verneint, vorgelegt } = await judgePairs(paare, {
    frage: (teil) => askPairs({ call, jobId, tok, sys, prompts, provider: effectiveProvider },
      prompts.buildNamesakeJudgePrompt(bookName, teil.map(p => ({ nr: p.nr, a: _steckbrief(p.haupt), b: _steckbrief(p.neben) })))),
    proCall: PRO_CALL, maxCalls: MAX_CALLS, log, warnings, name: 'Namensvettern', ohneUrteil: 'werden regelbasiert zusammengeführt',
  });
  const neu = verneint.map(p => _trenne(p1, p));
  log.info(`Namensvettern: ${vorgelegt} gleiche Rufnamen ohne verbindendes Indiz geprüft, ${neu.length} als andere Figur getrennt${neu.length ? `: ${neu.join(', ')}` : ''}.`);
  return neu.length;
}

module.exports = { trenneNamensvettern, rufnamenZurueck, namensvetterPaare };
