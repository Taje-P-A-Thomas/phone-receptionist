// Sample mode for the phone receptionist: answers in place of the Claude API when no API key is
// set. respond(body) gets the exact request the app sends and handles both AI steps:
// 1) The live call (runAgent): spoken-style replies with the same tool use Claude would do:
//    check_availability -> read back -> book_appointment, take_message for couples, groups,
//    complaints or "a person", end_call when the caller says goodbye.
// 2) The call notes (structured call_summary): built from the transcript and the actions taken.
// The app runs the real tools, so bookings and messages land in the front desk view.
const business = require('./business.json');

// ---------- small helpers ----------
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
const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const sayTime = (t) => {
  const m = toMin(t);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${((h + 11) % 12) + 1}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
const money = (n) => `${Number(n).toLocaleString('en-US')} Jamaican dollars`;
const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dow = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const sayDate = (date) =>
  `${cap(DAY_NAMES[dow(date)])} the ${ordinal(Number(date.slice(8, 10)))} of ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]}`;
const cap = (s) => String(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());
const safeJson = (s) => {
  try {
    return (typeof s === 'string' ? JSON.parse(s) : s) || {};
  } catch {
    return {};
  }
};
const hash = (s) => {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
};
const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];
const lastDigits = (n) =>
  String(n || '')
    .replace(/\D/g, '')
    .slice(-4);

function localToday(system) {
  const m = /\((\d{4}-\d{2}-\d{2})\)/.exec(system || '');
  if (m) return m[1];
  return new Intl.DateTimeFormat('en-CA', { timeZone: business.timezone }).format(new Date());
}
const callerId = (system) => ((/Caller ID: ([^\n.]+(?:\.\d+)?)/.exec(system || '') || [])[1] || '').trim();
const openOn = (date) => business.hours[DAY_KEYS[dow(date)]];
function nextOpenDay(date) {
  for (let i = 1; i <= 7; i += 1) {
    const d = addDays(date, i);
    if (openOn(d)) return d;
  }
  return addDays(date, 1);
}

