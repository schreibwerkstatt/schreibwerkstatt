'use strict';
// Geteilte Helfer der Share-Link-Routes (routes/share/reader.js + api.js):
// Konstanten/Regexes, SSR-Template-Laden, Content-Rendering (Manuskript-Stream),
// data-bid-Backfill + Auflösung, Leser-sichere Kommentar-Serialisierung.

const express = require('express');
const fs = require('fs');
const path = require('path');
const contentStore = require('./content-store');
const { loadContents, chapterScopeIds, bookScopeChapterIds } = require('./load-contents');
const { stripActiveContent } = require('./html-clean');
const { htmlToPlainText } = require('./html-text');
const { getBookSettings, getBookLocale } = require('../db/schema');
const headline = require('./headline-render');
const { tServer, tServerParams } = require('./i18n-server');
const redaktion = require('../db/redaktion');
const { getBookRole, hasMinRole } = require('../db/book-access');
const { SHARE_CREATE_MIN_ROLE } = require('../db/share-links');
const { isJournalisticBook } = require('./buchtyp');
const { createPacer } = require('./yield-loop');
const logger = require('../logger');

// ── Body-Parser-Middleware (von Reader- + API-Routen geteilt) ────────────────
const jsonBody = express.json();
const formBody = express.urlencoded({ extended: false });
const commentBody = (req, res, next) => {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.startsWith('application/x-www-form-urlencoded')) return formBody(req, res, next);
  return jsonBody(req, res, next);
};

const TEMPLATE_OK   = fs.readFileSync(path.join(__dirname, '..', 'public', 'share.html'), 'utf8');
const TEMPLATE_GONE = fs.readFileSync(path.join(__dirname, '..', 'public', 'share.gone.html'), 'utf8');

// Buchtypen, die als Sach-/Web-Text gelesen werden: Absatz-Modell bleibt der
// Web-Artikel-Stil (Leerzeile zwischen Absätzen, kein Einzug). Alle übrigen Typen
// (Roman, Krimi, Erzählung …) sowie null/„andere" sind Prosa → Buch-Stil mit
// Erstzeilen-Einzug (Klasse share-content--prose). Lyrik bleibt Web-Stil, weil
// Verse über das .poem-Markup eigene Formatierung tragen.
const NON_PROSE_BUCHTYPEN = new Set(['blog', 'sachbuch', 'wissenschaft', 'essay', 'lyrik']);
function articleStyleClass(bookId) {
  try {
    const { buchtyp } = getBookSettings(bookId);
    return NON_PROSE_BUCHTYPEN.has(buchtyp) ? '' : 'share-content--prose';
  } catch {
    return 'share-content--prose';
  }
}

const READER_NAME_MAX = 80;
const READER_EMAIL_MAX = 200;
const BODY_MAX = 4000;
const INTRO_MAX = 2000;
const ANCHOR_QUOTE_MAX = 600;
const ANCHOR_BID_RE = /^[0-9a-f]{6,32}$/i;
const READER_TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;
// Mail-Muster aus lib/email-norm.js. Leere Eingabe = Mail entfernen (kein Fehler).
const READER_EMAIL_RE = require('./email-norm').EMAIL_RE;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,32}$/;

// Leser-sichere Serialisierung eines share_comments-Rows. Gibt NIE author_email,
// reader_token oder ip_hash preis; `mine` wird gegen den Token des anfragenden
// Lesers berechnet (Self-Erkennung ohne andere Tokens zu leaken).
function serializeCommentForReader(row, readerToken) {
  const isAuthor = !!(row.is_author || row.author_email);
  return {
    id: row.id,
    parent_id: row.parent_id || null,
    name: isAuthor ? (row.author_display_name || null) : (row.reader_name || null),
    is_author: isAuthor,
    mine: !isAuthor && !!readerToken && row.reader_token === readerToken,
    body: row.body,
    created_at: row.created_at,
    edited_at: row.edited_at || null,
    resolved: !!row.resolved_at,
    // Nur für eigene Beiträge: ob eine Mail hinterlegt ist (→ Reply-
    // Benachrichtigung aktiv). Fremde Mailadressen werden NIE preisgegeben.
    email_set: !isAuthor && !!readerToken && row.reader_token === readerToken ? !!row.reader_email : undefined,
    anchor: row.anchor_bid
      ? { bid: row.anchor_bid, quote: row.anchor_quote || '', start: row.anchor_start, end: row.anchor_end }
      : null,
    // Aenderungsvorschlag (Review-Modus): Ersatztext + Entscheid des Autors.
    suggestion: row.suggestion_text != null
      ? { text: row.suggestion_text, state: row.suggestion_state || 'open' }
      : null,
  };
}

