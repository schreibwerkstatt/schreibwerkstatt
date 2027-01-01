'use strict';
// Worker für search_passages: das Muster kommt vom Modell und kann katastrophal
// backtracken ((a|aa)+b auf einem langen Abschnitt). Im Server-Prozess blockierte
// ein einziges `exec` den Event-Loop für alle User; hier beendet der Aufrufer
// (./regex-scan.js) den Worker nach seinem Zeitdeckel.
//
// workerData: { source, texts: string[], keep }
// Je Abschnitt mit Treffern eine Nachricht { t, n, inner, hits: [[index, len, tier]] }
// (t = Index in `texts`) — so kommen die Treffer bis zu einem hängenden Abschnitt
// auch bei Zeitüberschreitung an. `n` zählt alle Treffer, `inner` die im Wortinnern;
// `hits` ist gedeckelt: je Rang `keep` Treffer, ab mehr als `keep` Abschnitten mit
// diesem Rang noch einer — mehr kann die Verteilung (./hit-spread.js) nicht brauchen.
// Am Ende { done: true }.

const { parentPort, workerData } = require('node:worker_threads');

const { source, texts, keep } = workerData;
const re = new RegExp(source, 'gi');
const exact = new RegExp(source, 'y');
const WORD = /[\p{L}\p{N}]/u;

// Rang: 0 = Wortanfang in der Schreibung des Musters, 1 = Wortanfang, 2 = im Wortinnern
// («Ford» in «überfordert»).
function tierOf(text, m) {
  if (m.index > 0 && WORD.test(text[m.index - 1]) && WORD.test(m[0][0] || '')) return 2;
  exact.lastIndex = m.index;
  return exact.test(text) ? 0 : 1;
}

const sections = [0, 0, 0];
for (let t = 0; t < texts.length; t++) {
  const text = texts[t];
  const hits = [];
  const kept = [0, 0, 0];
  let n = 0, inner = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) re.lastIndex++;
    n++;
    const tier = tierOf(text, m);
    if (tier === 2) inner++;
    if (kept[tier] >= (sections[tier] < keep ? keep : 1)) continue;
    kept[tier]++;
    hits.push([m.index, m[0].length, tier]);
  }
  for (let i = 0; i < 3; i++) if (kept[i]) sections[i]++;
  if (n) parentPort.postMessage({ t, n, inner, hits });
}
parentPort.postMessage({ done: true });
