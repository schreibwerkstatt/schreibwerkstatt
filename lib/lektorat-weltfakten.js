'use strict';
// Welt-Fakten als Prüfgrundlage für EINEN Abschnitt — Auswahl für das Abschnitts-
// Lektorat (Typen «weltfakt» und «soziolekt», routes/jobs/lektorat-page.js) und den
// Welt-Block des Abschnitts-Chats. Rein (keine DB): der Aufrufer lädt die Fakten einmal
// über db/world-facts.js#listWorldFacts({ withChapterIds: true }).
//
// Auswahl:
//   welt       — alle Kategorien ausser «soziolekt». Ein Fakt ist relevant, wenn sein
//                Subjekt im Abschnitt vorkommt (stärker) oder er am Kapitel hängt.
//   soziolekte — Sprechweise der Figuren, die im Abschnitt vorkommen: Feld der Figur, sonst
//                Kategorie «soziolekt» (Regel: lib/lektorat-soziolekt.js).
// Fakten, deren Fundstelle DIESER Abschnitt ist (`seite`), fallen weg: ein Widerspruch
// zum eigenen, früher extrahierten Stand ist eine Überarbeitung, kein Fehler.
//
// Mit `pages` (Seitenliste des Buchs) trägt jeder Fakt zusätzlich seine Fundstelle (`seite`), deren
// Lage zum geprüften Abschnitt (`lage`: vorher | nachher) und `veraltet`: seit seiner
// Erhebung wurde ein ANDERER Abschnitt geändert, dort kann ein Wechsel erzählt sein, den
// der Index nicht kennt. Vom Autor gepflegte Fakten (`manuell`) gelten nie als veraltet.
//
// Gedeckelt (Anzahl + Zeichen), damit ein faktenreiches Kapitel den Prompt nicht flutet.

const { subjectParts, containsWord } = require('./world-fact-subject');
const { selectSoziolekte, MAX_SOZIOLEKT } = require('./lektorat-soziolekt');

const MAX_WELT = 40;
const MAX_WELT_CHARS = 4000;

function _norm(s) {
  return String(s || '').normalize('NFC').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();
}

// Kommt das Subjekt im Text vor? Als ganzes Wort (lib/world-fact-subject.js#containsWord),
// geprüft für das ganze Subjekt und jeden Teil eines Paar-Subjekts («Stefan» aus «Renate
// und Stefan»); je Teil sonst sein erstes Wort, wenn es nach einem Eigennamen aussieht
// (gross, ≥ 4 Zeichen: «Rudolf» aus «Rudolf Farner»).
function _subjektImText(subjekt, textNorm) {
  return subjectParts(subjekt).some((part) => {
    const s = _norm(part);
    if (s.length < 3) return false;
    if (containsWord(textNorm, s)) return true;
    const first = part.split(/\s+/)[0] || '';
    return first !== part && first.length >= 4 && /^\p{Lu}/u.test(first) && containsWord(textNorm, _norm(first));
  });
}

// Fundstelle und Stand eines Fakts gegen die Seitenliste. Rückgabe trägt nur, was
// zutrifft — fehlt alles, bleiben Prompt-Zeile und Cache-Signatur unverändert.
function _makeHerkunft(pages, pageId) {
  if (!pages?.length) return () => ({});
  const isSelf = (p) => String(p.id) === String(pageId);
  const selfIdx = pages.findIndex(isSelf);
  const idxByName = new Map(); // Name → Index, mehrdeutig → null
  let juengste = -Infinity;    // jüngste Änderung eines anderen Abschnitts
  pages.forEach((p, i) => {
    const name = _norm(p.name);
    idxByName.set(name, idxByName.has(name) ? null : i);
    const t = isSelf(p) ? NaN : Date.parse(p.updated_at);
    if (t > juengste) juengste = t;
  });
  return (f) => {
    const idx = f.seite ? idxByName.get(_norm(f.seite)) : null;
    return {
      ...(f.seite ? { seite: f.seite } : {}),
      ...(idx != null && selfIdx >= 0 ? { lage: idx < selfIdx ? 'vorher' : 'nachher' } : {}),
      ...(!f.manuell && juengste > Date.parse(f.updated_at) ? { veraltet: true } : {}),
    };
  };
}

/**
 * @param {object} args
 *   facts      listWorldFacts(..., { withChapterIds: true }); mit `pages` auch withManual
 *   figuren    aktive Figuren mit Sprechweise (db/figures/voices.js#listFigureVoices)
 *   chapterId  Kapitel des Abschnitts (oder null)
 *   text       Klartext des Abschnitts
 *   pageName   Name des Abschnitts (Fakten mit dieser Fundstelle fallen weg)
 *   pageId     ID des Abschnitts (nur mit `pages`)
 *   pages      Seitenliste in Buchreihenfolge ({ id, name, updated_at }) oder null
 * @returns {{ welt: Array<{kategorie,subjekt,fakt,seite?,lage?,veraltet?}>, soziolekte: Array<{subjekt,fakt}> }}
 */
function selectPageWorldFacts({ facts, figuren = [], chapterId = null, text = '', pageName = '', pageId = null, pages = null }) {
  const herkunft = _makeHerkunft(pages, pageId);
  const textNorm = _norm(text);
  const page = _norm(pageName);
  const welt = [];
  const soziolekte = [];
  (facts || []).forEach((f, i) => {
    if (!f?.fakt) return;
    if (page && _norm(f.seite) === page) return;
    const imText = !!f.subjekt && _subjektImText(f.subjekt, textNorm);
    if (f.kategorie === 'soziolekt') {
      if (imText) soziolekte.push({ subjekt: f.subjekt, fakt: f.fakt });
      return;
    }
    const imKapitel = chapterId != null && (f.chapter_ids || []).some(id => String(id) === String(chapterId));
    const score = (imText ? 2 : 0) + (imKapitel ? 1 : 0);
    if (score) welt.push({ i, score, kategorie: f.kategorie, subjekt: f.subjekt || null, fakt: f.fakt, f });
  });
  welt.sort((a, b) => b.score - a.score || a.i - b.i);
  const out = [];
  let chars = 0;
  for (const w of welt) {
    if (out.length >= MAX_WELT) break;
    const len = (w.subjekt || '').length + w.fakt.length + 4;
    // Zu lang für den Rest: überspringen — ein kürzerer Fakt dahinter passt noch.
    if (out.length && chars + len > MAX_WELT_CHARS) continue;
    chars += len;
    out.push({ kategorie: w.kategorie, subjekt: w.subjekt, fakt: w.fakt, ...herkunft(w.f) });
  }
  return {
    welt: out,
    soziolekte: selectSoziolekte({ figuren, facts: soziolekte, text }),
  };
}

module.exports = { selectPageWorldFacts, MAX_WELT, MAX_WELT_CHARS, MAX_SOZIOLEKT };
