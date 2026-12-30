'use strict';
// Share-Link Public-Reader: SSR-Leseansicht (GET /share/:token) + Leser-
// Self-Service (Kommentar abgeben/bearbeiten/löschen/erledigen, Namen ändern,
// Threads-JSON). Ohne Session — Mount in server.js VOR dem Auth-Guard.

const shareLinks = require('../../db/share-links');
const shareReview = require('../../db/share-review');
const rateLimit = require('../../lib/share-ratelimit');
const { setContext } = require('../../lib/log-context');
const { emitBookMeta } = require('../../lib/book-events');
const { tServer, tServerParams } = require('../../lib/i18n-server');
const notify = require('../../lib/notify');
const logger = require('../../logger');
const H = require('../../lib/share-helpers');
const tts = require('../../lib/tts-synth');
const { getBookLocale } = require('../../db/schema');
const { renderGeneralCommentsHtml } = require('../../lib/share-comments-ssr');
const { buildPromo } = require('../../lib/share-promo');
const { absoluteUrl } = require('../../lib/public-url');
const contentStore = require('../../lib/content-store');
const { publicLink, signViewId } = require('../../lib/share-public');
const renderCache = require('../../lib/share-render-cache');

const {
  commentBody, TEMPLATE_OK, articleStyleClass,
  READER_NAME_MAX, READER_EMAIL_MAX, BODY_MAX, ANCHOR_QUOTE_MAX,
  ANCHOR_BID_RE, READER_TOKEN_RE, READER_EMAIL_RE, TOKEN_RE,
  serializeCommentForReader, escHtml, detectLang, isExpired,
  fillTemplate, paragraphifyIntro, backfillScopeBlockIds, scopeChapterIds, pageInScope,
  buildTocBlock, editStatusText, isPreviewBot,
} = H;

// Drossel der Leser-Self-Service-Routen; antwortet selbst mit 429.
function actionAllowed(req, res, token) {
  const rl = rateLimit.checkAction(token, rateLimit.hashIp(clientIp(req) || ''));
  if (rl.allowed) return true;
  res.setHeader('Retry-After', String(rl.retryAfterSec));
  res.status(429).json({ error_code: 'RATE_LIMITED', retry_after: rl.retryAfterSec });
  return false;
}
const { sessionEmail } = require('../../lib/acl');
const { clientIp } = require('../../lib/client-ip.js');

// Lesezeit-Schaetzung: durchschnittliche stille Lesegeschwindigkeit ~1100
// Zeichen/Min (≈200 WpM Prosa). Zeichen ist die primaere Umfangs-Kennzahl.
const CHARS_PER_MINUTE = 1100;

