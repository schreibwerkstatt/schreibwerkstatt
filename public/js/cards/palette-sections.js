// Sektions-Aufbau der Command-Palette — rein, ohne Alpine-State. palette-card.js
// ruft `buildPaletteSections` memoisiert auf; Unit-Tests fahren es direkt
// (tests/unit/palette-sections.test.mjs).
//
// Sektion: { key, labelKey, items }. Item-Arten:
//   kind 'toggle' — Karte aus FEATURES (`feature` = Registry-Eintrag)
//   kind 'action' — globale Aktion aus ACTIONS
//   kind 'page' / Provider-Items — `run(root)` (Schema in palette-providers.js)

import {
  FEATURES, ACTIONS, FEATURE_GROUPS, GROUP_LABEL_KEY,
  DEFAULT_RECENT_KEYS,
  featureByKey, isFeatureAvailable, unavailabilityReasonKey,
  featuresVisibleFor, actionsVisibleFor, configSatisfied,
  hiddenForBuchtyp, matchesRequiredBuchtyp,
} from './feature-registry.js';
import { fuzzyMatch, hasWordPrefix, matchKind, queryWords, typoMatch, wordsMatch, TYPO_MIN_LENGTH } from './palette-fuzzy.js';
import { parseQuery, chapterLabel } from './palette-providers.js';
import { withSemantic } from './palette-semantic.js';

// Score-Budget pro Query-Char für Provider- und Karten-Treffer.
// Höhere Query-Länge = grössere absolute fuzzyMatch-Scores (Gap-Penalty
// + length-Faktor), Limit muss mit-skalieren damit überhaupt Treffer durchkommen.
// Kleiner = strenger, grösser = mehr (auch schwächere) Treffer.
export const FUZZY_SCORE_BUDGET_PER_CHAR = 6;
// «Zuletzt»: bis RECENT_TARGET_COUNT genutzte Karten; die Default-Liste füllt nur
// bis RECENT_MIN_COUNT auf (sie ist eine Starthilfe, keine Nutzung).
export const RECENT_TARGET_COUNT = 6;
export const RECENT_MIN_COUNT = 3;
// Buchübergreifende Karten der Startliste — eigene Sektion vor den Kartengruppen.
const ACROSS_BOOKS_KEYS = ['action.myBooks', 'action.myStats', 'action.autorenprofil'];
const RECENT_PAGES_MAX = 5;
// Aufschlag für Treffer in Beschreibung/Gruppe/Alias — Label-Treffer gehen vor.
const SECONDARY_PENALTY = 4;
// Recency-Bonus für Suchtreffer: die zuletzt geöffnete Karte bekommt
// RECENCY_BONUS_MAX Punkte Vorsprung, ältere linear weniger, ab Platz
// RECENCY_BONUS_SPAN nichts. Klein genug, dass er nur nahe Treffer umsortiert
// (bei «buch» liegen vier Karten innerhalb von 0,2 Punkten), einen klaren
// Label-Treffer aber nicht hinter einen schwachen schiebt.
export const RECENCY_BONUS_MAX = 2;
export const RECENCY_BONUS_SPAN = 10;


// Trefferstufen: entscheiden, ob im Mix-Modus die Karten oder die Namen (Figuren,
// Orte, Abschnitte …) vorn stehen. Namen gehen nur vor, wenn ihre Stufe HÖHER
// ist — wer ein Karten-Label antippt, bekommt immer die Karte. **Why:** die
// Palette ist vor allem Kartenstarter; ein verstreuter Kartentreffer («cora» in
// «Buchorganizer») darf aber nicht vor dem Namen stehen, der genau so heisst.
const TIER = Object.freeze({ cardLabel: 4, exactName: 3.5, nameWord: 3, card: 2, namePrefix: 1, typo: 0.5, scattered: 0 });
// Ab so vielen Zeichen zählt ein Treffer mitten im Label («landk» in
// «Buchlandkarte») als gemeint.
const INNER_MIN_LENGTH = 4;

