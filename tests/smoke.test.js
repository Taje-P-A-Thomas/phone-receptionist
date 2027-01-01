// End-to-end smoke test for this app against a fake Claude API and a Postgres test database.
// Run: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/aip_test npm test
// (skipped when TEST_DATABASE_URL is not set; CI provides a Postgres service).
const crypto = require('node:crypto');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, req, url, sleep, exportsVercelApp, setup } = require('./helpers');
const { asOwner } = require('./account-helpers');

const TWILIO = { TWILIO_AUTH_TOKEN: 'twilio-test-token' };

// Signs a Twilio webhook the way Twilio does (HMAC-SHA1 of the URL plus sorted form fields).
/**
 * @param {number} port
 * @param {string} p
 * @param {Record<string, string>} body
 * @param {string} [signature]
 */
function twilioPost(port, p, body, signature) {
  const sig =
    signature ||
    crypto
      .createHmac('sha1', TWILIO.TWILIO_AUTH_TOKEN)
      .update(
        url(port, p) +
          Object.keys(body)
            .sort()
            .map((k) => k + body[k])
            .join(''),
      )
      .digest('base64');
  return fetch(url(port, p), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig },
    body: new URLSearchParams(body),
  });
}

test('exports its Express app and does not listen when VERCEL is set', () => {
  assert.equal(exportsVercelApp(), 'app');
});

describe('Phone receptionist', { skip: SKIP }, () => {
  /** @type {Awaited<ReturnType<typeof setup>>} */
  let h;
  /** @type {number} */
  let P;
  before(async () => {
    h = await setup();
    ({ port: P } = await h.startApp(TWILIO));
  });
  after(() => h && h.stop());

  test('serves its page, base.css, app.js and /health', async () => {
    const page = await req(P, '/');
    assert.equal(page.status, 200);
    assert.match(page.data, /<!DOCTYPE html>/);
    assert.match(page.data, /Designed and Developed by <strong>Tajé Pierre André Thomas<\/strong>/);
    assert.equal((await req(P, '/base.css')).status, 200);
    assert.equal((await req(P, '/app.js')).status, 200);
  });

  test('a browser call books, takes a message and ends with a call log', async () => {
    const start = await req(P, '/api/call/start', { method: 'POST', body: { caller: '+1 876 555 1111' } });
    assert.equal(start.status, 200);
    assert.ok(start.data.callId);
    const turn = (/** @type {string} */ text) =>
      req(P, '/api/call/turn', { method: 'POST', body: { callId: start.data.callId, text } });
    const booked = await turn('Can I book a massage on Saturday?');
    assert.equal(booked.status, 200);
    assert.ok(booked.data.reply);
    assert.equal((await turn('I would like a couples massage, can I leave a message?')).status, 200);
    assert.equal((await turn("That's all, bye")).status, 200);
    assert.equal((await req(P, '/api/call/end', { method: 'POST', body: { callId: start.data.callId } })).status, 200);
    const owner = (await req(P, '/api/owner', await asOwner(P))).data;
    assert.ok(owner.bookings.length >= 1);
    assert.ok(owner.messages.length >= 1);
    assert.equal((await turn('hello')).status, 404);
  });

  test('real phone line: Twilio signature checked, TwiML returned', async () => {
    const first = { CallSid: 'CA123', From: '+18765550100' };
    assert.equal((await twilioPost(P, '/twilio/voice', first, 'wrong')).status, 403);
    const hello = await twilioPost(P, '/twilio/voice', first);
    assert.equal(hello.status, 200);
    assert.match(await hello.text(), /<Gather input="speech"/);
    const next = { CallSid: 'CA123', From: '+18765550100', SpeechResult: 'I want to book a facial on Saturday' };
    const r = await twilioPost(P, '/twilio/voice', next);
    assert.match(await r.text(), /<Response>.*<Say/s);
  });

  test('phone call: next turn on another instance, call notes written when the caller hangs up', async () => {
    const { port } = await h.startApp(TWILIO);
    const turn = { CallSid: 'CA123', From: '+18765550100', SpeechResult: 'Saturday morning please' };
    const t = await (await twilioPost(port, '/twilio/voice', turn)).text();
    assert.doesNotMatch(t, /Thank you for calling/, 'the call started over');
    const before = h.mock.calls.length;
    assert.equal((await twilioPost(port, '/twilio/status', { CallSid: 'CA123', CallStatus: 'completed' })).status, 200);
    let log;
    for (let i = 0; i < 50 && !log; i += 1) {
      await sleep(100);
      log = (await req(P, '/api/owner', await asOwner(P))).data.calls.find(
        (/** @type {CallLog} */ c) => c.id === 'twilio_CA123',
      );
    }
    assert.ok(log, 'no call log after hang-up');
    assert.equal(log.via, 'phone');
    assert.ok(h.mock.calls.length > before);
  });

  test('reports calls and bookings to the dashboard (shared database)', async () => {
    const events = await h.dashboardEvents('phone-receptionist', { min: 2 });
    assert.ok(events.some((e) => e.type === 'call_completed'));
    assert.ok(events.some((e) => e.type === 'booking'));
  });

  test('owner view shows samples by default, with true counts', async () => {
    const ph = await h.startApp({ ...TWILIO, SAMPLE_DATA: undefined });
    const p = (await req(ph.port, '/api/owner', await asOwner(ph.port))).data;
    assert.equal(p.counts.calls, p.calls.length);
    assert.ok(p.calls.some((/** @type {CallLog} */ c) => c.sample));
    assert.ok(
      p.calls.every(
        (/** @type {CallLog} */ c) => c.sample || c.turns > 0 || Date.now() - Date.parse(c.endedAt) < 15 * 60e3,
      ),
    );
    ph.child.kill();
    await h.admin.query("DELETE FROM aip_items WHERE app = 'phone' AND data @> '{\"sample\":true}'::jsonb");
  });

  test('ADMIN_KEY locks the owner view; the key goes in the X-Owner-Key header', async () => {
    const locked = await h.startApp({ ...{ ...TWILIO }, ADMIN_KEY: 'secret' });
    assert.equal((await req(locked.port, '/api/owner')).status, 401);
    assert.equal((await req(locked.port, '/api/owner?key=secret')).status, 401, 'a key in the address is not accepted');
    assert.equal((await req(locked.port, '/api/owner', { headers: { 'x-owner-key': 'wrong' } })).status, 401);
    assert.equal((await req(locked.port, '/api/owner', { headers: { 'x-owner-key': 'secret' } })).status, 200);
    locked.child.kill();
  });

  test('every Claude request used the configured model', () => {
    assert.ok(h.mock.calls.length > 3);
    assert.ok(h.mock.calls.every((c) => c.body.model === 'claude-sonnet-5-5'));
  });
});
