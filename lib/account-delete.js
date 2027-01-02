'use strict';
// Konto-Selbstloeschung — und der Reset des Demo-Kontos, der an derselben Stelle
// haengt.
//
// Anlass: App-Store-Guideline 5.1.1(v) verlangt, dass ein Konto, das sich in der
// App anlegen laesst, sich in der App auch loeschen laesst — nicht bloss
// deaktivieren. Einziger Konsument: `DELETE /me/account`
// (routes/usersettings/account.js), aufgerufen aus dem nativen macOS-Client (per
// Device-Token) und aus dem Profil der Web-App (per Session).
//
// ── Wieso HARTER Delete der app_users-Row ────────────────────────────────────
// `appUsers.softDeleteUser()` (status='deleted' + anonymisierter Anzeigename)
// bleibt der Weg fuer den Admin-Tab: dort ist Sperren gemeint, nicht Loeschen.
// Fuer die Selbstloeschung reicht es nicht — die Inhalte muessen wirklich weg.
// Der harte Delete ist dabei nicht bloss „auch noch das": er ist der MECHANISMUS.
// Rund vierzig Tabellen tragen einen FK auf `app_users(email)` mit CASCADE
// (loescht mit) bzw. SET NULL (anonymisiert den Beitrag auf FREMDEN Buechern,
// die bestehen bleiben). Diese Kanten erledigen die Arbeit vollstaendig und
// bleiben automatisch korrekt, wenn eine Tabelle dazukommt. Von Hand
// nachgepflegte DELETE-Listen tun das nicht.
//
// Preis: die Adresse ist danach wieder registrierbar. Das ist gewollt — ein
// Loeschrecht, das die Adresse dauerhaft blockiert, loescht sie nicht.
//
// ── Keine Karenzfrist ────────────────────────────────────────────────────────
// Geloescht wird sofort; die Antwort traegt darum KEIN `scheduled_purge_at`. Eine
// Frist waere zulaessig, kostet aber einen Purge-Job, einen zweiten Zustand
// („geloescht, aber noch da") in jedem Lesepfad und eine zweite Wahrheit
// darueber, ob ein Konto existiert. Die sofortige Loeschung ist gegenueber
// 5.1.1(v) die eindeutige Variante und gegenueber dem Nutzer die ehrliche.
//
// ── Was NICHT geloescht wird, und warum ──────────────────────────────────────
//   `user_sessions_audit` — die Login-/Logout-/Rollen-Spur inklusive des
//     'self-deleted'-Events, das dieser Vorgang selbst schreibt. Sie ist der
//     Nachweis, DASS und WANN geloescht wurde (Betreiberpflicht gegenueber dem
//     Nutzer und gegenueber Apple) und die Grundlage der Missbrauchsabwehr
//     (Anlegen-Loeschen-Anlegen im Minutentakt). Ohne sie ist die Loeschung
//     nicht belegbar — der Vorgang wuerde seine eigene Spur tilgen.
//   `job_runs`, `js_errors`, `ai_cost_ledger` — Betriebsdaten (Kostenabrechnung,
//     Fehlerspur, Job-Historie). Sie BLEIBEN, aber ohne Personenbezug: die
//     FK-Kanten setzen `user_email` auf NULL, der Ledger wird hier explizit
//     genullt. Kostensummen der Instanz bleiben stimmig, die Zeile zeigt auf
//     niemanden mehr.
//   `app_settings_audit`, `user_invites.invited_by` — NOT NULL, dokumentieren
//     die Handlung eines Kontos an FREMDEN Objekten (Instanz-Konfiguration,
//     Einladung eines anderen Nutzers). Sie bekommen die Sentinel-Adresse
//     unten statt der echten.
//
// ── Fremdes Eigentum ────────────────────────────────────────────────────────
// Buecher, an denen der User nur beteiligt war (`book_access` ohne owner-Rolle),
// bleiben stehen; es faellt nur seine ACL-Zeile (FK-CASCADE). Genau so sagt es
// die Client-UI. Umgekehrt gilt es nicht: seine EIGENEN Buecher gehen samt
// Kapiteln, Seiten, Fassungen und Share-Links, auch wenn andere daran
// mitarbeiten — die Warnung im UI sagt das ausdruecklich.

const contentStore = require('./content-store');
const bookAccess = require('../db/book-access');
const appUsers = require('../db/app-users');
const deviceTokens = require('../db/device-tokens');
const loginSessions = require('../db/login-sessions');
const { db } = require('../db/connection');
const { NOW_ISO_SQL } = require('../db/now');
const logger = require('../logger');
const { normEmail } = require('./email-norm.js');

