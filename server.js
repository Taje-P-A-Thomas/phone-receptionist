// App 7: AI Phone Receptionist (voice agent)
// A caller speaks, Claude answers out loud. It checks real availability, books appointments,
// takes messages and ends the call politely, all through tool use. The browser demo uses the
// Web Speech API for listening and speaking; /twilio/voice connects a real phone number.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const business = require('./business.json');
const { MODEL, errorHandler, useDemo, aiStatus } = require('./lib/claude');
useDemo(require('./demo'));
const { dataMiddleware, runInBackground, currentWorkspace } = require('./lib/store');
const { rateLimit } = require('./lib/ratelimit');
const { accountMiddleware, accountRoutes } = require('./lib/account-routes');
const { requireOwner } = require('./lib/owner-access');

const { db, APP_ID, AGENT, GREETING, calls, IDLE_CALL_MS } = require('./state');
const { nowLocal } = require('./scheduling');
const { finishCall, newCall, takeTurn } = require('./agent');
const { ensureSampleData, tidyLog, isUpcoming } = require('./sample-data');

const PORT = process.env.PORT || 3007;

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'))); // local only: on Vercel, public/ is served by the CDN
app.get('/api/ai-status', (req, res) => res.json(aiStatus()));
// Accounts: who is signed in (before the data, so a member's request loads their own workspace).
app.use(accountMiddleware(APP_ID));
app.use('/api/account', accountRoutes(APP_ID));
app.use(dataMiddleware());

app.get('/api/business', (req, res) => {
  res.json({
    name: business.name,
    tagline: business.tagline,
    phone: business.phone,
    agent: AGENT,
    model: MODEL,
    services: business.services.map(({ name, price, minutes }) => ({ name, price, minutes })),
    phoneLine: Boolean(process.env.TWILIO_AUTH_TOKEN),
  });
});

// Calls left open for 20 minutes (tab closed, line dropped) get their call notes written in the background.
async function closeIdleCalls() {
  for (const call of await calls.takeIdle(IDLE_CALL_MS))
    runInBackground(() => finishCall(call, { idle: true }), { workspace: call.workspace || null });
}
/**
 * The live call with this id, if it belongs to whoever is asking (a member's call only answers to them).
 * @param {unknown} rawId
 */
async function ownCall(rawId) {
  const call = await calls.get(String(rawId || '').slice(0, 64));
  return call && (call.workspace || null) === currentWorkspace() ? call : null;
}

app.post('/api/call/start', rateLimit(), async (req, res, next) => {
  try {
    await closeIdleCalls();
  } catch (e) {
    return next(e);
  }
  const call = newCall(req.body?.caller, 'browser');
  res.json({ callId: call.id, greeting: GREETING, caller: call.caller });
});

app.post('/api/call/turn', rateLimit(), async (req, res, next) => {
  try {
    const { callId, text } = req.body || {};
    const said = String(text || '').trim();
    const call = await ownCall(callId);
    if (!call) return res.status(404).json({ error: 'This call has ended. Start a new call.' });
    if (!said) return res.status(400).json({ error: 'Say something first.' });
    if (said.length > 800)
      return res.status(400).json({ error: 'That was too long for one turn (max 800 characters).' });
    if (call.ended) return res.status(409).json({ error: 'The call is ending.' });
    res.json(await takeTurn(call, said));
  } catch (err) {
    next(err);
  }
});

app.post('/api/call/end', rateLimit(), async (req, res, next) => {
  try {
    const call = await ownCall(req.body?.callId);
    if (!call) return res.json({ ok: true });
    calls.delete(call.id);
    res.json({ ok: true, log: await finishCall(call) });
  } catch (err) {
    next(err);
  }
});

// Owner view: needs a sign-in (lib/owner-access.js). The owner and the demo account see the live
// demo's calls (the view only reads); a member sees the calls they made while signed in.
// An ADMIN_KEY in the X-Owner-Key header still works too.
app.get('/api/owner', requireOwner, async (req, res) => {
  await closeIdleCalls().catch((e) => console.error('closing idle calls failed:', e.message));
  ensureSampleData();
  const now = nowLocal();
  /** @param {{ endedAt?: string, createdAt?: string }} a @param {{ endedAt?: string, createdAt?: string }} b */
  const newest = (a, b) => String(b.endedAt || b.createdAt || '').localeCompare(String(a.endedAt || a.createdAt || ''));
  // A call where nobody spoke (tab opened, then closed) shows for 15 minutes so the caller sees it
  // land, then drops out of the log, so test hang-ups never bury the real conversations.
  const calls = db.data.calls
    .map(tidyLog)
    .filter((c) => c.sample || c.turns > 0 || Date.now() - Date.parse(c.endedAt) < 15 * 60e3)
    .sort(newest);
  const bookings = db.data.bookings
    .filter((b) => isUpcoming(b, now))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startMin || 0) - (b.startMin || 0));
  const messages = [...db.data.messages].sort(newest);
  res.json({
    access: req.ownerAccess,
    calls: calls.slice(0, 30),
    bookings: bookings.slice(0, 50),
    messages: messages.slice(0, 30),
    counts: { calls: calls.length, bookings: bookings.length, messages: messages.length },
  });
});