// Karten, die im aktuellen Kontext überhaupt erscheinen. Mit Buch-Rolle filtert
// `featuresVisibleFor` auch nach Rolle; ohne Buch (Home-Screen) bleiben Karten
// mit `requiresBook` stehen und werden als deaktiviert gezeigt.
// Karten mit `requiresConfig` fallen ohne den Dienst ganz weg, wie Aktionen.
export function visiblePaletteFeatures(ctx) {
  const features = ctx.bookRole
    ? featuresVisibleFor(FEATURES, ctx.bookRole, ctx.buchtyp, ctx.cloudModelEffective)
    : FEATURES.filter(f => matchesRequiredBuchtyp(f, ctx.buchtyp)
      && !hiddenForBuchtyp(f, ctx.buchtyp)
      && (!f.requiresCloudModel || ctx.cloudModelEffective));
  return features.filter(f => configSatisfied(f, ctx.config));
}

export function visiblePaletteActions(ctx, devMode) {
  const actions = actionsVisibleFor(ACTIONS, ctx.bookRole, ctx.buchtyp, ctx.cloudModelEffective)
    .filter(a => configSatisfied(a, ctx.config))
    .filter(a => !a.requiresPageAside || !!ctx.pageAside?.[a.requiresPageAside]);
  return devMode ? actions.filter(a => a.key !== 'action.logout') : actions;
}

// Label fuzzy (liefert die Highlight-Indices); Beschreibung, Gruppen-Label und
// Aliasse zählen nur bei einem Wortanfangs-Treffer, mit Aufschlag. Mehrere
// Wörter dürfen sich in beliebiger Reihenfolge auf alle Felder verteilen
// («export pdf»). `tier`: siehe TIER.
export function matchFeatureFuzzy(feature, q, t) {
  const label = (feature.labelKey ? t(feature.labelKey) : '') || '';
  const desc  = (feature.descKey  ? t(feature.descKey)  : '') || '';
  const groupLabel = feature.group ? (t(GROUP_LABEL_KEY[feature.group]) || '') : '';
  const secondary = [desc, groupLabel, ...(feature.aliases || [])];
  const labelMatch = fuzzyMatch(q, label);
  let best = labelMatch ? { score: labelMatch.score, indices: labelMatch.indices } : null;
  const kind = matchKind(q, label);
  let tier = TIER.scattered;
  if (kind && kind !== 'inner') tier = TIER.cardLabel;
  else if (kind === 'inner' && q.trim().length >= INNER_MIN_LENGTH) tier = TIER.card;
  for (const o of secondary) {
    const k = matchKind(q, o);
    if (!k || k === 'inner') continue;
    const m = fuzzyMatch(q, o);
    if (!m) continue;
    tier = Math.max(tier, k === 'prefix' ? TIER.card : TIER.cardLabel);
    const score = m.score + SECONDARY_PENALTY;
    if (!best || score < best.score) best = { score, indices: labelMatch?.indices || [] };
  }
  const words = wordsMatch(queryWords(q), [label, ...secondary], SECONDARY_PENALTY);
  if (words) {
    tier = Math.max(tier, words.inLabel ? TIER.cardLabel : TIER.card);
    if (!best || words.score < best.score) best = { score: words.score, indices: words.indices };
  }
  return best && { ...best, tier };
}

// ── Reiter-Einträge ──────────────────────────────────────────────────────────
// Direktsprünge auf einen Karten-Reiter («Bucheinstellungen: Publikation») sind
// Familien mit gemeinsamem Label-Anfang, Schlüssel `action.<karte>.<reiter>`.
function tabFamily(feature) {
  const parts = feature.key.split('.');
  return feature.searchOnly && parts.length === 3 ? parts[1] : null;
}

function tabLabel(feature, t) {
  const label = t(feature.labelKey) || '';
  return label.slice(label.indexOf(':') + 1).trim();
}

// Aliasse, die alle Reiter einer Familie teilen («einstellungen», «pdf»): sie
// meinen die Karte, nicht den Reiter.
const SHARED_ALIASES = new Map();
for (const a of ACTIONS) {
  const fam = tabFamily(a);
  if (!fam) continue;
  const seen = SHARED_ALIASES.get(fam);
  SHARED_ALIASES.set(fam, seen ? seen.filter(x => a.aliases.includes(x)) : [...a.aliases]);
}