// Ersatzwert fuer NOT-NULL-Spalten, die eine Handlung an einem fremden Objekt
// dokumentieren und darum stehen bleiben. `.invalid` ist per RFC 2606 nie
// vergeben — dieselbe Begruendung wie bei der example.org-Adresse des
// Demo-Fremdbuchs (lib/demo-book.js).
const DELETED_ACTOR_EMAIL = 'geloeschtes-konto@invalid';

/**
 * Jede Spalte des Schemas, die auf ein Konto zeigt — mit ihrer Behandlung.
 *
 * Diese Liste ist KEINE Doku neben dem Code, sie IST der Code: `_purgeUserRows`
 * fuehrt sie aus. Gleichzeitig ist sie die Vollstaendigkeits-Zusage, und genau
 * das prueft tests/unit/account-delete-coverage.test.js — der Test liest die
 * Spalten aus `sqlite_master` und verlangt fuer jede einen Eintrag hier. Eine
 * neue Tabelle mit `user_email` macht CI rot, bis entschieden ist, was mit ihr
 * beim Loeschen passiert. Ohne dieses Gate waere „die Inhalte sind weg" eine
 * Behauptung mit Verfallsdatum.
 *
 * Modi:
 *   fk        — FK auf app_users(email) mit CASCADE/SET NULL. Der harte Delete
 *               der app_users-Row erledigt es; hier ist NICHTS zu tun.
 *   sweep     — kein FK (oder Inhalt, der auch auf fremden Buechern faellt):
 *               Zeile wird geloescht.
 *   anonymize — Zeile bleibt, Spalte wird NULL.
 *   sentinel  — Zeile bleibt, Spalte bekommt DELETED_ACTOR_EMAIL (NOT NULL).
 *   handover  — Zeile geht an den Besitzer ihres Buchs und wird widerrufen, wie
 *               beim Entzug des Buchzugriffs (routes/book-access.js). Ohne anderen
 *               Besitzer faellt sie ueber den FK.
 *   keep      — Zeile UND Spalte bleiben. Nur mit Begruendung in `why`.
 *   books     — faellt mit der Loeschung der eigenen Buecher.
 *   store     — laeuft ueber die Content-Store-Facade (Pages-Chokepoint).
 *   account   — die app_users-Row selbst.
 *   tokens    — Device-Tokens, vorab explizit geloescht.
 */
