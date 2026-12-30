// The phone receptionist's saved data and shared settings: bookings, messages and call logs
// (Postgres via lib/store.js), live calls between turns, and the agent's name and greeting.
const business = require('./business.json');
const { createStore, createSessions } = require('./lib/store');

const APP_ID = 'phone-receptionist';
const AGENT = 'Ava';
const GREETING = `Thank you for calling ${business.name}, this is ${AGENT}, the virtual receptionist. How can I help you today?`;

// Visitors' test calls, bookings and messages clear at midnight (Jamaica time); the samples stay.
const db = createStore('phone', /** @type {PhoneData} */ ({ bookings: [], messages: [], calls: [] }), {
  daily: ['bookings', 'messages', 'calls'],
  perAccount: true, // a signed-in member's test calls, bookings and messages are kept for them
});

// Live calls are saved between turns in Postgres, so each turn can reach any Vercel instance.
/** @type {Sessions<LiveCall>} */
const calls = createSessions(APP_ID, { ttlMs: null }); // callId -> live call state
const IDLE_CALL_MS = 20 * 60 * 1000;

module.exports = { APP_ID, AGENT, GREETING, db, calls, IDLE_CALL_MS };