// ---------- understanding the caller (speech, so be forgiving) ----------
function parseDate(text, today) {
  const t = ` ${String(text).toLowerCase()} `;
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (/day after tomorrow/.test(t)) return addDays(today, 2);
  if (/\b(tomorrow|tmrw)\b/.test(t)) return addDays(today, 1);
  if (/\b(today|tonight|this (morning|afternoon|evening)|later today)\b/.test(t)) return today;
  const year = Number(today.slice(0, 4));
  const fromParts = (day, mon) => {
    if (!(day >= 1 && day <= 31 && mon >= 0 && mon <= 11)) return null;
    let d = `${year}-${String(mon + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (d < today) d = `${year + 1}${d.slice(4)}`;
    return d;
  };
  m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(t);
  if (m) return fromParts(Number(m[1]), MONTHS.indexOf(m[2]));
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\b/.exec(t);
  if (m) return fromParts(Number(m[2]), MONTHS.indexOf(m[1]));
  for (let i = 0; i < 7; i += 1) {
    if (DAY_RX[i].test(t)) {
      let diff = (i - dow(today) + 7) % 7;
      if (diff === 0 && !/\b(this|today)\b/.test(t)) diff = 7;
      if (new RegExp(`next\\s+${DAY_NAMES[i].slice(0, 3)}`).test(t) && diff < 3) diff += 7;
      return addDays(today, diff);
    }
  }
  m =
    /\bthe\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:[:.]\d|a\.?m\b|p\.?m\b|o'?clock|one\b|slot|people|of us|guys|ladies))|\b(\d{1,2})(?:st|nd|rd|th)\b/.exec(
      t,
    );
  if (m) {
    const day = Number(m[1] || m[2]);
    const mon = Number(today.slice(5, 7)) - 1;
    if (day >= Number(today.slice(8, 10))) return fromParts(day, mon);
    return mon === 11 ? `${year + 1}-01-${String(day).padStart(2, '0')}` : fromParts(day, mon + 1);
  }
  return null;
}

const WORD_NUM = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};
function parseTime(text) {
  let t = String(text)
    .toLowerCase()
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(thirty|o'?clock|am|pm|a\.m\.|p\.m\.|in the))/g,
      (w) => String(WORD_NUM[w]),
    );
  t = t.replace(/\b(\d{1,2})\s+thirty\b/g, '$1:30').replace(/half past (\d{1,2})/g, '$1:30');
  if (/\b(noon|midday|12 ?o'?clock)\b/.test(t)) return '12:00';
  let h;
  let mins = 0;
  let ap = '';
  let m = /\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?)?/.exec(t);
  if (m) {
    h = Number(m[1]);
    mins = Number(m[2]);
    ap = m[3] || '';
  }
  if (h === undefined) {
    m = /\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/.exec(t);
    if (m) {
      h = Number(m[1]);
      ap = m[2];
    }
  }
  if (h === undefined) {
    m = /\b(\d{1,2})\s*o'?clock\b/.exec(t);
    if (m) h = Number(m[1]);
  }
  if (h === undefined) {
    m =
      /\b(?:at|by|around|about|after|before|from)\s+(\d{1,2})(?!\s*(?:st|nd|rd|th|\/|-|\d|people|persons|person|guests|ladies|of us|years|min|mins|minutes|hours|jamaican|dollars))\b/.exec(
        t,
      );
    if (m) h = Number(m[1]);
  }
  if (h === undefined || h > 23 || mins > 59) return null;
  if (/in the (afternoon|evening)/.test(t) && h < 12) h += 12;
  if (/p/.test(ap) && h < 12) h += 12;
  else if (/a/.test(ap) && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 7) h += 12;
  return toTime(h * 60 + mins);
}

function parsePeriod(text) {
  const t = String(text).toLowerCase();
  if (/\bmorning\b|\bearly\b/.test(t)) return 'morning';
  if (/\blunch\b/.test(t)) return 'lunch';
  if (/\bafternoon\b/.test(t)) return 'afternoon';
  if (/\bevening\b|\bafter work\b|\blate\b/.test(t)) return 'evening';
  return '';
}
const inPeriod = (time, p) => {
  const m = toMin(time);
  if (p === 'morning') return m < 12 * 60;
  if (p === 'lunch') return m >= 11 * 60 + 30 && m < 14 * 60;
  if (p === 'afternoon') return m >= 12 * 60 && m < 17 * 60;
  if (p === 'evening') return m >= 16 * 60;
  return true;
};

function parseService(text) {
  const t = String(text).toLowerCase();
  if (
    /mani(cure)?\s*(\+|and|&|n|plus|with)?\s*pedi|pedi(cure)?\s*(and|&|plus|with)\s*mani|combo|nails and (toes|feet)|hands and feet/.test(
      t,
    )
  )
    return 'manipedi';
  if (/hot ?stone|stone massage/.test(t)) return 'stone90';
  if (/deep ?tissue|sports? massage|knots|deep massage/.test(t)) return 'deep60';
  if (/swedish|relax(ing|ation)? massage|\bmassage\b|rub ?down/.test(t)) return 'massage60';
  if (/facial|face treatment|skin ?care/.test(t)) return 'facial';
  if (/pedicure|\bpedi\b|toes|feet/.test(t)) return 'pedi';
  if (/manicure|\bmani\b|nails/.test(t)) return 'mani';
  return '';
}
const serviceById = (id) => business.services.find((s) => s.id === id);
const SPECIALIST = {
  facial: 'Keisha',
  mani: 'Keisha',
  pedi: 'Keisha',
  manipedi: 'Keisha',
  deep60: 'Tamara',
  stone90: 'Andre',
};
const plainService = (svc) =>
  svc.name
    .replace(/\s*\(\d+ min\)/, '')
    .replace(/^./, (c) => c.toLowerCase())
    .replace('swedish', 'Swedish');

function parseStaff(text) {
  const t = String(text).toLowerCase();
  const s = business.staff.find((x) =>
    new RegExp(
      `\\b(with|by|see|for|want|prefer|book)\\s+${x.name.toLowerCase()}\\b|\\b${x.name.toLowerCase()}\\s+(please|if|available|free)`,
    ).test(t),
  );
  return s ? s.name : '';
}

const NOT_NAMES = new Set(
  'looking wondering free available tomorrow today a an the my me interested trying going booked not sure good fine ok okay ready here calling coming yes yeah yep no nope please thanks thank just still also so very really in on at it that this one two him her them us all sorry happy glad done cool great perfect massage facial manicure pedicure morning afternoon evening noon later now hoping after before about around asking new back unhappy upset angry booking appointment what when how who why where pm am cash card person human real staff someone wanting want need gonna able late early first last next same customer there and or but to of for with be is was cancel book hi hello hey would like can could will i you we they he she from pregnant expecting having calling actually wanted thinking hoping trying here'.split(
    ' ',
  ),
);
DAY_NAMES.forEach((d) => NOT_NAMES.add(d));
'jan january feb february march april may june july august sept september october november december dec nov oct'
  .split(' ')
  .forEach((x) => NOT_NAMES.add(x));
business.staff.forEach((s) => NOT_NAMES.add(s.name.toLowerCase()));

function cleanName(raw) {
  const out = [];
  for (const w of String(raw)
    .replace(/[^A-Za-z' -]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)) {
    if (NOT_NAMES.has(w.toLowerCase())) break;
    out.push(w);
    if (out.length === 2) break;
  }
  return out.length ? cap(out.join(' ').toLowerCase()) : '';
}
function parseName(text, askedForName) {
  let m =
    /\b(?:my name is|my name's|name is|name's|the name is|call me|it's under|put it under|under the name)\s+([A-Za-z][A-Za-z' -]{1,40})/i.exec(
      text,
    );
  if (m) {
    const n = cleanName(m[1]);
    if (n) return n;
  }
  m = /\b(?:i am|i'm|im|this is|it's|its)\s+([A-Za-z][A-Za-z' -]{1,40})/i.exec(text);
  if (m && (askedForName || /^[A-Z]/.test(m[1]))) {
    const n = cleanName(m[1]);
    if (n) return n;
  }
  if (askedForName) {
    const rest = String(text)
      .replace(/\d/g, ' ')
      .replace(/[^A-Za-z' -]/g, ' ')
      .replace(/(^|\s)-+|-+(\s|$)/g, ' ')
      .split(/\s+/)
      .filter((w) => w && !NOT_NAMES.has(w.toLowerCase()));
    if (rest.length >= 1 && rest.length <= 3) return cap(rest.slice(0, 2).join(' ').toLowerCase());
  }
  return '';
}
function parseNumber(text) {
  const m = /(\+?1?[\s.-]?\(?876\)?[\s.-]?\d{3}[\s.-]?\d{4}|\b\d{3}[\s.-]\d{4}\b)/.exec(text);
  return m ? m[1].trim() : '';
}
function healthNote(text) {
  const t = String(text).toLowerCase();
  const notes = [];
  if (/pregnan|expecting|baby bump|prenatal/.test(t)) notes.push('Pregnant: wants the prenatal option');
  if (/back (pain|problem|injury)|bad back|sciatica/.test(t)) notes.push('Back pain');
  if (/blood pressure|hypertension/.test(t)) notes.push('High blood pressure');
  if (/allerg/.test(t)) notes.push(`Allergy mentioned: "${text.slice(0, 80)}"`);
  if (/injur|surgery|sprain|shoulder|neck pain|knee/.test(t)) notes.push(`Mentioned: "${text.slice(0, 80)}"`);
  if (/sensitive skin|eczema|acne/.test(t)) notes.push('Sensitive skin');
  if (/diabet/.test(t)) notes.push('Diabetic');
  if (/birthday|anniversary|treat (for|myself)|gift/.test(t)) notes.push(`Occasion: "${text.slice(0, 80)}"`);
  return notes;
}

const AFFIRM =
  /^(yes|yeah|yea|ya|yep|yup|sure|ok|okay|correct|that's right|thats right|right|perfect|great|sounds good|that works|works for me|do it|go ahead|please do|please|book it|confirm|alright|lovely|absolutely|definitely|that's fine|fine)\b/i;
const NEGATE = /^(no|nope|nah|not really|actually no|wait)\b/i;
const GOODBYE =
  /\b(bye|goodbye|good bye|that's all|thats all|that's it|thats it|nothing else|no,? that's (all|it|everything)|have a (good|great|nice|lovely) (day|one|evening)|hang up|i'm done|im done|that will be all|no thanks|no thank you)\b/i;

// ---------- conversation state ----------
function textOfContent(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c))
    return c
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
  return '';
}
const unstamp = (m) =>
  m.role === 'user' && typeof m.content === 'string' ? { ...m, content: m.content.replace(/^\[[^\]\n]*\]\n/, '') } : m; // drop the date/time line the server adds
function analyse(messages) {
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1)
    if (messages[i].role === 'user' && typeof messages[i].content === 'string') {
      lastUser = i;
      break;
    }
  const results = new Map();
  const all = [];
  messages.forEach((m, i) => {
    if (!Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (b.type === 'tool_use') all.push({ id: b.id, name: b.name, input: b.input || {}, index: i });
      if (b.type === 'tool_result')
        results.set(b.tool_use_id, safeJson(typeof b.content === 'string' ? b.content : textOfContent(b.content)));
    }
  });
  all.forEach((c) => {
    c.result = results.get(c.id) || {};
  });
  const prevCalls = all.filter((c) => c.index < lastUser);
  let prevAssistant = '';
  for (let i = lastUser - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'assistant') {
      const t = textOfContent(messages[i].content);
      if (t) {
        prevAssistant = t;
        break;
      }
    }
  }
  let boundary = -1;
  for (const c of prevCalls) if (c.name === 'book_appointment' && c.result.ok) boundary = c.index;
  const thread = [];
  const allUser = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || typeof m.content !== 'string' || i === lastUser) return;
    allUser.push(m.content);
    if (i > boundary) thread.push(m.content);
  });
  // Names given in answer to "May I have your name?" (a bare "Tracy-Ann" only reads as a name there).
  const askedNames = [];
  let before = '';
  messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      const t = textOfContent(m.content);
      if (t) before = t;
    }
    if (
      m.role === 'user' &&
      typeof m.content === 'string' &&
      i !== lastUser &&
      /may i have your name|your name for|what name/i.test(before)
    ) {
      const n = parseName(m.content, true);
      if (n) askedNames.push(n);
    }
  });
  return {
    askedNames,
    userText: lastUser >= 0 ? messages[lastUser].content : '',
    turnCalls: all.filter((c) => c.index > lastUser),
    prevCalls,
    prevAssistant,
    thread,
    allUser,
    boundary,
  };
}
const lastOf = (calls, name) => [...calls].reverse().find((c) => c.name === name);

function knownName(a) {
  for (const t of [...a.allUser].reverse()) {
    const n = parseName(t, false);
    if (n) return n;
  }
  if (a.askedNames.length) return a.askedNames[a.askedNames.length - 1];
  const b = lastOf(a.prevCalls, 'book_appointment');
  if (b && b.input.customer_name) return b.input.customer_name;
  const m = lastOf(a.prevCalls, 'take_message');
  if (m && m.input.name) return m.input.name;
  return '';
}

// ---------- spoken answers ----------
function hoursSpoken() {
  return `We're open Monday to Wednesday from 9 AM to 6 PM, Thursday to Saturday from 9 AM to 7 PM, and Sunday from 10 AM to 5 PM.`;
}
function infoReply(text) {
  const q = text.toLowerCase();
  if (/price|cost|how much|charge|rates?\b|menu/.test(q)) {
    const s = parseService(q);
    if (s) {
      const svc = serviceById(s);
      return `The ${plainService(svc)} is ${money(svc.price)}, and it takes about ${svc.minutes} minutes. Would you like me to check a time for you?`;
    }
    return "Our Swedish massage is 9,500 Jamaican dollars, deep tissue is 11,000, and the 90 minute hot stone massage is 14,500. Facials are 8,000, and nails start at 3,500 for a manicure. Is there one you'd like to book?";
  }
  if (/hours|open|clos(e|ing)|what time do you/.test(q)) return `${hoursSpoken()} Can I help you book something?`;
  if (/where|located|address|location|directions/.test(q))
    return "We're at 12 Main Street in Ocho Rios, and there's free parking behind the building. Anything else I can help with?";
  if (/park/.test(q)) return "Yes, there's free parking behind the building. Anything else I can help with?";
  if (/walk[- ]?in/.test(q))
    return "For nails we can sometimes take walk-ins, but for massages and facials it's best to book. Would you like me to check a time?";
  if (/cancel(lation)? policy|cancel|no[- ]show|reschedul/.test(q))
    return "Cancellation is free up to 24 hours before. Later cancellations or no-shows are charged 50 percent. Is there a booking you'd like to change?";
  if (/deposit/.test(q))
    return 'No deposit is needed for a single booking. You just pay at the spa. Would you like to book something?';
  if (/pay|card|cash|credit|debit/.test(q))
    return 'We accept cash, debit and credit cards, paid at the spa. No deposit is needed for single bookings.';
  if (/gift|voucher/.test(q))
    return 'Yes, we sell gift vouchers at the front desk and online. They make a lovely present. Anything else I can help with?';
  if (/pregnan|prenatal|expecting/.test(q))
    return 'Congratulations! We do have a prenatal massage option on request. I can book it and add a note so your therapist is ready. Which day would suit you?';
  if (/who (are|is) (your|the) (therapist|staff)|therapists|your team/.test(q))
    return 'Tamara does deep tissue and sports massage, Andre does hot stone and couples massage, and Keisha looks after facials, manicures and pedicures. Would you like to book with one of them?';
  return '';
}

// ---------- booking ----------
function spread(slots, n) {
  if (slots.length <= n) return slots;
  return Array.from({ length: n }, (_, i) => slots[Math.round((i * (slots.length - 1)) / (n - 1))]);
}
function chooseSlots(slots, period, near) {
  let pool = slots.filter((s) => inPeriod(s.time, period));
  if (!pool.length) pool = slots;
  if (near)
    return [...pool]
      .sort((a, b) => Math.abs(toMin(a.time) - toMin(near)) - Math.abs(toMin(b.time) - toMin(near)))
      .slice(0, 3)
      .sort((a, b) => toMin(a.time) - toMin(b.time));
  return spread(pool, 3);
}
const listTimes = (slots) => {
  const t = slots.map((s) => sayTime(s.time));
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} or ${t[t.length - 1]}` : t[0];
};
const READBACK = /shall i book that|should i go ahead and book/i;

function bookingState(a, today) {
  const current = a.userText;
  const history = [...a.thread].reverse();
  const findIn = (fn) => {
    const v = fn(current);
    if (v) return v;
    for (const t of history) {
      const x = fn(t);
      if (x) return x;
    }
    return '';
  };
  const lastCheck = lastOf(
    a.prevCalls.filter((c) => c.index > a.boundary),
    'check_availability',
  );
  let service = parseService(current) || (lastCheck && lastCheck.input.service_id) || findIn(parseService);
  if (service && !serviceById(service)) service = '';
  const saidDate = parseDate(current, today);
  let date = saidDate || (lastCheck && lastCheck.result && lastCheck.result.date) || findIn((x) => parseDate(x, today));
  if (date && date < today) date = '';
  const staff = parseStaff(current) || (lastCheck && lastCheck.input.staff) || findIn(parseStaff);
  const period = parsePeriod(current) || findIn(parsePeriod);
  let time = parseTime(current);
  const offered = lastCheck && Array.isArray(lastCheck.result.slots) ? lastCheck.result.slots : [];
  if (!time && offered.length) {
    const c = current.toLowerCase();
    const shown = offered.filter((s) => a.prevAssistant.includes(sayTime(s.time)));
    const list = shown.length ? shown : offered;
    if (/\b(first|earliest|1st|earlier one)\b/.test(c)) time = list[0].time;
    else if (/\b(last|latest|later one)\b/.test(c)) time = list[list.length - 1].time;
    else if (/\bsecond\b|\bmiddle\b/.test(c) && list[1]) time = list[1].time;
    else if (shown.length === 1 && AFFIRM.test(current.trim())) time = shown[0].time;
  }
  const sameDay = !saidDate || (lastCheck && lastCheck.result && saidDate === lastCheck.result.date);
  if (!time && sameDay) {
    const held =
      /(\d{1,2})(?::(\d{2}))? (AM|PM) on [^.?]* is (open|free)|at (\d{1,2})(?::(\d{2}))? (AM|PM)[^.?]*under the name/.exec(
        a.prevAssistant,
      );
    if (held) {
      const h = Number(held[1] || held[5]);
      const mm = Number(held[2] || held[6] || 0);
      const ap = held[3] || held[7];
      time = toTime(((h % 12) + (ap === 'PM' ? 12 : 0)) * 60 + mm);
    }
  }
  if (!time && sameDay)
    for (const t of history) {
      const x = parseTime(t);
      if (x) {
        time = x;
        break;
      }
    }
  const askedForName = /may i have your name|your name for|what name|name for the booking|who should i put/i.test(
    a.prevAssistant,
  );
  const name = parseName(current, askedForName) || knownName(a);
  const notes = [...new Set([...a.thread, current].flatMap(healthNote))].join('; ');
  const number = parseNumber(current) || findIn(parseNumber);
  return { service, date, staff, period, time, name, notes, number, saidDate };
}

function bookingStep(a, today, caller) {
  const st = bookingState(a, today);
  const calls = a.turnCalls;
  const lastBook = lastOf(calls, 'book_appointment');
  if (lastBook && lastBook.result.ok && lastBook.result.booking) {
    const b = lastBook.result.booking;
    const date = lastBook.input.date;
    const extra = st.notes
      ? " I've noted what you told me for your therapist, so please mention it again when you arrive."
      : '';
    return {
      text: `You're all set, ${String(b.customer || st.name).split(' ')[0]}. Your ${plainService(serviceById(lastBook.input.service_id) || { name: b.service })} is booked for ${sayDate(date)} at ${sayTime(lastBook.input.time)} with ${b.staff}. That's ${money(b.price)}, paid at the spa, no deposit needed. Please arrive 10 minutes early to fill in a short health form.${extra} Is there anything else I can help you with?`,
    };
  }
  if (!st.service) {
    return {
      text: `I'd be happy to book that for you. Which treatment would you like? We have Swedish, deep tissue and hot stone massages, facials, manicures and pedicures.`,
    };
  }
  const svc = serviceById(st.service);
  if (!st.date) {
    if (/Pregnant/.test(st.notes) && /massage/.test(st.service))
      return {
        text: "Congratulations! We have a prenatal massage option on request, and I'll add a note so your therapist is ready. What day would suit you?",
      };
    return { text: `Lovely, a ${plainService(svc)}. That's ${money(svc.price)}. What day would suit you?` };
  }

  const checks = calls.filter((c) => c.name === 'check_availability');
  const bookFailed = lastBook && !lastBook.result.ok;
  if (!checks.length || (bookFailed && !checks.some((c) => c.index > lastBook.index))) {
    const input = { date: bookFailed ? lastBook.input.date : st.date, service_id: st.service };
    if (st.staff) input.staff = st.staff;
    return { tool: { name: 'check_availability', input } };
  }
  const last = checks[checks.length - 1];
  const r = last.result || {};
  if (r.error) {
    if (/team member/i.test(r.error))
      return {
        text: `We don't have anyone by that name, I'm afraid. Our team is Tamara, Andre and Keisha. Who would you like?`,
      };
    return { text: "Sorry, I didn't quite catch the day. Which date would you like?" };
  }
  if (r.closed || !Array.isArray(r.slots) || !r.slots.length) {
    if (checks.length < 3)
      return { tool: { name: 'check_availability', input: { ...last.input, date: nextOpenDay(last.input.date) } } };
    return {
      text: "We're fully booked over the next few days, I'm sorry. Would you like me to take a message so the front desk can call you if something opens up?",
    };
  }
  const first = checks[0];
  const moved = first.input.date !== r.date;
  const withStaff = st.staff ? ` with ${st.staff}` : '';
  const slot = st.time && !moved && !bookFailed && r.slots.find((s) => s.time === st.time);
  if (slot) {
    const specialist =
      !st.staff && SPECIALIST[st.service] && slot.staff.includes(SPECIALIST[st.service]) ? SPECIALIST[st.service] : '';
    const who = st.staff || specialist || slot.staff[0];
    if (!st.name)
      return {
        text: `Good news, ${sayTime(slot.time)} on ${sayDate(r.date)} is open with ${who}. May I have your name for the booking?`,
      };
    const confirmed = READBACK.test(a.prevAssistant) && AFFIRM.test(a.userText.trim());
    if (confirmed) {
      const input = {
        customer_name: st.name,
        callback_number: st.number || caller,
        service_id: st.service,
        date: r.date,
        time: slot.time,
      };
      if (st.staff || specialist) input.staff = st.staff || specialist;
      if (st.notes) input.notes = st.notes;
      return { tool: { name: 'book_appointment', input } };
    }
    const num = st.number || caller;
    return {
      text: `Just to confirm, that's a ${plainService(svc)} on ${sayDate(r.date)} at ${sayTime(slot.time)} with ${who}, under the name ${st.name}, and I'll use the number ending in ${lastDigits(num).split('').join(' ')}. Shall I book that?`,
    };
  }
  const options = chooseSlots(r.slots, st.period, st.time || '');
  let lead;
  if (bookFailed) lead = `I'm sorry, that time was just taken. On ${sayDate(r.date)} I can do ${listTimes(options)}.`;
  else if (moved)
    lead = `${first.result && first.result.closed ? `We're closed` : `We're fully booked`} on ${sayDate(first.input.date)}, I'm afraid. The next day I have is ${sayDate(r.date)}, at ${listTimes(options)}${withStaff}.`;
  else if (st.time)
    lead = `${sayTime(st.time)} is taken that day${withStaff}. The closest times I have are ${listTimes(options)}.`;
  else lead = `For a ${plainService(svc)} on ${sayDate(r.date)}${withStaff}, I have ${listTimes(options)}.`;
  const genericMassage =
    st.service === 'massage60' &&
    !/swedish/i.test([...a.thread, a.userText].join(' ')) &&
    checks.length === 1 &&
    !moved &&
    !/deep tissue|hot stone/i.test(a.prevAssistant);
  const tail = genericMassage
    ? " That's our 60 minute Swedish massage. Would one of those work, or did you have deep tissue or hot stone in mind?"
    : ' Would one of those work for you?';
  return { text: `${lead}${tail}` };
}

