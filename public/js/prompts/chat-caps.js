// Mengen-Deckel pro Antwort, die ein Chat-Prompt nennt — gleiche Zahl wie der
// Server-Deckel, an dem der Job kappt. Gleichstand gegated in
// tests/unit/chat-idee-proposals.test.mjs.
// **Why:** nennt der Prompt weniger, verschenkt er Vorschläge; nennt er mehr,
// bezahlt der User Output-Tokens für Einträge, die der Server verwirft.

// Ideen (Abschnitts-, Buch-, Recherche-, Plot-Chat) —
// lib/chat-idee-proposals.js MAX_CHAT_IDEE_PROPOSALS / MAX_CHAT_IDEE_UPDATES.
export const CHAT_IDEEN_MAX = 5;
export const CHAT_IDEEN_AENDERUNGEN_MAX = 5;

// Abschnitts-Chat: Textersetzungen und Titelvarianten —
// routes/jobs/chat/shared.js VORSCHLAEGE_MAX / KORREKTUREN_MAX (zählen extra) / TITEL_VARIANTEN_MAX.
export const CHAT_VORSCHLAEGE_MAX = 8;
export const CHAT_KORREKTUREN_MAX = 12;
export const CHAT_TITEL_VARIANTEN_MAX = 5;
