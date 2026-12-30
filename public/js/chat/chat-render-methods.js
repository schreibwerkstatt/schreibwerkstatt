// Darstellung der Chat-Antworten, die alle fünf Chats teilen: Markdown mit
// `__i18n:`-Auflösung, Token-Plakette samt Aufschlüsselung und Fortschrittszeile.
// Unabhängig von der Chat-Konfiguration — chat-base.js#makeChatMethods mischt sie ein.
import { fmtTok, renderChatMarkdown, loadChatMarkdown, chatMarkdownReady } from '../utils.js';
import { passageFromView } from '../ablage/ablage-html.js';
import { stashPassage } from '../ablage/ablage-list.js';
import { runningJobStatus } from '../cards/job-helpers.js';

export const chatRenderMethods = {
  // Server-persistierte Fallback-Nachrichten werden als `__i18n:key__` gespeichert
  // und beim Rendern in die aktuelle Locale aufgelöst (siehe CLAUDE.md, i18n-Regel).
  _renderChatMarkdown: function (text) {
    this._chatMarkdownDep();
    const match = /^__i18n:([a-zA-Z0-9_.-]+)__$/.exec(text || '');
    return renderChatMarkdown(match ? window.__app.t(match[1]) : text);
  },

  // markdown-it lädt beim ersten Rendern nach; bis dahin liefert
  // renderChatMarkdown escapten Klartext. Das Lesen von `_chatMdReady` bindet
  // jedes x-html daran, das Setzen nach dem Laden rendert die Antworten neu.
  _chatMdReady: false,
  _chatMarkdownDep: function () {
    if (this._chatMdReady) return;
    if (chatMarkdownReady()) { queueMicrotask(() => { this._chatMdReady = true; }); return; }
    loadChatMarkdown().then(() => { this._chatMdReady = true; }).catch(() => {});
  },

  // «Antwort in Ablage kopieren» (docs/ablage.md): die ganze Antwort, wie sie dasteht.
  // Eine markierte Stelle geht über das Menü an der Markierung (chat-idee-selection.js).
  _chatCanStash: function (msg) {
    return !!window.__app?.canEdit?.() && !!msg?.content && !/^__i18n:/.test(msg.content);
  },
  _chatToStash: async function (msg) {
    if (msg._stashBusy) return;
    msg._stashBusy = true;
    try {
      await loadChatMarkdown().catch(() => {});
      const html = this._renderResearchAnswer ? this._renderResearchAnswer(msg) : this._renderChatMarkdown(msg.content);
      await stashPassage(passageFromView(html));
    } finally {
      msg._stashBusy = false;
    }
  },

  // `tokens_in` ist cache-INKLUSIV (input + cache_read + cache_creation, siehe
  // lib/ai/claude.js) und im agentischen Pfad zusätzlich über alle Tool-Iterationen
  // aufsummiert. Ohne den Cache-Anteil liest sich die Zahl wie voll bezahlter Input,
  // obwohl der gelesene Cache nur ein Zehntel des Tarifs kostet — darum die Quote
  // sichtbar am Badge, die vollständige Aufschlüsselung im title.
  _chatTokenInfo: function (msg) {
    if (!msg.tokens_in && !msg.tokens_out) return '';
    const tokIn = msg.tokens_in || 0;
    const cached = msg.cache_read_in || 0;
    const tpsPart = msg.tps ? `, ${Math.round(msg.tps)} tok/s` : '';
    const cachePart = (tokIn > 0 && cached > 0)
      ? `, ${window.__app.t('chat.tokenCacheShare', { pct: Math.round((cached / tokIn) * 100) })}`
      : '';
    return `↑${fmtTok(tokIn)} ↓${fmtTok(msg.tokens_out || 0)}${cachePart}${tpsPart}`;
  },

  // Vollständige Input-Aufschlüsselung als title (Hover) — die drei Posten haben
  // drei verschiedene Tarife (frisch 1x, Cache-Schreiben 1.25x, Cache-Lesen 0.1x).
  _chatTokenTitle: function (msg) {
    const tokIn = msg.tokens_in || 0;
    if (!tokIn) return '';
    const cached  = msg.cache_read_in || 0;
    const written = msg.cache_creation_in || 0;
    const fresh   = Math.max(0, tokIn - cached - written);
    if (!cached && !written) return '';
    const t = (k, p2) => window.__app.t(k, p2);
    return [
      t('chat.tokenBreakdownTotal',  { n: fmtTok(tokIn) }),
      t('chat.tokenBreakdownFresh',  { n: fmtTok(fresh) }),
      t('chat.tokenBreakdownWrite',  { n: fmtTok(written) }),
      t('chat.tokenBreakdownRead',   { n: fmtTok(cached) }),
    ].join(', ');
  },

  // Status-HTML für laufende Jobs — Fortschrittszeile aller Chats
  // (startPollLocal#onProgress).
  // cacheReadIn (optional): Cache-Anteil der bisher gezählten Input-Tokens; im
  // agentischen Tool-Loop wächst tokensIn pro Iteration um den ganzen Präfix.
  _runningJobStatus: function (statusText, tokIn, tokOut, maxTokOut, progress, tokPerSec, statusParams, cacheReadIn) {
    return runningJobStatus(
      (k, p2) => window.__app.t(k, p2),
      statusText, tokIn, tokOut, maxTokOut, progress, tokPerSec, statusParams, cacheReadIn,
    );
  },
};