// Owner-Sicht (Karte, Leisten, Antwort, Vorschlags-Entscheid): die Zeile ohne
// das, was nur dem Leser bzw. dem Spam-Schutz gehoert. reader_token waere ein
// Generalschluessel fuer die oeffentlichen Self-Service-Routen (im Namen des
// Lesers bearbeiten/loeschen, sein Fazit lesen); reader_email dient nur der
// Reply-Benachrichtigung, die serverseitig laeuft; ip_hash ist Drossel-Material.
function serializeCommentForOwner(row) {
  if (!row) return row;
  const { reader_token, reader_email, ip_hash, ...rest } = row; // eslint-disable-line no-unused-vars
  return rest;
}

const { escapeSync, manuscriptStream, manuscriptRender } = require('./esm-bridge');
const { escHtml } = escapeSync();

function detectLang(req) {
  const accept = String(req.headers['accept-language'] || '').toLowerCase();
  if (accept.startsWith('en')) return 'en';
  return 'de';
}

// Ein Link lebt nur, solange sein Ersteller auf dem Buch noch die Rolle hat,
// mit der er ihn anlegen durfte. Entzug/Herabstufung widerruft die Links zwar
// schon in routes/book-access.js — dieser Check haelt auch Alt-Links und jeden
// anderen Weg ab, auf dem eine book_access-Zeile verschwindet. Alle Public-
// Endpunkte (Reader, Kommentare, Fazit, Threads, Bilder, TTS) laufen hier durch.
function creatorLostAccess(link) {
  try {
    return !hasMinRole(getBookRole(link.book_id, link.owner_email), SHARE_CREATE_MIN_ROLE);
  } catch (e) {
    logger.warn(`[share] Rollen-Check fehlgeschlagen book=${link.book_id}: ${e.message}`);
    return true;
  }
}

function isExpired(link) {
  // Abschnitt im Papierkorb: der Link kommt mit ihm zurueck (db/share-links.js#parkLinksOfPage).
  if (link.page_deletion_id) return 'revoked';
  if (link.revoked_at) return 'revoked';
  if (creatorLostAccess(link)) return 'revoked';
  if (link.expires_at && new Date(link.expires_at) <= new Date()) return 'expired';
  return null;
}

function fillTemplate(tpl, vars) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : ''));
}

function paragraphifyIntro(text) {
  if (!text) return '';
  const blocks = text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  return blocks.map(b => `<p>${escHtml(b).replace(/\n/g, '<br>')}</p>`).join('');
}

// Geteilter Manuskript-Stream-Renderer (public/js/, ESM) über die ESM-Bridge.
// SSoT für den Stream-Look von Bucheditor, Fassungen-Reader und Share.
async function getStream() {
  const [render, model] = await Promise.all([manuscriptRender(), manuscriptStream()]);
  return { renderStreamHtml: render.renderStreamHtml, fromGroups: model.fromGroups };
}

// Verankerte Leser-Kommentare + die schwebende Kommentar-Leiste haengen an
// data-bid auf den Bloecken (share-anchor.js). data-bid entsteht sonst nur am
// Editor-Write-Chokepoint — Legacy-/Import-Seiten haben keine. Die betroffenen
// Seiten des Link-Scopes einmalig nachziehen: additiv, ohne updated_at-Bump/
// Revision (backfillBlockIds ist idempotent: Seiten mit data-bid sind No-op).
// Best-effort — ein Fehler darf das Teilen/Lesen nie abbrechen. Wird sowohl beim
// Anlegen des Links als auch lazy beim Reader-GET aufgerufen, damit auch Links,
// die vor diesem Backfill angelegt wurden, beim ersten Aufruf repariert werden.
//
// Beim Reader-GET laeuft der Scan nur, wenn sich der Seitenbestand des Links
// seit dem letzten Lauf geaendert hat (Signatur aus Seiten-IDs + updated_at,
// reine Metadaten ohne HTML-Load). Sonst laese jeder Aufruf eines Buch-Shares
// den Text aller Abschnitte einmal zusaetzlich, nur um festzustellen, dass
// nichts zu tun ist. Neu importierte Abschnitte aendern die Signatur und werden
// beim naechsten Aufruf nachgezogen.
const _backfillSig = new Map(); // token → Signatur des zuletzt geprueften Bestands
const BACKFILL_SIG_MAX = 2000;

