'use strict';
// Content-Routes: Seiten-Ebene (Detail/Save/Create/Delete), Page-Presence-
// Heartbeats + Page-Revisions (Liste/Detail/Restore).

const express = require('express');
const contentStore = require('../../lib/content-store');
const { noteIdeenPageSave } = require('../jobs/ideen-auto-check');
const pagePresence = require('../../db/page-presence');
const bookPresence = require('../../db/book-presence');
const appUsersDevices = require('../../db/app-users-devices');
const bookAccess = require('../../db/book-access');
const { toIntId } = require('../../lib/validate');
const { resolveChapterBookId } = require('../../lib/content-ownership');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { setContext } = require('../../lib/log-context');
const { _clientLabel, jsonBody, NAME_MAX, REVALIDATE_CACHE_CONTROL, _validDeviceId, _logToken, _logStamp, _saveSuffix, _deviceTokenLabel, _guardPage, _fail, _sendSanitizeFailed, _publicPayload, _pageConflictPayload } = require('./shared');
const { htmlToPlainText } = require('../../lib/html-text');
const { mergeAgainstServer } = require('../../lib/page-merge');
const { replayIdempotent, rememberIdempotent } = require('../../lib/idempotency');
const { recordUsageEvent } = require('../../lib/usage-events');
const logger = require('../../logger');

// Deckel für `own_save_ids`: so viele unbestätigte Saves hat ein Schreiber
// nach einem Funkloch höchstens offen (Autosave alle paar Sekunden).
const OWN_SAVE_IDS_MAX = 16;

// Nutzungs-Event `save.conflict` (docs/usage-events.md#reibung): ein Save lief
// gegen einen neueren Stand — still gemergt oder als 409 zurück. `self`: der
// neuere Stand stammt vom selben Konto (zweites Gerät/Tab, verlorene Antwort).
// `source` ist der Schreibweg des Clients (main/focus/book, native Clients).
function _noteConflict(email, bookId, req, outcome, conflict) {
  if (!email) return;
  const self = outcome === 'rejected' ? (conflict?.serverEditorEmail === email ? 'yes' : 'no') : undefined;
  recordUsageEvent({ userEmail: email, event: 'save.conflict', bookId, meta: { outcome, self, source: req.body?.source } });
}

// Stale-Write mit mitgeschickter Basis (`base_html`, native Clients): gegen den
// aktuellen Stand block-mergen und kollisionsfrei schreiben (lib/page-merge.js).
// Liefert `{ saved }` (geschrieben, `merged: true`) oder `{ conflicts }` (bids
// der Blöcke, die beide Seiten verschieden geändert haben). Ein erneuter
// fremder Write zwischen Lesen und Schreiben wirft wieder PAGE_CONFLICT.
//
// Die Save-Kennung des Pushs geht als `merged_save_id` mit (Facade:
// localdb-save-ids.js): eine Wiederholung desselben Pushs (Antwort verloren)
// ist damit ein Replay — nichts geschrieben, Antwort wieder `merged: true`.
// Als «eigener Vorgänger» (`own_save_ids`) zählt der gemergte Stand nie: er
// enthält fremde Blöcke, die der Client erst mit der Antwort sieht; ein
// Nachfolger läuft darum erneut in den Merge. Nach aussen bleibt
// `last_save_id` dafür `null`.
async function _mergeStaleWrite(pageId, req) {
  const current = await contentStore.loadPage(pageId, req);
  const { html, conflicts } = await mergeAgainstServer({
    baseHtml: req.body.base_html,
    localHtml: req.body.html,
    remoteHtml: current.html || '',
  });
  if (conflicts.length) return { conflicts };
  const body = { ...req.body, html, expected_updated_at: current.updated_at, save_id: null, merged_save_id: req.body.save_id || null, own_save_ids: [] };
  delete body.base_html;
  const saved = await contentStore.savePage(pageId, body, req);
  return { saved: { ...saved, merged: true } };
}

