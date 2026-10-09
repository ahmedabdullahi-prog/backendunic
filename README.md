# UniCORE backend

## Local development

1. Use Node.js 22 or later.
2. Copy `.env.example` to `.env` and replace placeholders with local values. Keep `.env` out of version control.
3. Provide reachable MongoDB (`DATABASEURL`) and Redis (`REDIS_URL`) services. Redis is required by registry and cache operations; tests mock it and do not need a Redis server.
4. Start the API with:

   ```sh
   npm install
   npm run server
   ```

The development server listens on `http://localhost:3000` unless `PORT` is set. Nodemon restarts it when backend source files change.

## Health and API smoke checks

`/` is intentionally not an API route and returns 404. Use these requests instead:

```sh
curl -i http://localhost:3000/
curl -i http://localhost:3000/health
curl -i http://localhost:3000/api/v1/health
curl -i http://localhost:3000/api/v1/auth/firebase-config
curl -i http://localhost:3000/api/v1/books/latest
```

The Firebase configuration route is a real, public authentication route and does not require a database. The latest-books route exercises MongoDB and returns an error if the database is unavailable.

API routers are available under both `/api` and `/api/v1`. Main route prefixes include `/auth`, `/seats`, `/reservations`, `/borrows`, `/notifications`, `/admin`, `/teacher`, `/exams`, `/posts`, `/communityusers`, `/bookmarks`, `/roadmaps`, `/groups`, `/meetings`, `/chat`, `/books`, `/e-library`, `/ai`, `/labs`, `/designs`, `/pages`, `/templates`, `/question-bank`, `/rubrics`, `/grade-appeals`, `/student/results`, `/dashboard`, and `/upload`. Authentication routes include `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/verify-email`, `POST /auth/resend-code`, and `POST /auth/google`.

## Environment configuration

`.env.example` lists the local variable names and placeholder values. Production secrets belong in the hosting provider's environment configuration, not source control. In particular:

- Set `DATABASEURL`, `REDIS_URL`, and a stable `JWT_SECRET`.
- Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASS` to deliver verification mail.
- Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` if Google OAuth is enabled.
- Keep `QR_SIGNING_SECRET` stable across all instances and deployments.
- Set `FRONTEND_URL` / `ALLOWED_ORIGINS` to the deployed frontend origins.
- Configure `COOKIE_DOMAIN` only when it is a parent domain of the API hostname and cookies must be shared by API subdomains; otherwise leave it unset for a host-only cookie. Production cookies use HTTPS and `SameSite=None`. The current frontend defaults to `api.unicores.site` while the website is on `.tech`, so browsers that block third-party cookies may require routing API traffic through a same-site custom domain.

## Azure App Service checklist

- Select a supported Node.js 22 runtime, or deploy the included Node 22 container.
- Set `PORT` through the App Service environment; the server also defaults to 3000 for local use.
- Configure the production variables listed above in App Service Configuration (names only in documentation; values via secure settings).
- Set `SERVER_URL` and `GOOGLE_CALLBACK_URL` to the final HTTPS API URL and register that callback with Google.
- Set `FRONTEND_URL` / `ALLOWED_ORIGINS` to the exact HTTPS frontend origins.
- Use HTTPS, validate cookie-domain scope against the final API custom domain, and verify `GET /health` and `GET /api/v1/books/latest`.
- Confirm MongoDB Atlas network access and Redis reachability from Azure before switching traffic. DNS and custom-domain changes are intentionally not automated here.