// `metas` = schon geladene { pages, chapters } des Aufrufers (Leseansicht), spart den zweiten Listen-Read.
async function backfillScopeBlockIds(link, metas0 = {}) {
  try {
    let metas = await scopePages(link, metas0);
    if (link.kind === 'page' && !metas.length) metas = [{ id: link.page_id, updated_at: '' }];
    const sig = metas.map(p => `${p.id}@${p.updated_at || ''}`).join('|');
    if (link.token && _backfillSig.get(link.token) === sig) return;
    let n = 0;
    const pace = createPacer();
    for (const p of metas) {
      await pace();
      try { if ((await contentStore.backfillBlockIds(p.id)).changed) n++; } catch { /* per-page best-effort */ }
    }
    if (link.token) {
      _backfillSig.delete(link.token);
      _backfillSig.set(link.token, sig);
      while (_backfillSig.size > BACKFILL_SIG_MAX) _backfillSig.delete(_backfillSig.keys().next().value);
    }
    if (n) logger.info(`[share/backfill] data-bid backfill auf ${n}/${metas.length} Seiten (kind=${link.kind} book=${link.book_id})`);
  } catch (e) {
    logger.warn('[share/backfill] data-bid backfill fehlgeschlagen: ' + e.message);
  }
}

// Link-Vorschauen (Messenger/Social-Unfurler) und Crawler holen die Leseansicht,
// sobald jemand den Link postet. Sie bekommen die Seite weiterhin, zaehlen aber
// nicht als Leser-Aufruf (view_count, share_views) — sonst stuende in der
// Statistik des Autors fuer jeden geteilten Link ein Leser, der nie gelesen hat.
const PREVIEW_BOT_RE = /(facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp|slackbot|slack-imgproxy|telegrambot|twitterbot|linkedinbot|discordbot|skypeuripreview|microsoftpreview|googlebot|google-inspectiontool|bingbot|bingpreview|applebot|duckduckbot|yandex|baiduspider|redditbot|pinterestbot|embedly|iframely|mastodon|vkshare|(?<!cu)bot\b|crawler|spider|preview|headlesschrome)/i;
function isPreviewBot(req) {
  const ua = String(req.headers?.['user-agent'] || '');
  if (!ua) return true; // ohne User-Agent: Skript, kein Browser
  return PREVIEW_BOT_RE.test(ua);
}

// Manuskript-Bild-Refs im oeffentlichen Reader-HTML von der auth-geschuetzten
// /content/page-image/:id-URL auf den token-gebundenen Share-Endpoint umschreiben
// (der Reader laeuft ohne Session; /content/* wuerde 401/Redirect liefern).
function _rewriteShareImageSrc(html, token) {
  if (!html || html.indexOf('/content/page-image/') === -1) return html || '';
  return html.replace(/\/content\/page-image\/(\d+)/g, (m, id) => `/share/${token}/page-image/${id}`);
}

// Einziger Chokepoint fuer HTML, das in die OEFFENTLICHE Reader-View geht: erst
// aktive Inhalte entfernen, dann Bild-Refs auf den token-gebundenen Endpoint
// umschreiben.
//
// Why der Strip hier, obwohl `cleanPageHtml` ihn schon am Schreibweg macht: der
// Schreibweg raeumt nur, was NEU gespeichert wird. Zeilen, die vor dieser
// Regel in die DB kamen (Alt-Bestand, Blog-Import, wiederhergestellte Fassung),
// tragen ihr HTML unveraendert weiter — und diese View ist die einzige Stelle,
// an der es ohne Login und ohne Editor-Dazwischen an Fremde ausgeliefert wird.
// Der Fast-Path in stripActiveContent parst dafuer im Normalfall nicht.
function _publicShareHtml(html, token) {
  return _rewriteShareImageSrc(stripActiveContent(html || ''), token);
}

