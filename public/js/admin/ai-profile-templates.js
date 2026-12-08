// Vorlagen für KI-Profile (Provider-Tab, Sub-Tab «Profile»): erprobte Belegungen
// für ein Modell, die beim Anlegen das Formular füllen. Eine Vorlage ist ein
// Startpunkt, keine Verknüpfung — gespeichert wird das Formular, ein späterer
// Wechsel hier ändert bestehende Profile nicht.
//
// Host und API-Key stehen bewusst NIE in einer Vorlage: sie gehören zur
// Installation (welcher LiteLLM, welcher Schlüssel), nicht zum Modell. Leer
// gelassen übernimmt das Profil die Instanz-Einstellung des Provider-Sub-Tabs.
// Formularwerte in der Form von adminAiProfilesMethods (dreiwertige Felder als
// String: '' = global, 'true'/'false' = gesetzt). Label und Notiz als i18n-Key.

export const AI_PROFILE_TEMPLATES = [
  {
    // Qwen 3.8 27B über LiteLLM (LocalAI/llama.cpp dahinter), Basismodell ohne Denk-Alias.
    // Thinking nur auf der Stufe «standard», auf die der Admin Lektorat und Chats legt
    // (Provider → openai-compat → Modellstufen, Instanz-Zuordnung, kein Profilfeld — die
    // Notiz nennt es); alle übrigen Jobs laufen ohne. Gemessen 2026-11-16: ohne Thinking
    // liefen lange Lektorat-Abschnitte in eine Ausgabeschleife bis zum Output-Deckel; mit
    // Thinking und vollen Prompts (Cloud-Klasse) im Gold-Set Recall 88 % statt 52 %, Typ
    // richtig 97 % statt 32 %. Denkbudget 4000: am Alias-Default 2000 brach das Lektorat
    // ab, 8000 kostete ~3× Laufzeit (docs/ai-providers.md). Die Komplettanalyse (Stufe
    // «max») denkt nicht: mit Thinking wurde die Antwort ~50 % länger und riss am Deckel.
    // Zwei parallele Calls: 84 statt 45 Tok/s Gesamtdurchsatz. Fenster 196608 = Slot des
    // Servers und unter 262144, weil die Längenprüfung von LiteLLM strenger zählt als der
    // Qwen-Tokenizer; 32768 = Ausgabe-Limit des LiteLLM-Modells. Klasse lokal (cloud
    // 'false', schlanke Prompts) als Vorbelegung; der Cloud-Schalter bleibt im Formular.
    id: 'qwen38-27b-litellm',
    label: 'admin.profiles.template.qwen38.label',
    notes: 'admin.profiles.template.qwen38.notes',
    form: {
      provider: 'openai-compat',
      model: 'qwen3.8-27b',
      cloud: 'false',
      think: 'false',
      max_parallel: 2,
      context_window: 196608,
      max_tokens_out: 32768,
      tiers: { standard: { think: 'on', reasoning_budget: 4000 } },
    },
  },
];

export function aiProfileTemplate(id) {
  return AI_PROFILE_TEMPLATES.find(t => t.id === id) || null;
}
