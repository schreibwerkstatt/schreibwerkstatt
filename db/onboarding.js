'use strict';
// Abgeleiteter Fortschritt der Onboarding-Checkliste («Erste Schritte»):
// Buch angelegt → Text geschrieben → erster Abschnitt lektoriert → geteilt
// (Schlüssel = public/js/cards/onboarding-card.js#STEP_KEYS). Self-healing: nichts
// davon ist gespeichert, alles kommt aus echtem State. Alle Quellen sind
// Aggregat-/ACL-/Nicht-Content-Tabellen (book_access, page_stats, page_checks,
// share_links) — kein Zugriff auf pages/chapters/books (Content-Store-Regel).
const { db } = require('./connection');
const { listBookIdsForUser } = require('./book-access');
const { userHasPageCheck } = require('./page-checks');
const { qMarks } = require('../lib/validate');

const _stmtOpenShares = db.prepare(
  'SELECT 1 FROM share_links WHERE owner_email = ? AND revoked_at IS NULL LIMIT 1',
);

function onboardingSteps(email) {
  const owned = listBookIdsForUser(email).filter(r => r.role === 'owner').map(r => r.book_id);
  const steps = { book: owned.length > 0, page: false, lektorat: userHasPageCheck(email), share: false };
  if (owned.length) {
    const ph = qMarks(owned);
    steps.page = !!db.prepare(`SELECT 1 FROM page_stats WHERE book_id IN (${ph}) AND chars > 0 LIMIT 1`).get(...owned);
  }
  steps.share = !!_stmtOpenShares.get(email);
  return steps;
}

module.exports = { onboardingSteps };