// ── Bearbeitungsstand (docs/bearbeitungsstand.md) ───────────────────────────
// Kleiner Hinweis «Stand: Rohfassung» unter jeder Abschnitts-Ueberschrift
// (Buch-/Kapitel-Share) bzw. im Masthead (Abschnitts-Share). Nur Stufen der
// Kette des Buchs — eine Stufe der anderen Kette (Buchtyp seither gewechselt)
// gilt wie ueberall als «ohne». Der Hinweis ist Metadata, kein Beitragstext:
// Umfang/Lesezeit (`htmlToPlainLength`) und Vorlesen (`TTS_SKIP_BLOCK_SEL`)
// lassen ihn aus.
const STATUS_CLASS = 'share-status';
const _STATUS_BLOCK_RE = new RegExp(`<p\\b[^>]*\\bclass="${STATUS_CLASS}\\b[^"]*"[^>]*>[\\s\\S]*?<\\/p>`, 'gi');

/** `(pageId) => statusKey|null` fuer das Buch. Best-effort: ein Fehler kostet
 *  nur den Hinweis, nie die Leseansicht. */
function _statusLookup(bookId) {
  try {
    const chain = redaktion.statusChain(isJournalisticBook(Number(bookId)));
    const map = redaktion.listBookStatus(bookId);
    return (pageId) => {
      const s = map[String(pageId)]?.status;
      return s && chain.includes(s) ? s : null;
    };
  } catch (e) {
    logger.warn(`[share] Bearbeitungsstand nicht geladen: ${e.message}`);
    return () => null;
  }
}

/** «Stand: Rohfassung» (unescaped). */
function editStatusText(status, lang) {
  return tServerParams('share.reader.edit_status',
    { status: tServer(`redaktion.status.${status}`, lang) }, lang);
}

/** Block unter der Abschnitts-Ueberschrift; '' ohne Stufe. Der Rang als
 *  Variantenklasse, damit die Farbe der Stufe folgt. */
function _statusBlockHtml(status, lang) {
  if (!status) return '';
  return `<p class="${STATUS_CLASS} ${STATUS_CLASS}--r${redaktion.statusRank(status)}">${escHtml(editStatusText(status, lang))}</p>`;
}

// Titel-Kopf je Seite fuer den Manuskript-Stream (Buch-/Kapitel-Share).
// Reicht den Kopf aus lib/headline-render.js als fertiges Markup weiter — der
// Stream-Adapter kennt die Titel-Werkstatt bewusst nicht (er ist ESM + pure,
// die Markup-SSoT ist CJS). Mit `statusOf` kommt der Bearbeitungsstand als
// Block unter die Ueberschrift — ohne die Seite zum Beitrag (`article`) zu machen.
function _makeStreamPageHead(statusOf, lang) {
  return (p, pd) => {
    const status = statusOf ? _statusBlockHtml(statusOf((pd || p).id), lang) : '';
    if (headline.needsOwnHead(p)) {
      return { name: headline.pageTitle(p), before: headline.kickerHtml(p), after: headline.leadHtml(p) + status };
    }
    return status ? { after: status, article: false } : null;
  };
}

/** Diagramme fuer die SSR-Leseansicht fertig rendern.
 *
 *  Ohne diesen Schritt zieht der ANONYME Leser die 3,4-MB-mermaid-Lib, nur um
 *  ein Bild zu sehen (public/js/share-reader/diagrams.js). `mode: 'screen'`
 *  liefert beide Themes im Markup, weil die SSR-Antwort den Modus des Lesers
 *  nicht kennen kann.
 *
 *  ERST NACH Umfangs-/Lesezeit-Rechnung und Inhaltsverzeichnis aufrufen: die
 *  messenden Schichten schneiden Diagramm-NOTATION aus (`stripDiagramBlocks`
 *  greift auf `pre.mermaid`), ein bereits ersetzter Knoten waere ihnen Prosa —
 *  die Zeichenzahl zaehlte dann die Knotenbeschriftungen mit.
 *
 *  NON-FATAL: schlaegt es fehl, kommt das HTML unveraendert zurueck, der `<pre>`
 *  bleibt stehen und der Client-Rueckfall greift wie bisher. */
