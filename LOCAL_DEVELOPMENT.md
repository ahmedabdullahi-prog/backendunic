# UniCORE local development

## Requirements

- Node.js and npm versions compatible with both repositories' lockfiles
- MongoDB running locally, or a development MongoDB connection string
- Cloudinary development credentials if testing e-book uploads or private PDF reads
- A development SMTP account if testing email verification and password-reset delivery

The frontend lives in `universiyfrontend/`; the backend lives in `universitybackend-/`.
Keep using `localhost` (not `127.0.0.1`) for both browser and API URLs.

## Configure local environment

Create the local environment files only if they do not already exist:

```sh
cd universitybackend-
test -e .env || cp .env.example .env

cd ../universiyfrontend
test -e .env.development.local || cp .env.example .env.development.local
```

The backend example configures:

- `PORT=8080`
- `DATABASEURL=mongodb://localhost:27017/Unicore`
- `ALLOWED_ORIGINS=http://localhost:5173`
- `CLIENT_URL=http://localhost:5173`
- `GOOGLE_CALLBACK_URL=http://localhost:8080/api/v1/auth/google/callback`
- `COOKIE_SECURE=false` and `COOKIE_SAMESITE=lax`; do not set `COOKIE_DOMAIN` for localhost
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `TURNSTILE_SECRET_KEY`
- `JWT_SECRET`
- Optional mail settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
  `SMTP_PASS`, `EMAIL_FROM`, and `EMAIL_FROM_NAME`)

Replace only placeholder values in your private `.env`. Do not put secrets in the
frontend environment file or commit either local environment file.

Start MongoDB locally using your operating system's service manager, or use a
development-only MongoDB URI in `DATABASEURL`. For example, with a local MongoDB
server listening on its default port, the provided URI creates/uses the
`Unicore` database.

## Isolated lab sandbox

Linux terminal sessions require access to a Docker daemon and the project's
`exam-sandbox:latest` image. Build the image from the backend directory:

```sh
cd universitybackend-
docker build -t exam-sandbox:latest -f Dockerfile.sandbox .
docker image inspect exam-sandbox:latest
docker info
```

Linux Terminal is disabled unless `ENABLE_LINUX_TERMINAL=true` is explicitly
set for the backend. To expose its UI after restoring the sandbox, also build
the frontend with `VITE_ENABLE_LINUX_TERMINAL=true`. Both settings default to
disabled; this flag does not affect Code Runner or its configured execution
service.

The backend reports the sandbox as unavailable if Docker cannot be reached or
the image is missing; it does not substitute a generic Ubuntu image that lacks
the lab's required tools. Docker daemon access grants broad host-level
privileges; use only an administrator-approved Docker access method. The
`ENABLE_DOCKER_SANDBOX` setting controls one-shot code execution selection and
does not replace the Linux terminal's Docker dependency.

For an administrator-approved non-default daemon, set `DOCKER_SOCKET_PATH` to
its Unix socket path, or set `DOCKER_HOST` to the daemon endpoint. To explicitly
use this local image for the one-shot code runner in a development environment,
set `ENABLE_DOCKER_SANDBOX=true` for the backend process. Keep production
execution configuration unchanged unless separately approved.

## Turnstile development keys

The frontend example uses Cloudflare's official always-pass dummy sitekey:
`1x00000000000000000000AA`. The backend example pairs it with the official
always-pass dummy secret:
`1x0000000000000000000000000000000AA`.

Replace the backend example's `TURNSTILE_SECRET_KEY` placeholder with that
official dummy secret in your private backend `.env`.

The widget generates a dummy test token. The backend still sends that token to
Cloudflare Siteverify and rejects missing tokens, rejected tokens, and provider
failures. Test keys work on localhost and are not production credentials. The
backend refuses Cloudflare's documented dummy secret keys in production.

Cloudflare reference: [Test your Turnstile implementation](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
For realistic interactive testing, create a separate development Turnstile
widget, allow the `localhost` hostname in its hostname management settings, put
its sitekey in `VITE_TURNSTILE_SITE_KEY`, and its secret in the backend
`TURNSTILE_SECRET_KEY`. Never expose that secret in a `VITE_` variable.

## Install and run

Install backend dependencies and start the API:

```sh
cd universitybackend-
npm ci
npm run server
```

The backend listens on `http://localhost:8080` by default; `PORT` overrides it.
The equivalent non-watching command is `npm start`.

In a second terminal, install and start the Vite frontend:

```sh
cd universiyfrontend
npm ci
npm run dev
```

The frontend listens at `http://localhost:5173`. Its example
`VITE_API_BASE_URL=http://localhost:8080/api/v1` directs Axios, login, refresh,
Google OAuth, and the PDF reader to the local API. The Vite proxy target can be
changed with `VITE_DEV_API_PROXY_TARGET`; it defaults to
`http://localhost:8080` for same-origin `/api`, `/uploads`, and socket requests.

Check that the API is running:

```sh
curl http://localhost:8080/api/v1/health
```

`/api/v1/health` is a lightweight liveness check. The root path `/` is used by
Azure App Service Health Check and reports readiness, returning 503 until
MongoDB is connected; `/api/v1/health/ready` exposes the same readiness check.

## Test local flows

1. Open `http://localhost:5173` and confirm the Turnstile widget appears on
   login, registration, and forgot-password forms.
2. Register with an email account. Configure SMTP in the backend `.env` to
   receive the verification code; verify the address and log in.
3. Refresh is cookie-based and uses credentialed requests. To exercise refresh,
   let the 15-minute access token expire while retaining the refresh cookie, or
   use the frontend API client tests. The browser should call
   `/api/v1/auth/refresh-token` and retry the original request once.
4. Forgot-password sends its code by email and uses the same development
   Turnstile key pair.
5. To test Google OAuth, configure the backend's `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, register
   `http://localhost:8080/api/v1/auth/google/callback` with the OAuth provider,
   and ensure its frontend redirect points to `http://localhost:5173`.
6. To test private PDFs, configure credentials for the Cloudinary account
   containing the private asset, make sure the matching book record and
   `ebookFile.publicId` are correct, sign in as a university-verified user with
   `book.view`, then open the book reader. PDF.js requests the backend read
   endpoint with credentials and supports byte ranges. Assets remain private.

No database mapping is modified by this setup. The known seed record stores
Cloudinary public ID `main_1_vsepz4`; verify that it identifies the intended
asset in the configured Cloudinary account before using that record. Do not
replace it based only on another previously inspected asset ID.

## Production separation

Production continues to use the deployment's own environment variables and
URLs. The backend's production CORS allowlist remains the two approved
UniCORE web origins; `ALLOWED_ORIGINS` cannot add a local origin in production.
Production cookies remain secure and use the configured production cookie
domain. The frontend production build uses its deployment-provided
`VITE_API_BASE_URL` and `VITE_TURNSTILE_SITE_KEY`; local examples do not change
them. Never deploy the dummy Turnstile keys, local API URL, or local cookie
settings.

Exam access does not require class-roster membership. The backend still
requires an authenticated, active student, an active class, and an exam that
is otherwise available; exam sessions and submissions remain tied to the
authenticated student.

## Validation commands

```sh
# Backend
cd universitybackend-
npm test

# Frontend
cd ../universiyfrontend
npm test
npm run build
```
