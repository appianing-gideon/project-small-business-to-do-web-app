const { createApp } = require('./src/app');
const { createPool, migrate } = require('./src/db');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set. See .env.example.');
  const pool = createPool(process.env.DATABASE_URL);
  await migrate(pool);

  const production = process.env.NODE_ENV === 'production';
  const app = createApp(pool, {
    secureCookies: production,
    trustProxy: Number(process.env.TRUST_PROXY ?? (production ? 1 : 0)),
  });
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => console.log(`Listening on port ${port}`));

  process.on('SIGTERM', () => server.close(() => pool.end()));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