const USER_REF_PLAN = [
  { table: 'ai_cost_ledger',            column: 'user_email',       mode: 'anonymize', why: 'Kostenabrechnung der Instanz bleibt, Personenbezug faellt.' },
  { table: 'ai_profiles',               column: 'created_by',       mode: 'fk',        why: 'SET NULL: das KI-Profil ist Instanz-Konfiguration und bleibt nutzbar, „wer angelegt hat" faellt.' },
  { table: 'ai_profiles',               column: 'owner_email',      mode: 'fk',        why: 'CASCADE: der eigene KI-Zugang traegt den API-Key DIESES Kontos.' },
  { table: 'ai_proposals',              column: 'user_email',       mode: 'fk',        why: 'CASCADE: ein offener KI-Vorschlag gehoert dem Konto, das ihn hat rechnen lassen.' },
  { table: 'api_tokens',                column: 'admin_email',      mode: 'fk' },
  { table: 'app_settings',              column: 'updated_by',       mode: 'anonymize', why: 'Instanz-Konfiguration bleibt, „wer zuletzt" ist verzichtbar.' },
  { table: 'app_settings_audit',        column: 'updated_by',       mode: 'sentinel',  why: 'NOT NULL; Aenderungshistorie der Instanz-Konfiguration ist Betriebs-Audit.' },
  { table: 'app_users',                 column: 'email',            mode: 'account' },
  { table: 'author_profile',            column: 'user_email',       mode: 'fk',        why: 'CASCADE: das Autorenprofil ist eine Aussage ueber DIESES Konto und seine eigenen Buecher.' },
  { table: 'app_users',                 column: 'invited_by',       mode: 'anonymize', why: 'Zeilen ANDERER User, die dieses Konto eingeladen hat.' },
  { table: 'app_users_devices',         column: 'user_email',       mode: 'fk' },
  { table: 'book_access',               column: 'user_email',       mode: 'fk',        why: 'CASCADE nimmt auch die Beteiligung an FREMDEN Buechern.' },
  { table: 'book_access',               column: 'granted_by',       mode: 'anonymize' },
  { table: 'book_categories',           column: 'created_by',       mode: 'anonymize', why: 'Kategorie-Pool ist instanzweit und bleibt nutzbar.' },
  { table: 'book_extract_cache',        column: 'user_email',       mode: 'fk' },
  { table: 'book_order',                column: 'updated_by',       mode: 'anonymize', why: 'Sortierung fremder Buecher bleibt, „wer zuletzt" faellt.' },
  { table: 'book_presence',             column: 'user_email',       mode: 'fk' },
  { table: 'book_review_cache',         column: 'user_email',       mode: 'fk' },
  { table: 'book_exposes',              column: 'user_email',       mode: 'fk' },
  { table: 'book_reviews',              column: 'user_email',       mode: 'fk' },
  { table: 'book_shelf',                column: 'user_email',       mode: 'fk',        why: 'CASCADE: das persoenliche Regal (angeheftet/archiviert) ist reine Ansicht dieses Kontos.' },
  { table: 'book_share_invites',        column: 'invitee_email',    mode: 'sweep',     why: 'Offene Sharing-Angebote AN dieses Konto sind gegenstandslos.' },
  { table: 'book_share_invites',        column: 'invited_by',       mode: 'sweep',     why: 'Angenommene Einladungen stehen ohnehin in book_access.' },
  { table: 'book_submissions',          column: 'email',            mode: 'keep',      why: 'Adresse des Empfaengers (Verlag, Agentur), kein Konto; faellt mit dem Buch.' },
  { table: 'book_snapshots',            column: 'user_email',       mode: 'anonymize', why: 'Fassungen fremder Buecher bleiben, ohne Urheber-Bezug.' },
  { table: 'book_stash',                column: 'user_email',       mode: 'fk',        why: 'SET NULL: abgelegte Passagen fremder Buecher bleiben in der Ablage, die Zuschreibung faellt.' },
  { table: 'book_source_links',         column: 'added_by',         mode: 'anonymize' },
  { table: 'books',                     column: 'owner_email',      mode: 'books' },
  { table: 'budget_alerts',             column: 'email',            mode: 'fk' },
  { table: 'chapter_extract_cache',     column: 'user_email',       mode: 'fk' },
  { table: 'chapter_macro_review_cache', column: 'user_email',      mode: 'fk' },
  { table: 'chapter_narrative_profile', column: 'user_email',       mode: 'fk' },
  { table: 'chapter_review_cache',      column: 'user_email',       mode: 'fk' },
  { table: 'chapter_reviews',           column: 'user_email',       mode: 'fk' },
  { table: 'chat_sessions',             column: 'user_email',       mode: 'sweep',     why: 'Kein FK; Chats sind privat, auch die auf fremden Buechern.' },
  { table: 'continuity_checks',         column: 'user_email',       mode: 'fk' },
  { table: 'continuity_issues',         column: 'user_email',       mode: 'fk' },
  { table: 'device_tokens',             column: 'user_email',       mode: 'tokens' },
  { table: 'docx_export_profile',       column: 'user_email',       mode: 'fk' },
  { table: 'finetune_exports',          column: 'user_email',       mode: 'fk',        why: 'CASCADE: die Trainingssets dieses Kontos (Dateien hängen per CASCADE am Set).' },
  { table: 'draft_figures',             column: 'user_email',       mode: 'fk' },
  { table: 'expose_synopsis_cache',     column: 'user_email',       mode: 'fk' },
  { table: 'figure_inner_scans',        column: 'user_email',       mode: 'fk',        why: 'CASCADE: Lauf-Kopf des Innenlebens; die Zeilen selbst haengen an figures.' },
  { table: 'figure_age_scans',          column: 'user_email',       mode: 'fk',        why: 'CASCADE: Lauf-Kopf der Alters-Analyse; die Zeilen selbst haengen an figures.' },
  { table: 'figure_relations',          column: 'user_email',       mode: 'fk' },
  { table: 'figure_relation_suppressions', column: 'user_email',   mode: 'fk' },
  { table: 'figure_scenes',             column: 'user_email',       mode: 'fk' },
  { table: 'figures',                   column: 'user_email',       mode: 'fk' },
  { table: 'finetune_ai_cache',         column: 'user_email',       mode: 'fk' },
  { table: 'ideen',                     column: 'user_email',       mode: 'fk' },
  { table: 'idee_check_baselines',      column: 'user_email',       mode: 'fk' },
  { table: 'job_checkpoints',           column: 'user_email',       mode: 'fk' },
  { table: 'job_runs',                  column: 'user_email',       mode: 'fk',        why: 'SET NULL: Job-/Kostenhistorie bleibt anonymisiert.' },
  { table: 'js_errors',                 column: 'user_email',       mode: 'fk',        why: 'SET NULL: Fehlerspur bleibt anonymisiert.' },
  { table: 'analysis_stand',            column: 'user_email',       mode: 'fk',        why: 'CASCADE: Stand der Analyse dieses Kontos, ohne sie bedeutungslos.' },
  { table: 'komplett_page_state',       column: 'user_email',       mode: 'fk',        why: 'CASCADE: Textstand der Analyse dieses Kontos, ohne sie bedeutungslos.' },
  { table: 'komplett_scope',            column: 'user_email',       mode: 'fk',        why: 'CASCADE: der gewaehlte Lauf-Umfang ist eine Vorbelegung dieses Kontos.' },
  { table: 'languagetool_disabled_rules', column: 'user_email',     mode: 'fk' },
  { table: 'lektorat_cache',            column: 'user_email',       mode: 'fk' },
  { table: 'lektorat_time',             column: 'user_email',       mode: 'fk' },
  { table: 'locations',                 column: 'user_email',       mode: 'fk' },
  { table: 'motif_brainstorm_cache',    column: 'user_email',       mode: 'sweep' },
  { table: 'motif_brainstorm_runs',     column: 'user_email',       mode: 'sweep' },
  { table: 'motif_consistency_runs',    column: 'user_email',       mode: 'sweep' },
  { table: 'motif_graph_layout',        column: 'user_email',       mode: 'sweep' },
  { table: 'motifs',                    column: 'user_email',       mode: 'sweep' },
  { table: 'name_guard_ignores',        column: 'user_email',       mode: 'sweep' },
  { table: 'narrative_report',          column: 'user_email',       mode: 'fk' },
  { table: 'page_checks',               column: 'user_email',       mode: 'fk' },
  { table: 'page_deletions',            column: 'deleted_by_email', mode: 'anonymize', why: 'Loesch-Log fremder Buecher bleibt, „wer loeschte" faellt.' },
  { table: 'page_editorial_status',     column: 'updated_by',       mode: 'anonymize', why: 'Redaktions-Stufe fremder Beitraege bleibt, „wer freigab" faellt.' },
  { table: 'page_headline',             column: 'updated_by',       mode: 'anonymize', why: 'Titel fremder Beitraege bleiben, „wer zuletzt" faellt.' },
  { table: 'page_blog_meta',            column: 'updated_by',       mode: 'anonymize', why: 'Blog-Daten fremder Beitraege bleiben, „wer zuletzt" faellt.' },
  { table: 'page_headline_variants',    column: 'created_by',       mode: 'anonymize', why: 'Titel-Varianten fremder Beitraege bleiben, ohne Urheber-Bezug.' },
  { table: 'page_locks',                column: 'locked_by_email',  mode: 'fk' },
  { table: 'page_presence',             column: 'user_email',       mode: 'fk' },
  { table: 'page_revisions',            column: 'user_email',       mode: 'fk',        why: 'SET NULL: Revisionen fremder Buecher bleiben, ohne Autor-Bezug.' },
  { table: 'page_style_hidden',         column: 'user_email',       mode: 'fk',        why: 'CASCADE: je Abschnitt ausgeblendete Stilpruefungen sind reine Ansicht dieses Kontos.' },
  { table: 'pages',                     column: 'last_editor_email', mode: 'store' },
  { table: 'pdf_export_profile',        column: 'user_email',       mode: 'fk' },
  { table: 'plot_acts',                 column: 'user_email',       mode: 'sweep' },
  { table: 'plot_beat_relations',       column: 'user_email',       mode: 'sweep' },
  { table: 'plot_beats',                column: 'user_email',       mode: 'sweep' },
  { table: 'plot_brainstorm_runs',      column: 'user_email',       mode: 'sweep' },
  { table: 'plot_consistency_runs',     column: 'user_email',       mode: 'sweep' },
  { table: 'plot_threads',              column: 'user_email',       mode: 'sweep' },
  { table: 'redundancy_dismissals',     column: 'user_email',       mode: 'fk' },
  { table: 'redundancy_runs',           column: 'user_email',       mode: 'fk' },
  { table: 'semantic_feedback',         column: 'user_email',       mode: 'fk' },
  { table: 'semantic_learning_models',  column: 'user_email',       mode: 'fk' },
  { table: 'registration_requests',     column: 'email',            mode: 'sweep',     why: 'Eigener Registrierungsantrag samt IP/User-Agent.' },
  { table: 'registration_requests',     column: 'reviewed_by',      mode: 'anonymize', why: 'Antraege ANDERER, die dieses Konto geprueft hat.' },
  { table: 'research_items',            column: 'user_email',       mode: 'sentinel',  why: 'NOT NULL; Fundstuecke im geteilten Board FREMDER Buecher bleiben, die Attribution faellt. Fundstuecke eigener Buecher gehen per FK mit dem Buch.' },
  { table: 'research_items',            column: 'status_by',        mode: 'anonymize', why: 'Status fremder Fundstuecke bleibt, „wer hat ihn gesetzt" faellt.' },
  { table: 'review_imports',            column: 'created_by',       mode: 'fk',        why: 'SET NULL: Word-Rückläufer fremder Bücher bleiben, ohne Importeur-Bezug.' },
  { table: 'search_index',              column: 'user_email',       mode: 'anonymize', why: 'Abgeleiteter FTS-Index (kein FK moeglich): spiegelt das SET NULL an figures/locations/figure_scenes/songs. Zeilen per CASCADE mitgeloeschter Quellen (Ideen, Beats) raeumt deleteAccount danach per pruneOrphans ab.' },
  { table: 'search_trigram',            column: 'user_email',       mode: 'anonymize', why: 'Titel-Zwilling von search_index, gleiche Begruendung.' },
  { table: 'share_comments',            column: 'author_email',     mode: 'fk',        why: 'SET NULL: die Antwort bleibt im Faden, `is_author` weist sie weiter als Autor-Antwort aus.' },
  { table: 'share_comments',            column: 'reader_email',     mode: 'anonymize', why: 'Textkopie der Leser-Adresse neben dem FK; Kommentar bleibt.' },
  { table: 'share_links',               column: 'owner_email',      mode: 'handover',  why: 'Links auf FREMDEN Buechern gehen widerrufen an den Buch-Besitzer: die Kommentare der Leser gehoeren zum Buch. Links eigener Buecher sind mit dem Buch schon weg.' },
  { table: 'songs',                     column: 'user_email',       mode: 'fk' },
  { table: 'source_detect_runs',        column: 'user_email',       mode: 'sweep' },
  { table: 'source_semantic_chunks',    column: 'owner_email',      mode: 'sweep' },
  { table: 'sources',                   column: 'owner_email',      mode: 'sweep',     why: 'Persoenliche Literaturbibliothek, nicht buchgebunden.' },
  { table: 'stt_time',                  column: 'user_email',       mode: 'fk' },
  { table: 'synonym_cache',             column: 'user_email',       mode: 'fk' },
  { table: 'tagebuch_rueckblick_cache', column: 'user_email',       mode: 'sweep' },
  { table: 'tagebuch_rueckblicke',      column: 'user_email',       mode: 'sweep' },
  { table: 'themes',                    column: 'user_email',       mode: 'sweep' },
  { table: 'ungrouped_review_cache',    column: 'user_email',       mode: 'fk' },
  { table: 'ungrouped_extract_cache',   column: 'user_email',       mode: 'fk' },
  { table: 'user_activity',             column: 'user_email',       mode: 'fk' },
  { table: 'user_credentials',          column: 'user_email',       mode: 'fk',        why: 'CASCADE: der Passwort-Hash ist der Anmeldeweg DIESES Kontos und hat ohne es keinen Zweck.' },
  { table: 'user_credentials',          column: 'updated_by',       mode: 'fk',        why: 'SET NULL: Zeilen ANDERER Konten, denen dieses Konto als Admin ein Passwort gesetzt hat.' },
  { table: 'user_dictionary',           column: 'user_email',       mode: 'fk' },
  { table: 'user_feature_usage',        column: 'user_email',       mode: 'fk' },
  { table: 'user_invites',              column: 'email',            mode: 'sweep',     why: 'Einladung AN dieses Konto.' },
  { table: 'relation_check_dismissals', column: 'user_email',       mode: 'fk',        why: 'CASCADE: Fehlalarm-Marken der Beziehungspruefung, die Figuren haengen per CASCADE daran.' },
  { table: 'user_invites',              column: 'invited_by',       mode: 'sentinel',  why: 'NOT NULL; dokumentiert das Onboarding eines ANDEREN Nutzers.' },
  { table: 'user_page_usage',           column: 'user_email',       mode: 'fk' },
  { table: 'usage_events',              column: 'user_email',       mode: 'fk',        why: 'CASCADE: Nutzungsverhalten ist personenbezogen, es faellt mit dem Konto.' },
  { table: 'user_password_tokens',      column: 'user_email',       mode: 'fk',        why: 'CASCADE: offene Setz-/Reset-Links auf ein geloeschtes Konto sind gegenstandslos.' },
  { table: 'user_password_tokens',      column: 'created_by',       mode: 'fk',        why: 'SET NULL: Links, die dieses Konto als Admin FUER ANDERE ausgestellt hat.' },
  { table: 'user_sessions_audit',       column: 'user_email',       mode: 'keep',      why: 'Nachweis der Loeschung + Missbrauchsabwehr (siehe Kopfkommentar).' },
  { table: 'werkstatt_runs',            column: 'user_email',       mode: 'fk' },
  { table: 'world_fact_verdicts',       column: 'user_email',       mode: 'sweep' },
  { table: 'world_fact_suppressions',    column: 'user_email',       mode: 'sweep' },
  { table: 'world_facts',               column: 'user_email',       mode: 'sweep' },
  { table: 'world_facts_scan',          column: 'user_email',       mode: 'sweep' },
  { table: 'writing_hour',              column: 'user_email',       mode: 'fk' },
  { table: 'writing_activity',          column: 'user_email',       mode: 'fk',        why: 'CASCADE: Tageswerte sind die eigene Schreibstatistik dieses Kontos.' },
  { table: 'writing_session',           column: 'user_email',       mode: 'fk' },
  { table: 'writing_sprints',           column: 'user_email',       mode: 'fk',        why: 'CASCADE: Sprint-Bilanzen sind die eigene Schreibstatistik dieses Kontos.' },
  { table: 'writing_time',              column: 'user_email',       mode: 'fk' },
  { table: 'zeitstrahl_events',         column: 'user_email',       mode: 'fk' },
];