async function renderContentDiagrams(html) {
  if (typeof html !== 'string' || !html) return html;
  try {
    const { resolveDiagramsInHtml } = require('./diagram-export');
    return await resolveDiagramsInHtml(html, { mode: 'screen' });
  } catch (e) {
    logger.warn(`[share] Diagramm-Rendering uebersprungen: ${e.message}`);
    return html;
  }
}

/** Querverweise aufloesen und Legenden nummerieren — fuer die oeffentliche
 *  Leseansicht.
 *
 *  DERSELBE WEG WIE JEDER EXPORT: `buildXrefContext` + `applyXrefsInHtml` aus
 *  lib/xref-render.js. Der Share-Reader ist ein Ausgabeweg wie PDF oder EPUB,
 *  und die Nummer ist eine Eigenschaft dieses Ausgabewegs — ohne diesen Schritt
 *  stuende beim Leser „vgl. Abb. 3.2" neben einer Legende ohne jede Nummer, und
 *  der Verweistext waere der Cache vom Einfuege-Zeitpunkt statt der Stand von
 *  heute.
 *
 *  SCOPE IST DER SHARE, NICHT DAS BUCH: ein Kapitel-Share zaehlt seine eigenen
 *  Abbildungen, ein Seiten-Share die der Seite (siehe xref-number.js). Genau
 *  dafuer bekommt `buildXrefContext` die `groups` der gerenderten Einheit.
 *
 *  NON-FATAL: schlaegt es fehl, kommt das HTML unveraendert zurueck — eine
 *  Leseansicht ohne Nummern ist vollstaendig, eine kaputte waere es nicht.
 *
 *  Kapitel-Labels bleiben offen (nested-arabisch): die Leseansicht hat kein
 *  Exportprofil und damit keine eigene Kapitel-Nummerierung. */
async function applyXrefsForShare(html, bookId, groups) {
  if (typeof html !== 'string' || !html) return html;
  try {
    const { buildXrefContext, applyXrefsInHtml } = require('./xref-render');
    const ctx = await buildXrefContext({ bookId, groups });
    const res = await applyXrefsInHtml(html, ctx);
    return res.html;
  } catch (e) {
    logger.warn(`[share] Querverweise uebersprungen: ${e.message}`);
    return html;
  }
}

/** `lang="de-CH"` der Buchsprache für Titel, Text, Verzeichnis und Nachricht der
 *  Leseansicht: `<html lang>` trägt die Sprache der Bedienoberfläche (Browser des
 *  Lesers), Silbentrennung und Screenreader brauchen die des Texts. Ganzes
 *  Attribut statt Wert, damit ohne Buchsprache keines dasteht. */
function contentLangAttr(link) {
  let locale = '';
  try { locale = getBookLocale(link.book_id, link.owner_email) || ''; } catch { /* Oberflächensprache gilt */ }
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(locale) ? `lang="${locale}"` : '';
}

// Fehlender Inhalt (404 der Facade) → null, die Route antwortet «Not found».
// Alles andere ist ein Fehler des Servers: mit Buch ins Log und weiterwerfen
// (Express → 500), sonst sähe ein kaputter Link wie ein gelöschter Text aus.
// `sentry: false`: der Fehler-Handler (lib/async-routes.js) meldet ihn schon.
function _contentFailed(link, e) {
  if (e?.status === 404) return null;
  logger.error(`[share/render] ${link.kind} book=${link.book_id} token=${String(link.token || '').slice(0, 8)}: ${e?.stack || e}`, { sentry: false });
  throw e;
}

