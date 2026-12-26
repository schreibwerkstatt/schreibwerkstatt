'use strict';
// Oeffentliche Inhaltsseiten fuer Erstbesucher (vor dem Auth-Guard gemountet):
//   GET /schreiben           — Themenseite Schreiben (die drei Editoren)
//   GET /lektorat            — Themenseite KI-Lektorat
//   GET /testleser           — Themenseite Testleser-Feedback
//   GET /buchanalyse         — Themenseite Figuren, Zeitstrahl, Kontinuität
//   GET /stil                — Themenseite Wiederholungen, Füllwörter, Satzlänge
//   GET /plot                — Themenseite Plot-Werkstatt
//   GET /manuskript          — Themenseite Normseite, Exposé, PDF/EPUB
//   GET /sachbuch            — Themenseite Recherche, Quellen, Zitierstil
//   GET /funktionen          — Funktionsuebersicht (routes/public-features.js)
//
// Indexierbar wie Landing und Datenschutz (gleicher Schalter `seo.indexable`);
// die Pfade stehen in PUBLIC_PAGE_PATHS und damit in der Sitemap (routes/public.js).
// Sprache allein aus der URL (`?lang=en`, sonst Deutsch) — lib/public-render.js#pageLang.

const express = require('express');
const { tServer, tServerParams } = require('../lib/i18n-server');
const {
  render, toInlineJson, pageLang, demoUrl, appName, seoLinks, breadcrumbLd,
  langSwitchVars, setPublicPageHeaders, headMetaHtml, ogImageUrl, publicFooterHtml, publicHeaderHtml, publicTopbarHtml,
} = require('../lib/public-render');

const router = express.Router();

// Themenseiten: Key-Praefix publicPage.<key>.* (navLabel, title, metaDescription,
// h1, intro, s1..s3 Title/Text, faq1..faq3 Q/A). Jede Seite zielt auf eine
// Suchanfrage, die Autor:innen tatsaechlich stellen (title/h1 tragen sie). Je Abschnitt ein Produktbild aus /img/landing/
// (pre-auth frei, erzeugt von `npm run shots:landing`), `accent` =
// Kartenfarbe der App fuer Ueberschriften (wie /funktionen).
const TOPICS = {
  schreiben: { accent: 'bookeditor', imgs: ['notebook', 'fokus', 'schreiben'] },
  lektorat:  { accent: 'stil',  imgs: ['lektorat-text', 'lektorat', 'bewertung'] },
  testleser: { accent: 'share', imgs: ['teilen', 'testleser', 'kommentare'] },
  buchanalyse: { accent: 'figuren', imgs: ['buchanalyse', 'chat', 'bewertung'] },
  stil:       { accent: 'heatmap', imgs: ['ueberblick', 'lektorat-text', 'lektorat'] },
  plot:       { accent: 'plot', imgs: ['plot', 'chat', 'buchanalyse'] },
  manuskript: { accent: 'pdfexport', imgs: ['export', 'bewertung', 'schreiben'] },
  sachbuch:   { accent: 'recherche', imgs: ['recherche', 'notebook', 'lektorat-text'] },
};
const _img = (name) => `/img/landing/${name}.webp`;

// Funktionsuebersicht /funktionen: eigenes Modul, hier eingehaengt, damit sie
// mit den Themenseiten in der Sitemap steht.
const featuresRouter = require('./public-features');
router.use(featuresRouter);

const PUBLIC_PAGE_PATHS = [...Object.keys(TOPICS).map(k => `/${k}`), featuresRouter.FEATURES_PATH];

function _commonVars(req, pathName) {
  const lang = pageLang(req);
  const t = (key, params) => (params ? tServerParams(key, params, lang) : tServer(key, lang));
  const seo = seoLinks(pathName, lang);
  const demo = demoUrl();
  const langSwitch = langSwitchVars(req, pathName, lang);
  return {
    t, lang,
    vars: {
      lang,
      appName: appName(),
      noindex: !seo.canonical,
      ...seo,
      ...langSwitch,
      topbarHtml: publicTopbarHtml({ lang, ...langSwitch }),
      footerHtml: publicFooterHtml({ lang, current: pathName, ...langSwitch }),
      demoUrl: demo,
      noDemo: !demo,
      demoLabel: t('publicPage.demoLabel'),
      registerLabel: t('publicPage.registerLabel'),
    },
  };
}

// Themenpfade sind Top-Level und vor dem Auth-Guard gemountet; `/plot` ist
// zugleich das Präfix der Plot-API. Die Seite bedient deshalb nur Browser-
// Navigationen (und header-lose Crawler); ein Fetch der App oder ein JSON-Client
// geht per next() an die API weiter. `book_id` in der Query entscheidet ohne
// Header: die Seite kennt nur `?lang` (und Tracking-Parameter), jede Buch-API
// trägt die Buch-ID — Fetch-Metadata fehlen manchem Client (Proxys, Test-Harness).
function _isApiRequest(req) {
  if (req.query && req.query.book_id != null) return true;
  const mode = req.headers['sec-fetch-mode'];
  if (mode) return mode !== 'navigate';
  const accept = String(req.headers.accept || '');
  return /json/i.test(accept) && !/text\/html/i.test(accept);
}

function _renderTopic(key) {
  const topic = TOPICS[key];
  return (req, res, next) => {
    if (_isApiRequest(req)) return next();
    const { t, vars } = _commonVars(req, `/${key}`);
    const p = (f) => t(`publicPage.${key}.${f}`);
    const title = `${p('title')} – ${vars.appName}`;
    setPublicPageHeaders(res);
    res.type('html').send(render('topic.html', {
      ...vars,
      title,
      metaDescription: p('metaDescription'),
      headMetaHtml: headMetaHtml({ lang: vars.lang, ogImage: ogImageUrl(key, vars.lang), ogAlt: title }),
      ldJson: toInlineJson(breadcrumbLd(p('h1'), `/${key}`, vars.lang)),
      headerHtml: publicHeaderHtml({ lang: vars.lang, h1: p('h1'), intro: p('intro') }),
      accent: topic.accent,
      s1Img: _img(topic.imgs[0]), s2Img: _img(topic.imgs[1]), s3Img: _img(topic.imgs[2]),
      s1Title: p('s1Title'), s1Text: p('s1Text'),
      s2Title: p('s2Title'), s2Text: p('s2Text'),
      s3Title: p('s3Title'), s3Text: p('s3Text'),
      faqTitle: t('publicPage.faqTitle'),
      faq1Q: p('faq1Q'), faq1A: p('faq1A'),
      faq2Q: p('faq2Q'), faq2A: p('faq2A'),
      faq3Q: p('faq3Q'), faq3A: p('faq3A'),
      ctaTitle: t('publicPage.ctaTitle'),
      ctaText: t('publicPage.ctaText'),
    }));
  };
}

for (const key of Object.keys(TOPICS)) router.get(`/${key}`, _renderTopic(key));

module.exports = router;
module.exports.PUBLIC_PAGE_PATHS = PUBLIC_PAGE_PATHS;
module.exports.TOPIC_KEYS = Object.keys(TOPICS);