/**
 * Eigene Buecher (`role='owner'`), aus BEIDEN Quellen vereinigt: der ACL-Zeile
 * in `book_access` und `books.owner_email` (via Facade — Content-Store-Regel).
 * Normalerweise sind die deckungsgleich; ein Buch, das nur in einer der beiden
 * als eigenes gilt, wuerde bei einer Einzelquelle uebersehen und mit dem
 * Manuskript stehen bleiben. Beim Loeschen ist die Vereinigung die richtige
 * Richtung.
 */
async function _ownedBookIds(email) {
  const e = normEmail(email);
  const ids = new Set(
    bookAccess.listBookIdsForUser(e).filter(r => r.role === 'owner').map(r => r.book_id)
  );
  const ctx = { session: { user: { email: e } } };
  for (const b of await contentStore.listBooks(ctx)) {
    if (b && normEmail(b.owner_email) === e) ids.add(b.id);
  }
  return [...ids];
}

/**
 * Fuehrt alle Nicht-FK-Eintraege des Plans aus (sweep/anonymize/sentinel).
 * Eine Transaktion: entweder ist der Personenbezug ueberall weg oder nirgends.
 * `keepTables`: Tabellen, die unberuehrt bleiben (nur resetDemoAccount).
 */
function _purgeUserRows(email, { keepTables = [] } = {}) {
  const e = normEmail(email);
  const stats = { deleted: 0, anonymized: 0 };
  db.transaction(() => {
    for (const entry of USER_REF_PLAN) {
      const { table, column, mode } = entry;
      if (keepTables.includes(table)) continue;
      if (mode === 'sweep') {
        stats.deleted += db.prepare(
          `DELETE FROM ${table} WHERE ${column} = ? COLLATE NOCASE`
        ).run(e).changes;
      } else if (mode === 'anonymize') {
        stats.anonymized += db.prepare(
          `UPDATE ${table} SET ${column} = NULL WHERE ${column} = ? COLLATE NOCASE`
        ).run(e).changes;
      } else if (mode === 'sentinel') {
        stats.anonymized += db.prepare(
          `UPDATE ${table} SET ${column} = ? WHERE ${column} = ? COLLATE NOCASE`
        ).run(DELETED_ACTOR_EMAIL, e).changes;
      } else if (mode === 'handover') {
        stats.anonymized += db.prepare(`
          UPDATE ${table} SET ${column} = o.user_email, revoked_at = COALESCE(revoked_at, ${NOW_ISO_SQL})
            FROM (SELECT book_id, MIN(user_email) AS user_email FROM book_access WHERE role = 'owner' GROUP BY book_id) o
           WHERE o.book_id = ${table}.book_id AND ${table}.${column} = ? COLLATE NOCASE AND o.user_email <> ? COLLATE NOCASE
        `).run(e, e).changes;
      }
    }
  })();
  return stats;
}

