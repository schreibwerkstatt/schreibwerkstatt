'use strict';

// Verwandtschaftswörter und Rollennamen für die Beziehungsprüfung (../relation-check.js).

// Verwandtschaftswort (ein Token, kleingeschrieben) → Rolle der genannten
// Person gegenüber der anderen.
const KIN_TOKENS = [
  [/^(vater|vaters|väter|vätern|mutter|mütter|müttern|eltern|elternteil|papa|mama|father|fathers|mother|mothers|parent|parents)$/, 'elternteil'],
  [/^(sohn|sohnes|sohns|söhne|söhnen|tochter|töchter|töchtern|son|sons|daughter|daughters)$/, 'kind'],
  [/^(bruder|bruders|brüder|brüdern|schwester|schwestern|brother|brothers|sister|sisters)$/, 'geschwister'],
  [/^(ehemann|ehemanns|ehefrau|gatte|gatten|gattin|husband|wife)$/, 'ehepartner'],
  [/^(schwiegervater|schwiegervaters|schwiegermutter|schwiegereltern|father-in-law|mother-in-law|parents-in-law)$/, 'schwiegerelternteil'],
  [/^(schwiegersohn|schwiegertochter|son-in-law|daughter-in-law)$/, 'schwiegerkind'],
  [/^(schwager|schwagers|schwäger|schwägerin|brother-in-law|sister-in-law)$/, 'schwager'],
  [/^(grossvater|großvater|grossmutter|großmutter|grosseltern|großeltern|opa|oma|grandfather|grandmother|grandparents?)$/, 'grosselternteil'],
  [/^(enkel|enkels|enkelin|enkelkind|enkelkinder|grandson|granddaughter|grandchild|grandchildren)$/, 'enkel'],
  [/^(onkel|tante|uncle|aunt)$/, 'onkel'],
  [/^(neffe|neffen|nichte|nephew|niece)$/, 'neffe'],
];
const kinOf = (tok) => (KIN_TOKENS.find(([re]) => re.test(tok)) || [])[1] || null;

const tokenize = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);

// Rollenfiguren, deren Name ein Verwandtschaftswort trägt («Lillis Mutter»), als
// ganzer Name im Text: Token-Index → fig_id. Das Wort gehört dort zum Namen und sagt
// nichts über das Paar. `id: null`, wenn zwei Figuren gleich heissen.
function roleNames(figRows) {
  const out = new Map();
  for (const f of figRows) {
    const toks = tokenize(String(f.name || '').replace(/\([^)]*\)/g, ' '));
    if (toks.length < 2 || !toks.some(kinOf)) continue;
    const k = toks.join(' ');
    out.set(k, { toks, id: out.has(k) ? null : f.fig_id });
  }
  return [...out.values()];
}
function roleNameSpans(toks, names) {
  const spans = new Map();
  for (const { toks: n, id } of names) {
    for (let i = 0; i + n.length <= toks.length; i++) {
      if (n.every((w, j) => toks[i + j] === w || (j === n.length - 1 && toks[i + j] === w + 's'))) n.forEach((_, j) => spans.set(i + j, id));
    }
  }
  return spans;
}

/** Steht an `i` der Rollenname eines Paar-Endes, vom anderen her benannt («Lillis Vater» an
 *  der Kante Lilli – Lillis Vater)? Dann sagt das Wort doch etwas über dieses Paar. */
function roleNameOfPair(toks, i, spans, a, b) {
  const id = spans.get(i);
  const andere = id === a.fig_id ? b : id === b.fig_id ? a : null;
  if (!andere) return false;
  // Ist auch das andere Ende eine Rollenfigur («Lillis Mutter»), meint «Lillis» eine dritte.
  const namen = new Set([andere.name, andere.kurzname].map(tokenize).filter(n => !n.some(kinOf)).flat().filter(w => w.length >= 3));
  return [toks[i - 1], toks[i - 2]].some(w => w && (namen.has(w) || namen.has(w.replace(/'?s$/, ''))));
}

module.exports = { KIN_TOKENS, kinOf, tokenize, roleNames, roleNameSpans, roleNameOfPair };
