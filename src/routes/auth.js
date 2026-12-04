'use strict';
const router  = require('../router').Router();

const { fail, getPermissions } = require('../config');
const { q, q1, qAll }         = require('../db');
const { hashPwd, checkPwd, makeToken } = require('../auth');
const { auth, clientIp }      = require('../middleware');
const attempts                = require('../loginAttempts');
const { publicSettings, pub, logActivity } = require('../helpers');

// Cookie de session du personnel. « Secure » dès que l'appli est servie en
// HTTPS (Vercel, ou proxy HTTPS de confiance) : le cookie ne part jamais en
// clair. En réseau local sans HTTPS (QNAP), il reste utilisable. Audit 2026-12-01, S4.
const sessionCookie = (req, value, maxAge = 43200) =>
  `pp_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.VERCEL || req.secure ? '; Secure' : ''}`;

/* ── POST /api/login ─────────────────────────────────────────── */
router.post('/login', async (req, res) => {
  const ip = clientIp(req);
  const { username = '', password = '' } = req.body || {};
  const uStr = String(username).trim(), pStr = String(password);
  if (await attempts.isBlocked(ip, uStr))
    return fail(res, 'Trop de tentatives. Réessayez dans quelques minutes.', 429);

  if (!uStr || !pStr) return fail(res, 'Identifiants requis');
  if (pStr.length > 200) return fail(res, 'Mot de passe invalide');

  const u = await q1('SELECT * FROM users WHERE username=$1 AND active=true', [uStr]);
  if (!u || !(await checkPwd(pStr, u.pwd))) {
    await attempts.recordFailure(ip, uStr);
    return fail(res, 'Identifiants incorrects', 401);
  }
  await attempts.clearFailures(ip, uStr);

  res.setHeader('Set-Cookie', sessionCookie(req, makeToken(u)));
  logActivity(u, 'login', 'user', u.id, `Connexion depuis ${ip}`);
  res.json({ user: pub(u) });
});

/* ── POST /api/logout ────────────────────────────────────────── */
router.post('/logout', (_req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(_req, '', 0));
  res.json({ ok: true });
});

/* ── GET /api/bootstrap ──────────────────────────────────────── */
router.get('/bootstrap', auth(), async (req, res) => {
  // Relances automatiques des commandes prêtes (au plus toutes les 6 h) : pas
  // de tâche planifiée sur l'hébergement, on profite de l'ouverture de l'appli.
  // Lancées avant la réponse : sur Vercel, rien ne tourne après elle.
  // Tout est lancé en même temps : l'ouverture de l'appli n'attend plus ces
  // lectures l'une après l'autre.
  const [, settings, catalog] = await Promise.all([
    require('./reminders').maybeRunAutoReminders(),
    publicSettings(),
    qAll('SELECT id,name,price,price_express,icon,category FROM catalog WHERE active=true ORDER BY category,name'),
  ]);
  const perms = getPermissions()[req.user.role] || {};
  res.json({ user: pub(req.user), settings, catalog, permissions: perms });
});

/* ── POST /api/password ──────────────────────────────────────── */
router.post('/password', auth(), async (req, res) => {
  const { current = '', password = '' } = req.body || {};
  if (String(password).length > 200) return fail(res, 'Mot de passe trop long');
  const u = await q1('SELECT * FROM users WHERE id=$1', [req.user.id]);
  if (!(await checkPwd(String(current), u.pwd))) return fail(res, 'Mot de passe actuel incorrect');
  if (String(password).length < 6) return fail(res, 'Nouveau mot de passe : 6 caractères minimum');
  if (password === current) return fail(res, 'Choisissez un mot de passe différent');
  const pwd = await hashPwd(String(password));
  await q('UPDATE users SET pwd=$1,must_change=false WHERE id=$2', [pwd, u.id]);
  // Les autres sessions tombent (nouvelle empreinte) ; celle-ci reçoit un jeton neuf.
  res.setHeader('Set-Cookie', sessionCookie(req, makeToken({ id: u.id, pwd })));
  logActivity(req.user, 'change_password', 'user', u.id, 'Mot de passe changé (autres sessions fermées)');
  res.json({ ok: true });
});

module.exports = router;