/** Eigene Buecher loeschen — ueber die Facade, damit FTS-Index und Cite-/Xref-
 *  Hooks denselben Weg nehmen wie beim Loeschen aus der Buch-Karte. */
async function _deleteOwnedBooks(email) {
  const ids = await _ownedBookIds(email);
  const ctx = { session: { user: { email: normEmail(email) } } };
  let deleted = 0;
  const failed = [];
  for (const id of ids) {
    try {
      await contentStore.deleteBook(id, ctx);
      deleted += 1;
    } catch (err) {
      // Ein Buch, das zwischen Auflisten und Loeschen schon verschwunden ist,
      // zaehlt als erledigt. Jeder andere Fehler wird gesammelt; die uebrigen
      // Buecher werden trotzdem versucht, damit ein zweiter Aufruf weniger
      // Arbeit hat. Ueber den Abbruch entscheidet der Aufrufer.
      if (err?.status === 404 || err?.code === 'NOT_FOUND') { deleted += 1; continue; }
      failed.push(id);
      logger.error(`Konto-Loeschung: Buch ${id} konnte nicht geloescht werden: ${err.message}`, { user: email });
    }
  }
  return { requested: ids.length, deleted, failed };
}

/**
 * Loescht das Konto samt Inhalten.
 *
 * Reihenfolge ist Absicht:
 *   1. Device-Tokens — kappt den Zugang der nativen Clients zuerst; ein
 *      laufender Client soll nicht in die halb abgeraeumte Ablage schreiben.
 *   2. Eigene Buecher (Facade) — Kapitel/Seiten/Fassungen/Share-Links/Analysen
 *      fallen ueber die books-FK-Kaskade mit.
 *      Scheitert eines davon, bricht die Loeschung HIER ab (Fehler mit
 *      `code: 'OWNED_BOOKS_NOT_DELETED'`), bevor das Konto faellt.
 *   3. Seiten-Snapshot fremder Buecher anonymisieren (Content-Store).
 *   4. Nicht-FK-Zeilen (eine Transaktion, siehe USER_REF_PLAN).
 *   5. app_users-Row hart loeschen → CASCADE/SET NULL fuer alles mit FK;
 *      danach verwaiste Volltext-Indexzeilen entfernen (lib/search#pruneOrphans).
 *   6. Login-Sitzungen aller Geraete entfernen (Tabelle `sessions`, ohne FK).
 *   7. Audit-Event.
 *
 * NICHT eine einzige Transaktion: Schritt 2 laeuft asynchron ueber die Facade,
 * und better-sqlite3-Transaktionen sind synchron. Ein Abbruch dazwischen laesst
 * darum ein teilweise geloeschtes Konto zurueck — ein zweiter Aufruf raeumt den
 * Rest ab (jeder Schritt ist idempotent), und Schritt 1 stellt sicher, dass
 * dieser Zustand keinen weiteren Schreibzugang hat.
 */
