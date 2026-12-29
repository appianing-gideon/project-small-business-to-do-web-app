const path = require('node:path');
const express = require('express');
const { authRouter, loadUser, requireUser } = require('./auth');
const { listsRouter } = require('./lists');
const { HttpError } = require('./http');

const PUBLIC = path.join(__dirname, '..', 'public');

function createApp(pool, { secureCookies = false, trustProxy = 0 } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    if (secureCookies) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.get('/healthz', async (req, res) => {
    await pool.query('SELECT 1');
    res.send('ok');
  });

  app.use('/assets', express.static(path.join(PUBLIC, 'assets')));

  // CSRF defence: a browser will not let another site add this header
  // without a CORS preflight, and this server never approves one.
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'todo-app') {
      throw new HttpError(403, 'Request blocked.');
    }
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use(loadUser(pool));

  const page = (name) => (req, res) => res.sendFile(path.join(PUBLIC, name), { cacheControl: false });
  app.get('/', (req, res, next) => (req.user ? page('app.html')(req, res, next) : res.redirect('/login')));
  for (const name of ['login', 'signup']) {
    app.get(`/${name}`, (req, res, next) => (req.user ? res.redirect('/') : page(`${name}.html`)(req, res, next)));
  }

  app.use('/api/auth', authRouter(pool, { secureCookies }));
  app.use('/api', requireUser, listsRouter(pool));

  app.use((req, res) => {
    if (!req.user) return res.redirect('/login');
    res.status(404).send('Not found');
  });

  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return next(err);
    const message = err instanceof HttpError ? err.message : status >= 500 ? 'Something went wrong. Please try again.' : 'Invalid request.';
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = { createApp };
