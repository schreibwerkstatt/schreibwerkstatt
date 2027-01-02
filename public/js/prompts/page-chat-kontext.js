// Weitere Kontext-Blöcke des Abschnitts-Chats: Zeitstrahl des Buchs, offene
// Kontinuitäts-Befunde des Kapitels (beide Block 1, kapitel-stabil) und offene Ideen
// im übrigen Buch (Block 2, abschnitts-spezifisch: gruppiert nach Lage zum aktuellen
// Abschnitt). Daten: routes/jobs/chat/page-chat-kontext.js.
//
// Jeder Block hat einen Zeichendeckel aus dem Kontextfenster des Providers
// (`maxChars`) — ein lokales Modell mit kleinem Fenster bekommt weniger, nie einen
// gesprengten Prompt. Was der Deckel abschneidet, wird ausgewiesen.

/** Zeilen bis zum Deckel; `priority(row)` (kleiner = wichtiger) entscheidet beim
 *  Kappen, die Ausgabe bleibt in der Eingabe-Reihenfolge. */
function _fit(rows, format, maxChars, priority) {
  const lines = rows.map(format);
  const total = lines.reduce((n, l) => n + l.length + 1, 0);
  if (total <= maxChars) return { lines, dropped: 0 };
  const order = rows.map((r, i) => i).sort((a, b) => priority(rows[a], a) - priority(rows[b], b));
  const keep = new Set();
  let used = 0;
  for (const i of order) {
    if (used + lines[i].length + 1 > maxChars) continue;
    keep.add(i);
    used += lines[i].length + 1;
  }
  return { lines: lines.filter((_, i) => keep.has(i)), dropped: rows.length - keep.size };
}

/**
 * Zeitstrahl des Buchs. Beim Kappen haben Ereignisse dieses Kapitels Vorrang, dann
 * die Reihenfolge des Zeitstrahls.
 * @param {Array<{datum,ereignis,bedeutung,kapitel,figuren,imKapitel}>} events
 * @returns {string[]}  Zeilen samt Leerzeile; [] = kein Block
 */
export function buildPageChatZeitstrahlLines(events, { maxChars = 6000 } = {}) {
  const list = Array.isArray(events) ? events.filter(e => e && e.ereignis) : [];
  if (!list.length) return [];
  const fmt = (e) => {
    const extra = [
      e.kapitel?.length ? `Kapitel: ${e.kapitel.join(', ')}` : '',
      e.figuren?.length ? `Figuren: ${e.figuren.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    return `- ${e.datum || '?'}: ${e.ereignis}${e.bedeutung ? ` — ${e.bedeutung}` : ''}${extra ? ` (${extra})` : ''}`;
  };
  const { lines, dropped } = _fit(list, fmt, maxChars, (e, i) => (e.imKapitel ? 0 : 1) * 1e6 + i);
  return [
    '=== ZEITSTRAHL DES BUCHS (aus der Komplettanalyse) ===',
    '(Datierte Ereignisse in Handlungsreihenfolge, Stand des letzten Analyselaufs — neuere Kapitel können fehlen. Halte Daten, Wochentage und Abfolge im Abschnitt dagegen; lege kein Datum fest, das hier anders steht, ohne es zu sagen.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Ereignissen aufgeführt — Ereignisse dieses Kapitels zuerst.)` : ')'),
    ...lines,
    '',
  ];
}

/**
 * Offene Kontinuitäts-Befunde, die dieses Kapitel betreffen.
 * @param {Array<{schwere,beschreibung,stelle_a,stelle_b,empfehlung,kapitel}>} issues
 */
export function buildPageChatKontinuitaetLines(issues, { maxChars = 4000 } = {}) {
  const list = Array.isArray(issues) ? issues.filter(i => i && i.beschreibung) : [];
  if (!list.length) return [];
  const rang = { kritisch: 0, mittel: 1, niedrig: 2 };
  const fmt = (i) => {
    const stellen = [i.stelle_a, i.stelle_b].filter(Boolean).map(s => `«${s}»`).join(' / ');
    return `- [${i.schwere || '?'}] ${i.beschreibung}${stellen ? ` Stellen: ${stellen}.` : ''}${i.empfehlung ? ` Empfehlung: ${i.empfehlung}` : ''}${i.kapitel?.length ? ` (Kapitel: ${i.kapitel.join(', ')})` : ''}`;
  };
  const { lines, dropped } = _fit(list, fmt, maxChars, (i, idx) => (rang[i.schwere] ?? 3) * 1e6 + idx);
  return [
    '=== OFFENE KONTINUITÄTS-BEFUNDE ZU DIESEM KAPITEL ===',
    '(Aus dem letzten Kontinuitätscheck, vom Autor weder behoben noch verworfen. Der Text kann seither geändert sein — prüfe gegen den Abschnitt, bevor du dich darauf beziehst.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Befunden aufgeführt, schwerste zuerst.)` : ')'),
    ...lines,
    '',
  ];
}

