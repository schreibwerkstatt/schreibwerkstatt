'use strict';
// Share-Link Public-Reader: SSR-Leseansicht (GET /share/:token) und Bilder des
// geteilten Inhalts. Kommentare: routes/share/reader-comments.js. Ohne Session —
// Mount in server.js VOR dem Auth-Guard.

const shareLinks = require('../../db/share-links');
const shareReview = require('../../db/share-review');
const rateLimit = require('../../lib/share-ratelimit');
const { tServer, tServerParams } = require('../../lib/i18n-server');
const logger = require('../../logger');
const H = require('../../lib/share-helpers');
const tts = require('../../lib/tts-synth');
const { getBookLocale } = require('../../db/schema');
const { renderGeneralCommentsHtml } = require('../../lib/share-comments-ssr');
const { buildPromo } = require('../../lib/share-promo');
const { absoluteUrl } = require('../../lib/public-url');
const contentStore = require('../../lib/content-store');
const { publicLink, signViewId, ipHashOf, withinLimit } = require('../../lib/share-public');
const renderCache = require('../../lib/share-render-cache');

const {
  TEMPLATE_OK, articleStyleClass, READER_NAME_MAX, BODY_MAX,
  escHtml, detectLang, contentLangAttr, fillTemplate, paragraphifyIntro,
  backfillScopeBlockIds, scopeChapterIds, pageInScope, buildTocBlock, editStatusText, isPreviewBot,
} = H;

const { sessionEmail } = require('../../lib/acl');
const { toIntId } = require('../../lib/validate');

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
    const id = toIntId(req.params.id);
    if (!id) return res.status(404).type('html').send('Not found');
    const link = publicLink(req, res, 'image');
    if (!link) return;
    if (!withinLimit(req, res, rateLimit.checkLight(`img:${link.token}`, ipHashOf(req)), { mode: 'image' })) return;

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
    const viewIpHash = ipHashOf(req);
    if (!withinLimit(req, res, rateLimit.checkView(token, viewIpHash), { mode: 'html', label: 'reader' })) return;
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
    if (!rendered) return H.renderGone(req, res, 'missing');
    const { content, contentChars, contentHtml } = rendered;

    // Sprache des Inhalts (Buch) neben der Sprache der Oberflaeche (Leser).
    const langAttr = contentLangAttr(link);

    const introAuthor = link.owner_display_name || tServer('share.reader.anon_author', lang);
    const introLabel = tServerParams('share.reader.intro_label', { name: introAuthor }, lang);
    const introBlock = link.intro
      ? `<aside class="share-intro" aria-label="${escHtml(introLabel)}">
        <div class="share-intro__label">${escHtml(introLabel)}</div>
        <div class="share-intro__body" ${langAttr}>${paragraphifyIntro(link.intro)}</div>
      </aside>`
      : '';

    const tocBlock = link.show_toc ? buildTocBlock(content, lang, langAttr) : '';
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
        data-success-msg="${escHtml(tServer('share.reader.comment_submitted', lang))}">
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
    const readerKeys = ['anchor_cta', 'composer_title', 'reply', 'reply_parent_gone',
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
      'suggestion_quote_too_long', 'suggestion_erase', 'suggestion_erase_hint', 'suggestion_label_delete',
      'comment_rate_limited_min', 'comment_rate_limited_minOne', 'review_bar_text', 'review_bar_pick', 'review_not_claimed', 'review_ended', 'review_take_over_confirm',
      // Lesestand (share-reader/review-progress.js)
      'mark_cta', 'mark_label', 'mark_goto', 'mark_remove', 'progress_hint', 'progress_drafts', 'progress_mark_hint'];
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
      content_lang_attr: langAttr,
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
}

module.exports = { register };
