// Runs against a real Postgres database. Use a throwaway one.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createApp } = require('../src/app');
const { createPool, migrate } = require('../src/db');

let pool, server, base;
const unique = () => `user-${crypto.randomBytes(6).toString('hex')}@example.com`;

test.before(async () => {
  pool = createPool(process.env.TEST_DATABASE_URL || process.env.DATABASE_URL);
  await migrate(pool);
  server = createApp(pool).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  server.close();
  await pool.end();
});

/** A minimal browser: remembers its own session cookie. */
function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'todo-app', Cookie: cookie, ...headers },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    const json = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null;
    return { status: res.status, body: json, headers: res.headers };
  };
}

async function signedUp(identifier = unique(), password = 'correct-horse') {
  const c = client();
  assert.equal((await c('POST', '/api/auth/signup', { identifier, password })).status, 201);
  return c;
}

test('signed-out visitors reach no data', async () => {
  const c = client();
  for (const path of ['/', '/anything']) {
    const res = await c('GET', path);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
  }
  const calls = [['GET', '/api/me'], ['GET', '/api/lists'], ['POST', '/api/lists'], ['GET', '/api/lists/1/items'],
    ['PATCH', '/api/lists/1'], ['DELETE', '/api/lists/1'], ['PATCH', '/api/items/1'], ['DELETE', '/api/items/1']];
  for (const [method, path] of calls) assert.equal((await c(method, path)).status, 401, `${method} ${path}`);
});

test('signup, login, logout and error messages', async () => {
  const identifier = unique();
  const first = await signedUp(identifier);
  const c = client();
  const dup = await c('POST', '/api/auth/signup', { identifier: identifier.toUpperCase(), password: 'another-pass' });
  assert.equal(dup.status, 409);
  assert.equal((await c('POST', '/api/auth/signup', { identifier: '', password: '' })).status, 400);
  assert.equal((await c('POST', '/api/auth/signup', { identifier: unique(), password: 'short' })).status, 400);
  assert.equal((await c('POST', '/api/auth/login', { identifier, password: '' })).status, 400);
  const wrong = await c('POST', '/api/auth/login', { identifier, password: 'wrong-password' });
  const nobody = await c('POST', '/api/auth/login', { identifier: unique(), password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, nobody.body);

  const login = await c('POST', '/api/auth/login', { identifier, password: 'correct-horse' });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal((await c('POST', '/api/auth/logout')).status, 204);
  assert.equal((await c('GET', '/api/lists')).status, 401);
  assert.equal((await first('GET', '/api/lists')).status, 200, 'other device stays logged in');
});

test('a logged-out or expired session token is rejected', async () => {
  const c = client();
  const identifier = unique();
  const res = await c('POST', '/api/auth/signup', { identifier, password: 'correct-horse' });
  const stolen = res.headers.get('set-cookie').split(';')[0];
  await c('POST', '/api/auth/logout');
  assert.equal((await client()('GET', '/api/lists', undefined, { Cookie: stolen })).status, 401);

  await c('POST', '/api/auth/login', { identifier, password: 'correct-horse' });
  await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 second'
    WHERE user_id = (SELECT id FROM users WHERE identifier = $1)`, [identifier]);
  assert.equal((await c('GET', '/api/lists')).status, 401);
});

test('lists, items, open counts and a second device', async () => {
  const identifier = unique();
  const a = await signedUp(identifier);
  const list = (await a('POST', '/api/lists', { name: 'Groceries' })).body;
  assert.equal((await a('PATCH', `/api/lists/${list.id}`, { name: 'Shopping' })).body.name, 'Shopping');
  const milk = (await a('POST', `/api/lists/${list.id}/items`, { text: 'Milk' })).body;
  await a('POST', `/api/lists/${list.id}/items`, { text: 'Bread' });
  assert.equal((await a('PATCH', `/api/items/${milk.id}`, { text: 'Oat milk' })).body.text, 'Oat milk');
  await a('PATCH', `/api/items/${milk.id}`, { done: true });

  const b = client();
  await b('POST', '/api/auth/login', { identifier, password: 'correct-horse' });
  assert.deepEqual((await b('GET', '/api/lists')).body, [{ id: list.id, name: 'Shopping', open_count: 1 }]);
  const items = (await b('GET', `/api/lists/${list.id}/items`)).body;
  assert.deepEqual(items.map((i) => [i.text, i.done]), [['Bread', false], ['Oat milk', true]]);

  await b('PATCH', `/api/items/${milk.id}`, { done: false });
  assert.equal((await b('GET', '/api/lists')).body[0].open_count, 2);
  assert.equal((await b('DELETE', `/api/items/${milk.id}`)).status, 204);
  assert.equal((await b('DELETE', `/api/lists/${list.id}`)).status, 204);
  assert.deepEqual((await a('GET', '/api/lists')).body, []);
});

test('one user cannot read or change another user\'s data', async () => {
  const owner = await signedUp();
  const intruder = await signedUp();
  const list = (await owner('POST', '/api/lists', { name: 'Private' })).body;
  const item = (await owner('POST', `/api/lists/${list.id}/items`, { text: 'Secret' })).body;

  const attacks = [['GET', `/api/lists/${list.id}/items`], ['POST', `/api/lists/${list.id}/items`, { text: 'x' }],
    ['PATCH', `/api/lists/${list.id}`, { name: 'x' }], ['DELETE', `/api/lists/${list.id}`],
    ['PATCH', `/api/items/${item.id}`, { text: 'x', done: true }], ['DELETE', `/api/items/${item.id}`]];
  for (const [method, path, body] of attacks) {
    assert.equal((await intruder(method, path, body)).status, 404, `${method} ${path}`);
  }
  assert.deepEqual((await intruder('GET', '/api/lists')).body, []);
  assert.deepEqual((await owner('GET', '/api/lists')).body, [{ id: list.id, name: 'Private', open_count: 1 }]);
  assert.deepEqual((await owner('GET', `/api/lists/${list.id}/items`)).body, [{ id: item.id, text: 'Secret', done: false }]);
});

test('bad input and forged requests are refused without server errors', async () => {
  const c = await signedUp();
  assert.equal((await c('POST', '/api/lists', { name: '   ' })).status, 400);
  assert.equal((await c('POST', '/api/lists', { name: 'a'.repeat(101) })).status, 400);
  assert.equal((await c('POST', '/api/lists', { name: 'a\u0000b' })).status, 400);
  assert.equal((await c('POST', '/api/lists', '{bad json')).status, 400);
  assert.equal((await c('GET', '/api/lists/abc/items')).status, 404);
  assert.equal((await c('GET', '/api/lists/99999999999999999999/items')).status, 404);
  assert.equal((await c('POST', '/api/lists', { name: 'x' }, { 'X-Requested-With': '' })).status, 403);
});

test('repeated wrong passwords are rate limited', async () => {
  const identifier = unique();
  await signedUp(identifier);
  const c = client();
  let status;
  for (let i = 0; i < 11; i++) status = (await c('POST', '/api/auth/login', { identifier, password: 'nope-nope' })).status;
  assert.equal(status, 429);
});
