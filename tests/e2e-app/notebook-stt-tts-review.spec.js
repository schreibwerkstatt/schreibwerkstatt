// Notebook-Editor gegen die ECHTE App: Diktat (STT), Vorlese-Korrektur (TTS),
// Figuren-Hervorhebung und «Abschnitt teilen». Je Test ein Verhalten, das nur
// im gebooteten Root sichtbar wird (Watcher auf editMode/focusActive/
// currentPage/renderedPageHtml, Zusammenspiel Save ↔ Teilen).
//
// Mikrofon, MediaRecorder und AudioContext sind gemockt (Muster wie
// tests/fixtures/stt-harness.html), /stt/transcribe und /tts/speak im Browser
// abgefangen.

// @eigener-start: Mikrofon- und Audio-Attrappen müssen vor dem App-Start stehen
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const EDIT_SEL = '#editor-card .page-content-view--editing';
const VIEW_SEL = '#editor-card .page-content-view:not(.page-content-view--editing)';

function installMediaMocks() {
  window.__voice = false;
  window.__micStopped = 0;
  window.__tracks = [];
  window.__recs = [];
  window.__failRecStart = false;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => {
        const track = new EventTarget();
        track.kind = 'audio';
        track.stop = () => { window.__micStopped++; };
        window.__tracks.push(track);
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      },
    },
  });
  class MockMediaRecorder {
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = (opts && opts.mimeType) || 'audio/webm';
      this.state = 'inactive';
      this.ondataavailable = null;
      this.onstop = null;
      this.onerror = null;
      window.__recs.push(this);
    }
    start() {
      if (window.__failRecStart) throw new Error('InvalidStateError');
      this.state = 'recording';
    }
    stop() {
      if (this.state !== 'recording') return;
      this.state = 'inactive';
      if (this.ondataavailable) this.ondataavailable({ data: new Blob(['fakeaudio'], { type: this.mimeType }) });
      if (this.onstop) this.onstop();
    }
  }
  MockMediaRecorder.isTypeSupported = (m) => m === 'audio/webm;codecs=opus' || m === 'audio/webm';
  window.MediaRecorder = MockMediaRecorder;
  class MockAudioContext {
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() {
      return { fftSize: 1024, getByteTimeDomainData(buf) { buf.fill(window.__voice ? 220 : 128); } };
    }
    close() { return Promise.resolve(); }
  }
  window.AudioContext = MockAudioContext;
  class MockAudio {
    constructor(src) { this.src = src; this.paused = true; this.playbackRate = 1; this._l = {}; }
    addEventListener(ev, cb) { (this._l[ev] = this._l[ev] || []).push(cb); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  window.Audio = MockAudio;
}

async function setup(page) {
  await page.addInitScript(installMediaMocks);
  await page.route('**/stt/transcribe*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'Hallo Welt' }) }));
  await page.route('**/telemetry/tts-log', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/tts/speak*', (r) =>
    r.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.from([0x49, 0x44, 0x33, 0x04]) }));
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => {
    window.__toasts = [];
    window.__status = [];
    window.__app._showJobToast = (o) => { window.__toasts.push(o); };
    const orig = window.__app.setStatus.bind(window.__app);
    window.__app.setStatus = (msg, ...rest) => { window.__status.push(msg); return orig(msg, ...rest); };
    const stt = window.Alpine.store('stt');
    stt.enabled = true;
    stt.vad = { silenceMs: 150, threshold: 0.02, maxSegmentS: 30 };
    window.Alpine.store('tts').enabled = true;
  });
}

async function openPage(page, idx = 0) {
  await page.evaluate(async (i) => { await window.__app.selectPage(window.Alpine.store('nav').pages[i]); }, idx);
  await page.waitForFunction(() => window.__app.showEditorCard === true && !window.__app.pageContentLoading, null, { timeout: 15000 });
}

async function startEdit(page, html) {
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { state: 'visible', timeout: 15000 });
  if (html != null) {
    await page.evaluate(([sel, h]) => { document.querySelector(sel).innerHTML = h; }, [EDIT_SEL, html]);
  }
}

