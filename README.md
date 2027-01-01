# AI Phone Receptionist

![CI](https://github.com/Taje-P-A-Thomas/phone-receptionist/actions/workflows/ci.yml/badge.svg)

A voice agent for Coral Bay Day Spa (fictional, Ocho Rios). You call it from the browser and talk. Ava answers out loud, checks the real diary, books appointments, takes messages for the front desk and ends the call politely. When the call ends, Claude writes short call notes for the owner.

Part of Tajé Thomas's AI portfolio. Designed and Developed by Tajé Pierre André Thomas. Powered by Claude.

**Live demo:** https://taje-phone-receptionist.vercel.app  
**Portfolio pillar:** AI & Software Systems  
**More of my work:** [all projects](https://github.com/Taje-P-A-Thomas?tab=repositories)

## Screenshots

![The browser phone and the front desk calls (demo account)](docs/screenshots/home.jpg)
_The browser phone and the front desk calls (demo account)._

![A typed call with Ava checking real open times](docs/screenshots/call.jpg)
_A typed call with Ava checking real open times._

![Bookings Ava made, as the owner sees them](docs/screenshots/bookings.jpg)
_Bookings Ava made, as the owner sees them._

## How it works

- **Listening and speaking** happen in the browser with the Web Speech API (speech recognition and speech synthesis). Voice works best in Chrome, Edge and Safari. Other browsers can type instead.
- **Thinking** is Claude with four tools: `check_availability`, `book_appointment`, `take_message` and `end_call`. Bookings are checked against opening hours, service length and each therapist's diary, so the same slot can't be booked twice.
- The system prompt is written for the ear: short sentences, no lists or symbols, times said naturally, and a read-back before every booking.
- **Call notes**: when you hang up, Claude summarises the call (reason, outcome, follow-up) into the front-desk log with the full transcript.
- The spa's hours, prices, team and policies are in `business.json`. Change that file to make it any appointment business.
- The front desk always opens on sample calls, bookings and messages. Calls where nobody spoke drop out of the log after 15 minutes, tab counts show the true totals, and visitors' test records clear at midnight (Jamaica time).

## A real phone number

`/twilio/voice` turns the same agent into a real phone line through Twilio: Twilio hears the caller, sends the words here, and reads Claude's reply back. It is off until you set `TWILIO_AUTH_TOKEN`, and every request is checked against Twilio's signature. Setup steps and costs are in [docs/TWILIO.md](docs/TWILIO.md).

## Demo mode and shared interface

- **Works without a key.** `GET /api/ai-status` tells the page whether `ANTHROPIC_API_KEY` is set. Without it, the header shows "Demo mode", a short note explains that the AI steps are paused, and any AI button opens a friendly explanation instead of a bare error.
- **All 11 apps menu** in the header links every live demo in the portfolio.
- **Look and feel:** a slow-moving light in the hero, cards that fade in and light up under the pointer, phone-safe layouts, and a footer linking the other apps. The shared files are `public/ui.js` and the stylesheets `public/base.css`, `controls.css`, `visuals.css`, `status.css` and `footer-and-access.css`, loaded in that order.

## Quality pass (December 22, 2026)

Every page scores 99 to 100 in Google Lighthouse for performance, accessibility, best practices and SEO on phone and desktop. The font is self-hosted, each page has a description, share preview and its own icon, the app menu works by keyboard with a "Skip to the app" link, unknown addresses get a friendly 404 page, and `vercel.json` adds security headers.

## Accounts

The **Sign in** button in the header opens a small dialog: sign in, create an account with an email and password, or **Try the demo account** in one tap.

- **Signed out** works as before: the shared demo data, cleared at midnight Jamaica time.
- **With your own account** the app saves their test calls, with the bookings, messages and call notes from them; only they can carry on a call they started to your account, with no daily reset. Only you can see or change it. You can delete the account and everything in it from the account panel.
- **The demo account** is shared by every visitor who taps it and uses the live demo data. It can look at owner views but not change them.
- AI limits don't change when you sign in: the same per-visitor rate limits and sample mode apply to everyone.

The front desk (`GET /api/owner`) needs a sign-in: a member sees their own calls, the demo account looks at the live demo's front desk, and the owner (`OWNER_EMAILS`, or the older `ADMIN_KEY`) sees the live demo, including real phone-line calls.

Passwords are hashed with scrypt and a salt per user; a session is a random token sent as `Authorization: Bearer …`, of which only a SHA-256 hash is stored (30 days, 1 day for the demo). Sign-in attempts are limited per visitor and per email (10 per 10 minutes) in Postgres. Accounts live in tables `aip_users` and `aip_auth_sessions`; a member's saved work is filed under their own workspace key, so no account can read another's.

| Route | What it does |
|-------|--------------|
| `POST /api/account/signup` | `{ email, password, name? }` → `{ token, account }` |
| `POST /api/account/signin` | `{ email, password }` → `{ token, account }` |
| `POST /api/account/demo` | signs in to the shared demo account |
| `POST /api/account/signout`, `GET /api/account/me` | sign out; who is signed in |
| `DELETE /api/account` | `{ password }` → deletes the account and its saved work |
| `GET /api/account/members` | owner only: how many accounts, and the newest |

Settings: `OWNER_EMAILS` (comma-separated, also read as `ADMIN_EMAILS`) names the owner's sign-in emails; `SIGN_IN_LIMIT_MAX` changes the sign-in limit. Without a database the account routes answer 503 and the app carries on signed out.

## Run it locally

```bash
npm install
cp .env.example .env   # then add your ANTHROPIC_API_KEY
export $(grep -v '^#' .env | xargs)   # or set the variables another way
npm start
```

Open http://localhost:3007 and allow the microphone. Browsers only allow the microphone on `localhost` or `https`.

## Settings

See `.env.example`. `ANTHROPIC_API_KEY` and `DATABASE_URL` are required. `ADMIN_KEY` locks the front-desk view (the page asks for the key once and keeps it for that tab).

## API

- `GET /api/business`
- `POST /api/call/start` {caller}
- `POST /api/call/turn` {callId, text}
- `POST /api/call/end` {callId}
- `GET /api/owner` (calls, bookings, messages)
- `POST /twilio/voice`, `POST /twilio/status` (only with `TWILIO_AUTH_TOKEN`)
- `GET /health`

## Deploy

Import this repository into Vercel as a new project and leave **Root Directory** empty. Add `ANTHROPIC_API_KEY` (your Claude key) and `DATABASE_URL` (a Neon pooled connection string), then deploy. The app creates its own tables on the first visit. Optional: `CLAUDE_MODEL`, `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_MIN`.

## Rebuild or extend it with Claude Code

`CLAUDE_CODE_PROMPT.md` has the prompt that describes this app, ready to paste into Claude Code.

## Built with

| | |
|---|---|
| **Languages** | JavaScript, HTML, CSS, SQL |
| **Tools** | Node.js 24, Express 5, Anthropic SDK (Claude API), Neon Postgres (pg), Vercel Functions, Web Speech API (speech recognition and speech synthesis), Twilio Voice (TwiML), Claude tool use |
| **Architecture** | Caller speaks in the browser (Web Speech API) or on a phone line (Twilio TwiML webhooks) → Express 5 API on Vercel Functions → Claude with availability, booking, message and end-call tools → call summary as structured JSON → Neon Postgres (calls, bookings, messages) |

## Checks

- `npm run lint`, `npm run typecheck` and `npm run format:check`: ESLint, the JSDoc type check (TypeScript) and Prettier
- `npm test`: unit tests, plus the end-to-end smoke test when `TEST_DATABASE_URL` points at an empty Postgres database (CI runs it on Postgres 16)

## Licence

All rights reserved. Copyright (c) 2026 Tajé Pierre André Thomas. The code is published so people can read it; copying, modifying, distributing or using it needs his written permission. See [LICENSE](LICENSE).