// ---------- the live call ----------
function callReply(body) {
  const messages = (Array.isArray(body.messages) ? body.messages : []).map(unstamp);
  const a = analyse(messages);
  const today = localToday(body.system);
  const caller = callerId(body.system);
  const text = String(a.userText || '').trim();
  const t = text.toLowerCase();
  const seed = hash(text);
  const done = a.turnCalls;
  const name = knownName(a) || parseName(text, /may i have your name|your name/i.test(a.prevAssistant));
  const first = name ? `, ${name.split(' ')[0]}` : '';

  if (lastOf(done, 'end_call')) {
    return {
      text: pick(
        [
          `Thank you for calling Coral Bay Day Spa${first}. Have a lovely day!`,
          `Take care${first}, and enjoy the rest of your day. Goodbye!`,
          `Thanks for calling${first}. We look forward to seeing you. Goodbye!`,
        ],
        seed,
      ),
    };
  }
  const msg = lastOf(done, 'take_message');
  if (msg) {
    const num = msg.input.callback_number || caller;
    const urgent = msg.input.urgency === 'high';
    const sorry = urgent && !/sorry/i.test(a.prevAssistant) ? "I'm really sorry about that. " : '';
    return {
      text: `${sorry}I've passed your message to the front desk${first}, and they'll call you back on the number ending in ${lastDigits(num).split('').join(' ')}, today if it's before 5 PM. Is there anything else I can help with?`,
    };
  }
  if (done.some((c) => c.name === 'check_availability' || c.name === 'book_appointment'))
    return bookingStep(a, today, caller);

  if (!/[a-z]{2,}/i.test(text)) return { text: "Sorry, I didn't quite catch that. Could you say it again?" };

  // Goodbye ends the call (but "no" to a read-back is a correction, not a goodbye).
  const askedAnythingElse = /anything else/i.test(a.prevAssistant);
  if (GOODBYE.test(t) || (askedAnythingElse && /^(no|nope|nah|i'm good|im good|i'm fine|all good)\b/.test(t)))
    return { tool: { name: 'end_call', input: {} } };

  // Couples, groups, bridal, complaints, refunds, or a person: take a message.
  const angry =
    /complain|refund|rude|terrible|worst|awful|unhappy|disappointed|not happy|angry|burn(ed|t)|hurt me/.test(t);
  const wantsMessage =
    angry ||
    /couples?|for two|partner and i|my (husband|wife|boyfriend|girlfriend) and (i|me)|group|bridal|bride|wedding|party of|hen|bachelorette|\bmanager\b|real person|speak (to|with) (someone|a person|somebody|the)|talk (to|with) (someone|a person|somebody|the)|leave a message|call me back|corporate/.test(
      t,
    );
  const inMessageThread =
    /pass (it|that|your message) to the front desk|take a message|right person calls you back/i.test(a.prevAssistant) &&
    /best one to reach you|your name|what date|which day/i.test(a.prevAssistant);
  if (wantsMessage || inMessageThread) {
    const ctx = [...a.thread.slice(-2), text].join(' ');
    const lc = ctx.toLowerCase();
    const upset =
      angry ||
      /complain|refund|rude|terrible|worst|awful|unhappy|disappointed|not happy|angry|burn(ed|t)|hurt me/.test(lc);
    const msgName = parseName(text, inMessageThread) || name;
    if (msgName && !inMessageThread && !parseNumber(ctx)) {
      const lead = upset
        ? `I'm so sorry to hear that${first}. I want to make sure the right person calls you back.`
        : `Of course${first}. I'll take a message for the front desk.`;
      return { text: `${lead} Is the number you're calling from the best one to reach you?` };
    }
    if (!msgName && !inMessageThread) {
      const what = /couples?|for two|partner|husband|wife|boyfriend|girlfriend/.test(lc)
        ? 'Our couples massages are with Andre and Tamara together, and the front desk arranges those personally. '
        : /bridal|bride|wedding|hen|bachelorette|group|party of/.test(lc)
          ? "We'd love to host your group. The manager calls back with a quote. "
          : upset
            ? "I'm so sorry to hear that. I want to make sure the right person calls you back. "
            : 'Of course. ';
      const isCouple = /couples?|for two|partner|husband|wife|boyfriend|girlfriend/.test(lc);
      const isGroup = /bridal|bride|wedding|group|party|hen|bachelorette|corporate/.test(lc);
      const need = parseDate(lc, today)
        ? ''
        : isGroup
          ? ' And what date did you have in mind, and how many people?'
          : isCouple
            ? ' And which day were you hoping for?'
            : '';
      return {
        text: `${what}I'll take a message for the front desk. May I have your name, and is the number you're calling from the best one to reach you?${need}`,
      };
    }
    const date = parseDate(lc, today);
    const people =
      (/\b(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(people|of us|ladies|guests|persons|girls|bridesmaids)\b/.exec(
        lc,
      ) || [])[1];
    const kind = /couples?|for two|partner|husband|wife|boyfriend|girlfriend/.test(lc)
      ? 'Couples massage booking'
      : /bridal|bride|wedding|hen|bachelorette/.test(lc)
        ? 'Bridal or group package quote'
        : /group|party of|corporate/.test(lc)
          ? 'Group booking quote'
          : upset
            ? /refund/.test(lc)
              ? 'Refund request'
              : 'Complaint'
            : 'Asked for a call back from a person';
    const period = parsePeriod(lc);
    const time = parseTime(lc);
    const when = date ? `for ${sayDate(date)}${time ? ` at ${sayTime(time)}` : period ? `, ${period}` : ''}` : '';
    const request = inMessageThread ? a.thread.slice(-1)[0] || text : text;
    const reason = `${[kind, when, people ? `(${people} people)` : ''].filter(Boolean).join(' ')}. Caller said: "${request.slice(0, 160)}"${inMessageThread && (/\d/.test(text) || text.split(/\s+/).length > 3) ? ` Then: "${text.slice(0, 120)}"` : ''}`;
    const input = { reason: reason.slice(0, 480), urgency: upset ? 'high' : 'normal' };
    if (msgName) input.name = msgName;
    const num = parseNumber(ctx);
    input.callback_number = num || caller;
    return { tool: { name: 'take_message', input } };
  }

  // Booking: explicit, or a follow-up to a booking question.
  const bookingFollowUp =
    /which treatment|(what|which) day would suit|would one of those work|may i have your name for the booking|shall i book that|closest times|next day i have/i.test(
      a.prevAssistant,
    );
  const info = infoReply(text);
  const wantsBooking =
    /\bbook|appointment|available|availability|any (time|space|openings?)|reserve|schedule|come in|get in|fit me in|do you have (anything|a slot|time)|can i (get|have|do|come for)|i('d| would) like (a|an|to get|to have)|i want (a|an|to get)|looking (for|to get) a/.test(
      t,
    ) && !/price|cost|how much/.test(t);
  const lastBooked = lastOf(a.prevCalls, 'book_appointment');
  if (/price|cost|how much/.test(t) && !parseService(t) && lastBooked && lastBooked.result.ok) {
    const b = lastBooked.result.booking;
    return {
      text: `Your ${plainService(serviceById(lastBooked.input.service_id) || { name: b.service })} is ${money(b.price)}, paid at the spa on the day. No deposit is needed. Anything else I can help with?`,
    };
  }
  if (READBACK.test(a.prevAssistant) && NEGATE.test(t) && !parseTime(t) && !parseDate(t, today) && !parseService(t)) {
    return { text: 'No problem. What would you like to change: the day, the time or the treatment?' };
  }
  if (wantsBooking || (parseService(t) && (parseDate(t, today) || parseTime(t))) || (bookingFollowUp && !info)) {
    return bookingStep(a, today, caller);
  }
  if (info) return { text: info };
  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(t))
    return {
      text: 'Hello! How can I help you today? I can book an appointment or answer any questions about the spa.',
    };
  if (/thank/.test(t)) return { text: `You're very welcome${first}. Is there anything else I can help with?` };
  if (parseService(t)) {
    const svc = serviceById(parseService(t));
    return {
      text: `Our ${plainService(svc)} is ${money(svc.price)} and takes ${svc.minutes} minutes. Would you like me to check a time for you?`,
    };
  }
  return {
    text: "I'm not completely sure about that one, so I'd rather not guess. I can take a message and have the front desk call you back, or help you book an appointment. Which would you prefer?",
  };
}

