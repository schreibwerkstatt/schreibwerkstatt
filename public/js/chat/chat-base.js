// Gemeinsame Chat-Logik aller fünf Chat-Karten (docs/chats.md).
// makeChatMethods liefert ein Methoden-Objekt, das in eine Card gespreadet wird.
// `this` ist die Card; Root-Zugriffe laufen über window.__app. Der Root setzt
// die showXxxCard-Flag, die Card reagiert per $watch und ruft onVisible().

import { escHtml, fetchJson, sendJson } from '../utils.js';
import { startPoll } from '../cards/job-helpers.js';
import { tFetchError, jobErrorText } from '../i18n.js';
import { toolLogMethods } from './tool-log-methods.js';
import { makeOpenSession, makeStartNewSession } from './chat-new-session.js';
import { makeRunGuard } from './chat-run-guard.js';
import { makeDraftMethod, makeToggleMethod } from './chat-draft.js';
import { uuid } from '../utils/uuid.js';
import { addChatAdapters } from './chat-adapters.js';
import { addChatLive } from './chat-live.js';
import { chatRenderMethods } from './chat-render-methods.js';
import { scrollChatToBottom } from './chat-scroll.js';

// Status-Zeile der Chat-Karten (landet per x-html): Text immer escapen.
// kind: 'muted' (Hinweis) | 'error'.
function statusHtml(kind, text) {
  return `<span class="${kind}-msg">${escHtml(text)}</span>`;
}