// `opts.lang` gesetzt (nur die Leseansicht) → Bearbeitungsstand je Abschnitt
// mitrendern; der TTS-Guard ruft ohne und bekommt den reinen Text.
async function loadContentForLink(link, opts = {}) {
  const statusOf = opts.lang ? _statusLookup(link.book_id) : null;
  const pageHead = _makeStreamPageHead(statusOf, opts.lang);
  if (link.kind === 'page') {
    try {
      const pd = await contentStore.loadPage(link.page_id);
      // Seiten-Share hat keinen Manuskript-Stream: der Kopf wird hier gesetzt,
      // und seine drei Teile stehen bewusst NICHT beieinander im Fliesstext.
      // Der Titel ist die H1 der Leseansicht; die Dachzeile gehoert direkt
      // darueber (sie qualifiziert die Schlagzeile — getrennt gelesen ist sie
      // nur eine Zeile in Versalien), der Lead an den Anfang des Beitrags, den
      // er eroeffnet. Als schlichte Absaetze uebereinander im Body waren die
      // beiden von ersten Textabsaetzen nicht zu unterscheiden — genau die
      // Verwechslung, gegen die die Titel-Werkstatt die Felder trennt.
      headline.attachPageHeadline(pd, link.book_id);
      const lead = headline.leadHtml(pd);
      // Eine Seite ist hier die ganze gerenderte Einheit — ohne Kapitel im
      // Scope zaehlen die Abbildungen durchgehend ab 1 (siehe xref-number.js).
      const numbered = await applyXrefsForShare(
        pd.html || '', link.book_id,
        [{ chapterId: pd.chapter_id ?? null, chapter: null, pages: [{ p: pd, pd }] }],
      );
      return {
        title: headline.pageTitle(pd),
        kicker: headline.kickerHtml(pd),
        html: _publicShareHtml((lead ? lead + '\n' : '') + numbered, link.token),
        toc: [],
        editStatus: statusOf ? statusOf(pd.id) : null,
      };
    } catch (e) {
      return _contentFailed(link, e);
    }
  }
  if (link.kind === 'book') {
    // Ganzes Buch in Reihenfolge: Kapitel-Ueberschrift (h2) + Seiten (h3),
    // inkl. Sub-Kapitel (loadContents liefert alle Seiten chapter-geordnet).
    try {
      let book, groups;
      try {
        ({ book, groups } = await loadContents({ scope: 'book', id: link.book_id }));
      } catch (e) {
        // Leeres Buch (oder alle Kapitel ausgeschlossen): leere Leseansicht wie
        // beim leeren Kapitel, nicht «Not found» — der Link lebt ja.
        if (e.code !== 'BOOK_EMPTY') throw e;
        return { title: link.book_name || '', html: '', toc: [] };
      }
      const { renderStreamHtml, fromGroups } = await getStream();
      const { html, toc } = renderStreamHtml(fromGroups(groups, { pageHead }));
      const numbered = await applyXrefsForShare(html, link.book_id, groups);
      return { title: book.name || '', html: _publicShareHtml(numbered, link.token), toc: _tocWithTeasers(toc, groups) };
    } catch (e) {
      return _contentFailed(link, e);
    }
  }
  // chapter — das Kapitel als ganzer Teilbaum: eigene Abschnitte, dann die
  // Unterkapitel mit ihren Ueberschriften (loadContents, wie der Kapitel-Export;
  // ausgeschlossene Unterkapitel fallen raus). Der Kapitelname steht bereits im
  // Seiten-Header (h1), darum nur DESSEN Heading nicht im Body (omitChapterId);
  // die Ebenen darunter ruecken eine Stufe hoch.
  try {
    const chapter = await contentStore.loadChapter(link.chapter_id);
    const title = chapter.name || chapter.chapter_name || '';
    let groups;
    try {
      ({ groups } = await loadContents({ scope: 'chapter', id: link.chapter_id, includeSubchapters: true }));
    } catch (e) {
      if (e.code !== 'CHAPTER_EMPTY') throw e;
      return { title, html: '', toc: [] };
    }
    const { renderStreamHtml, fromGroups } = await getStream();
    const entries = fromGroups(groups, { pageHead });
    const { html, toc } = renderStreamHtml(entries, { pageTag: 'h2', omitChapterId: link.chapter_id });
    const numbered = await applyXrefsForShare(html, link.book_id, groups);
    return {
      title,
      html: _publicShareHtml(numbered, link.token),
      toc: _tocWithTeasers(toc, groups),
    };
  } catch (e) {
    return _contentFailed(link, e);
  }
}

