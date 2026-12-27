// Sample mode for the phone receptionist: answers in place of the Claude API when no API key is
// set. respond(body) gets the exact request the app sends and handles both AI steps:
// 1) The live call (runAgent): spoken-style replies with the same tool use Claude would do:
//    check_availability -> read back -> book_appointment, take_message for couples, groups,
//    complaints or "a person", end_call when the caller says goodbye.
// 2) The call notes (structured call_summary): built from the transcript and the actions taken.
// The app runs the real tools, so bookings and messages land in the front desk view.
const business = require('./business.json');
const {
  DAY_NAMES,
  toTime,
  toMin,
  safeJson,
  textOfContent,
  money,
  sayTime,
  sayDate,
  nextOpenDay,
  lastDigits,
  localToday,
  callerId,
  hash,
  pick,
} = require('./sample-mode/helpers');
const {
  NOT_NAMES,
  parseName,
  parseService,
  serviceById,
  plainService,
  inPeriod,
  parseDate,
  parseStaff,
  parsePeriod,
  parseTime,
  AFFIRM,
  healthNote,
  parseNumber,
  SPECIALIST,
  GOODBYE,
  NEGATE,
} = require('./sample-mode/understanding');
const { callNotes } = require('./sample-mode/call-notes');
const { infoReply } = require('./sample-mode/spoken-answers');

DAY_NAMES.forEach((d) => NOT_NAMES.add(d));
'jan january feb february march april may june july august sept september october november december dec nov oct'
  .split(' ')
  .forEach((x) => NOT_NAMES.add(x));
business.staff.forEach((s) => NOT_NAMES.add(s.name.toLowerCase()));

// ---------- conversation state ----------
/**
 * A tool's input, as sample mode writes it and reads it back from the call (the fields of all four
 * tools in agent.js).
 * @typedef {{ date?: string, service_id?: string, staff?: string, customer_name?: string,
 *   callback_number?: string, time?: string, notes?: string, name?: string, reason?: string,
 *   urgency?: string }} SampleToolInput
 */
/**
 * A tool's result, as runTool() in agent.js returns it (only the fields sample mode reads).
 * @typedef {{ ok?: boolean, error?: string, closed?: boolean, date?: string, day?: string,
 *   slots?: { time: string, spoken: string, staff: string[] }[],
 *   booking?: { id: string, service: string, day: string, time: string, staff: string, price: number,
 *     customer?: string } }} SampleToolResult
 */
/**
 * One tool call found in the call, with its result. `index` is the message it is in.
 * @typedef {{ id: string, name: string, input: SampleToolInput, index: number, result: SampleToolResult }} SampleCall
 */
/**
 * What sample mode knows about the call so far.
 * @typedef {{ askedNames: string[], userText: string, turnCalls: SampleCall[], prevCalls: SampleCall[],
 *   prevAssistant: string, thread: string[], allUser: string[], boundary: number }} CallState
 */
/** @typedef {{ time: string, spoken: string, staff: string[] }} Slot */

/** @param {ClaudeMessageParam} m @returns {ClaudeMessageParam} */
const unstamp = (m) =>
  m.role === 'user' && typeof m.content === 'string' ? { ...m, content: m.content.replace(/^\[[^\]\n]*\]\n/, '') } : m; // drop the date/time line the server adds
/**
 * @param {ClaudeMessageParam[]} messages
 * @returns {CallState}
 */
function analyse(messages) {
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1)
    if (messages[i].role === 'user' && typeof messages[i].content === 'string') {
      lastUser = i;
      break;
    }
  /** @type {Map<string, SampleToolResult>} */
  const results = new Map();
  /** @type {SampleCall[]} */
  const all = [];
  messages.forEach((m, i) => {
    if (!Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (b.type === 'tool_use')
        all.push({
          id: b.id,
          name: b.name,
          input: /** @type {SampleToolInput} */ (b.input || {}),
          index: i,
          result: {},
        });
      if (b.type === 'tool_result')
        results.set(
          b.tool_use_id,
          /** @type {SampleToolResult} */ (
            safeJson(
              typeof b.content === 'string'
                ? b.content
                : textOfContent(/** @type {ClaudeContentBlockParam[] | undefined} */ (b.content)),
            )
          ),
        );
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
  /** @type {string[]} */
  const thread = [];
  /** @type {string[]} */
  const allUser = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || typeof m.content !== 'string' || i === lastUser) return;
    allUser.push(m.content);
    if (i > boundary) thread.push(m.content);
  });
  // Names given in answer to "May I have your name?" (a bare "Tracy-Ann" only reads as a name there).
  /** @type {string[]} */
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
    // messages[lastUser] is a caller turn with plain text (found above).
    userText: lastUser >= 0 ? /** @type {string} */ (messages[lastUser].content) : '',
    turnCalls: all.filter((c) => c.index > lastUser),
    prevCalls,
    prevAssistant,
    thread,
    allUser,
    boundary,
  };
}
/** The newest call of a tool. @param {SampleCall[]} calls @param {string} name */
const lastOf = (calls, name) => [...calls].reverse().find((c) => c.name === name);

/** The caller's name, if they gave it earlier in the call. @param {CallState} a */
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

