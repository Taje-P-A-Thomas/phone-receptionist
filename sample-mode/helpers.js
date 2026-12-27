// Small helpers for the phone receptionist's sample mode (demo.js): days, dates and times in the
// spa's hours, spoken amounts, and reading message text.
const business = require('../business.json');

// ---------- small helpers ----------
/** @type {(keyof typeof business.hours)[]} */
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const DAY_RX = [
  /\bsun(day)?\b/,
  /\bmon(day)?\b/,
  /\btue(s|sday)?\b/,
  /\bwed(nesday)?\b/,
  /\bthu(r|rs|rsday)?\b/,
  /\bfri(day)?\b/,
  /\bsat(urday)?\b/,
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "HH:MM" -> minutes after midnight. @param {string} t */
const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/** Minutes after midnight -> "HH:MM". @param {number} m */
const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "HH:MM" -> "2 PM" / "2:30 PM", as spoken. @param {string} t */
const sayTime = (t) => {
  const m = toMin(t);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${((h + 11) % 12) + 1}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};

/** @param {unknown} n */
const money = (n) => `${Number(n).toLocaleString('en-US')} Jamaican dollars`;

/** @param {string} date  YYYY-MM-DD @param {number} n */
const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Day of the week, 0 = Sunday. @param {string} date */
const dow = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** 1 -> "1st". @param {number} n */
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/** YYYY-MM-DD -> "Friday the 2nd of January". @param {string} date */
const sayDate = (date) =>
  `${cap(DAY_NAMES[dow(date)])} the ${ordinal(Number(date.slice(8, 10)))} of ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]}`;

/** @param {unknown} s */
const cap = (s) => String(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * A JSON string (or an object) parsed; {} when it isn't valid.
 * @param {unknown} s
 * @returns {unknown}
 */
const safeJson = (s) => {
  try {
    return (typeof s === 'string' ? JSON.parse(s) : s) || {};
  } catch {
    return {};
  }
};

/** @param {unknown} s */
const hash = (s) => {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
};

/**
 * @template T
 * @param {T[]} arr
 * @param {number} seed
 */
const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];

/** @param {unknown} n */
const lastDigits = (n) =>
  String(n || '')
    .replace(/\D/g, '')
    .slice(-4);

/**
 * Today at the spa (from the date stamp in the text, else the clock).
 * @param {unknown} system
 */
function localToday(system) {
  const m = /\((\d{4}-\d{2}-\d{2})\)/.exec(String(system || ''));
  if (m) return m[1];
  return new Intl.DateTimeFormat('en-CA', { timeZone: business.timezone }).format(new Date());
}

/** The caller ID written in the system prompt. @param {unknown} system */
const callerId = (system) => ((/Caller ID: ([^\n.]+(?:\.\d+)?)/.exec(String(system || '')) || [])[1] || '').trim();

/** @param {string} date */
const openOn = (date) => business.hours[DAY_KEYS[dow(date)]];

/** @param {string} date */
function nextOpenDay(date) {
  for (let i = 1; i <= 7; i += 1) {
    const d = addDays(date, i);
    if (openOn(d)) return d;
  }
  return addDays(date, 1);
}

/**
 * The text of a message's content (a string or a list of blocks).
 * @param {ClaudeMessageParam['content'] | undefined} c
 */
function textOfContent(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  return '';
}

module.exports = {
  DAY_KEYS,
  DAY_NAMES,
  DAY_RX,
  MONTHS,
  MONTH_NAMES,
  toMin,
  toTime,
  sayTime,
  money,
  addDays,
  dow,
  ordinal,
  sayDate,
  cap,
  safeJson,
  hash,
  pick,
  lastDigits,
  localToday,
  callerId,
  openOn,
  nextOpenDay,
  textOfContent,
};