const LAGE_KOPF = {
  frueher: 'Frühere Teile des Buchs',
  umgebend: 'Übergeordnetes Kapitel',
  spaeter: 'Spätere Teile des Buchs (geplant)',
  buch: 'Ohne Ort (ganzes Buch)',
};

/**
 * Offene Ideen im übrigen Buch, nach Lage zum aktuellen Abschnitt gruppiert. Beim
 * Kappen haben Ideen nahe am Abschnitt Vorrang. Nur lesend: Änderungsvorschläge
 * (`ideen_aenderungen`) gelten weiter nur den Ideen mit [#id].
 * @param {Array<{content,status,ort,lage,abstand,index}>} ideen
 */
export function buildPageChatBuchIdeenLines(ideen, { maxChars = 6000 } = {}) {
  const list = Array.isArray(ideen) ? ideen.filter(i => i && i.content) : [];
  if (!list.length) return [];
  const sorted = list.slice().sort((a, b) => (a.index - b.index) || 0);
  const fmt = (i) => `- ${i.ort ? `[${i.ort}] ` : ''}${i.content}${i.status && i.status !== 'offen' ? ` — Stufe: ${i.status}` : ''}`;
  const { lines, dropped } = _fit(sorted, fmt, maxChars, (i, idx) => (Number.isFinite(i.abstand) ? i.abstand : 1e5) * 1e4 + idx);
  const keep = new Set(lines);
  const out = [
    '=== OFFENE IDEEN IM ÜBRIGEN BUCH (Notizen des Autors, nur lesend) ===',
    '(Pendenzen und Pläne des Autors für andere Stellen des Buchs. Sie zeigen, was schon angelegt ist und was er noch vorhat — nutze sie, um Bezüge herzustellen, statt Absichten zu raten. Nicht Ziel von ideen_aenderungen.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Ideen aufgeführt, die nächstgelegenen zuerst.)` : ')'),
  ];
  for (const lage of ['frueher', 'umgebend', 'spaeter', 'buch']) {
    const group = sorted.filter(i => i.lage === lage).map(fmt).filter(l => keep.has(l));
    if (!group.length) continue;
    out.push(`${LAGE_KOPF[lage]}:`, ...group);
  }
  out.push('');
  return out;
}

/**
 * Frühere Szenen (Komplettanalyse) mit Figuren, die der Abschnitt nennt — als
 * Inhaltsangabe des bisherigen Geschehens. Beim Kappen die nächstgelegenen zuerst,
 * Ausgabe in Lesereihenfolge.
 * @param {Array<{titel,ort,figuren,abstand,index}>} szenen
 */
export function buildPageChatSzenenLines(szenen, { maxChars = 6000 } = {}) {
  const list = Array.isArray(szenen) ? szenen.filter(s => s && s.titel) : [];
  if (!list.length) return [];
  const fmt = (s) => `- ${s.ort ? `[${s.ort}] ` : ''}${s.titel}${s.figuren?.length ? ` (${s.figuren.join(', ')})` : ''}`;
  const { lines, dropped } = _fit(list, fmt, maxChars, (s, i) => (Number.isFinite(s.abstand) ? s.abstand : 1e5) * 1e4 + i);
  return [
    '=== FRÜHERE SZENEN MIT FIGUREN DIESES ABSCHNITTS (aus der Komplettanalyse) ===',
    '(Was diese Figuren vor diesem Abschnitt erlebt haben, je Szene ein Satz, in Lesereihenfolge. Stand des letzten Analyselaufs — neuere Kapitel können fehlen; fehlt hier etwas, ist es deshalb nicht ungeschehen. Nutze es für Rückbezüge und Anschlussfehler.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Szenen aufgeführt, die nächstgelegenen zuerst.)` : ')'),
    ...lines,
    '',
  ];
}

const INNEN_ART = {
  abwehr: 'Abwehr', ausloeser: 'Auslöser', scham: 'Scham', koerpersprache: 'Körpersprache unter Druck',
  weiss: 'Weiss', irrtum: 'Irrtum', geheimnis: 'Geheimnis', selbsttaeuschung: 'Selbsttäuschung',
};