async function deleteAccount(email, { ip = null, userAgent = null } = {}) {
  const e = normEmail(email);
  if (!e) throw new Error('deleteAccount: email required');

  const tokens = deviceTokens.deleteAllDeviceTokens(e);
  const books = await _deleteOwnedBooks(e);
  // Ein eigenes Buch, das stehen bleibt, darf das Konto nicht ueberleben: mit
  // der app_users-Row fiele per CASCADE auch seine book_access-Zeile, und das
  // Manuskript waere fuer niemanden mehr sichtbar oder loeschbar. Darum hier
  // abbrechen — das Konto bleibt, ein zweiter Aufruf versucht es erneut.
  if (books.failed.length) {
    const err = new Error(`deleteAccount: ${books.failed.length} eigene(s) Buch/Buecher nicht geloescht`);
    err.code = 'OWNED_BOOKS_NOT_DELETED';
    err.failedBooks = books.failed;
    throw err;
  }
  const pages = contentStore.anonymizeUser(e);
  const rows = _purgeUserRows(e);
  const account = db.prepare('DELETE FROM app_users WHERE email = ? COLLATE NOCASE').run(e).changes;
  // Volltext-Index: was per CASCADE mit dem Konto fiel (Ideen, Beats …), ging am
  // Index vorbei (FTS5 kennt keine FKs). Ohne diesen Schritt stuende der Text
  // dort weiter, nur ohne User.
  require('./search').pruneOrphans();
  // Gespeicherte Login-Sitzungen (auch auf anderen Geraeten) entwerten. Die
  // Tabelle hat keine FK-Kante auf app_users. Zweite Schicht: der Auth-Guard
  // weist eine Sitzung ohne app_users-Row ab — eine Anfrage, die gerade laeuft,
  // kann ihre Sitzung nach diesem DELETE noch einmal zurueckschreiben.
  const sessions = loginSessions.deleteSessionsForUser(e);

  // Nach dem harten Delete: `user_sessions_audit` traegt keinen FK und ueberlebt
  // die Kaskade — genau deshalb ist der Eintrag hier ueberhaupt haltbar.
  appUsers.recordAuditEvent(e, 'self-deleted', {
    ip,
    userAgent,
    meta: { books: books.deleted, tokens, sessions, rows_deleted: rows.deleted, rows_anonymized: rows.anonymized },
  });

  const summary = { books: books.deleted, booksRequested: books.requested, tokens, sessions, pages: pages.pages, ...rows, account };
  logger.info(
    `Konto geloescht (self): ${books.deleted}/${books.requested} Buecher, ${tokens} Tokens, `
    + `${rows.deleted} Zeilen entfernt, ${rows.anonymized} anonymisiert, app_users=${account}`,
    { user: e },
  );
  return summary;
}

