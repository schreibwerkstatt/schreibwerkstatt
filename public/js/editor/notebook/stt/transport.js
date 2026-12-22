// Uebertragung eines Segments an /stt/transcribe — inklusive Retry-Politik.
//
// Die Fetches laufen parallel (Durchsatz), die EINFUEGUNG wird ueber
// `_sttInsertChain` in Sende-Reihenfolge serialisiert: sonst landete ein spaeter
// gesprochenes, aber schneller transkribiertes Segment vor einem frueheren im
// Text.

// Segment-Retry: transiente Upstream-Fehler mehrfach mit exponentiellem Backoff
// wiederholen, bevor der Fehler-Toast kommt — ein GPU-Cold-Start (Modell-Reload
// nach Idle) oder kurzzeitige Backend-Last kostet so keinen Satz. Die Retries
// laufen INNERHALB der Einfuege-Kette (siehe _sttSendSegment) → Sprechreihenfolge
// bleibt erhalten, spaetere Segmente warten nur mit dem Einfuegen.
const STT_MAX_RETRY = 3;
const STT_RETRY_DELAY_MS = 800; // Basis; Backoff = base * 2^attempt, gedeckelt
const STT_RETRY_MAX_DELAY_MS = 6000;
const STT_RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
// Vortext fuer den Whisper-Prompt; der Server kuerzt auf die letzten 200
// Zeichen ab einer Wortgrenze, etwas Ueberhang gibt ihm dafuer Spielraum.
const STT_PROMPT_CHARS = 300;