async function startDictation(page) {
  await page.evaluate(() => window.__app.toggleSttDictation());
  await page.waitForFunction(() => window.Alpine.store('stt').recording === true);
}

// Ein VAD-Segment: sprechen → Stille → Schnitt → Transkript eingefuegt.
async function speakOneSegment(page) {
  await page.evaluate(() => { window.__voice = true; });
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__voice = false; });
}

// Text-Node mit `needle` suchen und den Caret (bzw. eine Auswahl) setzen.
async function placeSelection(page, needle, { at = 0, length = 0 } = {}) {
  await page.evaluate(([sel, needle, at, length]) => {
    const w = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.nodeValue.indexOf(needle);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i + at);
      r.setEnd(n, i + at + length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return;
    }
    throw new Error('needle not found: ' + needle);
  }, [EDIT_SEL, needle, at, length]);
}

const editText = (page) => page.evaluate((sel) => document.querySelector(sel).textContent, EDIT_SEL);

// ── Diktat ─────────────────────────────────────────────────────────────────

test.describe('Notebook: Diktat', () => {
  test('Dock waehrend der Aufnahme: Stopp-Quadrat statt Mikrofon und laufende Dauer', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page);
    const btn = page.locator('#editor-card .stt-dock-btn');
    const iconHref = () => btn.locator('use').getAttribute('href');
    await expect(btn).toBeVisible();
    expect(await iconHref()).toBe('/icons.svg#mic');
    await btn.click();
    await page.waitForFunction(() => window.Alpine.store('stt').recording === true);
    await expect.poll(iconHref).toBe('/icons.svg#square');
    const time = page.locator('#editor-card .stt-status-time');
    await expect(time).toHaveText('0:00');
    await expect(time).toHaveText('0:01', { timeout: 3000 });
    await btn.click();
    await expect.poll(() => page.evaluate(() => window.Alpine.store('stt').recording)).toBe(false);
    await expect.poll(iconHref).toBe('/icons.svg#mic');
  });

  test('Wechsel in den Fokus-Modus beendet das Diktat und gibt das Mikrofon frei', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page);
    await startDictation(page);
    await page.evaluate(() => window.__app.enterFocusMode());
    await page.waitForFunction(() => window.__app.focusActive === true);
    await expect.poll(() => page.evaluate(() => window.Alpine.store('stt').recording)).toBe(false);
    expect(await page.evaluate(() => window.__micStopped)).toBeGreaterThan(0);
    await page.evaluate(() => window.__app.exitFocusMode());
  });

  test('Mikrofon abgezogen (Track endet): Diktat stoppt mit Hinweis', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page);
    await startDictation(page);
    await page.evaluate(() => window.__tracks.at(-1).dispatchEvent(new Event('ended')));
    await expect.poll(() => page.evaluate(() => window.Alpine.store('stt').recording)).toBe(false);
    const msgs = await page.evaluate(() => window.__toasts.map(t => t.message));
    expect(msgs).toContain(await page.evaluate(() => window.__app.t('stt.error.unavailable')));
  });

  test('Recorder-Fehler: Diktat stoppt mit Hinweis', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page);
    await startDictation(page);
    await page.evaluate(() => window.__recs.at(-1).onerror?.(new Event('error')));
    await expect.poll(() => page.evaluate(() => window.Alpine.store('stt').recording)).toBe(false);
    expect(await page.evaluate(() => window.__micStopped)).toBeGreaterThan(0);
    const msgs = await page.evaluate(() => window.__toasts.map(t => t.message));
    expect(msgs).toContain(await page.evaluate(() => window.__app.t('stt.error.unavailable')));
  });

  test('Neustart des Recorders nach einem Segment scheitert: kein stummes Weiter-«Hoeren»', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page, '<p>Start.</p>');
    await startDictation(page);
    await page.evaluate(() => { window.__failRecStart = true; });
    await speakOneSegment(page);
    await expect.poll(() => page.evaluate(() => window.Alpine.store('stt').recording)).toBe(false);
    const msgs = await page.evaluate(() => window.__toasts.map(t => t.message));
    expect(msgs).toContain(await page.evaluate(() => window.__app.t('stt.error.unavailable')));
    // Das schon aufgenommene Segment kommt noch in den Text.
    await expect.poll(() => editText(page)).toContain('Hallo Welt');
  });

  test('Pfeiltasten waehrend des Diktats setzen die Einfuegestelle neu', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page, '<p>Alpha.</p><p>Omega.</p>');
    await page.locator(EDIT_SEL).click();
    await placeSelection(page, 'Omega.', { at: 6 });
    await startDictation(page);
    await speakOneSegment(page);
    await expect.poll(() => editText(page)).toContain('Hallo Welt');
    // Caret per Tastatur an den Anfang des Dokuments (Ctrl+Home), dann weiter diktieren.
    await page.keyboard.press('Control+Home');
    await speakOneSegment(page);
    await expect.poll(() => page.evaluate((sel) => document.querySelector(sel).firstElementChild.textContent, EDIT_SEL))
      .toMatch(/^Hallo Welt/);
    await page.evaluate(() => window.__app.toggleSttDictation());
  });

  test('Markierter Text wird vom ersten Segment nicht ersetzt', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await startEdit(page, '<p>Behalte mich bitte.</p>');
    await page.locator(EDIT_SEL).click();
    await placeSelection(page, 'mich', { length: 4 });
    await page.evaluate(() => { window.Alpine.store('stt').caretUserSet = true; });
    await startDictation(page);
    await speakOneSegment(page);
    await expect.poll(() => editText(page)).toContain('Hallo');
    expect(await editText(page)).toContain('mich');
    await page.evaluate(() => window.__app.toggleSttDictation());
  });

  test('Diktierter Figurenname wird ohne Tippen hervorgehoben', async ({ page }) => {
    await setup(page);
    await page.route('**/stt/transcribe*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'Dann kam Lea.' }) }));
    await openPage(page);
    await startEdit(page, '<p>Start.</p>');
    await page.evaluate(() => {
      window.__app.$store.catalog.figuren = [{ id: 1, name: 'Lea' }];
      window.__app.entitiesEnabledForCurrentBook = true;
    });
    await startDictation(page);
    await speakOneSegment(page);
    await expect.poll(() => editText(page)).toContain('Lea');
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('entity-figure') || [])].map(r => r.toString())))
      .toEqual(['Lea']);
    await page.evaluate(() => window.__app.toggleSttDictation());
  });
});