// ---------- call notes ----------
function callNotes(body) {
  const transcript = textOfContent((body.messages || [])[0] && body.messages[0].content);
  const actions = ((/Actions the receptionist took: ([^\n]*)/.exec(body.system || '') || [])[1] || '').replace(
    /\.$/,
    '',
  );
  const lines = transcript
    .split('\n')
    .slice(1)
    .map((l) => {
      const m = /^(\w+): (.*)$/.exec(l);
      return m ? { who: m[1] === 'Caller' ? 'caller' : 'agent', text: m[2] } : null;
    })
    .filter(Boolean);
  const callerLines = lines.filter((l) => l.who === 'caller').map((l) => l.text);
  const agentLines = lines.filter((l) => l.who === 'agent').map((l) => l.text);
  const all = callerLines.join(' ');
  const lc = all.toLowerCase();
  const caller = (/caller ID ([^)]+)\)/.exec(transcript) || [])[1] || '';

  let name = '';
  for (const l of [...callerLines].reverse()) {
    name = parseName(l, false);
    if (name) break;
  }
  if (!name) {
    for (const l of agentLines) {
      const m = /under the name ([A-Z][A-Za-z'-]+(?: [A-Z][A-Za-z'-]+)?)|You're all set, ([A-Z][A-Za-z'-]+)/.exec(l);
      if (m) {
        name = m[1] || m[2];
      }
    }
  }
  if (!name) {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].who === 'caller' && /may i have your name/i.test(lines[i - 1].text)) {
        name = parseName(lines[i].text, true);
        if (name) break;
      }
    }
  }

  const booked = /Booked/.test(actions);
  const messaged = /Message taken/.test(actions);
  const bookedServices = [...actions.matchAll(/Booked ([^;]+)/g)].map((m) => m[1].trim());
  const confirm = agentLines.find((l) => /You're all set/.test(l));
  const detail = confirm && /booked for (.+?) at (\d{1,2}(?::\d{2})? [AP]M) with (\w+)/.exec(confirm);
  const angry = /complain|refund|rude|terrible|worst|awful|unhappy|disappointed|not happy|angry|burn|hurt/.test(lc);
  const couples = /couples?|for two|partner|husband|wife|boyfriend|girlfriend/.test(lc);
  const group = /bridal|bride|wedding|group|party of|hen|bachelorette|corporate/.test(lc);
  const svc = parseService(lc);

  let reason = 'General enquiry';
  if (booked) reason = `Book a ${plainService({ name: bookedServices[0] || 'treatment' })}`;
  else if (couples) reason = 'Couples massage enquiry';
  else if (group) reason = 'Group or bridal package';
  else if (angry) reason = /refund/.test(lc) ? 'Refund request' : 'Complaint';
  else if (/\bbook|appointment|available/.test(lc))
    reason = svc ? `Book a ${plainService(serviceById(svc))}` : 'Booking enquiry';
  else if (/price|cost|how much/.test(lc)) reason = 'Asked about prices';
  else if (/hours|open|clos/.test(lc)) reason = 'Asked about opening hours';
  else if (/park|where|located|address/.test(lc)) reason = 'Asked for directions or parking';
  else if (/gift|voucher/.test(lc)) reason = 'Asked about gift vouchers';

  const who = name || 'The caller';
  const sentences = [];
  if (booked) {
    sentences.push(
      detail
        ? `${who} booked a ${plainService({ name: bookedServices[0] })} for ${detail[1]} at ${detail[2]} with ${detail[3]}.`
        : `${who} booked: ${bookedServices.join(', ')}.`,
    );
  }
  if (messaged) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: business.timezone }).format(new Date());
    const date = parseDate(lc, today);
    const time = parseTime(lc);
    const period = parsePeriod(lc);
    const people =
      (/\b(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(people|of us|ladies|guests|persons|girls|bridesmaids)\b/.exec(
        lc,
      ) || [])[1];
    const when = date ? ` on ${sayDate(date)}${time ? ` at ${sayTime(time)}` : period ? ` (${period})` : ''}` : '';
    if (couples)
      sentences.push(
        `${booked ? 'They also asked' : `${who} asked`} for a couples massage${when}. Couples sessions are arranged by the front desk, so Ava took a message.`,
      );
    else if (group)
      sentences.push(
        `${booked ? 'They also asked' : `${who} asked`} about a group or bridal package${when}${people ? ` for ${people} people` : ''}. Ava took a message for a quote.`,
      );
    else if (angry)
      sentences.push(
        `${booked ? 'They also raised' : `${who} called with`} ${/refund/.test(lc) ? 'a refund request' : 'a complaint'}: "${(callerLines.find((l) => /complain|refund|rude|terrible|worst|awful|unhappy|disappointed|not happy|angry|burn|hurt/i.test(l)) || '').slice(0, 120)}". Ava took an urgent message.`,
      );
    else
      sentences.push(
        `${booked ? 'They also' : who} asked for a call back from the front desk, and Ava took a message.`,
      );
  }
  if (!booked && !messaged) {
    if (/\bbook|appointment|available/.test(lc))
      sentences.push(
        `${who} asked about booking${svc ? ` a ${plainService(serviceById(svc))}` : ''} but did not confirm a time.`,
      );
    else if (callerLines.length)
      sentences.push(
        `${who} ${reason === 'General enquiry' ? 'had a general question' : reason.toLowerCase().replace(/^asked/, 'asked')} and Ava answered from the spa's info.`,
      );
  }
  const health = [...new Set(callerLines.flatMap(healthNote))];
  if (health.length) sentences.push(`Noted: ${health.join('; ').replace(/"/g, '')}.`);
  if (!sentences.length) sentences.push('Short call with no request.');

  let follow = '';
  const callback = parseNumber(all) || caller;
  if (messaged)
    follow = `Call ${name || 'the caller'} back on ${callback || 'their number'} about ${couples ? 'the couples massage' : group ? 'the group quote' : angry ? 'their complaint, today' : 'their request'}.`;
  else if (!booked && /\bbook|appointment|available/.test(lc))
    follow = `Optional: call ${caller || 'the caller'} to finish the booking.`;
  else if (health.length) follow = 'Check the health note with the guest on arrival.';

  const positive = /thank|great|lovely|perfect|awesome|wonderful|appreciate/.test(
    lc.replace(/no,? thank(s| you)/g, ''),
  );
  const outcome = booked
    ? 'booked'
    : messaged
      ? 'message_taken'
      : callerLines.length >= 1 && agentLines.length > 1
        ? 'answered'
        : 'no_action';
  return {
    caller_name: name,
    reason,
    outcome,
    summary: sentences.slice(0, 3).join(' '),
    follow_up: follow,
    sentiment: angry ? 'negative' : positive ? 'positive' : 'neutral',
  };
}

function respond(body) {
  const format = body && body.output_config && body.output_config.format;
  if (format && format.type === 'json_schema') return { json: callNotes(body) };
  return callReply(body || {});
}

module.exports = { respond };