function register(router) {
  // GET /content/pages/:page_id — Volltext + Metadaten.
  router.get('/pages/:page_id', async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    if (_guardPage(req, res, pageId, 'viewer') == null) return;
    try {
      const page = await contentStore.loadPage(pageId, req);
      // Konditional, damit der SW eine Abweichung billig erkennt und den
      // offenen Abschnitt nachzieht (siehe shared.js#REVALIDATE_CACHE_CONTROL).
      res.set('Cache-Control', REVALIDATE_CACHE_CONTROL);
      res.json(page);
    }
    catch (e) { _fail(res, e, 'GET /content/pages/:id'); }
  });

  // PUT /content/pages/:page_id — Free-Edit-Pfad. minRole editor.
  // Blockiert durch fremden Page-Lock (lektorat-Session).
  router.put('/pages/:page_id', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    const email = sessionEmail(req);
    const blocking = bookAccess.getBlockingLockFor(pageId, email);
    if (blocking) return res.status(423).json({
      error_code: 'PAGE_LOCKED',
      locked_by_email: blocking.locked_by_email,
      expires_at: blocking.expires_at,
    });
    // Geraet, das den Edit schreibt, vorab registrieren — sonst verletzt das
    // FK-getragene pages.last_editor_device_id die Referenz auf app_users_devices,
    // falls der erste device-ping/presence-Heartbeat noch nicht durch ist.
    if (req.body && req.body.device_id !== undefined) {
      if (_validDeviceId(req.body.device_id)) {
        try {
          // Nativer Client (Device-Token-Auth) liefert seinen echten Geraetenamen
          // ueber device_tokens.device_name — als Label durchreichen, sonst stuende
          // im „Zuletzt bearbeitet"-Hint nur das UA-Label („Unbekanntes Geraet").
          appUsersDevices.upsertDevice(req.body.device_id, email, req.get('user-agent') || '', _deviceTokenLabel(req));
          // Push registriert das schreibende Geraet zugleich als Buch-Praesenz —
          // so erkennt ein paralleler Browser (eigener device-ping) das Zweit-Geraet
          // (z.B. nativer Mac-Client) ueber self_book_device_count und schaltet den
          // Collab-Poll frei, der dann diesen Edit via /changes als Remote-Change
          // einsammelt. Ephemeral (90s-Stale), kein eigener Heartbeat noetig.
          if (email) bookPresence.ping(bookId, email, req.body.device_id, pageId);
        } catch { /* nicht-fatal: savePage faellt auf NULL device zurueck */ }
      } else {
        // Ungueltige device_id verwerfen, damit savePage keine FK-Verletzung schreibt.
        req.body.device_id = null;
      }
    }
    // Save-Kennung + Kennungen früherer, unbestätigter Saves desselben
    // Schreibers (verlorene Antwort) — nur UUIDs, kleingeschrieben verglichen
    // (Swift `UUID().uuidString` liefert Grossbuchstaben), Liste auf die
    // jüngsten OWN_SAVE_IDS_MAX gekürzt; alles andere fällt weg und der Save
    // läuft wie ohne Kennung.
    if (req.body) {
      // Nur der Server-Merge setzt `merged_save_id` (_mergeStaleWrite).
      delete req.body.merged_save_id;
      const norm = (s) => (_validDeviceId(s) ? s.toLowerCase() : null);
      req.body.save_id = norm(req.body.save_id);
      req.body.own_save_ids = Array.isArray(req.body.own_save_ids)
        ? req.body.own_save_ids.map(norm).filter(Boolean).slice(-OWN_SAVE_IDS_MAX)
        : [];
    }
    try {
      const saved = await contentStore.savePage(pageId, req.body || {}, req);
      // Gegenstück zum PAGE_CONFLICT-Messpunkt: welcher Tab über welchen Weg
      // den Stand geschrieben hat, gegen den ein späterer Save in 409 läuft.
      // Ohne diese Zeile ist ein Selbst-Konflikt (Antwort im Netz verloren)
      // nicht von einem fremden Schreiber desselben Geräts zu unterscheiden.
      // `SW` (controlled/uncontrolled): ein Tab ohne SW-Kontrolle liest und
      // schreibt am Content-Cache vorbei — Spur, wenn ein anderer Tab danach
      // eine veraltete Ansicht zeigt.
      // Jeder Save auf `info`, auch Routine-Autosaves — sonst ist nicht rekonstruierbar,
      // wann welcher Abschnitt wie geschrieben wurde (Prod: ~40, Spitze ~120 Saves/Tag).
      if (typeof req.body?.html === 'string') {
        // Body-Write ohne Stempel überschreibt jeden fremden Stand ohne 409.
        // Bleibt erlaubt (Client-Vertrag: `expected_updated_at` ist optional),
        // wird aber sichtbar: welches Gerät/welcher Client schreibt so?
        if (!req.body.expected_updated_at) {
          logger.warn(`PAGE_SAVE_UNGUARDED Seite ${pageId}: Body ohne expected_updated_at, Geraet ${req.body?.device_id || '-'} Client ${_clientLabel(req)} Weg ${_logToken(req.body?.save_reason)} Quelle ${_logToken(req.body?.source)}.`);
        }
        logger.info(`PAGE_SAVE Seite ${pageId}: Geraet ${req.body?.device_id || '-'} Tab ${_logToken(req.body?.client_tab)} SW ${_logToken(req.body?.client_sw)} Weg ${_logToken(req.body?.save_reason)} erwartete ${_logStamp(req.body?.expected_updated_at)}, neu ${saved?.updated_at || '-'}${_saveSuffix(saved)}.`);
      } else {
        // Umbenennen/Verschieben ohne Body: keine Revision, kein PAGE_SAVE —
        // ohne diese Zeile ist ein updated_at-Sprung ohne Text-Änderung im Log
        // nicht zu erklären.
        const fields = ['name', 'chapter_id', 'position'].filter(k => req.body?.[k] !== undefined);
        logger.info(`PAGE_META Seite ${pageId}: ${fields.join(',') || '-'} geändert, neu ${saved?.updated_at || '-'}.`);
      }
      // `no_change` ist ein internes Signal (unveraenderter Stand), kein
      // Vertragsfeld — nicht ausliefern.
      res.json(_publicPayload(saved));
      // Auto-Erledigt-Check der Ideen: entprellt, misst selbst, ob die Änderung
      // gross genug ist (routes/jobs/ideen-auto-check.js). Wirft nie.
      // Nur ein Text-Write zählt: Umbenennen/Verschieben ändert den Text nicht.
      if (!saved?.no_change && typeof req.body?.html === 'string') noteIdeenPageSave(pageId, bookId, email);
    }
    catch (e) {
      if (e.code === 'EMPTY_BODY') return res.status(400).json({ error_code: 'EMPTY_BODY' });
      if (e.code === 'PAGE_CONFLICT') {
        let conflict = e;
        let mergeConflicts = null;
        if (typeof req.body?.base_html === 'string' && typeof req.body?.html === 'string') {
          try {
            const merge = await _mergeStaleWrite(pageId, req);
            if (merge.saved) {
              _noteConflict(email, bookId, req, 'merged', merge.saved);
              logger.info(`PAGE_MERGE Seite ${pageId}: Geraet ${req.body?.device_id || '-'} erwartete ${_logStamp(req.body?.expected_updated_at)}, kollisionsfrei gemergt, neu ${merge.saved.updated_at || '-'}.`);
              res.json(_publicPayload(merge.saved));
              noteIdeenPageSave(pageId, bookId, email);
              return;
            }
            mergeConflicts = merge.conflicts;
          } catch (e2) {
            if (e2.code !== 'PAGE_CONFLICT') {
              if (_sendSanitizeFailed(res, e2)) return;
              return _fail(res, e2, 'PUT /content/pages/:id (merge)');
            }
            conflict = e2;
          }
        }
        // Messpunkt fuer die Konflikt-Haeufigkeit: welches Geraet mit welchem
        // Stempel gegen welchen Server-Stand lief (sonst nirgends erfasst).
        // Tab + Weg trennen zwei Tabs desselben Browsers bzw. Autosave, Retry
        // und Outbox — die Device-ID allein ist in allen Tabs gleich.
        _noteConflict(email, bookId, req, 'rejected', conflict);
        logger.info(`PAGE_CONFLICT Seite ${pageId}: Geraet ${req.body?.device_id || '-'} Tab ${_logToken(req.body?.client_tab)} SW ${_logToken(req.body?.client_sw)} Weg ${_logToken(req.body?.save_reason)} erwartete ${_logStamp(req.body?.expected_updated_at)}, Server ${conflict.serverUpdatedAt} (Geraet ${conflict.serverEditorDevice || conflict.serverEditorEmail || '-'})${mergeConflicts ? `, Merge: ${mergeConflicts.length} Block-Kollision(en)` : ''}.`);
        // `merge_conflicts` nur wenn der Client `base_html` schickte: der
        // Server-Merge fand echte Block-Kollisionen (data-bid), nichts geschrieben.
        return res.status(409).json(_pageConflictPayload(conflict, email, mergeConflicts ? { merge_conflicts: mergeConflicts } : {}));
      }
      if (_sendSanitizeFailed(res, e)) return;
      _fail(res, e, 'PUT /content/pages/:id');
    }
  });

  // ── Page-Presence ────────────────────────────────────────────────────────
  // Heartbeat-Pings, damit die UI „Alice editiert gerade Seite X" anzeigen kann.
  // Client pingt waehrend Edit-Mode alle 30s; Server filtert Stale-Eintraege
  // (>90s) bei jedem List-Read.

  // POST /content/pages/:page_id/presence — Heartbeat. Min-Role viewer reicht;
  // Lese-Rollen koennen auch nur „lesen-da" signalisieren wenn wir das spaeter
  // brauchen. Auf editor-Rolle gaten, falls Datenschutz das verlangt — derzeit
  // keine Anforderung dafuer.
  router.post('/pages/:page_id/presence', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    const email = sessionEmail(req);
    if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
    const deviceId = req.body?.device_id;
    if (!_validDeviceId(deviceId)) return res.status(400).json({ error_code: 'INVALID_DEVICE_ID' });
    try {
      appUsersDevices.upsertDevice(deviceId, email, req.get('user-agent') || '');
      pagePresence.ping(pageId, email, bookId, deviceId);
    } catch (e) { return _fail(res, e, 'POST /content/pages/:id/presence'); }
    res.json({ ok: true });
  });

  // DELETE /content/pages/:page_id/presence — Eigener Edit-Exit (cancel/blur).
  // Optional — Stale-Filter wuerde den Eintrag eh nach 90s entfernen, aber
  // expliziter Abmelden gibt der UI sofortige Korrektheit.
  router.delete('/pages/:page_id/presence', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const bookId = _guardPage(req, res, pageId, 'viewer');
    if (bookId == null) return;
    const email = sessionEmail(req);
    if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
    // Body wird bei sendBeacon/keepalive nicht immer geparst; Query als Fallback.
    const deviceId = req.body?.device_id || req.query?.device_id;
    if (!_validDeviceId(deviceId)) return res.status(400).json({ error_code: 'INVALID_DEVICE_ID' });
    try { pagePresence.leave(pageId, email, deviceId); }
    catch (e) { return _fail(res, e, 'DELETE /content/pages/:id/presence'); }
    res.json({ ok: true });
  });

  // POST /content/pages — Neue Seite. Body: { book_id?, chapter_id?, name, html?, by_date? }.
  // `by_date`: Tagebuch-Eintrag nach dem Datum im Namen einsortieren statt anhaengen.
  // Mindestens einer von book_id/chapter_id ist Pflicht. minRole editor.
  router.post('/pages', jsonBody, async (req, res) => {
    const bookIdRaw = req.body?.book_id !== undefined ? toIntId(req.body.book_id) : null;
    const chapterIdRaw = req.body?.chapter_id !== undefined ? toIntId(req.body.chapter_id) : null;
    const name = (req.body?.name || '').toString().trim();
    if (!name) return res.status(400).json({ error_code: 'NAME_REQUIRED' });
    if (!bookIdRaw && !chapterIdRaw) return res.status(400).json({ error_code: 'BOOK_OR_CHAPTER_REQUIRED' });
    const effBookId = bookIdRaw || resolveChapterBookId(chapterIdRaw);
    if (!effBookId) return res.status(404).json({ error_code: 'BOOK_NOT_FOUND' });
    if (!guardBook(req, res, effBookId, 'editor')) return;
    // Kapitel muss im geprüften Buch liegen: mit eigenem book_id + fremdem
    // chapter_id landete die Seite sonst unter dem Kapitel eines fremden Buchs.
    if (chapterIdRaw && resolveChapterBookId(chapterIdRaw) !== effBookId) {
      return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_BOOK' });
    }
    // Nachgespielt aus der Offline-Warteschlange (lib/idempotency.js): derselbe
    // Schlüssel legt nicht doppelt an.
    const email = sessionEmail(req);
    if (await replayIdempotent(req, res, 'POST /content/pages', email)) return;
    try {
      const created = await contentStore.createPage({
        book_id: effBookId,
        chapter_id: chapterIdRaw || undefined,
        name,
        html: req.body?.html,
        by_date: req.body?.by_date === true,
      }, req);
      rememberIdempotent(req, 'POST /content/pages', email, created);
      logger.info(`Abschnitt angelegt: Seite ${created.id} «${created.name}» in ${chapterIdRaw ? `Kapitel ${chapterIdRaw}` : 'ohne Kapitel'}${typeof req.body?.html === 'string' && req.body.html ? ` (${req.body.html.length} Zeichen HTML)` : ''}.`);
      recordUsageEvent({ userEmail: email, event: 'content.created', bookId: effBookId, meta: { kind: 'page' } });
      res.json(created);
    } catch (e) {
      if (_sendSanitizeFailed(res, e)) return;
      _fail(res, e, 'POST /content/pages');
    }
  });

  // POST /content/pages/:page_id/move — Seite in ein anderes Buch verschieben.
  // Body: { target_book_id, target_chapter_id? }. minRole editor auf BEIDEN
  // Buechern. Blockiert durch fremden Page-Lock (lektorat-Session) wie der Save-
  // Pfad. Buchwelt-Analyse der Quelle wird gekappt (siehe contentStore.movePage).
  router.post('/pages/:page_id/move', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const sourceBookId = _guardPage(req, res, pageId, 'editor');
    if (sourceBookId == null) return;
    const targetBookId = toIntId(req.body?.target_book_id);
    if (!targetBookId) return res.status(400).json({ error_code: 'INVALID_TARGET_BOOK_ID' });
    if (targetBookId === sourceBookId) return res.status(400).json({ error_code: 'SAME_BOOK' });
    const hasChap = req.body?.target_chapter_id !== undefined
      && req.body?.target_chapter_id !== null && req.body?.target_chapter_id !== 0;
    const targetChapterId = hasChap ? toIntId(req.body.target_chapter_id) : null;
    // editor-Recht auf dem Ziel-Buch erzwingen.
    if (!guardBook(req, res, targetBookId, 'editor')) return;
    const email = sessionEmail(req);
    const blocking = bookAccess.getBlockingLockFor(pageId, email);
    if (blocking) return res.status(423).json({
      error_code: 'PAGE_LOCKED',
      locked_by_email: blocking.locked_by_email,
      expires_at: blocking.expires_at,
    });
    try {
      const result = await contentStore.movePage(pageId, { targetBookId, targetChapterId }, req);
      logger.info(`Abschnitt in anderes Buch verschoben: Seite ${pageId} Buch ${sourceBookId}→${targetBookId}${targetChapterId ? ` Kapitel ${targetChapterId}` : ' ohne Kapitel'}.`);
      res.json(result);
    } catch (e) {
      if (e.code === 'SAME_BOOK') return res.status(400).json({ error_code: 'SAME_BOOK' });
      if (e.code === 'TARGET_BOOK_NOT_FOUND') return res.status(404).json({ error_code: 'TARGET_BOOK_NOT_FOUND' });
      if (e.code === 'CHAPTER_NOT_IN_TARGET') return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_TARGET' });
      _fail(res, e, 'POST /content/pages/:id/move');
    }
  });

  // POST /content/pages/:page_id/split — Abschnitt teilen (Notebook-Editor).
  // Body: { head_html, tail_html, new_name, expected_updated_at?, device_id? }.
  // Kopf ersetzt den Body der Seite, Schwanz wird neue Seite direkt dahinter im
  // selben Kapitel. Gleiche Schranken wie der Save-Pfad: editor-Rolle, fremder
  // Page-Lock → 423, Stempel-Abweichung → 409. Beide Haelften gehen durch
  // denselben Sanitizer wie jeder Save (Facade-Chokepoint).
  router.post('/pages/:page_id/split', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    if (_guardPage(req, res, pageId, 'editor') == null) return;
    const b = req.body || {};
    const name = typeof b.new_name === 'string' ? b.new_name.trim() : '';
    if (!name) return res.status(400).json({ error_code: 'NAME_REQUIRED' });
    if (name.length > NAME_MAX) return res.status(400).json({ error_code: 'NAME_TOO_LONG' });
    if (typeof b.head_html !== 'string' || typeof b.tail_html !== 'string') {
      return res.status(400).json({ error_code: 'HTML_REQUIRED' });
    }
    if (!htmlToPlainText(b.head_html).trim() || !htmlToPlainText(b.tail_html).trim()) {
      return res.status(400).json({ error_code: 'SPLIT_EMPTY_PART' });
    }
    const email = sessionEmail(req);
    const blocking = bookAccess.getBlockingLockFor(pageId, email);
    if (blocking) return res.status(423).json({
      error_code: 'PAGE_LOCKED',
      locked_by_email: blocking.locked_by_email,
      expires_at: blocking.expires_at,
    });
    let deviceId = null;
    if (_validDeviceId(b.device_id)) {
      try { appUsersDevices.upsertDevice(b.device_id, email, req.get('user-agent') || '', _deviceTokenLabel(req)); deviceId = b.device_id; }
      catch { /* nicht-fatal: Seite traegt dann kein Geraet */ }
    }
    try {
      const out = await contentStore.splitPage(pageId, {
        headHtml: b.head_html,
        tailHtml: b.tail_html,
        newName: name,
        expectedUpdatedAt: b.expected_updated_at || null,
        deviceId,
      }, req);
      res.json(out);
    } catch (e) {
      if (e.code === 'PAGE_CONFLICT') {
        return res.status(409).json({
          error_code: 'PAGE_CONFLICT',
          server_updated_at: e.serverUpdatedAt || null,
          server_editor_email: e.serverEditorEmail || null,
          server_is_self: !!email && e.serverEditorEmail === email,
        });
      }
      if (e.code === 'NOT_FOUND') return res.status(404).json({ error_code: 'PAGE_NOT_FOUND' });
      if (_sendSanitizeFailed(res, e)) return;
      _fail(res, e, 'POST /content/pages/:id/split');
    }
  });

  // POST /content/pages/:page_id/merge-next — den direkt folgenden Abschnitt
  // (gleiche Geschwisterliste im Baum) in diesen aufgehen lassen (Kapitelbaum).
  // Body: { next_page_id, expected_updated_at?, next_expected_updated_at?,
  // device_id? }. B landet im Papierkorb, was an B haengt, zieht auf A
  // (lib/content-store/backends/localdb-merge-anchors.js). Schranken wie beim
  // Teilen, fuer BEIDE Seiten: editor-Rolle, fremder Page-Lock → 423,
  // Stempel-Abweichung → 409 PAGE_CONFLICT. Folgt B nicht mehr direkt →
  // 409 MERGE_NOT_ADJACENT; B mit Blog-Beitrag verknuepft → 409 MERGE_BLOG_LINKED.
  router.post('/pages/:page_id/merge-next', jsonBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const b = req.body || {};
    const nextId = toIntId(b.next_page_id);
    if (!nextId || nextId === pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    if (_guardPage(req, res, pageId, 'editor') == null) return;
    if (_guardPage(req, res, nextId, 'editor') == null) return;
    const email = sessionEmail(req);
    for (const id of [pageId, nextId]) {
      const blocking = bookAccess.getBlockingLockFor(id, email);
      if (blocking) return res.status(423).json({
        error_code: 'PAGE_LOCKED',
        page_id: id,
        locked_by_email: blocking.locked_by_email,
        expires_at: blocking.expires_at,
      });
    }
    // Wie beim Teilen: das Geraet erst registrieren — pages.last_editor_device_id
    // ist ein FK auf app_users_devices, ein unbekanntes Geraet liesse den Merge
    // sonst mit 500 scheitern.
    let deviceId = null;
    if (_validDeviceId(b.device_id)) {
      try { appUsersDevices.upsertDevice(b.device_id, email, req.get('user-agent') || '', _deviceTokenLabel(req)); deviceId = b.device_id; }
      catch { /* nicht-fatal: Seite traegt dann kein Geraet */ }
    }
    try {
      const out = await contentStore.mergePageWithNext(pageId, {
        nextPageId: nextId,
        expectedUpdatedAt: b.expected_updated_at || null,
        nextExpectedUpdatedAt: b.next_expected_updated_at || null,
        deviceId,
      }, req);
      res.json(out);
    } catch (e) {
      if (e.code === 'PAGE_CONFLICT') {
        return res.status(409).json({
          error_code: 'PAGE_CONFLICT',
          page_id: e.pageId ?? null,
          server_updated_at: e.serverUpdatedAt || null,
          server_editor_email: e.serverEditorEmail || null,
          server_is_self: !!email && e.serverEditorEmail === email,
        });
      }
      if (e.code === 'MERGE_NOT_ADJACENT' || e.code === 'MERGE_BLOG_LINKED') {
        return res.status(409).json({ error_code: e.code });
      }
      if (e.code === 'NOT_FOUND') return res.status(404).json({ error_code: 'PAGE_NOT_FOUND' });
      if (_sendSanitizeFailed(res, e)) return;
      _fail(res, e, 'POST /content/pages/:id/merge-next');
    }
  });

  // DELETE /content/pages/:page_id — Seite hart löschen; Inhalt geht in den
  // Papierkorb (content/trash.js). minRole editor.
  router.delete('/pages/:page_id', async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    if (_guardPage(req, res, pageId, 'editor') == null) return;
    const email = sessionEmail(req);
    const deviceId = _validDeviceId(req.query?.device_id) ? req.query.device_id : null;
    try {
      const out = await contentStore.deletePage(pageId, req, { deletedBy: email, deviceId });
      logger.info(`Abschnitt gelöscht: Seite ${pageId} «${out?.pageName || ''}» → Papierkorb (Geraet ${deviceId || '-'}).`);
      res.json({ ok: true });
    } catch (e) { _fail(res, e, 'DELETE /content/pages/:id'); }
  });

  // ── Manuskript-Bilder (Notebook-Editor) ────────────────────────────────────
  // Vom User eingefuegte Bilder, als BLOB an die Seite gebunden (CASCADE),
  // im Page-HTML referenziert als <img src="/content/page-image/:id">.

  // Rohe Bild-Bytes (Browser sendet den File-Body mit Content-Type: image/*).
  // `application/octet-stream` auch: eine Datei ohne vom System erkannten Typ
  // (leeres `File.type`) kommt so an — das Format prueft preparePageImage ohnehin
  // an den Magic Bytes, nicht am Header.
  const rawImageBody = express.raw({ type: ['image/*', 'application/octet-stream'], limit: '16mb' });

  // Fehler aus lib/page-image-prepare → error_code (der Client zeigt den Grund).
  const _IMAGE_ERRORS = {
    'image-too-large': ['IMAGE_TOO_LARGE', 413],
    'image-unsupported-format': ['IMAGE_UNSUPPORTED', 415],
  };

  // POST /content/pages/:page_id/images — Bild hochladen. minRole editor.
  // Body = rohe Bild-Bytes. sharp normalisiert (sRGB, EXIF-strip, max 2000px,
  // JPEG/PNG). Liefert { id, url, width, height, mime, animated }; `animated`
  // = die Quelle war animiert (GIF/WebP) und steht jetzt als Standbild da.
  router.post('/pages/:page_id/images', rawImageBody, async (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    setContext({ book: bookId });
    const raw = req.body;
    if (!Buffer.isBuffer(raw) || raw.length === 0) {
      return res.status(400).json({ error_code: 'EMPTY_IMAGE' });
    }
    try {
      const { preparePageImage } = require('../../lib/page-image-prepare');
      const { insertPageImage } = require('../../db/page-images');
      const prepared = await preparePageImage(raw);
      const id = insertPageImage({
        pageId,
        mime: prepared.mime,
        width: prepared.width,
        height: prepared.height,
        size: prepared.buffer.length,
        image: prepared.buffer,
      });
      res.json({
        id,
        url: `/content/page-image/${id}`,
        width: prepared.width,
        height: prepared.height,
        mime: prepared.mime,
        animated: !!prepared.animated,
      });
    } catch (e) {
      if (/^image-/.test(e.message || '')) {
        logger.warn(`POST /content/pages/:id/images: ${e.message}`);
        const [code, status] = _IMAGE_ERRORS[e.message] || ['INVALID_IMAGE', 400];
        return res.status(status).json({ error_code: code });
      }
      _fail(res, e, 'POST /content/pages/:id/images');
    }
  });

  // POST /content/pages/:page_id/images/adopt — Bilder, die per Kopieren/
  // Einfuegen aus einem ANDEREN Abschnitt hereinkamen, an diesen Abschnitt
  // binden. Body { ids: [Bild-ID, …] }. Ein Bild gehoert dem Abschnitt, in dem
  // es hochgeladen wurde (CASCADE): ohne eigene Kopie verschwaende es hier mit
  // dem Loeschen des Quell-Abschnitts, und Export/Fassung/Migration eines
  // anderen Buchs faenden es nicht (getBookPageImage prueft die Buch-ID).
  // Kopiert wird nur, was der User lesen darf (viewer am Quellbuch). Liefert
  // { map: { alteId: neueId } } — Bilder, die schon hierher gehoeren oder nicht
  // lesbar sind, fehlen in der Map.
  const ADOPT_MAX = 50;
  router.post('/pages/:page_id/images/adopt', jsonBody, (req, res) => {
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
    const bookId = _guardPage(req, res, pageId, 'editor');
    if (bookId == null) return;
    setContext({ book: bookId });
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(toIntId).filter(Boolean))] : null;
    if (!ids) return res.status(400).json({ error_code: 'INVALID_IDS' });
    try {
      const { copyPageImage } = require('../../db/page-images');
      const { resolveBookRole } = require('../../lib/acl');
      const map = {};
      for (const id of ids.slice(0, ADOPT_MAX)) {
        const newId = copyPageImage(id, pageId, (srcBookId) => !!resolveBookRole(req, srcBookId));
        if (newId) map[id] = newId;
      }
      const n = Object.keys(map).length;
      if (n) logger.info(`Bilder in Seite ${pageId} uebernommen: ${n} (${Object.entries(map).map(([a, b]) => `${a}→${b}`).join(', ')}).`);
      res.json({ map });
    } catch (e) { _fail(res, e, 'POST /content/pages/:id/images/adopt'); }
  });

  // GET /content/page-image/:id — Bild streamen. ACL-Owner-Scope via JOIN
  // page_id → pages.book_id (viewer reicht — Bild ist Teil des lesbaren Inhalts).
  // ?download=1 erzwingt Attachment-Disposition.
  router.get('/page-image/:id', (req, res) => {
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const { getPageImage } = require('../../db/page-images');
    const row = getPageImage(id);
    if (!row) return res.status(404).json({ error_code: 'IMAGE_NOT_FOUND' });
    if (!guardBook(req, res, row.book_id, 'viewer')) return;

    // Defense-in-depth: nur Raster-MIMEs inline; nosniff + restriktive CSP
    // verhindern HTML/Script-Interpretation des Bild-Bodys (Stored-XSS-Schutz).
    const { safeImageMime, FALLBACK_MIME } = require('../../lib/media-mime');
    const safe = safeImageMime(row.mime);
    const ext = (safe && safe.split('/')[1]) || 'jpg';
    res.setHeader('Content-Type', safe || FALLBACK_MIME);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // Unter einer ID aendern sich die Bytes nie (es gibt keine Update-Route):
    // der Browser darf lange cachen, ohne nachzufragen.
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    if (req.query.download || !safe) {
      res.setHeader('Content-Disposition', `attachment; filename="bild-${id}.${ext}"`);
    }
    res.setHeader('Content-Length', row.image.length);
    res.end(row.image);
  });
}

module.exports = { register };