// ---------- Real phone line (Twilio) ----------
// Twilio sends each caller turn here as form data and reads back TwiML: <Say> the reply, then
// <Gather input="speech"> the next turn. Off unless TWILIO_AUTH_TOKEN is set. See docs/TWILIO.md.
/** @param {unknown} s */
const xml = (s) =>
  String(s).replace(
    /[<>&'"]/g,
    (c) =>
      /** @type {Record<string, string>} */ ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[
        c
      ],
  );
/** @param {string} inner */
const twiml = (inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<Response>${inner}</Response>`;
const VOICE = process.env.TWILIO_VOICE || 'Polly.Joanna-Neural';
/** @param {string} text */
const say = (text) => `<Say voice="${xml(VOICE)}">${xml(text)}</Say>`;
const gather = (inner = '') =>
  `<Gather input="speech" action="/twilio/voice" method="POST" speechTimeout="auto" language="en-US">${inner}</Gather>${say("Are you still there? I'll let you go for now. Please call back any time.")}<Hangup/>`;

/** @param {ApiRequest} req */
function twilioSignatureOk(req) {
  // Only called once the middleware below has checked that TWILIO_AUTH_TOKEN is set.
  const token = /** @type {string} */ (process.env.TWILIO_AUTH_TOKEN);
  const given = req.get('x-twilio-signature') || '';
  const base = process.env.PUBLIC_URL
    ? process.env.PUBLIC_URL.replace(/\/$/, '')
    : `${req.protocol}://${req.get('host')}`;
  const data =
    base +
    req.originalUrl +
    Object.keys(req.body || {})
      .sort()
      .map((k) => k + req.body[k])
      .join('');
  const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

const twilio = express.Router();
twilio.use(express.urlencoded({ extended: false, limit: '20kb' }));
twilio.use((req, res, next) => {
  if (!process.env.TWILIO_AUTH_TOKEN) return res.status(404).send('Phone line is not set up. Add TWILIO_AUTH_TOKEN.');
  if (!twilioSignatureOk(req)) return res.status(403).send('Bad signature.');
  res.type('text/xml');
  return next();
});

twilio.post('/voice', rateLimit({ max: 300 }), async (req, res, _next) => {
  try {
    const sid = String(req.body.CallSid || '').slice(0, 64);
    if (!sid) return res.status(400).send(twiml(say('Sorry, something went wrong.')));
    const key = `twilio_${sid}`;
    let call = await calls.get(key);
    if (!call) {
      newCall(req.body.From, 'phone', key);
      return res.send(twiml(gather(say(GREETING))));
    }
    const said = String(req.body.SpeechResult || '')
      .trim()
      .slice(0, 800);
    if (!said) return res.send(twiml(gather(say("Sorry, I didn't catch that. Could you say it again?"))));
    const out = await takeTurn(call, said);
    if (out.ended) {
      calls.delete(key);
      runInBackground(() => finishCall(call)); // write the call notes after Twilio has its reply
      return res.send(twiml(`${say(out.reply)}<Hangup/>`));
    }
    return res.send(twiml(gather(say(out.reply))));
  } catch (err) {
    console.error(err);
    return res.send(
      twiml(`${say("Sorry, I'm having trouble right now. Please call back in a few minutes.")}<Hangup/>`),
    );
  }
});

// Optional status callback: closes the call log when the caller hangs up.
twilio.post('/status', async (req, res) => {
  const key = `twilio_${String(req.body.CallSid || '').slice(0, 64)}`;
  try {
    const call = req.body.CallStatus === 'completed' ? await calls.get(key) : null;
    if (call) {
      calls.delete(key);
      runInBackground(() => finishCall(call));
    }
  } catch (e) {
    console.error(e);
  }
  res.send(twiml(''));
});
app.use('/twilio', twilio);

app.get('/health', (req, res) => res.json({ ok: true, app: APP_ID }));
app.use(require('./lib/pages').notFound);
app.use(errorHandler);

// On Vercel the exported app is the function. Locally, `npm start` listens on PORT.
module.exports = app;
if (!process.env.VERCEL) app.listen(PORT, () => console.log(`Phone receptionist running on http://localhost:${PORT}`));
