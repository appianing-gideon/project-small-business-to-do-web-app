const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

function createPool(connectionString) {
  const pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 10000 });
  // An idle connection dropped by the database must not crash the server.
  pool.on('error', (err) => console.error('Database connection error:', err.message));
  return pool;
}

async function migrate(pool) {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
}

module.exports = { createPool, migrate };
