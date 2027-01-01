'use strict';
// Rechts-Werkzeuge des Recherche-Chats: Schweizer Gesetzesartikel (beim Bundesrecht
// auch in der Fassung eines Stichtags) und Gerichtsentscheide über lib/opencaselaw.js.
//
// Die Quelle antwortet an drei Stellen mit etwas anderem, als gefragt war, ohne es zu
// sagen; jede davon wird hier als `hinweis` ausgewiesen, sonst gibt das Modell
// heutiges Recht als damaliges aus:
//   - kantonaler Erlass mit Stichtag → geliefert wird die geltende Fassung,
//   - Abkürzung vor ihrem Inkrafttreten (StPO 2005) → der Vorgänger-Erlass (BStP),
//   - ältere Bundesfassung ohne maschinenlesbaren Text → nur ein Fedlex-Link.
//
// Gelesene URLs merkt sich ctx.literatureHits: sie sind in diesem Lauf geliefert und
// darum als Beleg zulässig (research-chat-helpers.js#validateAnswerSources). Ein
// Fedlex-Link ohne gelesenen Text gehört nicht dazu.

const law = require('../../../lib/opencaselaw');
const { getBookSettings } = require('../../../db/book-settings');
const { localIsoDate } = require('../../../lib/local-date');
const { clipText } = require('../../../lib/esm-bridge').textClip();
const { resultCapFor, toolHint, clampInt } = require('./shared');

const KANTONE = new Set(['CH', 'AG', 'AI', 'AR', 'BE', 'BL', 'BS', 'FR', 'GE', 'GL', 'GR', 'JU', 'LU', 'NE', 'NW', 'OW',
  'SG', 'SH', 'SO', 'SZ', 'TG', 'TI', 'UR', 'VD', 'VS', 'ZG', 'ZH']);
const ARTICLE_MAX = 6000;
const REGESTE_MAX = 900;
const PASSAGE_MAX = 2000;
// Platz für Kopf und Hinweise neben dem Entscheidtext.
const DECISION_RESERVE = 2500;
const DECISION_MIN = 1500;

const _str = (v) => String(v ?? '').trim();
const _missing = (param) => ({ error: `${param} angeben.`, errorKey: 'chat.toolError.missingParam', errorParams: { param } });
const _invalid = (param, hint) => ({ error: `${param} ungültig: ${hint}`, errorKey: 'chat.toolError.invalidParam', errorParams: { param } });

/** Nur für Bücher mit Schweizer Bezug: Buchsprache de-CH/fr-CH/it-CH oder Hauptland CH. */
function lawToolsAvailable(ctx) {
  if (!law.isEnabled()) return false;
  const s = getBookSettings(ctx.bookId, ctx.userEmail || null);
  return s?.region === 'CH' || s?.schauplatz_land === 'CH';
}

