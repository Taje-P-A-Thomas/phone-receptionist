# Claude Code prompt: AI Phone Receptionist

Paste everything below the line into Claude Code to rebuild this app from scratch, or open this folder in Claude Code and use it as the spec when you ask for changes.

---

Build a Node 20+ Express app: a voice receptionist for a fictional day spa in Ocho Rios, Jamaica ("Coral Bay Day Spa", details in business.json: hours, team, services with ids, prices in JMD and minutes, policies, FAQ).
- Frontend (plain HTML/CSS/JS): a call screen with a big call button (orb) that shows listening, thinking and speaking states, a call timer, a live transcript with booking and message events, a type-instead box, a "speak replies" switch and an End call button. Use the Web Speech API: SpeechRecognition (with webkit prefix) to listen, speechSynthesis to speak, then listen again after each reply. Fall back to typing when the browser can't listen. A side panel shows the front desk: calls with notes and transcripts, upcoming bookings, and messages.
- Backend: POST /api/call/start returns a callId and the greeting. POST /api/call/turn runs a Claude tool-use loop with check_availability, book_appointment, take_message and end_call. Availability comes from opening hours, service length, 30-minute slots, one hour notice for same-day bookings and each team member's existing bookings. POST /api/call/end writes call notes with structured output (caller name, reason, outcome, summary, follow-up, sentiment) and stores the transcript. GET /api/owner, locked by ADMIN_KEY when set.
- System prompt written for speech: one to three short sentences, no lists or symbols, natural times and prices, offer at most three times, read back before booking, ask to repeat when speech is unclear, never ask for card details, no medical advice.
- Real phone line: POST /twilio/voice answers Twilio webhooks with TwiML (<Say> plus <Gather input="speech">, <Hangup/> after end_call), keyed by CallSid. Only active when TWILIO_AUTH_TOKEN is set, and every request is checked against X-Twilio-Signature (HMAC-SHA1 of PUBLIC_URL + path + sorted form fields). POST /twilio/status closes the call log. Write docs/TWILIO.md with the setup.
- Use @anthropic-ai/sdk with ANTHROPIC_API_KEY and CLAUDE_MODEL. Report call, booking, message and call_completed to the dashboard. Rate limit, GET /health.
- Footer: "Designed and Developed by Tajé Pierre André Thomas · AI automation portfolio".

Project conventions:
- No frontend framework or build step. Static files are served from /public.
- Shared helpers live in lib/ (claude.js, store.js, ratelimit.js, dashboard.js) and the shared stylesheets in public/ (base.css, controls.css, visuals.css, status.css, footer-and-access.css). In the full portfolio they are copied from _shared/ by `npm run sync`, so edit them there.
- For structured results use structured outputs (`output_config.format` with a JSON schema), through `structured()` in lib/claude.js. Current Claude models reject a forced `tool_choice`.
- Deploys to Vercel as one Express function: server.js does `module.exports = app` and only calls app.listen when VERCEL isn't set. Static files live in public/ (served by Vercel's CDN). Data goes to Postgres (Neon) through lib/store.js and DATABASE_URL; no files are written at runtime.
- Write a smoke test that runs the app against a mock of the Claude Messages API (set ANTHROPIC_BASE_URL to the mock) so it can be tested with no API key.
- Keep demo data fictional. Never commit API keys.