// Ganze Eingabe oder eines ihrer Wörter trifft den Reiter. Ein geteilter Alias
// selbst zählt nie: «pdf export» meint die Karte, obwohl «Druck» den Alias
// «pdf/x» trägt.
function meansTab(feature, q, t) {
  const shared = SHARED_ALIASES.get(tabFamily(feature));
  const own = [tabLabel(feature, t), ...feature.aliases.filter(a => !shared.includes(a))];
  return [q.trim(), ...q.split(/[^\p{L}\p{N}\p{M}]+/u)]
    .some(w => w.length > 1 && !shared.includes(w.toLowerCase()) && own.some(o => hasWordPrefix(w, o)));
}

// Reiter nur zeigen, wenn die Eingabe den Reiter meint — sonst füllt eine
// Familie die Liste. Steht ihre Karte nicht selbst unter den Treffern, bleibt
// der erste Reiter als Vertreter («profil»).
function collapseTabs(items, q, t) {
  const keys = new Set(items.map(i => i.key));
  const meant = new Set(items.filter(i => tabFamily(i.feature) && meansTab(i.feature, q, t)).map(i => i.key));
  const covered = new Set([...meant].map(k => k.split('.')[1]));
  for (const a of ACTIONS) {
    const fam = tabFamily(a);
    if (!fam || covered.has(fam) || keys.has(fam)) continue;
    const it = items.find(i => i.key === a.key);
    if (it && it.tier > TIER.scattered) { meant.add(a.key); covered.add(fam); }
  }
  return items.filter(i => !tabFamily(i.feature) || meant.has(i.key));
}

export function featureItem(feature, ctx) {
  const available = isFeatureAvailable(feature, ctx);
  const item = {
    key: feature.key,
    kind: feature.kind === 'action' ? 'action' : 'toggle',
    feature,
    labelKey: feature.labelKey,
    descKey: feature.descKey,
    available,
    reasonKey: available ? null : unavailabilityReasonKey(feature, ctx),
    score: 0,
    indices: [],
  };
  if (item.kind === 'toggle') item.dependsOnKomplett = !!feature.dependsOnKomplett;
  return item;
}

