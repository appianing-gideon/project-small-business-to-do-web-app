// Checks a running deployment: node scripts/smoke.js https://your-app.onrender.com
// Creates two throwaway accounts and removes the list it makes.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) {
  console.error('Usage: node scripts/smoke.js <url>');
  process.exit(1);
}

async function newUser() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'todo-app', Cookie: cookie },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, set, body: isJson ? await res.json() : null };
  };
  const identifier = `smoke-${crypto.randomBytes(6).toString('hex')}`;
  const res = await call('POST', '/api/auth/signup', { identifier, password: crypto.randomBytes(12).toString('hex') });
  assert.equal(res.status, 201, 'sign up');
  return { call, cookie: res.set };
}

async function main() {
  const home = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(home.headers.get('location'), '/login', 'signed-out visitor is redirected');
  assert.equal((await fetch(base + '/api/lists')).status, 401, 'signed-out API is refused');

  const alice = await newUser();
  const bob = await newUser();
  if (base.startsWith('https')) assert.match(alice.cookie, /Secure/, 'cookie is Secure (set NODE_ENV=production)');

  const list = (await alice.call('POST', '/api/lists', { name: 'Smoke test' })).body;
  const item = (await alice.call('POST', `/api/lists/${list.id}/items`, { text: 'hello' })).body;
  assert.equal((await alice.call('GET', '/api/lists')).body[0].open_count, 1, 'open count');
  assert.equal((await bob.call('GET', `/api/lists/${list.id}/items`)).status, 404, 'other user cannot read');
  assert.equal((await bob.call('PATCH', `/api/items/${item.id}`, { done: true })).status, 404, 'other user cannot change');
  assert.equal((await bob.call('DELETE', `/api/lists/${list.id}`)).status, 404, 'other user cannot delete');
  assert.equal((await alice.call('DELETE', `/api/lists/${list.id}`)).status, 204, 'owner can delete');
  await alice.call('POST', '/api/auth/logout');
  await bob.call('POST', '/api/auth/logout');
  console.log('All live checks passed.');
}

main().catch((err) => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