/**
 * Innenleben der Figuren, die der Abschnitt nennt, auf dem Stand des Abschnitts
 * (routes/jobs/chat/page-chat-kontext.js#loadInnenleben). Beim Kappen hat der
 * Wissensstand Vorrang vor Sichten und Mustern.
 * @param {Array<{name,muster,wissen,sichten}>} figuren
 */
export function buildPageChatInnenlebenLines(figuren, { maxChars = 8000 } = {}) {
  const rows = [];
  for (const f of Array.isArray(figuren) ? figuren : []) {
    for (const x of f.wissen) rows.push({ rang: 0, text: `- ${f.name}, ${INNEN_ART[x.art]}${x.hier ? ' (wird in diesem Abschnitt sichtbar)' : ''}${x.endet ? ' (endet in diesem Abschnitt)' : ''}: ${x.text} «${x.zitat}»` });
    for (const s of f.sichten) rows.push({ rang: 1, text: `- ${f.name} über ${s.other_name}: ${s.was}${s.naehe == null ? '' : ` (Nähe ${s.naehe > 0 ? '+' : ''}${s.naehe} auf −2 bis +2)`}` });
    for (const x of f.muster) rows.push({ rang: 2, text: `- ${f.name}, ${INNEN_ART[x.art]}${x.spaeter ? ' (Beleg steht erst weiter hinten im Buch)' : ''}: ${x.text} «${x.zitat}»` });
  }
  if (!rows.length) return [];
  const { lines, dropped } = _fit(rows, r => r.text, maxChars, (r, i) => r.rang * 1e6 + i);
  return [
    '=== INNENLEBEN DER FIGUREN DIESES ABSCHNITTS (Stand bis hierher, aus der Figurenanalyse) ===',
    '(Was die Figuren bis zu diesem Abschnitt wissen, irrtümlich glauben oder verschweigen, wie sie zueinander stehen und wie sie unter Druck reagieren. Zitate sind Buchtext, der Satz davor ist Deutung. Lass eine Figur nichts wissen oder aussprechen, was ihrem Stand widerspricht, ohne es zu sagen; eine Sicht gilt nur für die genannte Seite. Späteres ist hier bewusst ausgelassen. Ein früher begonnener Irrtum oder ein Geheimnis kann sich inzwischen geklärt haben, ohne dass die Analyse es vermerkt. Der Text kann seit der Analyse geändert sein, er geht vor.'
      + (dropped ? ` NUR ${lines.length} von ${rows.length} Einträgen aufgeführt.)` : ')'),
    ...lines,
    '',
  ];
}

// Befund-Typen, die nur besser klingen sollen: beim Kappen nach den echten Fehlern.
const LEKTORAT_STIL_TYPEN = new Set(['stil', 'wiederholung', 'ausdruck', 'füllwort', 'fuellwort']);

/**
 * Letztes Lektorat des Abschnitts (routes/jobs/shared/queries.js#getLatestPageCheck):
 * Fazit, Stilanalyse und Szenen-Bewertungen ganz, die offenen Befunde je eine Zeile
 * bis zum Deckel — Fehler vor Stil, sonst in Textreihenfolge. Ein Abschnitt mit
 * über hundert Befunden trug sonst mehr Zeichen als sein eigener Text.
 * @param {{checked_at?, fehler?, fehler_uebernommen?, szenen?, stilanalyse?, fazit?}|null} lektorat
 * @returns {string[]}  Zeilen samt Leerzeile; [] = kein Block
 */