// ── Scope eines Links (SSoT) ────────────────────────────────────────────────
// Welche Kapitel und Abschnitte ein Link zeigt — dieselbe Menge, die
// loadContentForLink rendert. Konsumenten: Bild-Endpoint, Lesetiefe-Beacon,
// Block-ID-Backfill, Render-Cache-Signatur. Ein eigener Scope-Check daneben
// driftet: der Bild-Endpoint lieferte so Bilder ausgeschlossener Kapitel aus,
// der Beacon nahm Kapitel fremder Buecher an.
//
// Kapitel-IDs: Seiten-Share → leer (er hat keine Kapitel-Gliederung);
// Kapitel-Share → Teilbaum ohne ausgeschlossene Unterkapitel; Buch-Share →
// alle nicht ausgeschlossenen Kapitel.
async function scopeChapterIds(link, chapters = null) {
  if (link.kind === 'page') return new Set();
  const list = chapters || await contentStore.listChapters(link.book_id);
  return link.kind === 'chapter' ? chapterScopeIds(link.chapter_id, list) : bookScopeChapterIds(list);
}

/** Liegt eine Seite (`{ id, book_id?, chapter_id }`, Form von listPages) im Scope? */
function pageInScope(link, page, chapterIds) {
  const id = page.id;
  if (link.kind === 'page') return id === link.page_id;
  if (Number(page.book_id ?? link.book_id) !== Number(link.book_id)) return false;
  if (page.chapter_id == null) return link.kind === 'book';
  return chapterIds.has(page.chapter_id);
}

/** Seiten-Metadaten (ohne HTML) im Scope, in listPages-Reihenfolge. */
async function scopePages(link, { pages = null, chapters = null } = {}) {
  const all = pages || await contentStore.listPages(link.book_id);
  const ids = await scopeChapterIds(link, chapters);
  return all.filter(p => pageInScope(link, p, ids));
}

// Teaser an die Seiten-Eintraege des Inhaltsverzeichnisses haengen. Das
// Verzeichnis ist die Uebersicht, fuer die der Teaser geschrieben ist — im
// Beitrag selbst steht er nie (lib/headline-render.js). `p.hl` haengt nur in
// publizistischen Buechern, sonst bleibt die Liste unveraendert.
function _tocWithTeasers(toc, groups) {
  const byPage = new Map();
  for (const g of groups || []) {
    for (const x of g.pages || []) {
      const t = headline.teaserText(x.p);
      if (t) byPage.set(String(x.p.id), t);
    }
  }
  if (!byPage.size) return toc;
  return toc.map(e => (e.pageId != null && byPage.has(String(e.pageId))
    ? { ...e, teaser: byPage.get(String(e.pageId)) }
    : e));
}

// Inhaltsverzeichnis fuer Buch-/Kapitel-Shares (nur wenn show_toc aktiv und
// mehr als ein Eintrag vorhanden — ein Single-Eintrag-TOC bringt nichts).
// Gerendert als linke Leiste (Pendant zur Bucheditor-Outline): im Grid sticky
// links, gestapelt (mobil) als Box ueber dem Inhalt.
function buildTocBlock(content, lang, langAttr = '') {
  if (!content?.toc || content.toc.length < 2) return '';
  const items = content.toc.map(e =>
    `<li class="share-toc__item share-toc__item--l${e.level}"><a class="share-toc__link" href="#${escHtml(e.anchor)}">${escHtml(e.label)}</a>${
      e.teaser ? `<p class="share-toc__teaser">${escHtml(e.teaser)}</p>` : ''}</li>`
  ).join('');
  const heading = escHtml(tServer('share.reader.toc_heading', lang));
  return `<aside class="share-toc">
    <nav class="share-toc__inner" aria-label="${heading}">
      <h2 class="share-toc__heading">${heading}</h2>
      <ol class="share-toc__list"${langAttr ? ` ${langAttr}` : ''}>${items}</ol>
    </nav>
  </aside>`;
}

// Block-ID → Seite auflösen, mit Per-Buch-Memo. Verankerte Kommentare speichern
// nur die data-bid (keine page_id — Blöcke können zwischen Seiten wandern); die
// Zuordnung ergibt sich erst aus dem aktuellen Seiteninhalt. Da page-comment-counts
// bei jedem Tree-Refresh läuft, wird das Ergebnis pro Buch gecacht und über eine
// günstige Signatur (Seitenzahl + max updated_at, beides aus den Metadaten ohne
// HTML-Load) invalidiert. Nicht gefundene Bids werden als null gecacht (Block
// gelöscht / nie auf einer Seite); eine spätere Bearbeitung bumpt updated_at und
// verwirft den Cache. data-bid ist buchweit eindeutig → Scope = alle Buch-Seiten.
const _bidPageCache = new Map(); // bookId → { sig, map: { bid → pageId|null } }