// Erst gegen das sichtbare Subset filtern, dann mit DEFAULT_RECENT_KEYS auffüllen —
// umgekehrt bliebe eine Lücke, sobald ein Default für Buchtyp/Rolle ausgeblendet ist.
export function recentFeatures(trackedKeys, visibleFeatures) {
  const visibleKeys = new Set(visibleFeatures.map(f => f.key));
  const out = [];
  const seen = new Set();
  const tracked = trackedKeys || [];
  const all = [...tracked, ...DEFAULT_RECENT_KEYS];
  for (let i = 0; i < all.length; i++) {
    if (out.length >= (i < tracked.length ? RECENT_TARGET_COUNT : RECENT_MIN_COUNT)) break;
    const k = all[i];
    if (!k || seen.has(k) || !visibleKeys.has(k)) continue;
    const f = featureByKey(k);
    if (!f) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

// Ohne den gerade offenen Abschnitt — dorthin muss niemand springen.
function recentPageItems(recentPageIds, pages, root, openPageId) {
  const pageById = new Map((pages || []).map(p => [p.id, p]));
  return (recentPageIds || [])
    .filter(id => id !== openPageId)
    .map(id => pageById.get(id))
    .filter(Boolean)
    .slice(0, RECENT_PAGES_MAX)
    .map(p => ({
      key: 'page:' + p.id,
      providerKey: 'pages',
      kind: 'page',
      label: p.name || '',
      sub: chapterLabel(root, p.chapter_id) || p.chapterName || '',
      score: 0,
      indices: [],
      available: true,
      run: (r) => r.gotoPageById(p.id),
    }));
}

// Bonus (≥ 0) einer Karte nach ihrem Platz in der Recency-Liste.
export function recencyBonus(key, recentKeys) {
  const idx = Array.isArray(recentKeys) ? recentKeys.indexOf(key) : -1;
  if (idx < 0 || idx >= RECENCY_BONUS_SPAN) return 0;
  return RECENCY_BONUS_MAX * (RECENCY_BONUS_SPAN - idx) / RECENCY_BONUS_SPAN;
}

function matchAll(entries, q, ctx, t, recentKeys = null) {
  const out = [];
  for (const e of entries) {
    const item = featureItem(e, ctx);
    if (!q) { out.push(item); continue; }
    const m = matchFeatureFuzzy(e, q, t);
    if (!m) continue;
    item.score = m.score - recencyBonus(e.key, recentKeys);
    item.indices = m.indices;
    item.tier = m.tier;
    // Verstreute Buchstaben zählen nur, solange sie nah beieinander stehen —
    // dieselbe Schwelle wie für Namen.
    if (q.length >= 2 && !m.tier && m.score >= scoreLimit(q)) continue;
    out.push(item);
  }
  if (!q) return out;
  out.sort((a, b) => a.score - b.score);
  return collapseTabs(out, q, t);
}

function scoreLimit(q) {
  return Math.max(3, Math.ceil(q.length * FUZZY_SCORE_BUDGET_PER_CHAR));
}

// Karten-/Aktionstreffer mit Tippfehler-Rückfall: ohne einen einzigen klaren
// Treffer kommen Karten mit ähnlichem Label nach vorn, Reiter dahinter — bei
// ihnen zählt nur ihr eigener Teil des Labels.
function typoCards(entries, q, ctx, t, already) {
  if (q.length < TYPO_MIN_LENGTH) return [];
  const have = new Set(already.map(i => i.key));
  return entries
    .filter(e => !have.has(e.key))
    .map(e => ({ e, m: typoMatch(q, tabFamily(e) ? tabLabel(e, t) : t(e.labelKey) || '') }))
    .filter(x => x.m)
    .sort((a, b) => !!tabFamily(a.e) - !!tabFamily(b.e) || a.m.score - b.m.score)
    .map(({ e, m }) => ({ ...featureItem(e, ctx), score: m.score, tier: TIER.typo }));
}

// Stufe eines Namens-Treffers. Mehrere Wörter in anderer Reihenfolge gelten als
// Wortanfang.
function nameTier(label, q) {
  const kind = matchKind(q, label);
  if (kind === 'exact') return TIER.exactName;
  if (kind === 'word') return TIER.nameWord;
  return kind === 'prefix' || wordsMatch(queryWords(q), [label]) ? TIER.namePrefix : TIER.scattered;
}

const topTier = (items) => items.reduce((max, i) => Math.max(max, i.tier || 0), 0);

// Steht die Query am Wortanfang eines Karten-/Aktions-Labels? Dann sucht der
// User eine Karte («buch», «ideen», «rech») — Provider mit
// `mixSkipOnCardLabel` (Volltext) fragen im Mix-Modus dann nicht mit; mit dem
// Präfix `?` sucht der Volltext trotzdem.
export function cardLabelHit(entries, q, t) {
  return entries.some(e => e.labelKey && hasWordPrefix(q, t(e.labelKey) || ''));
}

// args: { query, ctx, devMode, recentFeatureKeys, recentPageIds, openPageId, t, root, providers }
// ctx: { selectedBookId, hasBooks, pages, bookRole, buchtyp, cloudModelEffective, config }
export function buildPaletteSections(args) {
  const { query, ctx, devMode, recentFeatureKeys, recentPageIds, openPageId, t, root, providers } = args;
  const parsed = parseQuery(query);

  // Provider-Modus: nur dieser eine Provider.
  if (parsed.mode === 'provider') {
    let items = parsed.provider.search(root, parsed.q, t);
    if (!items.length && parsed.provider.key !== 'fulltext') items = parsed.provider.search(root, parsed.q, t, typoMatch);
    const own = items.length ? [{ key: parsed.provider.key, labelKey: parsed.provider.sectionKey, items }] : [];
    return parsed.provider.key === 'fulltext' ? withSemantic(own, parsed.q, ctx, t) : own;
  }

  const actions = visiblePaletteActions(ctx, devMode);

  const features = visiblePaletteFeatures(ctx);

  // Befehls-Modus: leer die Aktionen, mit Eingabe auch Karten («> plot») — aber
  // keine Namen und kein Volltext.
  if (parsed.mode === 'commands') {
    const entries = parsed.q ? [...features, ...actions] : actions;
    let items = matchAll(entries, parsed.q, ctx, t, recentFeatureKeys);
    if (parsed.q && !topTier(items)) items = [...typoCards(entries, parsed.q, ctx, t, items), ...items];
    return items.length ? [{ key: 'commands', labelKey: 'palette.section.commands', items }] : [];
  }

  const q = parsed.q;
  const sections = [];

  if (!q) {
    // „Zuletzt"-Blöcke, Buchübergreifendes, dann Karten nach FEATURE_GROUPS (ohne
    // die schon unter «Zuletzt» stehenden) und die übrigen App-Aktionen.
    // Ohne Buch hat noch niemand etwas benutzt — «Zuletzt» zeigte nur die
    // Default-Liste, lauter Karten, die ein Buch brauchen.
    const recent = ctx.hasBooks === false ? [] : recentFeatures(recentFeatureKeys, features);
    if (recent.length) {
      sections.push({ key: 'recent', labelKey: 'palette.recent', items: recent.map(f => featureItem(f, ctx)) });
    }
    const pages = recentPageItems(recentPageIds, ctx.pages, root, openPageId);
    if (pages.length) {
      sections.push({ key: 'recentPages', labelKey: 'palette.section.recentPages', items: pages });
    }
    const across = ACROSS_BOOKS_KEYS.map(k => actions.find(a => a.key === k)).filter(Boolean);
    if (across.length) {
      sections.push({ key: 'acrossBooks', labelKey: 'palette.section.acrossBooks', items: across.map(a => featureItem(a, ctx)) });
    }
    for (const groupKey of FEATURE_GROUPS) {
      if (groupKey === 'app') continue;
      const items = matchAll(features.filter(f => f.group === groupKey && !recent.includes(f)), '', ctx, t);
      if (items.length) sections.push({ key: groupKey, labelKey: GROUP_LABEL_KEY[groupKey], items });
    }
    const actionItems = matchAll(actions.filter(a => !a.searchOnly && !across.includes(a)), '', ctx, t);
    if (actionItems.length) sections.push({ key: 'app', labelKey: GROUP_LABEL_KEY.app, items: actionItems });
    return sections;
  }

  // Mit Query: Karten + Aktionen in EINE sortierte Treffer-Sektion, damit ein
  // Top-Match (z.B. "eins" → "Einstellungen") nicht hinter einer Gruppe mit
  // schwächerem Treffer versteckt wird. Zuletzt geöffnete Karten rücken bei
  // knappem Abstand nach vorn (recencyBonus).
  const cards = [...features, ...actions];
  let matched = matchAll(cards, q, ctx, t, recentFeatureKeys);
  let names = [];
  let fulltext = null;

  // Such-Provider ab 2 Zeichen, sofern der Score gut genug ist.
  if (q.length >= 2) {
    const cardHit = cardLabelHit(cards, q, t);
    const nameSection = (provider, items) => ({ key: provider.key, labelKey: provider.sectionKey, items });
    const nameProviders = [];
    for (const provider of providers || []) {
      if (provider.mixMinLength && q.length < provider.mixMinLength) continue;
      if (provider.mixSkipOnCardLabel && cardHit) continue;
      const items = provider.search(root, q, t).filter(it => it.score < scoreLimit(q));
      if (provider.key === 'fulltext') { if (items.length) fulltext = nameSection(provider, items); continue; }
      nameProviders.push(provider);
      if (items.length) names.push(nameSection(provider, items.map(it => ({ ...it, tier: nameTier(it.label, q) }))));
    }
    // Kein klarer Treffer, weder Karte noch Name → Tippfehler verzeihen.
    if (!topTier(matched) && !names.some(s => topTier(s.items))) {
      matched = [...typoCards(cards, q, ctx, t, matched), ...matched];
      const typoNames = nameProviders
        .map(p => nameSection(p, p.search(root, q, t, typoMatch).map(it => ({ ...it, tier: TIER.typo }))))
        .filter(s => s.items.length);
      if (typoNames.length) names = typoNames;
    }
  }

  // Namen mit höherer Stufe als die beste Karte zuerst, die genauesten vorn.
  const cardTier = topTier(matched);
  const leading = names.filter(s => topTier(s.items) > cardTier)
    .sort((a, b) => topTier(b.items) - topTier(a.items));
  sections.push(...leading);
  if (matched.length) sections.push({ key: 'matches', labelKey: 'palette.section.matches', items: matched });
  sections.push(...names.filter(s => !leading.includes(s)));
  if (fulltext) sections.push(fulltext);
  return withSemantic(sections, q, ctx, t);
}