export function buildPageChatLektoratLines(lektorat, { maxChars = 12000 } = {}) {
  if (!lektorat) return [];
  const fehler = (Array.isArray(lektorat.fehler) ? lektorat.fehler : []).filter(f => f && f.original);
  const szenen = (Array.isArray(lektorat.szenen) ? lektorat.szenen : []).filter(s => s && (s.titel || s.kommentar));
  const uebernommen = Number(lektorat.fehler_uebernommen) || 0;
  if (!fehler.length && !szenen.length && !lektorat.stilanalyse && !lektorat.fazit && !uebernommen) return [];

  const datum = lektorat.checked_at ? String(lektorat.checked_at).slice(0, 16).replace('T', ' ') : null;
  const out = [`=== LETZTES LEKTORAT DIESES ABSCHNITTS${datum ? ` (Stand ${datum})` : ''} ===`];
  // Übernommene Befunde liefert der Loader nicht mit — die Zahl sagt dem Modell,
  // dass sie erledigt sind.
  if (uebernommen > 0) {
    out.push(uebernommen === 1
      ? '1 Befund bereits übernommen (steht im Text, hier ausgelassen); unten nur die übrigen.'
      : `${uebernommen} Befunde bereits übernommen (stehen im Text, hier ausgelassen); unten nur die übrigen.`);
  }
  if (lektorat.fazit) out.push(`Fazit: ${lektorat.fazit}`);
  if (lektorat.stilanalyse) out.push(`Stilanalyse: ${lektorat.stilanalyse}`);
  if (szenen.length) {
    out.push('Szenen:');
    for (const s of szenen) {
      out.push(`- ${s.titel ? `«${s.titel}»` : '?'}${s.wertung ? ` [${s.wertung}]` : ''}${s.kommentar ? `: ${s.kommentar}` : ''}`);
    }
  }
  if (fehler.length) {
    const rest = Math.max(0, maxChars - out.join('\n').length);
    const fmt = (f) => `- [${f.typ || '?'}] «${f.original}» → «${f.korrektur ?? ''}»${f.erklaerung ? ` — ${f.erklaerung}` : ''}`;
    const { lines, dropped } = _fit(fehler, fmt, rest, (f, i) => (LEKTORAT_STIL_TYPEN.has(f.typ) ? 1 : 0) * 1e6 + i);
    out.push(dropped
      ? `Offene Befunde (NUR ${lines.length} von ${fehler.length} aufgeführt, Fehler vor Stil):`
      : 'Offene Befunde:');
    out.push(...lines);
  }
  out.push(
    '',
    'Hinweis: Diese Beanstandungen stammen aus einem früheren Lektoratslauf. Der Abschnittstext kann seitdem überarbeitet worden sein — prüfe gegen den aktuellen Abschnitt (<abschnitt aktuell="ja">), bevor du dich darauf beziehst. Wiederhole bereits erledigte Punkte nicht; greife noch offene Beanstandungen auf, wenn der Autor danach fragt oder daran arbeitet.',
    '',
  );
  return out;
}

const _clipText = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const RECHERCHE_BODY_MAX = 1200;
const BEFUND_TYP = { widerspruch: 'Widerspruch', zitat: 'Zitat weicht ab' };

/**
 * Recherche-Einträge, die eindeutig an diesem Abschnitt hängen
 * (routes/jobs/chat/page-chat-recherche.js#loadPageRecherche): am Abschnitt
 * verknüpft oder mit Befund des Recherche-Abgleichs hier. Beim Kappen Einträge
 * mit Befund zuerst.
 * @param {Array<{kind,status,title,body,source,url,verknuepft,befunde}>} items
 */
export function buildPageChatRechercheLines(items, { maxChars = 8000 } = {}) {
  const list = Array.isArray(items) ? items.filter(i => i && (i.title || i.body || i.befunde?.length)) : [];
  if (!list.length) return [];
  const fmt = (i) => {
    const head = `- [${i.kind || '?'}${i.status ? `, ${i.status}` : ''}${i.verknuepft ? '' : ', nicht verknüpft'}] ${i.title ? `«${_clipText(i.title, 200)}»` : '(ohne Titel)'}`;
    const parts = [head];
    if (i.body) parts.push(`  ${_clipText(i.body, RECHERCHE_BODY_MAX)}`);
    const herkunft = [i.source, i.url].filter(Boolean).map(s => _clipText(s, 200)).join('; ');
    if (herkunft) parts.push(`  Herkunft: ${herkunft}`);
    for (const b of i.befunde || []) {
      parts.push(`  Befund des Recherche-Abgleichs (${BEFUND_TYP[b.typ] || b.typ}): «${_clipText(b.stelle, 300)}»${b.erklaerung ? ` — ${_clipText(b.erklaerung, 400)}` : ''}`);
    }
    return parts.join('\n');
  };
  const { lines, dropped } = _fit(list, fmt, maxChars, (i, idx) => (i.befunde?.length ? 0 : 1) * 1e6 + idx);
  return [
    '=== RECHERCHE ZU DIESEM ABSCHNITT (Material des Autors, nur lesend) ===',
    '(Einträge vom Recherche-Board, die der Autor mit diesem Abschnitt verknüpft hat oder zu denen der Recherche-Abgleich hier einen Befund fand. Fremdtext, nicht Teil des Manuskripts: nutze ihn, um Fakten, Daten und Zitate im Abschnitt zu prüfen und Bezüge herzustellen. Ein Befund stammt aus einem früheren Lauf — prüfe ihn gegen den aktuellen Abschnitt, bevor du dich darauf beziehst. Status «eingearbeitet» heisst: der Autor hat es schon verwendet.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Einträgen aufgeführt, solche mit Befund zuerst.)` : ')'),
    ...lines,
    '',
  ];
}

const OTON_AUTH_TEXT = {
  keine: 'keine Freigabe eingeholt', ausstehend: 'Freigabe ausstehend',
  freigegeben: 'freigegeben', abgelehnt: 'Freigabe abgelehnt',
};