function register(router) {
  // ── Public: Manuskript-Bild eines geteilten Inhalts ────────────────────────
  // Token-gebundener Bild-Stream (der Reader laeuft ohne Session; /content/* ist
  // auth-geschuetzt). Scope-Check: das Bild muss zu einer Seite im Link-Scope
  // gehoeren — derselbe Scope, den die Leseansicht rendert (share-helpers#pageInScope:
  // ausgeschlossene Kapitel eines Buch-Shares gehoeren nicht dazu).
  router.get('/:token/page-image/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).type('html').send('Not found');
    const link = publicLink(req, res, 'image');
    if (!link) return;
    const rl = rateLimit.checkLight(`img:${link.token}`, rateLimit.hashIp(clientIp(req) || ''));
    if (!rl.allowed) { res.setHeader('Retry-After', String(rl.retryAfterSec)); return res.status(429).type('text').send('Too many requests'); }

    const { getPageImage } = require('../../db/page-images');
    const row = getPageImage(id);
    // Ohne page_id gehoert das Bild einer Ablage-Passage — nie Teil der Leseansicht.
    if (!row || !row.image || row.page_id == null) return res.status(404).type('html').send('Not found');
    const chapterIds = link.kind === 'page' ? new Set() : await scopeChapterIds(link);
    // row.id ist die Bild-ID — die Seite explizit uebergeben.
    const page = { id: row.page_id, book_id: row.book_id, chapter_id: row.chapter_id };
    if (!pageInScope(link, page, chapterIds)) return res.status(404).type('html').send('Not found');

    const { safeImageMime, FALLBACK_MIME } = require('../../lib/media-mime');
    const safe = safeImageMime(row.mime);
    res.setHeader('Content-Type', safe || FALLBACK_MIME);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // private: kein geteilter Cache (Proxy/CDN) darf das Bild halten — nach dem
    // Widerruf des Links waere es dort sonst bis zum Ablauf weiter abrufbar.
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Length', row.image.length);
    res.end(row.image);
  });

  // ── Public: Reader-View ───────────────────────────────────────────────────
  router.get('/:token', async (req, res) => {
    const link = publicLink(req, res, 'html', {
      onGone: (gone, l) => logger.warn(`[share/reader] 410 ${gone} token=${l.token.slice(0, 8)} book=${l.book_id}`),
    });
    if (!link) return;
    const token = link.token;
    // Drossel: jeder Aufruf rendert den ganzen geteilten Inhalt (Buch-Share =
    // ganzes Buch). Grosszuegig fuer Leser, eng genug gegen eine Schleife.
    const viewIpHash = rateLimit.hashIp(clientIp(req) || '');
    const viewRl = rateLimit.checkView(token, viewIpHash);
    if (!viewRl.allowed) {
      logger.warn(`[share/reader] rate-limit token=${token.slice(0, 8)} ipHash=${viewIpHash}`);
      res.setHeader('Retry-After', String(viewRl.retryAfterSec));
      return res.status(429).type('text').send('Too many requests');
    }
    // Legacy-/Import-Seiten ohne data-bid einmalig nachziehen, damit verankerte
    // Kommentare (Selektions-Button + schwebende Leiste) funktionieren — auch fuer
    // Links, die vor dem Backfill-on-create angelegt wurden. Idempotent, additiv.
    // Seiten-/Kapitel-Metadaten einmal laden: Backfill-Signatur und Render-Cache
    // teilen sie (beides reine Metadaten, kein HTML).
    let metas = {};
    try {
      const [pages, chapters] = await Promise.all([
        contentStore.listPages(link.book_id), contentStore.listChapters(link.book_id),
      ]);
      metas = { pages, chapters };
    } catch { /* Helfer laden dann selbst */ }
    await backfillScopeBlockIds(link, metas);
    const lang = detectLang(req);
    const rendered = await renderCache.renderedContent(link, lang, metas);
    if (!rendered) return res.status(404).type('html').send('Not found');
    const { content, contentChars, contentHtml } = rendered;

    const introAuthor = link.owner_display_name || tServer('share.reader.anon_author', lang);
    const introLabel = tServerParams('share.reader.intro_label', { name: introAuthor }, lang);
    const introBlock = link.intro
      ? `<aside class="share-intro" aria-label="${escHtml(introLabel)}">
        <div class="share-intro__label">${escHtml(introLabel)}</div>
        <div class="share-intro__body">${paragraphifyIntro(link.intro)}</div>
      </aside>`
      : '';

    const tocBlock = link.show_toc ? buildTocBlock(content, lang) : '';
    const layoutClass = tocBlock ? 'share-layout--has-toc' : '';

    // Umfang + Lesezeit (dem Leser oben angezeigt), beim Abschnitts-Share dazu
    // der Bearbeitungsstand (Buch/Kapitel: je Abschnitt unter der Ueberschrift). Zeichen als Primaerkennzahl,
    // Minuten als abgeleitete Schaetzung (min. 1).
    const readMinutes = Math.max(1, Math.round(contentChars / CHARS_PER_MINUTE));
    const metaBlock = contentChars > 0
      ? `<div class="share-header__meta">
          <span class="share-header__meta-item">${escHtml(tServerParams('share.reader.char_count', { count: contentChars.toLocaleString(lang === 'en' ? 'en-US' : 'de-CH') }, lang))}</span>
          <span class="share-header__meta-item">${escHtml(tServerParams('share.reader.reading_time', { min: readMinutes }, lang))}</span>
          ${content.editStatus ? `<span class="share-header__meta-item">${escHtml(editStatusText(content.editStatus, lang))}</span>` : ''}
        </div>`
      : '';

    // Lesetiefe-Zuordnung fuer den Reader: pro Kapitel der Anker seiner Ueberschrift
    // (Buch-Shares). read-depth.js nutzt aufeinanderfolgende Kapitel-Anker als
    // Grenzen → Ø-Lesetiefe pro Kapitel (chapter_id = echter FK). Kapitel-Shares
    // zeigen ihre eigene Ueberschrift nicht (omitChapterId) → nur Gesamt-Tiefe.
    const readDepthChapters = (content.toc || [])
      .filter(e => link.kind === 'book' && e.level === 1 && e.chapterId)
      .map(e => ({ id: e.chapterId, anchor: e.anchor }));

    // SSR zeigt die allgemeinen Threads (inkl. Antworten) im selben Karten-Markup
    // wie der Client; verankerte hydriert share-reader.js in die schwebende Leiste.
    const generalCommentsHtml = await renderGeneralCommentsHtml(shareLinks.listCommentsByToken(token), lang);

    const fallback = req.query?.cmt;
    const fallbackMsg = fallback === 'ok'   ? tServer('share.reader.comment_submitted', lang)
                      : fallback === 'rate' ? tServer('share.reader.comment_rate_limited', lang)
                      : fallback === 'empty'? tServer('share.reader.form_empty', lang)
                      : fallback === 'long' ? tServer('share.reader.form_error', lang)
                      : fallback === 'err'  ? tServer('share.reader.form_error', lang)
                      : '';
    const fallbackBlock = fallbackMsg
      ? `<div class="share-comments__status share-comments__status--${escHtml(String(fallback))}" role="status">${escHtml(fallbackMsg)}</div>`
      : '';
    const formBlock = `${fallbackBlock}<form id="share-comment-form" class="share-comments__form" autocomplete="off"
        method="POST" action="/share/${escHtml(token)}/comment"
        data-empty-msg="${escHtml(tServer('share.reader.form_empty', lang))}"
        data-rate-msg="${escHtml(tServer('share.reader.comment_rate_limited', lang))}"
        data-error-msg="${escHtml(tServer('share.reader.form_error', lang))}"
        data-success-msg="${escHtml(tServer('share.reader.comment_submitted', lang))}"
        data-anon="${escHtml(tServer('share.reader.anon', lang))}">
        <label class="share-comments__label">
          <span>${escHtml(tServer('share.reader.comment_form_name', lang))}</span>
          <input type="text" name="reader_name" maxlength="${READER_NAME_MAX}" placeholder="${escHtml(tServer('share.reader.comment_form_name_placeholder', lang))}">
        </label>
        <label class="share-comments__label">
          <span>${escHtml(tServer('share.reader.comment_form_body', lang))}</span>
          <textarea name="body" rows="4" required maxlength="${BODY_MAX}"></textarea>
        </label>
        <input type="text" name="_hp" tabindex="-1" autocomplete="off" aria-hidden="true" class="share-comments__hp">
        <div class="share-comments__actions">
          <button type="submit">${escHtml(tServer('share.reader.comment_form_submit', lang))}</button>
          <span id="share-comment-status" class="share-comments__status" role="status"></span>
        </div>
      </form>`;

    // Reader-Config (Token + i18n) fuer share-reader.js. JSON in <script type=
    // "application/json"> — `<` escapen, damit kein `</script>`-Breakout moeglich.
    const readerKeys = ['anchor_cta', 'composer_title', 'composer_general_title', 'reply',
      'reply_placeholder', 'send', 'cancel', 'close', 'anchor_truncated', 'you_badge', 'author_badge', 'resolved_badge',
      'jump_to_text', 'anchor_stale', 'anchor_changed', 'threads_heading', 'threads_empty',
      'your_name', 'comment_as', 'change_name', 'set_name', 'name_modal_title', 'name_modal_intro',
      'name_modal_save', 'name_modal_skip', 'anon', 'comment_form_body', 'comment_form_submit',
      'comment_submitted', 'comment_rate_limited', 'form_empty', 'form_error', 'comments_empty',
      'options_label', 'theme_label', 'theme_auto', 'theme_light', 'theme_dark',
      'delete', 'delete_confirm', 'mark_done', 'reopen', 'delete_has_replies',
      'email_optional_hint', 'email_notice_on', 'name_modal_email', 'email_invalid', 'link_gone',
      'edit', 'edit_save', 'edited_badge', 'new_reply_badge',
      'tts_listen', 'tts_listen_hint', 'tts_pause', 'tts_resume', 'tts_skip', 'tts_prev', 'tts_stop',
      'tts_rate', 'tts_reading', 'tts_paused', 'tts_loading', 'tts_error',
      'resume_reading', 'back_to_top',
      'prefs_label', 'prefs_font_size', 'prefs_size_small', 'prefs_size_normal', 'prefs_size_large', 'prefs_size_xlarge',
      'prefs_line_width', 'prefs_width_narrow', 'prefs_width_normal', 'prefs_width_wide',
      'prefs_typeface', 'prefs_serif', 'prefs_sans',
      'feedback_heading', 'feedback_intro', 'feedback_rating_label', 'feedback_star',
      'feedback_comment_placeholder', 'feedback_submit', 'feedback_update',
      'feedback_thanks', 'feedback_error', 'feedback_change',
      // Review-Link (share-reader/composer.js, thread-render.js, review.js)
      'suggestion_label', 'suggestion_accepted', 'suggestion_rejected', 'suggestion_mode_label',
      'suggestion_mode_comment', 'suggestion_mode_suggest', 'suggestion_text_label',
      'suggestion_reason_placeholder', 'suggestion_unchanged',
      'review_heading', 'review_pick_title', 'review_pick_intro', 'review_done_badge', 'review_as',
      'review_done_msg', 'review_reopen', 'review_finish_intro', 'review_note_placeholder', 'review_finish',
      'review_pick_intro_open', 'review_pick_other', 'review_name_placeholder', 'review_join', 'review_taken_badge',
      'review_full', 'suggestion_open', 'suggestion_decided', 'identity_sync_failed', 'tts_unavailable',
      'suggestion_quote_too_long', 'review_not_claimed', 'review_take_over_confirm'];
    const readerI18n = {};
    for (const k of readerKeys) readerI18n[k] = tServer(`share.reader.${k}`, lang);
    // Vorlesen (TTS): nur `enabled`, Atempausen und die Buchsprache (Satz-
    // trennung, POST /share/:token/tts in routes/share/tts.js) ans Frontend —
    // Host/Voice/Key bleiben server-seitig (Kern lib/tts-synth.js).
    let ttsLang = '';
    try { ttsLang = getBookLocale(link.book_id, link.owner_email) || ''; } catch { /* noop */ }
    const ttsCfg = { enabled: tts.isEnabled(), pause: tts.pauseConfig(), lang: ttsLang };

    // Aufruf protokollieren (Gesamtzaehler + share_views-Zeile fuer eindeutige
    // Besucher/Lesedauer). ip_hash gehasht wie bei Kommentaren. viewId geht an den
    // Reader, damit er die Verweildauer per Beacon nachtragen kann. DB-Fehler
    // duerfen die Leseansicht nie blockieren.
    // Nicht gezaehlt: Link-Vorschauen/Crawler (holen die Seite, sobald der Link
    // gepostet wird) und der Ersteller selbst, wenn er im selben Browser
    // angemeldet seinen Link prueft. Ohne viewId senden dwell/read-depth nichts.
    let viewId = null;
    const selfView = !!link.owner_email && sessionEmail(req) === link.owner_email;
    if (!selfView && !isPreviewBot(req)) {
      try {
        viewId = shareLinks.recordShareView(token, viewIpHash);
      } catch (e) { logger.warn(`[share/view] record fehlgeschlagen: ${e.message}`); }
    }

    // Review-Modus: Kollegen lesen gegen, kein App-Hinweis (lib/share-promo.js).
    const isReview = link.mode === 'review';
    const promo = buildPromo(isReview ? { ...link, show_promo: 0 } : link, lang);
    const configJson = JSON.stringify({
      token, lang, viewId: signViewId(viewId, token), i18n: readerI18n, tts: ttsCfg, promo: promo.config,
      readDepth: { chapters: readDepthChapters },
      // Reviewer-Namen (ohne Anspruch/Notiz); den eigenen Stand holt der Reader
      // mit seinem reader_token ueber GET /share/:token/review (routes/share/review.js).
      review: isReview ? { reviewers: shareReview.listReviewers(token).map(r => ({ id: r.id, name: r.name })) } : null,
    }).replace(/</g, '\\u003c');

    // Bei Buch-Shares ist content.title bereits der Buchname — keine Doppelung
    // (Buch-Zeile leer, H1 = Buchname). Sonst "Seite/Kapitel · Buch".
    const isBook = link.kind === 'book';
    const html = fillTemplate(TEMPLATE_OK, {
      lang,
      config_json: configJson,
      layout_class: layoutClass,
      article_class: articleStyleClass(link.book_id),
      title: escHtml(isBook ? content.title : `${content.title} – ${link.book_name}`),
      book_name: escHtml(isBook ? '' : (link.book_name || '')),
      target_name: escHtml(content.title),
      // Dachzeile publizistischer Beitraege (nur Seiten-Share, sonst leer):
      // fertiges Markup aus lib/headline-render.js, dort bereits escaped. Der
      // Lead steht nicht hier, sondern als Vorspann am Beitragsanfang.
      head_kicker: content.kicker || '',
      author_name: escHtml(link.owner_display_name || tServer('share.reader.anon_author', lang)),
      t_by: escHtml(tServer('share.reader.by', lang)),
      t_skip: escHtml(tServer('share.reader.skip_to_content', lang)),
      t_threads_heading: escHtml(tServer('share.reader.threads_heading', lang)),
      t_general_heading: escHtml(tServer('share.reader.general_heading', lang)),
      reading_meta: metaBlock,
      intro_block: introBlock,
      toc_block: tocBlock,
      content_html: contentHtml,
      anchored_comments_html: '',
      general_comments_html: generalCommentsHtml,
      form_block: formBlock,
      footer_app: promo.footerHtml,
      // Datenschutz-Link im Footer: sonst sieht der anonyme Leser nirgends, was
      // beim Lesen erfasst wird (Verweildauer, Lesetiefe, Reichweitenmessung).
      privacy_url: escHtml(absoluteUrl('/datenschutz')),
      t_privacy: escHtml(tServer('privacy.footerLink', lang)),
      // Umfang als Property; der Token im Pfad faellt in lib/analytics-url.js weg.
      analytics_kind: encodeURIComponent(link.kind || ''),
    });

    res.set('Cache-Control', 'no-store');
    res.status(200).type('html').send(html);
  });

  // ── Public: Kommentar abgeben ──────────────────────────────────────────────
  router.post('/:token/comment', commentBody, (req, res) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const wantsJson = ct.startsWith('application/json');
    const respond = (status, errorCode, extra) => {
      if (wantsJson) return res.status(status).json({ error_code: errorCode, ...(extra || {}) });
      const flag = errorCode === 'BODY_REQUIRED' ? 'empty'
                : errorCode === 'BODY_TOO_LONG' ? 'long'
                : errorCode === 'NAME_TOO_LONG' ? 'long'
                : errorCode === 'RATE_LIMITED'  ? 'rate'
                : errorCode === 'GONE'          ? 'gone'
                : errorCode === 'NOT_FOUND'     ? 'gone'
                : 'err';
      res.redirect(303, `/share/${encodeURIComponent(token)}?cmt=${flag}`);
    };

    const token = String(req.params.token || '');
    if (!TOKEN_RE.test(token)) return respond(404, 'NOT_FOUND');
    const link = shareLinks.getShareLinkByToken(token);
    if (!link) return respond(404, 'NOT_FOUND');
    setContext({ book: link.book_id });
    if (isExpired(link)) return respond(410, 'GONE');

    let body = String((req.body?.body || '')).trim();
    let readerName = String((req.body?.reader_name || '')).trim();
    // Aenderungsvorschlag: nur im Review-Modus und nur verankert (Pruefung des
    // Ankers unten). Die Begruendung (body) ist dann optional.
    const suggestionRaw = link.mode === 'review' && typeof req.body?.suggestion === 'string'
      ? req.body.suggestion.replace(/\r\n?/g, '\n') : null;
    const suggestion = suggestionRaw != null && suggestionRaw.trim() ? suggestionRaw.trim() : null;
    if (suggestion && suggestion.length > BODY_MAX) return respond(400, 'BODY_TOO_LONG');
    const readerEmailRaw = String((req.body?.reader_email || '')).trim();
    const hp = String((req.body?._hp || '')).trim();
    if (hp) {
      logger.warn(`[share/comment] honeypot triggered token=${token.slice(0, 8)}`);
      return respond(400, 'INVALID');
    }
    if (!body && !suggestion) return respond(400, 'BODY_REQUIRED');
    if (body.length > BODY_MAX) return respond(400, 'BODY_TOO_LONG');
    if (readerName.length > READER_NAME_MAX) return respond(400, 'NAME_TOO_LONG');
    // Mail optional: leer = keine; gesetzt = formal valide + Längenlimit.
    if (readerEmailRaw && (readerEmailRaw.length > READER_EMAIL_MAX || !READER_EMAIL_RE.test(readerEmailRaw))) {
      return respond(400, 'INVALID_EMAIL');
    }
    const readerEmail = readerEmailRaw || null;

    // Optionale Anker-/Thread-/Identitaets-Felder (nur JSON-Pfad; No-JS-Form
    // schickt sie nicht → allgemeine Anmerkung). Defensiv validiert.
    const readerTokenRaw = String((req.body?.reader_token || '')).trim();
    const readerToken = READER_TOKEN_RE.test(readerTokenRaw) ? readerTokenRaw : null;

    let parentId = null;
    let anchorBid = null;
    let anchorQuote = null;
    let anchorStart = null;
    let anchorEnd = null;

    if (req.body?.parent_id != null && req.body.parent_id !== '') {
      const target = parseInt(req.body.parent_id, 10);
      if (!Number.isInteger(target)) return respond(400, 'INVALID_PARENT');
      // Antwort auf einen beliebigen Kommentar DIESES Links — der Thread bleibt
      // flach (eine Ebene): eine Antwort auf eine Antwort hängt unter denselben
      // Root. resolveThreadRootId normalisiert auf die Root-ID.
      parentId = shareLinks.resolveThreadRootId(target, token);
      if (!parentId) return respond(400, 'INVALID_PARENT');
      // Anker wird vom Root geerbt — eingehende Anker-Felder bei Replies ignoriert.
    } else if (req.body?.anchor_bid != null && req.body.anchor_bid !== '') {
      anchorBid = String(req.body.anchor_bid).trim().toLowerCase();
      if (!ANCHOR_BID_RE.test(anchorBid)) return respond(400, 'INVALID_ANCHOR');
      // Vorschlag: Zitat ungekuerzt (bis BODY_MAX, sonst Ablehnen) — gekuerzt ersetzte
      // «Uebernehmen» nur einen Teil der Stelle, der Rest stuende doppelt im Text.
      const quoteRaw = String(req.body?.anchor_quote || '');
      if (suggestion && quoteRaw.length > BODY_MAX) return respond(400, 'SUGGESTION_ANCHOR_TOO_LONG');
      anchorQuote = suggestion ? quoteRaw : quoteRaw.slice(0, ANCHOR_QUOTE_MAX);
      const s = parseInt(req.body?.anchor_start, 10);
      const e = parseInt(req.body?.anchor_end, 10);
      if (Number.isInteger(s) && Number.isInteger(e) && s >= 0 && e > s) {
        anchorStart = s;
        anchorEnd = e;
      }
    }
    if (suggestion && (!anchorBid || !anchorQuote)) return respond(400, 'SUGGESTION_NEEDS_ANCHOR');
    if (suggestion && suggestion === anchorQuote.trim()) return respond(400, 'SUGGESTION_UNCHANGED');
    // Review-Modus: ein Browser, der einen Reviewer-Namen beansprucht hat,
    // kommentiert unter diesem Namen — der Filter der Owner-Leiste und der
    // Abschluss-Stand haengen an genau diesem Namen.
    if (link.mode === 'review' && readerToken) {
      const reviewer = shareReview.reviewerForReader(token, readerToken);
      if (reviewer) readerName = reviewer.name;
    }

    const ip = clientIp(req) || '';
    const ipHash = rateLimit.hashIp(ip);
    const rl = rateLimit.check(token, ipHash);
    if (!rl.allowed) {
      logger.warn(`[share/comment] rate-limit token=${token.slice(0, 8)} ipHash=${ipHash}`);
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return respond(429, 'RATE_LIMITED', { retry_after: rl.retryAfterSec });
    }

    try {
      const comment = shareLinks.insertComment({
        token,
        readerName: readerName || null,
        readerEmail,
        readerToken,
        body,
        ipHash,
        parentId,
        anchorBid,
        anchorQuote,
        anchorStart,
        anchorEnd,
        suggestion: parentId ? null : suggestion,
      });
      logger.info(`[share/comment] new token=${token.slice(0, 8)} book=${link.book_id} bytes=${body.length} anchored=${!!anchorBid} reply=${!!parentId} suggestion=${!!(suggestion && !parentId)}`);
      // Owner per Mail benachrichtigen (fire-and-forget, gedrosselt, opt-out).
      notify.maybeNotifyShareComment(link, comment).catch(() => {});
      emitBookMeta(link.book_id, 'comments');
      if (wantsJson) {
        return res.json({ ok: true, comment: serializeCommentForReader(comment, readerToken) });
      }
      return res.redirect(303, `/share/${encodeURIComponent(token)}?cmt=ok`);
    } catch (e) {
      logger.error('[share/comment] DB-Fehler: ' + e.message);
      respond(500, 'DB_ERROR');
    }
  });

  // ── Public: Threads (verankerte + allgemeine Kommentare) als JSON ──────────
  // Reader-Frontend hydriert daraus Inline-Highlights + Thread-Popover. `rt` =
  // Reader-Token des Browsers (optional, fuer Self-Erkennung). no-store.
  // Der Live-Poll (alle 10 s) fragt meist einen unveraenderten Stand ab: statt
  // no-store `private, no-cache` — der Browser revalidiert jedes Mal, Express
  // beantwortet ein passendes If-None-Match (ETag ueber den Body) mit 304. Nur
  // der Browser selbst haelt die Antwort; `rt` steht in der URL, also auch im
  // Cache-Schluessel.
  router.get('/:token/threads', (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    const rl = rateLimit.checkLight(`threads:${token}`, rateLimit.hashIp(clientIp(req) || ''));
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({ error_code: 'RATE_LIMITED', retry_after: rl.retryAfterSec });
    }
    const rtRaw = String(req.query?.rt || '').trim();
    const readerToken = READER_TOKEN_RE.test(rtRaw) ? rtRaw : null;
    try {
      const rows = shareLinks.listCommentsByToken(token, { order: 'asc' });
      res.set('Cache-Control', 'private, no-cache');
      res.json({ comments: rows.map(r => serializeCommentForReader(r, readerToken)) });
    } catch (e) {
      logger.error('[share/threads GET] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: Reader-Namen nachträglich ändern ───────────────────────────────
  // Setzt der Leser oben rechts einen neuen (oder leeren) Namen, ziehen ALLE
  // seiner bisherigen Kommentare unter diesem Link auf den neuen Namen nach —
  // Zuordnung über sein Browser-reader_token (kein Auth, Self-Identität). Leerer
  // Name → anonymisiert (reader_name = NULL).
  // Review-Link: ein Browser, der einen Reviewer beansprucht hat, behaelt dessen
  // Namen (Reviewer-Filter der Owner-Leisten und Abschluss-Stand haengen daran,
  // siehe POST /comment) — nur die Mail laesst sich hier aendern.
  router.post('/:token/reader-name', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const rtRaw = String(req.body?.reader_token || '').trim();
    if (!READER_TOKEN_RE.test(rtRaw)) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    let newName = String(req.body?.reader_name || '').trim();
    if (newName.length > READER_NAME_MAX) return res.status(400).json({ error_code: 'NAME_TOO_LONG' });
    const newEmailRaw = String(req.body?.reader_email || '').trim();
    if (newEmailRaw && (newEmailRaw.length > READER_EMAIL_MAX || !READER_EMAIL_RE.test(newEmailRaw))) {
      return res.status(400).json({ error_code: 'INVALID_EMAIL' });
    }

    if (link.mode === 'review') {
      const reviewer = shareReview.reviewerForReader(token, rtRaw);
      if (reviewer) newName = reviewer.name;
    }

    try {
      const changed = shareLinks.updateReaderIdentity(token, rtRaw, newName || null, newEmailRaw || null);
      if (changed) emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, updated: changed });
    } catch (e) {
      logger.error('[share/reader-identity POST] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar als erledigt markieren / wieder öffnen ───────
  // Leser-Self-Service über sein Browser-reader_token (kein Auth). Nur eigene
  // Root-Threads; teilt die resolved_at-Spalte mit dem Owner-Resolve.
  router.patch('/:token/comment/:id/resolve', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error_code: 'INVALID_ID' });
    const rtRaw = String(req.body?.reader_token || '').trim();
    if (!READER_TOKEN_RE.test(rtRaw)) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const resolved = req.body?.resolved !== false;
    // Offener Aenderungsvorschlag: darueber entscheidet der Autor. Ein vom Leser
    // erledigter, aber unentschiedener Vorschlag verschwaende aus den Markierungen
    // der Owner-Leisten und hielte den Review-Stand fuer immer unvollstaendig.
    // Erst den Besitz pruefen: sonst verriete 409 vs. 404 den Vorschlagsstatus
    // beliebiger Kommentare anderer Links.
    const own = shareLinks.getReaderComment(id, token, rtRaw);
    if (!own) return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (resolved && own.suggestion_state === 'open') {
      return res.status(409).json({ error_code: 'SUGGESTION_OPEN' });
    }

    try {
      const ok = shareLinks.setReaderCommentResolved(id, token, rtRaw, resolved);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      logger.info(`[share/comment] ${resolved ? 'resolve' : 'reopen'} id=${id} durch=leser token=${token.slice(0, 8)}`);
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, resolved });
    } catch (e) {
      logger.error('[share/comment resolve PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar bearbeiten ───────────────────────────────────
  // Self-Service via reader_token (kein Auth). Nur eigene Reader-Beiträge
  // (author_email IS NULL); setzt edited_at als „bearbeitet"-Marker.
  router.patch('/:token/comment/:id', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error_code: 'INVALID_ID' });
    const rtRaw = String(req.body?.reader_token || '').trim();
    if (!READER_TOKEN_RE.test(rtRaw)) return res.status(400).json({ error_code: 'INVALID_TOKEN' });
    const body = String(req.body?.body || '').trim();
    if (body.length > BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
    // Eigener Aenderungsvorschlag: Ersatztext aenderbar, solange der Autor nicht
    // entschieden hat; die Begruendung darf dann leer sein (wie beim Anlegen).
    let suggestion;
    if (typeof req.body?.suggestion === 'string') {
      const own = shareLinks.getCommentById(id);
      if (!own || own.share_token !== token || own.reader_token !== rtRaw || own.suggestion_text == null) {
        return res.status(404).json({ error_code: 'NOT_FOUND' });
      }
      if (own.suggestion_state !== 'open') return res.status(409).json({ error_code: 'SUGGESTION_DECIDED' });
      suggestion = req.body.suggestion.replace(/\r\n?/g, '\n').trim();
      if (!suggestion) return res.status(400).json({ error_code: 'BODY_REQUIRED' });
      if (suggestion.length > BODY_MAX) return res.status(400).json({ error_code: 'BODY_TOO_LONG' });
      if (suggestion === String(own.anchor_quote || '').trim()) return res.status(400).json({ error_code: 'SUGGESTION_UNCHANGED' });
    }
    if (!body && suggestion === undefined) return res.status(400).json({ error_code: 'BODY_REQUIRED' });

    try {
      const ok = shareLinks.editReaderComment(id, token, rtRaw, body, suggestion);
      if (!ok) return res.status(404).json({ error_code: 'NOT_FOUND' });
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true, comment: serializeCommentForReader(shareLinks.getCommentById(id), rtRaw) });
    } catch (e) {
      logger.error('[share/comment edit PATCH] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  // ── Public: eigenen Kommentar löschen ──────────────────────────────────────
  // Self-Service via reader_token. Hart löschen nur, wenn der Beitrag KEINE
  // Antworten hat — sonst würde der Owner-Reply per CASCADE still verschwinden
  // (→ 409 HAS_REPLIES, Frontend bietet dann nur „Erledigt" an).
  router.delete('/:token/comment/:id', commentBody, (req, res) => {
    const link = publicLink(req, res, 'json');
    if (!link) return;
    const token = link.token;
    if (!actionAllowed(req, res, token)) return;

    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error_code: 'INVALID_ID' });
    const rtRaw = String(req.body?.reader_token || '').trim();
    if (!READER_TOKEN_RE.test(rtRaw)) return res.status(400).json({ error_code: 'INVALID_TOKEN' });

    try {
      const own = shareLinks.getReaderComment(id, token, rtRaw);
      if (!own) return res.status(404).json({ error_code: 'NOT_FOUND' });
      // „Keine Antworten" prueft das DELETE selbst (atomar): eine Autor-Antwort,
      // die zwischen Pruefung und Loeschen ankommt, riss sonst per CASCADE mit.
      const ok = shareLinks.deleteReaderComment(id, token, rtRaw);
      if (!ok) {
        if (shareLinks.commentHasReplies(id)) return res.status(409).json({ error_code: 'HAS_REPLIES' });
        return res.status(404).json({ error_code: 'NOT_FOUND' });
      }
      logger.info(`[share/comment DELETE] token=${token.slice(0, 8)} book=${link.book_id} id=${id}`);
      emitBookMeta(link.book_id, 'comments');
      res.json({ ok: true });
    } catch (e) {
      logger.error('[share/comment DELETE] ' + e.message);
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });
}

module.exports = { register };
