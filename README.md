# Silouttes API

User accounts and shared inventory for SILOUTTES (shadow-box / trading-card cut library).

This service is not the WebRTC relay. The frontend stays on GitHub Pages. Deploy this API on Railway with Postgres.

## What it does

- Google OAuth plus email magic link via Resend. No passwords.
- DEV_AUTH fake login for local, dev, and tests: POST /auth/dev-login or TEST_LOGIN_EMAIL.
- Private inventory by default. Publishing sets status LIVE to buyers (public library).
- Only LIVE items appear on GET /library.
- Agent auth uses AGENT_API_KEY as a Bearer token. Role agent. Can create and publish.
- Roles: member, publisher, agent.
- If card.img is a data URL it is saved under data/art and the payload gets an HTTP URL. Geometry stays JSON.

Statuses: Unsorted, Holding, Ready to sell, LIVE to buyers, Personal keep, Sold, Cut up.
New items start Unsorted.

## Local run

Copy .env.example to .env
Set AUTH_SECRET and AGENT_API_KEY
Install dependencies then start the dev server.

SQLite lives at data/silouttes.sqlite when DATABASE_URL is unset.
Default PORT is 8787. Open /demo.html on port 8787.

## Endpoints

GET /health
GET /library (LIVE only)
GET /library/:id
GET /me (session or bearer)
GET /inventory
POST /inventory
PATCH /inventory/:id
POST /inventory/:id/publish
POST /inventory/:id/unpublish
DELETE /inventory/:id (owner only)
GET /auth/google
GET /auth/google/callback
POST /auth/magic-link
GET /auth/magic-link/callback?token=
POST /auth/dev-login
POST /auth/logout
GET /art/:file

## Variant payload

kind: silouttes-variant
version: 1
exported: ISO-8601
card: id, name, set, num, img
variant: id, name, author, notes, cuts, approved, forSale, priceUSD, createdAt, objects []

Optional status on POST or PATCH.
Frontend disposition keys accepted: inbox, hold, sale, listed, keep, sold, cutup.

## Auth

Sessions are httpOnly cookies named silouttes_session.
Login JSON also returns token for Authorization Bearer.

Google OAuth redirect URIs:
https://YOUR-RAILWAY-HOST/auth/google/callback
http://localhost:8787/auth/google/callback

Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_APP_URL, AUTH_SECRET.

Magic link: set RESEND_API_KEY. Optional AUTH_FROM_EMAIL.
In local/dev the link is returned in JSON.

Mint AGENT_API_KEY: openssl rand -hex 32
Send as Authorization Bearer.
Agent user is agent@silouttes.internal with role agent.

## Railway plus Postgres

New Railway service from this folder using the Dockerfile.
PORT comes from env (default 8787).
Add a Postgres plugin so DATABASE_URL is set. Migrations run on boot.
Set AUTH_SECRET, AGENT_API_KEY, PUBLIC_APP_URL.
Add Google and Resend keys for those logins.

Built-in CORS origins:
https://gamemasters.live
https://highscores.live
https://masterledgerlive.github.io
http://localhost:5173
http://localhost:3000
http://localhost:8787

Extra origins via CORS_ORIGINS (comma-separated).

Point the GitHub Pages app at this origin. Do not point it at the relay websocket.

## Persistence

DATABASE_URL starting with postgres:// or postgresql:// uses Postgres.
Otherwise SQLite (better-sqlite3), file data/silouttes.sqlite, or in-memory for tests.
Schema is migrations/001_init.sql applied on startup.

## Scripts

dev, start, test, build (see package.json)
