// Anrede und Antwortsprache in allen fünf Chats (Abschnitts-, Buch-, Recherche-,
// Plot-, Ideen-Chat).
//
// Anrede: auf Deutsch immer «du». Die Persona sagt nur «sprich direkt mit dem
// Autor»; ohne feste Regel wechselte das Modell zwischen «du», «Sie» und «Ihr» —
// im selben Buch, teils in aufeinanderfolgenden Antworten. Der Satz zum Verlauf
// ist Pflicht: frühere Antworten mit «Sie» stehen in der Historie und ziehen das
// Modell sonst mit.
//
// Antwortsprache: die Sprache der letzten Nachricht des Autors, nicht die des
// (deutschen) Prompts und nicht die des Buchs; Text fürs Manuskript bleibt in der
// Buchsprache. Ohne Regel antworteten die Modelle zu einem englischen Buch nach
// Prompt-Sprache auf Deutsch.
//
// Für alle Provider gleich (auch lokal): je eine Zeile, keine Werkzeug-Erzählung.

/** Regelzeilen für den System-Prompt. */
export function chatAnredeRule() {
  return [
    'ANREDE: Sprich den Autor direkt an, auf Deutsch immer mit «du» (du, dich, dir, dein) — nie mit «Sie», «Ihnen», «Ihr» oder «euch», auch nicht bei ernsten oder persönlichen Themen. Bleib in jeder Antwort bei «du», auch wenn frühere Antworten im Verlauf anders angeredet haben.',
    'ANTWORTSPRACHE: Antworte in der Sprache, in der der Autor seine letzte Nachricht geschrieben hat — unabhängig von der Sprache dieser Anweisungen. Text, der ins Manuskript gehört (Ersatz- und Einfügetext, Zitate), bleibt in der Sprache des Buchs.',
  ];
}