// ---------- booking ----------
/** n slots spread evenly over the list. @param {Slot[]} slots @param {number} n */
function spread(slots, n) {
  if (slots.length <= n) return slots;
  return Array.from({ length: n }, (_, i) => slots[Math.round((i * (slots.length - 1)) / (n - 1))]);
}
/**
 * The times to offer: the 3 nearest `near`, or 3 spread over the period asked for.
 * @param {Slot[]} slots
 * @param {string} period
 * @param {string} near  HH:MM, or ""
 */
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
/** "10 AM, 1 PM or 3:30 PM". @param {Slot[]} slots */
const listTimes = (slots) => {
  const t = slots.map((s) => sayTime(s.time));
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} or ${t[t.length - 1]}` : t[0];
};
const READBACK = /shall i book that|should i go ahead and book/i;

/**
 * What the caller has told us so far for a booking.
 * @param {CallState} a
 * @param {string} today
 */
function bookingState(a, today) {
  const current = a.userText;
  const history = [...a.thread].reverse();
  /** The first answer fn finds, in this turn and then the earlier ones. @param {(text: string) => string | null} fn */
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

/**
 * The next booking step: a tool call or a spoken reply.
 * @param {CallState} a
 * @param {string} today
 * @param {string} caller  caller ID
 * @returns {SampleOutput}
 */
function bookingStep(a, today, caller) {
  const st = bookingState(a, today);
  const calls = a.turnCalls;
  const lastBook = lastOf(calls, 'book_appointment');
  if (lastBook && lastBook.result.ok && lastBook.result.booking) {
    const b = lastBook.result.booking;
    // A book_appointment call always has its date and time (they are required).
    const date = /** @type {string} */ (lastBook.input.date);
    const extra = st.notes
      ? " I've noted what you told me for your therapist, so please mention it again when you arrive."
      : '';
    return {
      text: `You're all set, ${String(b.customer || st.name).split(' ')[0]}. Your ${plainService(serviceById(lastBook.input.service_id) || { name: b.service })} is booked for ${sayDate(date)} at ${sayTime(/** @type {string} */ (lastBook.input.time))} with ${b.staff}. That's ${money(b.price)}, paid at the spa, no deposit needed. Please arrive 10 minutes early to fill in a short health form.${extra} Is there anything else I can help you with?`,
    };
  }
  if (!st.service) {
    return {
      text: `I'd be happy to book that for you. Which treatment would you like? We have Swedish, deep tissue and hot stone massages, facials, manicures and pedicures.`,
    };
  }
  // bookingState only keeps a service id that is in business.json.
  const svc = /** @type {Service} */ (serviceById(st.service));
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
    /** @type {SampleToolInput} */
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
      return {
        // A check_availability call always has a date (it is required).
        tool: {
          name: 'check_availability',
          input: { ...last.input, date: nextOpenDay(/** @type {string} */ (last.input.date)) },
        },
      };
    return {
      text: "We're fully booked over the next few days, I'm sorry. Would you like me to take a message so the front desk can call you if something opens up?",
    };
  }
  // A result with open times always has its date, and every check_availability call has a date.
  const day = /** @type {string} */ (r.date);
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
        text: `Good news, ${sayTime(slot.time)} on ${sayDate(day)} is open with ${who}. May I have your name for the booking?`,
      };
    const confirmed = READBACK.test(a.prevAssistant) && AFFIRM.test(a.userText.trim());
    if (confirmed) {
      /** @type {SampleToolInput} */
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
      text: `Just to confirm, that's a ${plainService(svc)} on ${sayDate(day)} at ${sayTime(slot.time)} with ${who}, under the name ${st.name}, and I'll use the number ending in ${lastDigits(num).split('').join(' ')}. Shall I book that?`,
    };
  }
  const options = chooseSlots(r.slots, st.period, st.time || '');
  let lead;
  if (bookFailed) lead = `I'm sorry, that time was just taken. On ${sayDate(day)} I can do ${listTimes(options)}.`;
  else if (moved)
    lead = `${first.result && first.result.closed ? `We're closed` : `We're fully booked`} on ${sayDate(/** @type {string} */ (first.input.date))}, I'm afraid. The next day I have is ${sayDate(day)}, at ${listTimes(options)}${withStaff}.`;
  else if (st.time)
    lead = `${sayTime(st.time)} is taken that day${withStaff}. The closest times I have are ${listTimes(options)}.`;
  else lead = `For a ${plainService(svc)} on ${sayDate(day)}${withStaff}, I have ${listTimes(options)}.`;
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
/**
 * The receptionist's next step in a live call.
 * @param {ClaudeRequest} body
 * @returns {SampleOutput}
 */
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
    /** @type {SampleToolInput} */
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
    // A booking that went through always comes back with its details.
    const b = /** @type {NonNullable<SampleToolResult['booking']>} */ (lastBooked.result.booking);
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
    const svc = /** @type {Service} */ (serviceById(parseService(t)));
    return {
      text: `Our ${plainService(svc)} is ${money(svc.price)} and takes ${svc.minutes} minutes. Would you like me to check a time for you?`,
    };
  }
  return {
    text: "I'm not completely sure about that one, so I'd rather not guess. I can take a message and have the front desk call you back, or help you book an appointment. Which would you prefer?",
  };
}

/**
 * @param {ClaudeRequest} body
 * @returns {SampleOutput}
 */
function respond(body) {
  const format = body && body.output_config && body.output_config.format;
  if (format && format.type === 'json_schema') return { json: callNotes(body) };
  return callReply(body || {});
}

module.exports = { respond };
