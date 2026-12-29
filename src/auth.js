const crypto = require('node:crypto');
const { promisify } = require('node:util');
const express = require('express');
const { HttpError } = require('./http');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 7;
const COOKIE = 'session';

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [salt, expected] = stored.split(':');
  const key = await scrypt(password, Buffer.from(salt, 'hex'), 64, SCRYPT);
  return crypto.timingSafeEqual(key, Buffer.from(expected, 'hex'));
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function readToken(req) {
  const match = /(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return match ? match[1] : null;
}

/** Sets req.user when the request carries a live session. */
function loadUser(pool) {
  return async (req, res, next) => {
    const token = readToken(req);
    if (token) {
      const { rows } = await pool.query(
        `SELECT u.id, u.identifier FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha256(token)]
      );
      req.user = rows[0];
    }
    next();
  };
}

function requireUser(req, res, next) {
  if (!req.user) throw new HttpError(401, 'Please log in.');
  next();
}

/** Small in-memory limiter. Enough for one server instance. */
function createLimiter(max, windowMs = 15 * 60 * 1000) {
  const hits = new Map();
  setInterval(() => {
    for (const [key, hit] of hits) if (hit.reset < Date.now()) hits.delete(key);
  }, windowMs).unref();
  return {
    take(key) {
      let hit = hits.get(key);
      if (!hit || hit.reset < Date.now()) hits.set(key, (hit = { count: 0, reset: Date.now() + windowMs }));
      if (++hit.count > max) throw new HttpError(429, 'Too many attempts. Please wait 15 minutes.');
    },
    clear: (key) => hits.delete(key),
  };
}

function readCredentials(body) {
  const { identifier, password } = body || {};
  if (typeof identifier !== 'string' || !identifier.trim()) throw new HttpError(400, 'Email or username is required.');
  if (typeof password !== 'string' || !password) throw new HttpError(400, 'Password is required.');
  if (identifier.length > 254 || password.length > 200) throw new HttpError(400, 'Email, username or password is too long.');
  return { identifier: identifier.trim().toLowerCase(), password };
}

function authRouter(pool, { secureCookies }) {
  const router = express.Router();
  const perIp = createLimiter(100);
  const perAccount = createLimiter(10);
  const dummyHash = hashPassword('not-a-real-password');
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };

  async function startSession(req, res, userId) {
    const old = readToken(req);
    if (old) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(old)]);
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(days => $3))`,
      [sha256(token), userId, SESSION_DAYS]
    );
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86400000 });
  }

  router.post('/signup', async (req, res) => {
    perIp.take(req.ip);
    const { identifier, password } = readCredentials(req.body);
    if (!/^[^\s\0]{3,254}$/.test(identifier)) {
      throw new HttpError(400, 'Email or username must be at least 3 characters with no spaces.');
    }
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');

    const { rows } = await pool.query(
      `INSERT INTO users (identifier, password_hash) VALUES ($1, $2)
       ON CONFLICT (identifier) DO NOTHING RETURNING id`,
      [identifier, await hashPassword(password)]
    );
    if (!rows[0]) throw new HttpError(409, 'An account with that email or username already exists.');
    await startSession(req, res, rows[0].id);
    res.status(201).json({ identifier });
  });

  router.post('/login', async (req, res) => {
    perIp.take(req.ip);
    const { identifier, password } = readCredentials(req.body);
    const key = `${req.ip}|${identifier}`;
    perAccount.take(key);
    const { rows } = await pool.query('SELECT id, password_hash FROM users WHERE identifier = $1', [
      identifier.replaceAll('\0', ''),
    ]);
    // Always run the hash so response time does not reveal whether an account exists.
    const ok = await verifyPassword(password, rows[0] ? rows[0].password_hash : await dummyHash);
    if (!rows[0] || !ok) throw new HttpError(401, 'Wrong email/username or password.');
    perAccount.clear(key);
    await startSession(req, res, rows[0].id);
    res.json({ identifier });
  });

  router.post('/logout', async (req, res) => {
    const token = readToken(req);
    if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    res.clearCookie(COOKIE, cookieOptions);
    res.status(204).end();
  });

  return router;
}

module.exports = { authRouter, loadUser, requireUser };