/** PDF-Umbrüche älterer Fassungen auflösen; Absatznummern behalten ihre Zeile. */
function cleanLawText(raw) {
  return String(raw || '')
    .replace(/­\s*\n?\s*/g, '')
    .replace(/(\p{Ll})- ?\n(?!(?:und|oder|bzw|sowie)\b)(\p{Ll})/gu, '$1$2')
    .replace(/[ \t]*\n(?!\s*(?:\d+\s|[a-z]\.|\n))[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

// Nicht clipText: das zöge die Absätze zusammen. Die Kappung steht im Text.
const _capText = (s) => (s.length > ARTICLE_MAX ? `${s.slice(0, ARTICLE_MAX)} … [gekürzt, ganzer Artikel am Link]` : s);

const _unmark = (s) => String(s || '').replace(/>>>|<<<|<\/?mark>/g, '').replace(/\s+/g, ' ').trim();

function _remember(ctx, url, title) {
  if (!ctx || !/^https?:\/\//i.test(url || '')) return;
  if (!Array.isArray(ctx.literatureHits)) ctx.literatureHits = [];
  ctx.literatureHits.push({ url, title: title || url });
}

function _failed(e, ctx) {
  if (e?.name === 'AbortError' && ctx?.jobSignal?.aborted) throw e;
  ctx?.logger?.warn?.(`[recht] opencaselaw.ch: ${e.message}`);
  return {
    error: `Rechtsdatenbank nicht erreichbar — keine Aussage darüber, ob es die Bestimmung oder den Entscheid gibt.${toolHint(ctx, 'web_search', ' Nutze web_search.')}`,
    errorKey: 'chat.toolError.serviceUnavailable',
  };
}

/** Echtes Kalenderdatum YYYY-MM-DD? */
function _isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ── lookup_law ───────────────────────────────────────────────────────────────
function _articleResult(json, { gesetz, artikel, stichtag, kanton }, ctx) {
  const hinweise = [];
  const link = json.source_url || (String(json.error || json.note || '').match(/https:\/\/www\.fedlex\.admin\.ch\/\S+/) || [])[0];
  if (json.error) {
    const lesbar = !/no machine-readable text/i.test(json.error);
    return {
      gefunden: false,
      hinweis: lesbar ? _str(json.error)
        : `Die am ${stichtag} geltende Fassung gibt es bei Fedlex nur als Seite ohne lesbaren Text. Den Wortlaut kennst du nicht: gib keinen an und weise den User auf den Link hin.`,
      ...(link ? { link_ungelesen: link } : {}),
      ...(Array.isArray(json.candidates) ? { kandidaten: json.candidates.slice(0, 8).map(c => ({ kanton: c.canton, nummer: c.sr_number, titel: c.title })) } : {}),
    };
  }
  const historisch = json.version === 'historical';
  const abk = _str(json.abbreviation);
  if (historisch && abk && /^\p{L}{2,8}$/u.test(gesetz) && abk.toLowerCase() !== gesetz.toLowerCase()) {
    hinweise.push(`Geliefert wurde «${abk}», nicht «${gesetz}»: unter dieser Nummer galt am Stichtag ein anderer Erlass (Vorgänger?). Prüfe am Titel, ob er die Frage überhaupt regelt.`);
  }
  if (stichtag && kanton !== 'CH') {
    hinweise.push(`Kantonale Erlasse gibt es hier nur in der GELTENDEN Fassung. Das ist NICHT der Stand vom ${stichtag} — gib ihn nicht als damaliges Recht aus.`);
  }
  const articles = (Array.isArray(json.articles) ? json.articles : []).filter(a => _str(a?.text));
  if (!articles.length) {
    return { gefunden: false, gesetz: abk || json.title, titel: _str(json.title), hinweis: [`Kein Art. ${artikel} in dieser Fassung gefunden.`, ...hinweise].join(' '), ...(link ? { link_ungelesen: link } : {}) };
  }
  if (json.excerpt_block && json.excerpt_block !== 'main_body') {
    hinweise.push('Die Fundstelle liegt nach einem Neubeginn der Artikelzählung im PDF; prüfe am Text, ob es der gemeinte Artikel ist und nicht eine Schlussbestimmung.');
  }
  if (json.verbatim_quotation === 'not_guaranteed') hinweise.push('Text aus einem PDF gelesen: inhaltlich verwendbar, Wortlaut vor einem Zitat am Link prüfen.');
  const name = `${abk || json.title} Art. ${artikel}`;
  _remember(ctx, link, `${name}${historisch ? ` (Fassung vom ${json.snapshot_date})` : ''}`);
  return {
    gefunden: true,
    gesetz: abk || '', titel: _str(json.title), nummer: json.sr_number, kanton: json.canton || kanton,
    fassung: historisch ? `am ${stichtag} geltend (Fassung vom ${json.snapshot_date})` : 'heute geltend',
    ...(!historisch && (json.consolidation_date || json.version_active_since) ? { stand: json.consolidation_date || json.version_active_since } : {}),
    artikel: articles.slice(0, 5).map(a => ({ nr: a.article_num, ...(a.heading ? { ueberschrift: a.heading } : {}), text: _capText(cleanLawText(a.text)) })),
    ...(hinweise.length ? { hinweis: hinweise.join(' ') } : {}),
    url: link || '',
  };
}

async function tool_lookup_law(input, ctx) {
  const gesetz = _str(input.gesetz);
  const artikel = _str(input.artikel).replace(/^(?:art(?:ikel)?\.?|§)\s*/i, '');
  const q = _str(input.q);
  const kanton = _str(input.kanton).toUpperCase() || 'CH';
  if (!KANTONE.has(kanton)) return _invalid('kanton', 'Kürzel wie ZH oder BE, für Bundesrecht CH.');
  let stichtag = _str(input.stichtag);
  if (stichtag && !_isDate(stichtag)) return _invalid('stichtag', 'YYYY-MM-DD.');
  if (stichtag >= localIsoDate()) stichtag = '';
  if (!q && !(gesetz && artikel)) return _missing('gesetz + artikel oder q');
  const signal = ctx?.jobSignal;
  try {
    if (gesetz && artikel) {
      const json = await law.getLaw(gesetz, { article: artikel, asOf: stichtag || null, canton: kanton, signal });
      return _articleResult(json, { gesetz, artikel, stichtag, kanton }, ctx);
    }
    // `q` in EINEM Erlass: die Suche filtert nach SR-Nummer, das Modell kennt die Abkürzung.
    let sr = null;
    if (gesetz && kanton === 'CH') {
      const meta = await law.getLaw(gesetz, { signal });
      if (meta.error || !meta.sr_number) return { gefunden: false, hinweis: _str(meta.error) || 'Kein solcher Erlass.' };
      sr = meta.sr_number;
    }
    const json = await law.searchLaws(q, { sr, canton: input.kanton || sr ? kanton : null, signal });
    if (json.error) return { gefunden: false, hinweis: _str(json.error) };
    const treffer = (json.results || []).map(r => ({
      gesetz: /^\?*$/.test(_str(r.abbreviation)) ? '' : r.abbreviation, nummer: r.sr_number, kanton: r.canton,
      titel: _str(r.title), artikel: r.article_num, ...(r.heading ? { ueberschrift: r.heading } : {}), auszug: clipText(_unmark(r.snippet), 400),
    }));
    return {
      q,
      hinweis: `Auszüge aus dem HEUTE geltenden Recht${stichtag ? ` — die Suche kennt keinen Stichtag. Artikelnummern können am ${stichtag} andere gewesen sein` : ''}. Den ganzen Artikel liest du mit gesetz (Abkürzung oder nummer) und artikel.`,
      treffer,
    };
  } catch (e) {
    return _failed(e, ctx);
  }
}

// ── search_court_decisions ───────────────────────────────────────────────────
function _period(raw, edge) {
  const s = _str(raw);
  if (!s) return '';
  const full = /^\d{4}$/.test(s) ? `${s}-${edge}` : s;
  return _isDate(full) ? full : null;
}

function _decisionHead(d) {
  return {
    entscheid: d.decision_id, zitierweise: d.citation_string_de || d.docket_number, gericht: d.court_name || d.court,
    datum: d.decision_date, ...(d.title ? { titel: clipText(_unmark(d.title), 300) } : {}),
    url: d.canonical_url || '', ...(d.source_url ? { original_url: d.source_url } : {}),
  };
}

function _rememberDecision(ctx, head) {
  _remember(ctx, head.url, head.zitierweise);
  _remember(ctx, head.original_url, head.zitierweise);
}

async function _readDecision(id, query, input, ctx) {
  const signal = ctx?.jobSignal;
  const d = await law.getDecision(id, { signal });
  if (d.error) return { gefunden: false, hinweis: `Kein Entscheid unter «${id}». Nimm die Kennung \`entscheid\` aus einem Treffer oder die Fundstelle («BGE 102 IV 1»).` };
  const head = _decisionHead(d);
  _rememberDecision(ctx, head);
  const text = String(d.full_text || '');
  if (query) {
    const r = await law.findConsiderations(d.decision_id, query, { signal });
    const sicher = Array.isArray(r.matches) ? r.matches : [];
    const found = sicher.length ? sicher : [r.best_low_confidence_match].filter(Boolean);
    return {
      ...head, regeste: clipText(_unmark(d.regeste), REGESTE_MAX),
      ...(sicher.length ? {} : { hinweis: found.length
        ? 'Unsicherer Treffer: stütze dich nur darauf, wenn der Text die Aussage wirklich trägt; sonst lies den Entscheid ohne query.'
        : 'Keine passende Erwägung gefunden — lies den Entscheid ohne query, statt eine Fundstelle zu raten.' }),
      erwaegungen: found.map(m => ({ nr: m.e_number, text: clipText(_unmark(m.text), PASSAGE_MAX) })),
    };
  }
  const offset = Math.min(clampInt(input.offset, 0, 0), text.length);
  const size = Math.max(DECISION_MIN, resultCapFor(ctx) - DECISION_RESERVE);
  const end = offset + size;
  return {
    ...head,
    ...(offset ? {} : { regeste: clipText(_unmark(d.regeste), REGESTE_MAX) }),
    zeichen: text.length,
    ...(end < text.length ? { next_offset: end, hinweis: 'Text gekürzt: weiter mit offset=next_offset oder gezielt mit query.' } : {}),
    text: text.slice(offset, end),
  };
}

async function tool_search_court_decisions(input, ctx) {
  const query = _str(input.query).slice(0, 400);
  const id = _str(input.entscheid);
  if (!query && !id) return _missing('query oder entscheid');
  const kanton = _str(input.kanton).toUpperCase();
  if (kanton && !KANTONE.has(kanton)) return _invalid('kanton', 'Kürzel wie ZH oder BE, für Bundesgerichte CH.');
  const from = _period(input.von, '01-01');
  const to = _period(input.bis, '12-31');
  if (from === null) return _invalid('von', 'YYYY oder YYYY-MM-DD.');
  if (to === null) return _invalid('bis', 'YYYY oder YYYY-MM-DD.');
  try {
    if (id) return await _readDecision(id, query, input, ctx);
    const json = await law.searchDecisions(query, { from, to, canton: kanton, signal: ctx?.jobSignal });
    if (json.error) return { gefunden: false, hinweis: _str(json.error) };
    const treffer = (json.results || []).map(d => {
      const head = _decisionHead(d);
      _rememberDecision(ctx, head);
      return { ...head, regeste: clipText(_unmark(d.regeste), REGESTE_MAX), auszug: clipText(_unmark(d.snippet), 300) };
    });
    return {
      query, count: treffer.length,
      hinweis: treffer.length
        ? 'Nur Regesten und Auszüge. Bevor du dich auf einen Entscheid stützt, lies ihn mit `entscheid`.'
        : 'Keine Treffer. Die Sammlung ist lückenhaft, vor allem bei kantonalen Entscheiden vor 2000 — das ist kein Beleg, dass es keine Praxis gab.',
      treffer,
    };
  } catch (e) {
    return _failed(e, ctx);
  }
}

module.exports = { tool_lookup_law, tool_search_court_decisions, lawToolsAvailable, cleanLawText };
