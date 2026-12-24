'use strict';
// Selbst-Einladung: POST /me/invite. Aufrufer ist das Freigabe-Formular der
// Bucheinstellungen (book-settings/access.js): existiert die Adresse noch nicht,
// lädt der User sie ein, statt zu teilen. Gate: app_users.can_invite_users oder
// Admin; die Rolle ist hier immer 'user' (Admins laden mit Rolle über
// /admin/users/invite ein).
//
// Mail wie bei der Admin-Einladung (routes/admin-users.js): synchron probiert,
// damit das UI weiss, ob sie rausging. Ohne Mailer kommt `inviteUrl` zurück, und
// das Formular zeigt den Link zum Weitergeben.
//
// Eine offene, noch gültige Einladung an dieselbe Adresse wird nur ersetzt, wenn
// sie vom selben User mit Rolle 'user' stammt (erneut senden). Sonst 409: `createInvite`
// widerriefe sie, und eine Admin-Einladung (Rolle 'admin') oder der Link eines
// anderen Einladenden wäre stillschweigend entwertet. Eine abgelaufene ersetzt
// `createInvite` ohne Rückfrage. Den Token einer fremden
// Einladung bekommt der Aufrufer nie zu sehen.
const express = require('express');
const appUsers = require('../../db/app-users');
const mailer = require('../../lib/mailer');
const { buildInviteUrl } = require('../../lib/invite-url');
const { normEmail, isPlausibleEmail } = require('../../lib/email-norm');
const { sessionEmail } = require('../../lib/acl');
const logger = require('../../logger');

function register(router) {
  router.post('/invite', express.json(), async (req, res) => {
    const inviter = sessionEmail(req);
    const me = appUsers.getUser(inviter);
    if (!me) return res.status(403).json({ error_code: 'NOT_REGISTERED' });
    if (me.status !== 'active') return res.status(403).json({ error_code: 'NOT_ACTIVE' });
    if (!me.can_invite_users && me.global_role !== 'admin') {
      return res.status(403).json({ error_code: 'INVITE_FORBIDDEN' });
    }
    const email = normEmail(req.body?.email);
    if (!email) return res.status(400).json({ error_code: 'EMAIL_REQUIRED' });
    if (!isPlausibleEmail(email)) return res.status(400).json({ error_code: 'EMAIL_INVALID' });
    if (appUsers.getUser(email)) return res.status(409).json({ error_code: 'INVITE_USER_EXISTS' });

    // Nur eine noch gültige fremde Einladung schützt; eine abgelaufene ist ohnehin
    // nicht mehr annehmbar und wird von `createInvite` widerrufen und ersetzt.
    const open = appUsers.findOpenInviteByEmail(email);
    if (open && appUsers.inviteStatus(open) === 'active' && (open.global_role !== 'user' || normEmail(open.invited_by) !== normEmail(inviter))) {
      logger.info(`Self-Invite abgelehnt: offene Einladung von anderer Seite (${email})`, { user: inviter });
      return res.status(409).json({ error_code: 'INVITE_PENDING' });
    }

    let invite;
    try {
      invite = appUsers.createInvite({
        email, globalRole: 'user', invitedBy: inviter, language: mailer.localeFor(inviter),
      });
      logger.info(`Self-Invite ausgestellt: ${email}`, { user: inviter });
    } catch (e) {
      logger.error(`Self-Invite: ${e.message}`, { user: inviter });
      return res.status(500).json({ error_code: 'INVITE_FAILED' });
    }

    const inviteUrl = buildInviteUrl(invite.invite_token);
    let mail = { sent: false, reason: 'not-attempted' };
    try {
      mail = await mailer.send({
        to: email,
        template: 'invite',
        locale: mailer.localeFor(email, invite.language),
        ctx: { inviterName: me.display_name || inviter, inviteUrl, expiresAt: invite.expires_at, role: 'user' },
      });
    } catch (e) {
      mail = { sent: false, reason: 'error', error: e.message };
    }
    if (!mail.sent) logger.warn(`Self-Invite-Mail nicht versendet (${mail.reason})`, { user: inviter });
    res.json({ invite, inviteUrl, mail: { sent: !!mail.sent, reason: mail.sent ? undefined : mail.reason } });
  });
}

module.exports = { register };