async function resolveBidsToPages(bookId, bids) {
  const wanted = [...bids];
  if (!wanted.length) return {};
  const metas = await contentStore.listPages(bookId);
  let maxUpdated = '';
  for (const m of metas) { if (m.updated_at && m.updated_at > maxUpdated) maxUpdated = m.updated_at; }
  const sig = `${metas.length}:${maxUpdated}`;
  let entry = _bidPageCache.get(bookId);
  if (!entry || entry.sig !== sig) { entry = { sig, map: {} }; _bidPageCache.set(bookId, entry); }

  const remaining = wanted.filter(b => entry.map[b] === undefined);
  if (remaining.length) {
    // null = nicht auffindbar (Block geloescht / nie auf einer Seite).
    Object.assign(entry.map, await contentStore.findPagesByBlockIds(bookId, remaining));
  }
  const out = {};
  for (const b of wanted) out[b] = entry.map[b] ?? null;
  return out;
}

// Hinweisseite statt der Leseansicht: Link widerrufen / abgelaufen / unbekannt,
// oder zu viele Aufrufe.
const GONE_PAGES = {
  revoked: { status: 410, key: 'revoked' },
  expired: { status: 410, key: 'expired' },
  missing: { status: 404, key: 'missing' },
  busy: { status: 429, key: 'busy' },
};
function renderGone(req, res, kind) {
  const lang = detectLang(req);
  const { status, key } = GONE_PAGES[kind] || GONE_PAGES.expired;
  const heading = tServer(`share.reader.${key}_heading`, lang);
  const html = fillTemplate(TEMPLATE_GONE, {
    lang,
    title: status === 410 ? tServer('share.reader.gone.title', lang) : heading,
    heading,
    body: tServer(`share.reader.${key}_body`, lang),
  });
  res.set('Cache-Control', 'no-store');
  res.status(status).type('html').send(html);
}

// Zeichenzahl des sichtbaren Textes eines Reader-Inhalts (fuer Umfang +
// Lesezeit-Schaetzung). Laeuft durch dieselbe SSoT wie die App-Statistik
// (lib/html-text.js, auch von routes/sync.js genutzt) statt durch eine eigene
// Regex-Kette — sonst driftet der dem Leser gezeigte Umfang gegen die Zahl im
// Buch: Diagramm-Quelltext zaehlte hier mit und dort nicht.
function htmlToPlainLength(html) {
  if (!html) return 0;
  // Titel-Kopf raus: Umfang und Lesezeit messen den BEITRAG. Dachzeile und Lead
  // sind Metadata und zaehlen nirgends als Prosa — genau dafuer stehen sie nicht
  // im Fliesstext (lib/headline-render.js#stripHeadBlocks).
  // Ebenso der Bearbeitungsstand.
  return htmlToPlainText(headline.stripHeadBlocks(html).replace(_STATUS_BLOCK_RE, ' ')).length;
}

module.exports = {
  _tocWithTeasers,
  jsonBody, formBody, commentBody,
  TEMPLATE_OK, TEMPLATE_GONE,
  NON_PROSE_BUCHTYPEN, articleStyleClass,
  READER_NAME_MAX, READER_EMAIL_MAX, BODY_MAX, INTRO_MAX, ANCHOR_QUOTE_MAX,
  ANCHOR_BID_RE, READER_TOKEN_RE, READER_EMAIL_RE, TOKEN_RE,
  serializeCommentForReader, serializeCommentForOwner, escHtml, detectLang, isExpired, creatorLostAccess, fillTemplate, paragraphifyIntro,
  getStream, backfillScopeBlockIds, isPreviewBot, loadContentForLink, contentLangAttr, scopeChapterIds, pageInScope, scopePages, buildTocBlock, resolveBidsToPages, renderGone,
  htmlToPlainLength, renderContentDiagrams, editStatusText, STATUS_CLASS,
};