// ── Vorlese-Korrektur ───────────────────────────────────────────────────────

test.describe('Notebook: Vorlese-Korrektur', () => {
  test('Seitenwechsel waehrend des Vorlesens merkt die Position der ALTEN Seite', async ({ page }) => {
    await setup(page);
    const ids = await page.evaluate(() => window.Alpine.store('nav').pages.slice(0, 2).map(p => p.id));
    test.skip(ids.length < 2, 'Seed-Buch braucht zwei Abschnitte');
    await openPage(page, 0);
    // Genug lange Saetze, damit die Buendelung mehrere Segmente uebrig laesst.
    await page.evaluate(() => {
      const s = 'Dieser Satz ist lang genug, damit er nicht mit dem naechsten gebuendelt wird, und er traegt noch ein paar Woerter mehr.';
      window.__app.renderedPageHtml = `<p>${s}</p><p>${s.replace('Dieser', 'Jener')}</p><p>${s.replace('Dieser', 'Ein dritter')}</p>`;
    });
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.includes('Jener'), VIEW_SEL);
    await page.evaluate(([a, b]) => { localStorage.removeItem('tts.pos.' + a); localStorage.removeItem('tts.pos.' + b); }, ids);
    await page.evaluate(() => window.__app.toggleTtsProof());
    await page.waitForFunction(() => window.Alpine.store('tts').playing === true);
    await page.evaluate(() => window.__app.skipTtsProof());
    await page.waitForFunction(() => window.Alpine.store('tts').index >= 1);
    await openPage(page, 1);
    await page.waitForFunction(() => window.Alpine.store('tts').playing === false);
    const pos = await page.evaluate(([a, b]) => ({ a: localStorage.getItem('tts.pos.' + a), b: localStorage.getItem('tts.pos.' + b) }), ids);
    expect(pos.b).toBeNull();
    expect(pos.a).not.toBeNull();
    expect(JSON.parse(pos.a).i).toBeGreaterThanOrEqual(1);
  });
});