export const sttTransportMethods = {
  // Transkribiert ein Segment und fuegt es ein. Der Fetch startet sofort (mehrere
  // Segmente transkribieren parallel), die EINFUEGUNG wird aber ueber
  // `_sttInsertChain` in Sende-Reihenfolge serialisiert — so landet ein frueher
  // gesprochenes Segment auch dann vor einem spaeteren im Text, wenn dessen
  // Transkript (z. B. nach einem Retry) erst spaeter zurueckkommt. `rt` kommt
  // vom Aufrufer (onstop), weil das letzte Segment eines beendenden Stopps
  // gesendet wird, wenn `_sttRt` schon geraeumt ist. `rt.dead` (harter Stopp:
  // Seitenwechsel, Edit-Modus verlassen) verwirft spaete Inserts. Zweite,
  // von jedem Stop-Pfad unabhaengige Sperre: ein Transkript landet nur in dem
  // Abschnitt, in dem es gesprochen wurde, und nur im Edit-Modus; verwirft sie
  // ein Transkript, sagt das ein Info-Toast (einmal je Session).
  // `midCut`: das Segment endet an der Hoechstdauer mitten im Satz.
  _sttSendSegment(rt, blob, mime, boundaryKind, { midCut = false } = {}) {
    if (!rt || rt.dead) return;
    const pageId = this.currentPage?.id ?? null;
    this._sttBusyOn(); // Indikator „transkribiert" (mit Mindest-Standzeit)
    rt.pendingInserts = (rt.pendingInserts || 0) + 1;
    const prompt = this._sttPromptContext();
    const fetchP = this._sttFetchTranscript(blob, mime, 0, rt.abort.signal, prompt);
    this._sttInsertChain = this._sttInsertChain
      .then(async () => {
        const res = await fetchP;
        if (res == null) return; // Fehler/Abbruch bereits behandelt (Toast/Stop)
        if (rt.dead) return; // Session hart beendet -> nicht mehr einfuegen
        if ((this.currentPage?.id ?? null) !== pageId || !this.editMode) {
          if (String(res.text || '').trim()) this._sttWarnDropped(rt);
          return;
        }
        this._sttInsertText(res.text, boundaryKind, { midCut, uncertain: res.uncertain });
      })
      .catch(() => { /* ein fehlgeschlagener Insert darf die Kette nicht brechen */ })
      // Status bis das Transkript im Text steht. Ein harter Stopp hat den
      // Zaehler schon genullt — dann nicht den einer neuen Session senken.
      .finally(() => {
        rt.pendingInserts = Math.max(0, (rt.pendingInserts || 0) - 1);
        if (!rt.dead) this._sttBusyOff();
      });
  },

  // Text links vom Einfuegepunkt als Whisper-Kontext: das Modell setzt dann
  // Schreibweise und Zeichensetzung des bestehenden Textes fort. Gelesen beim
  // SENDEN — ein vorheriges Segment, dessen Transkript noch aussteht, fehlt
  // darin; das kostet nur Kontext, keine Reihenfolge. Der Server kuerzt und
  // filtert Prompt-Echos.
  _sttPromptContext() {
    const range = this._sttResolveRange?.();
    return range ? this._sttTextBefore(range, STT_PROMPT_CHARS).trim() : '';
  },

  // Transkribiert ein Segment; gibt `{ text, uncertain }` zurueck oder null
  // (Fehler bereits behandelt). `uncertain` ist die Whisper-Konfidenz des
  // Proxys (true/false) oder null, wenn das Backend keine liefert. Transiente
  // Fehler (Netzwerk-Throw, 408/5xx) werden bis zu STT_MAX_RETRY-mal
  // wiederholt, bevor der Fehler-Toast kommt — ein kurzer Upstream-Haenger
  // kostet so keinen Satz. 404 (Feature aus) und 4xx (z. B. 413/415, 424 =
  // Upstream lehnt dauerhaft ab) werden NICHT wiederholt. `signal`
  // (Session-AbortController) beendet Request UND Retry-Wait sofort und still
  // beim Stop — ein abgebrochenes Segment liefert `null` ohne Fehler-Toast.
  async _sttFetchTranscript(blob, mime, attempt, signal, prompt = '') {
    if (signal?.aborted) return null; // Session beendet -> still verwerfen
    const params = new URLSearchParams();
    if (this.$store.nav.selectedBookId) params.set('bookId', this.$store.nav.selectedBookId);
    if (this.currentPage?.id) params.set('pageId', this.currentPage.id);
    const qs = params.toString() ? `?${params}` : '';
    let res;
    try {
      res = await fetch(`/stt/transcribe${qs}`, {
        method: 'POST',
        headers: prompt
          ? { 'Content-Type': mime, 'X-Stt-Prompt': encodeURIComponent(prompt) }
          : { 'Content-Type': mime },
        body: blob,
        signal,
      });
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') return null; // Stop -> kein Toast/Retry
      if (attempt < STT_MAX_RETRY) {
        await this._sttDelay(this._sttRetryDelay(attempt), signal);
        return this._sttFetchTranscript(blob, mime, attempt + 1, signal, prompt);
      }
      this._sttToastFailed();
      return null;
    }
    if (res.status === 404) { this._sttStop(); return null; } // Feature serverseitig aus
    // 401 = Session abgelaufen: der globale fetch-Wrapper (app.js) hat bereits
    // den Session-Banner ausgeloest. Hier nur die Aufnahme stoppen (logged-out =
    // kein Diktat) — KEIN Fehler-Toast (der Banner kommuniziert es) und keine
    // Toast-Flut pro Folgesegment. Analog zum 404-Zweig.
    if (res.status === 401) { this._sttStop(); return null; }
    if (!res.ok) {
      if (STT_RETRYABLE_STATUS.has(res.status) && attempt < STT_MAX_RETRY) {
        await this._sttDelay(this._sttRetryDelay(attempt), signal);
        return this._sttFetchTranscript(blob, mime, attempt + 1, signal, prompt);
      }
      this._sttToastFailed();
      return null;
    }
    // 200 mit kaputtem Body (Server-/Proxy-Fehler): nicht stumm verwerfen.
    // Bei Abort waehrend des Body-Reads aber still bleiben (Stop).
    try {
      const j = await res.json();
      return { text: j?.text || '', uncertain: typeof j?.uncertain === 'boolean' ? j.uncertain : null };
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') return null;
      this._sttToastFailed();
      return null;
    }
  },

  // Exponentieller Backoff fuer den Retry-Wait: base * 2^attempt, gedeckelt.
  // Gibt dem Backend bei Last/Cold-Start zunehmend Zeit, statt es zu hetzen.
  _sttRetryDelay(attempt) {
    return Math.min(STT_RETRY_DELAY_MS * (2 ** attempt), STT_RETRY_MAX_DELAY_MS);
  },

  // Verzoegerung fuer Retry-Waits; loest beim Abort der Session sofort auf, damit
  // ein laufender Retry-Wait das Stoppen nicht um STT_RETRY_DELAY_MS verzoegert
  // (der Aufrufer verwirft danach via `signal.aborted`-Guard).
  _sttDelay(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const t = setTimeout(resolve, ms);
      signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
  },

  _sttToastFailed() {
    this._showJobToast?.({ message: this.t('stt.error.failed'), severity: 'err', jobType: 'stt', bookId: null });
  },
};