/**
 * Demo-Konto: Inhalte weg, Konto bleibt.
 *
 * Warum das Demo-Konto nicht wirklich geloescht wird: es ist EIN geteilter
 * Zugang, dessen Zugangsdaten in den Reviewer-Notes von drei Stores stehen. Eine
 * echte Loeschung durch den ersten Pruefer nimmt allen folgenden die App weg,
 * und die fixen Device-Tokens (lib/demo-user.js) laufen bis zum naechsten
 * Serverstart ins Leere.
 *
 * Warum trotzdem nicht einfach 403: der Pruefer muss den Loeschweg VORFUEHREN
 * koennen. Ein abgelehnter Knopf ist bei 5.1.1(v) genau das, was zur Ablehnung
 * fuehrt. Also faehrt dieses Konto denselben Ablauf mit demselben Ergebnis
 * („alles weg") und wird anschliessend neu bestueckt — der Pruefer sieht die
 * leere App und danach wieder eine benutzbare.
 *
 * Tokens werden bewusst NICHT widerrufen: sie sind die einzige Anmeldung der
 * nativen Clients und stehen in den Notes. Der grobe Sicherheitsnetz-Reset
 * bleibt der Golden-Snapshot-Timer (deploy/demo-reset.sh).
 *
 * Der KI-Verbrauch bleibt dem Konto zugeordnet: das Budget-Gate (lib/budget.js)
 * summiert ihn ueber die Adresse, und das Konto ist oeffentlich. Anonymisiert
 * haette jeder Besucher den Kostendeckel mit einem Klick auf null gestellt.
 */