// ── Figuren-Hervorhebung in der Leseansicht ─────────────────────────────────

test.describe('Notebook: Figuren-Hervorhebung', () => {
  test('Leseansicht: neu gerendertes HTML wird neu hervorgehoben', async ({ page }) => {
    await setup(page);
    await openPage(page);
    await page.evaluate(() => {
      window.__app.$store.catalog.figuren = [{ id: 1, name: 'Lea' }];
      window.__app.entitiesEnabledForCurrentBook = true;
      window.__app.renderedPageHtml = '<p>Lea ging nach Hause.</p>';
    });
    const highlighted = () => page.evaluate(() => [...(CSS.highlights.get('entity-figure') || [])]
      .filter(r => r.startContainer.isConnected).map(r => r.toString()));
    await expect.poll(highlighted).toEqual(['Lea']);
    // Fremd-Reload / Lektorat ein-aus: dieselbe Ansicht, neues HTML.
    await page.evaluate(() => { window.__app.renderedPageHtml = '<p>Lea und nochmals Lea.</p>'; });
    await expect.poll(highlighted).toEqual(['Lea', 'Lea']);
  });
});

// ── Abschnitt teilen ───────────────────────────────────────────────────────

test.describe('Notebook: Abschnitt teilen', () => {
  test('Server meldet SPLIT_EMPTY_PART → Hinweis «vor und nach dem Cursor muss Text stehen»', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/splitSectionHere|status of 400/);
    await setup(page);
    await page.route('**/content/pages/*/split', (r) =>
      r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error_code: 'SPLIT_EMPTY_PART' }) }));
    await openPage(page);
    await startEdit(page, '<p>Eins.</p><p>Zwei.</p>');
    await page.locator(EDIT_SEL).click();
    await placeSelection(page, 'Zwei.');
    await page.evaluate(() => { window.__app.appPrompt = async () => 'Neu'; });
    await page.evaluate(() => window.__app.splitSectionHere());
    const edge = await page.evaluate(() => window.__app.t('editor.split.edge'));
    await expect.poll(() => page.evaluate(() => window.__status)).toContain(edge);
  });

  test('Autosave laeuft waehrend des Namensdialogs: Teilen wartet ihn ab statt «erst speichern»', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/splitSectionHere|status of 409/);
    await setup(page);
    let splitCalls = 0;
    await page.route('**/content/pages/*/split', (r) => {
      splitCalls++;
      return r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error_code: 'PAGE_CONFLICT' }) });
    });
    // Save-PUT verzoegern: er laeuft noch, wenn der Dialog bestaetigt wird.
    await page.route('**/content/pages/*', async (r) => {
      if (r.request().method() !== 'PUT') return r.fallback();
      await new Promise(res => setTimeout(res, 800));
      return r.fallback();
    });
    await openPage(page);
    await startEdit(page);
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const p = document.createElement('p');
      p.textContent = 'Ein neuer Absatz zum Teilen.';
      el.appendChild(p);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, EDIT_SEL);
    await page.waitForFunction(() => window.__app.editDirty === true);
    await page.locator(EDIT_SEL).click();
    await placeSelection(page, 'Ein neuer Absatz');
    await page.evaluate(() => {
      window.__app.appPrompt = async () => {
        // Autosave feuert, waehrend der Dialog offen ist.
        window.__app.quickSave('autosave');
        await new Promise(res => setTimeout(res, 50));
        return 'Neu';
      };
    });
    await page.evaluate(() => window.__app.splitSectionHere());
    const conflict = await page.evaluate(() => window.__app.t('editor.split.conflict'));
    const saveFirst = await page.evaluate(() => window.__app.t('editor.split.saveFirst'));
    await expect.poll(() => page.evaluate(() => window.__status), { timeout: 10000 }).toContain(conflict);
    expect(await page.evaluate(() => window.__status)).not.toContain(saveFirst);
    expect(splitCalls).toBe(1);
  });
});
