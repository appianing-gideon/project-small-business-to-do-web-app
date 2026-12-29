# To-do

A small multi-user to-do list: sign up, keep several lists, tick items off.

**Live URL:** [project small business to-do webapp](https://todo-app-yn8p.onrender.com)

## Stack
Node.js, Express 5, PostgreSQL, plain HTML/CSS/JavaScript (no build step).

## Run locally
Needs Node 20+ and PostgreSQL.

```bash
npm install
export DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/todo
npm start            # http://localhost:3000
```

Tables are created automatically on startup.

## Test
```bash
npm test                                   # API tests; use a throwaway database
node scripts/smoke.js https://LIVE-URL     # checks a deployment
```

## Deploy (Neon database + Render web service, both have free plans)
1. **GitHub:** create an empty repository, then in this folder:
   `git remote add origin <repo-url> && git push -u origin main`
2. **Neon** (neon.com): create a project in the Frankfurt region and copy its connection string.
3. **Render** (render.com): New > Blueprint, pick the repository. When asked for
   `DATABASE_URL`, paste the Neon connection string. Deploy.
4. Run the smoke test against the URL Render gives you, then add the URL above.

Render's free web service sleeps after 15 idle minutes, so the first visit
afterwards takes about a minute. Open the site shortly before a demo.
Render's own free database expires after 30 days, which is why this uses Neon.

## Security
- Passwords are hashed with scrypt and a per-user salt.
- Sessions are random tokens in an HttpOnly, SameSite=Lax cookie (Secure in
  production). Only a hash is stored. They expire after 7 days and are deleted on logout.
- Every list and item query is filtered by the logged-in user; other users' IDs return 404.
- SQL is parameterised. User text is rendered with `textContent`, under a strict Content-Security-Policy.
- State-changing requests need a custom header, which blocks cross-site forgery.
- Login and sign-up are rate limited.

## Known limits
- No password reset or email verification.
- Sign-up reveals whether an email or username is taken.
- Rate limits are held in memory, so they reset on restart and suit one instance.
  Behind a shared proxy address, the per-address limit is shared too.