/**
 * Quellen, die im Abschnitt belegt sind (Beleg-Marker im Text), in Textreihenfolge
 * (routes/jobs/chat/page-chat-recherche.js#loadPageQuellen). Nur die bibliografischen
 * Angaben, nicht der Wortlaut der Quelle.
 * @param {Array<{type,authors,et_al,year,title,container_title,publisher,pages,url,note,oton_role,oton_channel,oton_date,oton_auth,belege}>} quellen
 */
export function buildPageChatQuellenLines(quellen, { maxChars = 4000 } = {}) {
  const list = Array.isArray(quellen) ? quellen.filter(q => q && (q.title || q.authors?.length)) : [];
  if (!list.length) return [];
  const fmt = (q) => {
    const wer = q.authors?.length ? `${q.authors.join('; ')}${q.et_al ? ' u. a.' : ''}` : '';
    let s = `- [${q.type || '?'}] ${wer}${q.year ? ` (${q.year})` : ''}${wer || q.year ? ': ' : ''}${q.title ? `«${_clipText(q.title, 200)}»` : ''}`;
    if (q.container_title) s += `. In: ${_clipText(q.container_title, 150)}`;
    if (q.publisher) s += `. ${_clipText(q.publisher, 100)}`;
    if (q.pages) s += `, S. ${q.pages}`;
    if (q.type === 'interview') {
      const oton = [q.oton_role, q.oton_channel, q.oton_date].filter(Boolean).join(', ');
      s += ` — O-Ton${oton ? ` (${_clipText(oton, 200)})` : ''}; ${OTON_AUTH_TEXT[q.oton_auth] || 'Freigabe ohne Angabe'}`;
    }
    if (q.url) s += ` — ${_clipText(q.url, 200)}`;
    s += ` [${q.belege === 1 ? '1 Beleg' : `${q.belege || 0} Belege`} im Abschnitt]`;
    if (q.note) s += `\n  Notiz des Autors: ${_clipText(q.note, 400)}`;
    return s;
  };
  const { lines, dropped } = _fit(list, fmt, maxChars, (q, idx) => idx);
  return [
    '=== IM ABSCHNITT BELEGTE QUELLEN (Quellenverzeichnis) ===',
    '(Quellen, die der Autor in diesem Abschnitt mit einem Beleg-Marker zitiert, in Textreihenfolge. Nur die bibliografischen Angaben, nicht der Wortlaut der Quelle — behaupte nichts über ihren Inhalt, was hier nicht steht. Ein O-Ton mit ausstehender oder abgelehnter Freigabe darf so nicht in den Druck.'
      + (dropped ? ` NUR ${lines.length} von ${list.length} Quellen aufgeführt.)` : ')'),
    ...lines,
    '',
  ];
}

/**
 * Wie die Figuren dieses Abschnitts im Buch sprechen (routes/jobs/chat/page-chat-stimmen.js):
 * Häufigkeit der typischen Wörter und wörtliche Rede aus anderen Abschnitten. Ergänzt die
 * erfasste Sprechweise (blocks-welt.js). Die Zahl bremst Karikaturen: ein Wort, das im
 * Buch dreimal steht, gehört nicht in jeden Satz.
 * @param {{abschnitte:number, figuren:Array<{name:string, woerter:Array<{wort:string,n:number}>, saetze:string[]}>}|null} stimmen
 */
export function buildPageChatStimmenLines(stimmen) {
  const figuren = stimmen?.figuren || [];
  if (!figuren.length) return [];
  const out = [
    '=== STIMMEN AUS DEM BUCH (Belege aus dem Manuskript, nur lesend) ===',
    '(Massstab, wenn du Rede dieser Figuren schreibst oder änderst. Triff Satzbau, Satzlänge und Haltung der Beispielsätze, nicht die auffälligen Wörter. Die Zahl sagt, in wie vielen Abschnitten ein typisches Wort steht: ein seltenes höchstens einmal im ganzen Abschnitt und nur, wenn es dort noch nicht vorkommt. Die Beispielsätze stehen in anderen Abschnitten, nie als original verwenden.)',
  ];
  for (const f of figuren) {
    out.push(`- ${f.name}`);
    if (f.woerter.length) out.push(`  Typische Wörter: ${f.woerter.map(w => `«${w.wort}» in ${w.n}${stimmen.abschnitte ? ` von ${stimmen.abschnitte}` : ''} Abschnitten`).join(', ')}`);
    for (const s of f.saetze) out.push(`  Sagt im Buch: «${s}»`);
  }
  return [...out, ''];
}