export function makeChatMethods(cfg) {
  const p = cfg.props;
  const L = cfg.label; // 'Chat', 'BookChat', 'ResearchChat', 'PlotChat' oder 'IdeenChat'
  // Generationszähler: `reset${L}` zählt hoch, jeder async Pfad merkt sich den
  // Stand vor dem ersten `await` und verwirft seine Antwort, wenn inzwischen ein
  // Reset (Buch-/Seitenwechsel, Karte zu) lief — sonst schreibt eine späte
  // Response das alte Buch/die alte Seite in die frisch geleerte Karte.
  const GEN = p.gen || `_${L[0].toLowerCase()}${L.slice(1)}Gen`;
  const gen = (ctx) => ctx[GEN] || 0;
  // Lade-Token: jeder loadSession-Aufruf zieht eine neue Nummer; nur die Antwort
  // des JÜNGSTEN Aufrufs wird übernommen. Zwei schnelle Klicks im Verlauf liessen
  // sonst die langsamere Antwort gewinnen. `LOAD_TARGET` ist die zuletzt
  // angeforderte Session, solange ihr Laden läuft — `viewing()` des Pollers fragt
  // danach, damit ein Job-Ende nicht in ein Gespräch zurückholt, das der User
  // gerade verlässt.
  const LOAD_SEQ = `_${L[0].toLowerCase()}${L.slice(1)}LoadSeq`;
  const LOAD_TARGET = `_${L[0].toLowerCase()}${L.slice(1)}LoadTarget`;
  const shownSession = (ctx) => (ctx[LOAD_TARGET] != null ? ctx[LOAD_TARGET] : ctx[p.sessionId]);
  // Alle anderen Wege, die die sichtbare Session setzen (Neu, Reset), entwerten
  // ein noch laufendes Laden.
  const supersedeLoads = (ctx) => { ctx[LOAD_SEQ] = (ctx[LOAD_SEQ] || 0) + 1; ctx[LOAD_TARGET] = null; };
  // Text eines Sendens, das fehlschlug, während der User schon ein anderes
  // Gespräch offen hatte: `{ sessionId, text }`. Er gehört seinem Gespräch und
  // kommt erst beim Zurückkehren dorthin ins Eingabefeld (loadSession) — im
  // fremden Gespräch ginge er beim nächsten Senden an die falsche Stelle.
  const FAILED_DRAFT = `_${L[0].toLowerCase()}${L.slice(1)}FailedDraft`;
  const FAILED_EXTRA = `${FAILED_DRAFT}Extra`; // Zusatzfelder dazu: { sessionId, text, extra }
  // Sperre + Hinweis, wenn ein Lauf in einem ANDEREN Gespräch die Karte belegt.
  const guard = makeRunGuard({ p, statusHtml });

  // Laeuft für Session `id` ein Job dieses Chats? Aus dem globalen Job-Snapshot
  // (Alpine.store('jobs').jobQueueItems, Dedup-ID = Session-ID) — kennt auch Läufe
  // aus einem anderen Tab/Gerät oder einem früheren Besuch, die diese Karte nicht pollt.
  const runningInQueue = (id) => {
    if (id == null) return false;
    const items = (typeof Alpine !== 'undefined' && Alpine.store?.('jobs')?.jobQueueItems) || [];
    return items.some(j => j.type === cfg.activeJobType && String(j.dedupId) === String(id)
      && (j.status === 'queued' || j.status === 'running'));
  };

  // ── Interne Helfer (Aufruf via .call(this)) ──────────────────────────────

  async function loadSessions() {
    // `canOpen` = Vorbedingung von `sessionsUrl`; der Refresh läuft auch nach
    // einem Job-Ende, wenn der User die Seite längst verlassen hat.
    if (!cfg.canOpen(this)) return;
    const g = gen(this);
    try {
      const rows = await fetchJson(cfg.sessionsUrl(this));
      if (gen(this) !== g) return;
      this[p.sessions] = rows;
      if (cfg.onSessionsChanged) cfg.onSessionsChanged.call(this);
    } catch (e) {
      console.error(`[load${L}Sessions]`, e);
    }
  }

  // Titel, der nach dem Job-Ende entsteht: Historie mit wachsendem Abstand neu laden,
  // bis die Session einen Titel trägt. Die Summe deckt das Zeitlimit des Titel-Calls
  // (60 s, routes/jobs/chat-title.js#TITLE_TIMEOUT_MS); scheitert er, bleibt die
  // Vorschau stehen. Buch-/Kontextwechsel (gen) beendet das Nachladen.
  const TITLE_RETRY_MS = [2000, 4000, 8000, 16000, 32000];
  function awaitPendingTitle(sessionId, attempt = 0) {
    if (attempt >= TITLE_RETRY_MS.length) return;
    const g = gen(this);
    setTimeout(async () => {
      if (gen(this) !== g) return;
      await loadSessions.call(this);
      const row = (this[p.sessions] || []).find(s => s.id === sessionId);
      if (gen(this) !== g || !row || row.title) return;
      awaitPendingTitle.call(this, sessionId, attempt + 1);
    }, TITLE_RETRY_MS[attempt]);
  }

  // `jumpToMsgId`: Treffer der Verlaufssuche (chat-history-search.js) — statt ans
  // Ende scrollt die Karte zu dieser Nachricht und hebt sie hervor (`_hitMsgId`).
  async function loadSession(sessionId, { jumpToMsgId = null } = {}) {
    const g = gen(this);
    const token = (this[LOAD_SEQ] || 0) + 1;
    this[LOAD_SEQ] = token;
    this[LOAD_TARGET] = sessionId;
    const superseded = () => gen(this) !== g || this[LOAD_SEQ] !== token;
    try {
      // Session-Payload und Active-Job-Check parallel (beide idempotent).
      const wantActiveCheck = !this[p.pollTimer] && !this[p.loading];
      const [data, active] = await Promise.all([
        fetchJson('/chat/session/' + sessionId),
        wantActiveCheck
          ? fetchJson(`/jobs/active?type=${cfg.activeJobType}&book_id=${sessionId}`)
              .catch((e) => { console.error(`[load${L}Session] active-job check:`, e); return null; })
          : Promise.resolve(null),
      ]);
      if (superseded()) return;
      this[LOAD_TARGET] = null;
      this[p.sessionId] = data.id;
      this[p.messages] = data.messages || [];
      guard.clear();
      this[p.status] = '';
      this._hitMsgId = jumpToMsgId;
      const failed = this[FAILED_DRAFT];
      if (failed && failed.sessionId === data.id) {
        this[FAILED_DRAFT] = null;
        if (!String(this[p.input] || '').trim()) this[p.input] = failed.text;
      }
      if (cfg.onAfterSessionLoad) cfg.onAfterSessionLoad.call(this);
      this.$nextTick(() => scrollToBottom.call(this));

      if (active && active.jobId) {
        this[p.loading] = true;
        startPollLocal.call(this, active.jobId);
      } else if (this[p.loading] && this[p.runningSessionId] !== data.id) {
        // Es läuft ein Job — aber für ein anderes Gespräch. Ohne diesen
        // Hinweis steht die gesperrte Eingabe hier unerklärt da: die
        // Ladeanzeigen hängen an der laufenden Session, nicht an der Karte.
        guard.elsewhereStatus.call(this);
      }
    } catch (e) {
      if (!superseded()) this[LOAD_TARGET] = null;
      console.error(`[load${L}Session]`, e);
    }
  }

  const startNewSession = makeStartNewSession({ cfg, gen, loadSessions, supersedeLoads, runGuard: guard });

  // Ein Lauf gehört der Session, für die er gestartet wurde — nicht der Karte.
  // `viewing()` entscheidet deshalb bei jeder Anzeige und jedem Reload, ob das
  // gerade sichtbare Gespräch überhaupt gemeint ist. Ohne diese Unterscheidung
  // zeigt ein während des Laufs geöffnetes früheres Gespräch Progressbar,
  // Skelett und Token-Status (liest sich als „dieses Gespräch wird bearbeitet")
  // und `onDone` zieht den User am Ende ungefragt dorthin zurück, wo er
  // weggeklickt hat.
  function startPollLocal(jobId, sessionId = this[p.sessionId]) {
    // Ohne Session (Reset zwischen Senden und Job-Start): nichts anzeigen, nichts pollen.
    if (sessionId == null) { finishRun.call(this); return; }
    const root = window.__app;
    const g = gen(this);
    guard.clear();
    this[p.runningSessionId] = sessionId;
    const viewing = () => shownSession(this) === sessionId;
    // Erst jetzt (nach dem POST bzw. Active-Check) erscheinen Fortschrittsbalken
    // und Lade-Skelett; der Scroll beim Senden/Laden lief davor.
    if (viewing()) this.$nextTick(() => scrollToBottom.call(this));
    // Nach einem Reset gehört der Poller zu einer Karte, die es so nicht mehr
    // gibt: jeder Callback bricht dann ab (der Stream kann noch einen Tick
    // nachschieben, obwohl der Timer schon weg ist).
    const stale = () => gen(this) !== g;
    const finish = () => finishRun.call(this);
    startPoll(this, {
      timerProp: p.pollTimer,
      ...(p.progress ? { progressProp: p.progress } : {}),
      jobId,
      onProgress: (job) => {
        if (stale()) return;
        // Den Fortschritt traegt in diesem Fall die Zeile in der Historie.
        if (!viewing()) { guard.elsewhereStatus.call(this); return; }
        this[p.status] = this._runningJobStatus(job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut, job.progress, job.tokensPerSec, job.statusParams, job.cacheReadIn);
        // Werkzeug-Verlauf des laufenden Turns (agentische Chats, GET /jobs/:id → liveTools).
        this._liveToolLog = Array.isArray(job.liveTools) && job.liveTools.length
          ? { tool_calls: job.liveTools, tool_rounds: job.liveRounds || [] }
          : null;
      },
      // Job verschwunden (Server-Neustart, Aufräumen): Server-Stand zeigen und
      // sagen, warum keine Antwort kam — sonst bricht der Lauf wortlos ab.
      onNotFound: async () => {
        if (stale()) return;
        finish();
        if (!viewing()) { await loadSessions.call(this); return; }
        await loadSession.call(this, sessionId);
        if (!stale() && viewing()) this[p.status] = statusHtml('muted', root.t('chat.runLost'));
      },
      onError: async (job) => {
        if (stale()) return;
        // startPoll räumt den Timer schon; doppelt räumen schützt vor hängendem
        // `loading=true` (weder „Neue Session" noch Senden möglich).
        if (this[p.pollTimer]) { clearInterval(this[p.pollTimer]); this[p.pollTimer] = null; }
        finish();
        if (p.pendingRefresh) this[p.pendingRefresh] = false;
        // Abgebrochen ist kein Fehler: der User hat es selbst ausgelöst — neutraler
        // Hinweis statt rotem „Fehler: Abgebrochen". Die Frage steht danach ohne
        // Antwort im Verlauf (Server-Stand, wie beim Fehler).
        if (job.status === 'cancelled') {
          if (viewing()) {
            try { await loadSession.call(this, sessionId); }
            catch (e) { console.error(`[${L} onCancel reload]`, e); }
            if (stale() || !viewing()) return;
            this[p.status] = statusHtml('muted', root.t('job.cancelled'));
          } else {
            await loadSessions.call(this);
          }
          return;
        }
        const errLabel = jobErrorText(job);
        if (!viewing()) {
          // Zeigen, aber nicht dem sichtbaren Gespräch anhängen (Lauf lief woanders).
          this[p.status] = statusHtml('error', root.t('chat.errorElsewhere', { msg: errLabel }));
          await loadSessions.call(this);
          return;
        }
        const errHtml = statusHtml('error', root.t('common.errorColon') + errLabel);
        // Server-State neu laden: User-Msg ist serverseitig persistiert
        // (_handleChatPost), Assistant-Msg fehlt. Optimistischer Stub wird durch
        // Server-Stand ersetzt; danach kann der User eine neue Session starten
        // oder eine neue Nachricht senden. loadSession setzt intern status='',
        // Fehler-HTML deshalb DANACH setzen.
        try { await loadSession.call(this, sessionId); }
        catch (e) { console.error(`[${L} onError reload]`, e); }
        // Reset während des Nachladens: die Karte gehört nicht mehr zu diesem Lauf.
        // Anderes Gespräch inzwischen offen: Fehler als «anderswo» zeigen.
        if (stale()) return;
        if (!viewing()) {
          this[p.status] = statusHtml('error', root.t('chat.errorElsewhere', { msg: errLabel }));
          return;
        }
        // Agentische Chats legen Grund + Teil-Verlauf an die Frage
        // (`context_info.run_failed`, chat-run-failed.html) — derselbe Text oben als
        // Status stünde doppelt und schöbe den Verlauf nach dem Scroll ans Ende
        // nach unten, «Erneut fragen» rutschte unter den Rand.
        const msgs = this[p.messages] || [];
        const last = msgs[msgs.length - 1];
        if (!(last?.role === 'user' && last.context_info?.run_failed)) this[p.status] = errHtml;
        this.$nextTick(() => scrollToBottom.call(this));
      },
      onDone: async (job) => {
        if (stale()) return;
        finish();
        // Nur nachladen, wenn der User noch in diesem Gespräch steht — sonst
        // wäre das ein Sprung weg von dem, was er gerade liest.
        if (viewing()) await loadSession.call(this, sessionId);
        // Die Historie dagegen IMMER: der abgeschlossene Lauf gehört mit
        // frischem Titel und Zeitstempel an die Spitze der Liste, egal wo der
        // User gerade steht. Darum hier und nicht in den einzelnen Chat-Configs.
        await loadSessions.call(this);
        if (cfg.onPollDone) await cfg.onPollDone.call(this);
        // KI-Titel wird nur auf der ersten Runde generiert und kommt im Job-Result
        // zurück. In die Sessions-Liste übernehmen, damit der History-Eintrag
        // sofort den Titel statt der Vorschau zeigt.
        const newTitle = job?.result?.sessionTitle;
        if (newTitle && Array.isArray(this[p.sessions])) {
          const row = this[p.sessions].find(s => s.id === sessionId);
          if (row) row.title = newTitle;
        }
        // Erzeugt der Job den Titel erst nach seinem Ende (Abschnitts-Chat,
        // `titlePending`), die Historie nachladen, bis er da ist.
        if (!newTitle && job?.result?.titlePending) awaitPendingTitle.call(this, sessionId);
      },
    });
  }

  // Lauf-State der Karte räumen: Job-Ende, Fehler, Löschen der laufenden Session.
  function finishRun() {
    guard.clear();
    this[p.loading] = false;
    this._liveToolLog = null;
    if (p.progress) this[p.progress] = 0;
    this[p.runningSessionId] = null;
    this[p.status] = '';
  }

  // Mit Suchtreffer (`_hitMsgId`) bleibt die Ansicht auf ihm stehen (auch beim
  // Öffnen der Karte); Senden und neue Session heben das auf.
  function scrollToBottom() {
    scrollChatToBottom(cfg.scrollElId, () => this._hitMsgId);
  }

  let waitingGen = null; // Senden, das auf ein Gespräch wartet: ein zweites Enter zählt nicht

  const { onVisible, ensureSession } = makeOpenSession({ cfg, gen, showCard, startNewSession, loadSession, loadTarget: (ctx) => ctx[LOAD_TARGET] });

  async function showCard() { // Karte/Panel geöffnet
    if (!cfg.canOpen(this) || await m[`_take${L}Jump`].call(this)) return;
    await loadSessions.call(this);
    if (this[p.sessions].length === 0) {
      await startNewSession.call(this);
    } else if (!this[p.sessionId]) {
      await loadSession.call(this, this[p.sessions][0].id);
    } else {
      await m[`_sync${L}Shown`].call(this); // seit dem Schliessen anderswo weitergeführt?
    }
    this.$nextTick(() => scrollToBottom.call(this));
  }

  // ── Öffentliche Methoden ────────────────────────────────────────────────

  const m = {};

  m[`_onVisible${L}`] = async function () { return onVisible.call(this); };

  m[`startNew${L}Session`] = function () { return startNewSession.call(this); };
  m[`load${L}Sessions`]    = function () { return loadSessions.call(this); };
  m[`load${L}Session`]     = function (id, opts) { return loadSession.call(this, id, opts); };

  // Vorbereitete Nachricht in einer NEUEN Session — das Muster ALLER Übergaben
  // zwischen Oberflächen (chat-draft.js; docs/chats.md).
  m[`prepare${L}Draft`] = makeDraftMethod({
    props: p, loadSessions, startNewSession, gen, inputSelector: cfg.inputSelector,
    failStatus: () => statusHtml('error', window.__app.t('chat.draftNoSession')),
  });
  // Panel neben einer Werkstatt auf-/zuklappen (`cfg.board`: Plot, Ideen, Recherche; board-chat.js).
  if (cfg.board) m[`toggle${L}`] = makeToggleMethod({ board: cfg.board, onVisible, inputSelector: cfg.inputSelector });

  m[`delete${L}Session`] = async function (id) {
    const root = window.__app;
    const g = gen(this);
    try {
      // fetchJson prüft `ok`: ein 403/500 darf die Session nicht aus der
      // Liste nehmen, die serverseitig noch existiert.
      await fetchJson('/chat/session/' + id, { method: 'DELETE' });
    } catch (e) {
      console.error(`[delete${L}Session]`, e);
      if (gen(this) === g) {
        this[p.status] = statusHtml('error', root.t('common.errorColon') + tFetchError(e));
      }
      return;
    }
    if (gen(this) !== g) return;
    // Der Poller gehört dem laufenden Gespräch, nicht dem sichtbaren: nur
    // stoppen, wenn genau DESSEN Session gelöscht wurde — dann aber auch den
    // Lauf-State räumen, sonst bleibt die Eingabe gesperrt (`loading`).
    if (this[p.runningSessionId] === id) {
      if (this[p.pollTimer]) { clearInterval(this[p.pollTimer]); this[p.pollTimer] = null; }
      finishRun.call(this);
    }
    this[p.sessions] = this[p.sessions].filter(s => s.id !== id);
    if (cfg.onSessionsChanged) cfg.onSessionsChanged.call(this);
    if (this[p.sessionId] === id) {
      this[p.sessionId] = null;
      this[p.messages] = [];
      try {
        if (this[p.sessions].length > 0) {
          await loadSession.call(this, this[p.sessions][0].id);
        } else {
          await startNewSession.call(this);
        }
      } catch (e) {
        console.error(`[delete${L}Session] reload`, e);
      }
    }
  };

  // `opts.retryOf`: ID der unbeantworteten Frage, die diese Nachricht ersetzt
  // («Erneut fragen», retryOpen<L>Question) — der Server löscht sie vor dem Insert.
  // `opts.text`/`opts.extra`: Frage und Zusatzfelder eines Sendens, das auf sein
  // Gespräch gewartet hat (nur der Selbstaufruf unten).
  m[`send${L}Message`] = async function (opts) {
    const { retryOf = null, text = null, extra: heldExtra = null } = (opts && typeof opts === 'object' && !(opts instanceof Event)) ? opts : {};
    const root = window.__app;
    // Ein anderes Gespräch lädt oder entsteht gerade: die Frage gehört dorthin, nicht ins alte.
    const target = this[LOAD_TARGET], open = this[p.sessionId];
    const neu = this[`_new${L}SessionInFlight`];
    const making = neu?.gen === gen(this) && neu.id == null ? neu : null;
    const away = !!open && (!!making || (target != null && Number(target) !== Number(open)));
    if (away && retryOf) return;
    // Nachtrag: ersetzt den Lauf, den die Karte für DIESES Gespräch pollt
    // (chat/shared.js#_handleChatPost). Lauf anderswo → Sperre unten.
    const nachtrag = !retryOf && !away && m[`is${L}SessionRunning`].call(this, this[p.sessionId]);
    const msg = (text ?? this[p.input] ?? '').trim();
    // Belegt ein Lauf eines anderen Gesprächs (noch das alte nach «Neu») die Karte: Hinweis statt Stille.
    if (!msg || guard.busyRefusal.call(this, { away, nachtrag, retryOf })) return;
    // Kein Gespräch offen (noch am Laden, oder das Öffnen ist gescheitert): erst
    // eines holen, und wenn das scheitert, es sagen — der Text bleibt im Eingabefeld.
    // Frage und Zusatzfelder VOR dem Warten festhalten: danach steht wieder der
    // Entwurf im Feld, und der Modus des Schnellauftrags ist geräumt.
    if (!this[p.sessionId] || away) {
      const g = gen(this);
      if (waitingGen === g) return;
      waitingGen = g;
      const held = { retryOf, clientMsgId: opts?.clientMsgId, text: msg, extra: cfg.sendExtra?.(this) || {} };
      try { await ensureSession.call(this); } finally { if (waitingGen === g) waitingGen = null; }
      if (gen(this) !== g) return;
      // Im geladenen Gespräch läuft schon ein Lauf: nicht ungesehen ersetzen.
      const want = making ? making.id : target;
      const here = !!this[p.sessionId] && (!away || Number(this[p.sessionId]) === Number(want));
      if (here && !this[p.loading]) return m[`send${L}Message`].call(this, held);
      guard.waitRefusal.call(this, here, msg, m[`is${L}SessionRunning`].call(this, this[p.sessionId]) || runningInQueue(this[p.sessionId]));
      return;
    }
    // In diesem Gespräch läuft schon ein Lauf (anderer Tab/Gerät, früherer Besuch):
    // kein zweiter parallel — der Server lehnte ihn ohnehin mit 409 ab. Hinweis
    // zeigen und den laufenden Job über den Active-Check sichtbar machen.
    if (!nachtrag && runningInQueue(this[p.sessionId])) {
      this[p.status] = statusHtml('muted', root.t('error.CHAT_JOB_RUNNING'));
      if (!this[p.pollTimer]) await loadSession.call(this, this[p.sessionId]);
      return;
    }

    // Idempotency-Key: UUID pro logischem Send. Bei Retry mit identischem Text
    // wird die UUID des fehlgeschlagenen Versuchs wiederverwendet, damit der
    // Server (chat.js _handleChatPost) Doppel-Inserts dedupen kann.
    const lastMsg = this[p.messages][this[p.messages].length - 1];
    const isRetry = !!(lastMsg && lastMsg.role === 'user' && lastMsg.sendError && lastMsg.content === msg && lastMsg.clientMsgId);
    const clientMsgId = isRetry ? lastMsg.clientMsgId : (retryOf && opts.clientMsgId) || uuid();

    // Nach dem Warten kann im Feld ein anderer Text stehen: der bleibt.
    if (text == null || String(this[p.input] || '').trim() === msg) this[p.input] = '';
    if (nachtrag) {
      // Alten Poller still abhängen (ohne Timer-Besitz steigt er aus,
      // job-helpers.js#startPoll) — sein «abgebrochen» kommt nie an.
      if (this[p.pollTimer]) { clearInterval(this[p.pollTimer]); this[p.pollTimer] = null; }
      this._liveToolLog = null;
    }
    this[p.loading] = true;
    this[p.status] = '';
    this._hitMsgId = null;
    if (isRetry) {
      lastMsg.sendError = false;
    } else {
      this[p.messages].push({ role: 'user', content: msg, id: null, clientMsgId, sendError: false });
    }
    this.$nextTick(() => scrollToBottom.call(this));
    // Session + Generation vor dem ersten `await` pinnen: der Lauf gehört dem
    // Gespräch, in das gesendet wurde — auch wenn der User während des POST
    // wechselt oder die Karte zurückgesetzt wird.
    const sessionId = this[p.sessionId];
    const g = gen(this);
    // `sendExtra`: Body-Felder eines Chats, an der User-Nachricht abgelegt. Mit `resendExtra`
    // trägt derselbe Text sie nach einem Fehlschlag wieder («Logik prüfen» → mode).
    const failed = this[FAILED_EXTRA];
    this[FAILED_EXTRA] = null;
    const extra = { ...(failed?.sessionId === sessionId && failed.text === msg ? failed.extra : {}), ...(heldExtra || cfg.sendExtra?.(this)) };
    try {
      // Im try: wirft der Vorlauf, räumt der catch auf (sonst hinge `loading`, Text weg).
      if (cfg.onBeforeSend) await cfg.onBeforeSend.call(this);
      const { jobId } = await sendJson(cfg.sendUrl, 'POST', {
        session_id: sessionId, message: msg, client_msg_id: clientMsgId,
        ...extra,
        ...(retryOf ? { retry_of: retryOf } : {}),
        ...(nachtrag ? { nachtrag: true } : {}),
      });
      // Reset während des POST: die Karte zeigt ein anderes Buch/eine andere
      // Seite (oder nichts). Der Job läuft serverseitig weiter und erscheint
      // beim nächsten Öffnen der Session über /jobs/active.
      if (gen(this) !== g) return;
      if (jobId) startPollLocal.call(this, jobId, sessionId);
      else { this[p.loading] = false; this.$nextTick(() => scrollToBottom.call(this)); }
      // Ab jetzt steht das Gespräch in der Historie: die User-Nachricht ist
      // serverseitig persistiert (_handleChatPost), und die Liste fuehrt nur
      // Sessions MIT Nachrichten. Ohne diesen Refresh fehlt der gerade
      // abgefeuerte Lauf in der Liste, bis er fertig ist — und genau dort
      // gehört die Lauf-Anzeige hin, während der User anderswo liest.
      await loadSessions.call(this);
    } catch (e) {
      if (gen(this) !== g) return;
      if (cfg.resendExtra) this[FAILED_EXTRA] = { sessionId, text: msg, extra };
      // Inzwischen ein anderes Gespräch offen: Text, Fehler und Hinweis gehören
      // nicht dorthin. Text für die Rückkehr merken, Eingabe freigeben.
      if (shownSession(this) !== sessionId) {
        console.error(`[send${L}Message] (anderes Gespräch offen)`, e);
        this[FAILED_DRAFT] = { sessionId, text: msg };
        this[p.loading] = false;
        if (nachtrag) this[p.runningSessionId] = null;
        return;
      }
      // Für dieses Gespräch läuft schon ein Lauf (zweiter Tab/zweites Gerät): der
      // Server hat die Nachricht NICHT gespeichert. Optimistische Nachricht zurück-
      // nehmen, Text im Eingabefeld lassen, Hinweis zeigen und den laufenden Job
      // über loadSession (Active-Check) sichtbar machen.
      if (e?.status === 409 && e?.code === 'CHAT_JOB_RUNNING') {
        const msgs = this[p.messages];
        const tail = msgs[msgs.length - 1];
        if (tail && tail.clientMsgId === clientMsgId) msgs.pop();
        this[p.input] = msg;
        this[p.loading] = false;
        // Nachtrag abgelehnt: loadSession hängt den Job per Active-Check wieder an.
        if (nachtrag) this[p.runningSessionId] = null;
        const hint = statusHtml('muted', root.t('error.CHAT_JOB_RUNNING'));
        if (this[p.sessionId] === sessionId) {
          try { await loadSession.call(this, sessionId); }
          catch (err) { console.error(`[send${L}Message] reload`, err); }
        }
        if (gen(this) !== g) return;
        // loadSession leert den Status; ohne laufenden Poll bleibt der Hinweis stehen,
        // mit Poll übernimmt die Fortschrittszeile.
        if (!this[p.pollTimer]) this[p.status] = hint;
        return;
      }
      console.error(`[send${L}Message]`, e);
      // Optimistische Msg behalten + sendError markieren + Input restaurieren,
      // damit User mit selber UUID erneut senden kann (Server dedupt dann).
      const tail = this[p.messages][this[p.messages].length - 1];
      if (tail && tail.clientMsgId === clientMsgId) tail.sendError = true;
      this[p.input] = msg;
      this[p.status] = statusHtml('error', root.t('common.errorColon') + tFetchError(e));
      this[p.loading] = false;
      if (nachtrag) this[p.runningSessionId] = null;
      this.$nextTick(() => scrollToBottom.call(this));
    }
  };

  // Laeuft der Job dieser Karte für genau dieses Gespräch? Alle Ladeanzeigen
  // (Progressbar, Skelett, Lauf-Punkt in der Historie) fragen danach statt nach
  // `loading` allein — das ist karten-global und sagt nur, DASS etwas läuft.
  m[`is${L}SessionRunning`] = function (id) {
    return !!this[p.loading] && id != null && this[p.runningSessionId] === id;
  };
  // Läuft für dieses Gespräch IRGENDEIN Job dieses Chats — auch einer, den die
  // Karte nicht pollt (anderer Tab/Gerät, früherer Besuch)? Für Lauf-Punkte im
  // Verlauf und die Sende-Sperre; Fortschritt/Skelett bleiben an
  // is<L>SessionRunning (deren Zahlen gehören nur dem gepollten Lauf).
  m[`is${L}SessionActive`] = function (id) {
    return m[`is${L}SessionRunning`].call(this, id) || runningInQueue(id);
  };
  // Adapter der Fragmente (Sitzungsliste, Senden-/Stopp-Knopf) + «Erneut fragen».
  addChatAdapters(m, cfg);
  addChatLive(m, cfg, { props: p, gen, shownSession, loadSessions, loadSession, runningInQueue });
  // Feedback (Daumen hoch/runter) an einer Assistant-Antwort — alle Chats.
  // Erneuter Klick auf denselben Daumen nimmt es zurück. Optimistisch gesetzt,
  // bei Fehler zurückgerollt; Auswertung im Admin-Usage (db/chat-quality.js).
  m._chatFeedback = async function (msg, value) {
    if (!msg || msg.role !== 'assistant' || !msg.id || msg._feedbackSaving) return;
    const prev = msg.feedback ?? null;
    const next = prev === value ? null : value;
    msg.feedback = next;
    msg._feedbackSaving = true;
    try {
      await sendJson(`/chat/message/${msg.id}/feedback`, 'PATCH', { feedback: next });
    } catch (e) {
      console.error(`[${L} feedback]`, e);
      msg.feedback = prev;
      const root = window.__app;
      this[p.status] = statusHtml('error', root.t('common.errorColon') + tFetchError(e));
    } finally {
      msg._feedbackSaving = false;
    }
  };

  // Werkzeug-Verlauf, Abbruch-Hinweis, gescheiterter Lauf (agentische Chats): tool-log-methods.js.
  Object.assign(m, toolLogMethods);

  // Markdown, Token-Plakette, Fortschrittszeile: chat-render-methods.js.
  Object.assign(m, chatRenderMethods);

  // Vorgegebenen Text senden (Schnellauftrag, «Erneut fragen»), ohne den Entwurf
  // im Eingabefeld zu verlieren: send<L>Message liest und leert die Eingabe
  // synchron vor seinem ersten await — danach steht der Entwurf wieder da, auch
  // wenn das Senden abgelehnt wurde (Lauf in einem anderen Tab, keine Session).
  m[`send${L}Text`] = async function (text, opts) {
    const draft = this[p.input];
    this[p.input] = text;
    const sending = this[`send${L}Message`](opts);
    this[p.input] = draft;
    return sending;
  };

  // Lauf abbrechen: /jobs/active liefert die Job-ID der Session, DELETE /jobs/:id
  // (Root `cancelJob`); das Poll-Ende ('cancelled') räumt ab. Auslöser ist
  // der Senden-Knopf im Zustand 'stop' (<l>SendButton, chat-send-btn.html).
  m[`cancel${L}Run`] = async function () {
    const sid = this[p.runningSessionId];
    if (!sid) return;
    try {
      const active = await fetchJson(`/jobs/active?type=${cfg.activeJobType}&book_id=${sid}`);
      if (active?.jobId) await window.__app.cancelJob(active.jobId);
    } catch (e) { console.error(`[cancel${L}Run]`, e); }
  };

  m[`reset${L}`] = function () {
    this[GEN] = gen(this) + 1;
    supersedeLoads(this);
    if (this[p.pollTimer]) { clearInterval(this[p.pollTimer]); this[p.pollTimer] = null; }
    this[p.sessions] = [];
    this[p.messages] = [];
    this[p.sessionId] = null;
    this[p.runningSessionId] = null;
    this[p.input] = '';
    this[FAILED_DRAFT] = null;
    guard.clear();
    this[p.loading] = false;
    if (p.progress) this[p.progress] = 0;
    this[p.status] = '';
    if (p.pendingRefresh) this[p.pendingRefresh] = false;
    if (cfg.onReset) cfg.onReset.call(this);
  };

  return m;
}
