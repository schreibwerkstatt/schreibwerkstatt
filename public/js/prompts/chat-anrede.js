// Anrede des Autors in allen fünf Chats (Abschnitts-, Buch-, Recherche-, Plot-,
// Ideen-Chat): auf Deutsch immer «du». Die Persona sagt nur «sprich direkt mit
// dem Autor»; ohne feste Regel wechselte das Modell zwischen «du», «Sie» und
// «Ihr» — im selben Buch, teils in aufeinanderfolgenden Antworten. Der Satz zum
// Verlauf ist Pflicht: frühere Antworten mit «Sie» stehen in der Historie und
// ziehen das Modell sonst mit.
//
// Für alle Provider gleich (auch lokal): eine Zeile, keine Werkzeug-Erzählung.

/** Regelzeilen für den System-Prompt. */
export function chatAnredeRule() {
  return [
    'ANREDE: Sprich den Autor direkt an, auf Deutsch immer mit «du» (du, dich, dir, dein) — nie mit «Sie», «Ihnen», «Ihr» oder «euch», auch nicht bei ernsten oder persönlichen Themen. Bleib in jeder Antwort bei «du», auch wenn frühere Antworten im Verlauf anders angeredet haben.',
  ];
}
