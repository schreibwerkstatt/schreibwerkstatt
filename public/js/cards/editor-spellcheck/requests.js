// Die drei Server-Anfragen der Rechtschreibpruefung — Standard fuer den
// Editor-Controller (dort als ueberschreibbare Deps; native Clients reichen
// eigene herein) und den Formularfeld-Controller.
//
// checkText-Ergebnis: `{ matches }`, `{ disabled: true }` (404, Dienst aus)
// oder `{ tooLarge: true }` (413, Text ueber dem Server-Deckel); andere
// HTTP-Fehler werfen `lt_http_<status>`.

export async function checkTextRequest({ text, language, bookId, pageId, signal }) {
  const resp = await fetch('/languagetool/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, language, bookId, pageId }),
    signal,
    credentials: 'same-origin',
  });
  if (resp.status === 404) return { disabled: true };
  if (resp.status === 413) return { tooLarge: true };
  if (!resp.ok) throw new Error('lt_http_' + resp.status);
  const json = await resp.json();
  return { matches: Array.isArray(json.matches) ? json.matches : [] };
}

export async function addWordRequest({ word, bookId, lang }) {
  const resp = await fetch('/dictionary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word, bookId, lang }),
    credentials: 'same-origin',
  });
  return resp.ok;
}

export async function disableRuleRequest({ ruleId, bookId, label }) {
  const resp = await fetch('/languagetool/rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ruleId, bookId, label }),
    credentials: 'same-origin',
  });
  return resp.ok;
}

// 'auto' ist die Sprach-Autoerkennung der Pruefung; im Woerterbuch heisst
// „gilt fuer alle Sprachen" dagegen '*'.
export function dictLang(raw) {
  return (!raw || raw === 'auto') ? '*' : raw;
}