async function resetDemoAccount(email, { ip = null, userAgent = null } = {}) {
  const e = normEmail(email);
  if (!e) throw new Error('resetDemoAccount: email required');

  const books = await _deleteOwnedBooks(e);
  contentStore.anonymizeUser(e);
  const rows = _purgeUserRows(e, { keepTables: ['ai_cost_ledger', 'share_links'] });
  require('./search').pruneOrphans();

  // Neu bestuecken (Beispielbuch + Fremdbuch mit viewer-Recht). Non-fatal wie im
  // Login-Pfad: ein Reset, der geloescht aber nicht neu gesaet hat, ist immer
  // noch ein erfolgreicher Reset.
  let seeded = null;
  try {
    seeded = await require('./demo-user').seedDemoContent(e);
  } catch (err) {
    logger.warn(`Demo-Reset: Neu-Seed fehlgeschlagen: ${err.message}`, { user: e });
  }

  appUsers.recordAuditEvent(e, 'demo-reset', {
    ip,
    userAgent,
    meta: { books: books.deleted, rows_deleted: rows.deleted, reseeded: !!seeded },
  });
  logger.info(
    `Demo-Konto zurueckgesetzt: ${books.deleted} Buecher entfernt, ${rows.deleted} Zeilen entfernt, `
    + `Neu-Seed ${seeded ? 'ok' : 'fehlgeschlagen'}`,
    { user: e },
  );
  return { demoReset: true, books: books.deleted, ...rows, reseeded: !!seeded };
}

module.exports = {
  deleteAccount,
  resetDemoAccount,
  USER_REF_PLAN,
  DELETED_ACTOR_EMAIL,
};
