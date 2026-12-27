// Built-in sample calls, bookings and messages for the owner view, so it shows something on a first
// visit (SAMPLE_DATA=0 turns them off), and tidying of older call logs.
const business = require('./business.json');
const { db, GREETING } = require('./state');
const { toMin, prettyDate, nowLocal, weekdayOf } = require('./scheduling');

// Call logs written before the idle fix could show "Hung up · 64 min" for a tab that was simply
// closed. Show those the way they happened: duration up to the last word, and "No answer" when
// the caller never spoke.
/**
 * @template {CallLog | null | undefined} L
 * @param {L} c
 * @returns {L}
 */
function tidyLog(c) {
  if (!c || !Array.isArray(c.transcript) || !c.startedAt) return c;
  const start = Date.parse(c.startedAt);
  const last = Math.max(start, ...c.transcript.map((t) => Date.parse(t.at)).filter(Number.isFinite));
  const maxSeconds = Math.round((last - start) / 1000) + 5 * 60;
  if (!(c.seconds > maxSeconds)) return c;
  const out = { ...c, seconds: Math.max(0, Math.round((last - start) / 1000)), endedAt: new Date(last).toISOString() };
  if (!c.turns)
    Object.assign(out, {
      outcome: 'no_answer',
      reason: 'No answer',
      summary: 'The line opened and Ava greeted the caller, but nobody spoke. The call was closed automatically.',
    });
  return out;
}

// ---------- Sample front desk data ----------
// The front desk always holds a few realistic sample calls, bookings and messages (sample: true), so a
// first visit never lands on empty tabs. Fixed ids keep it idempotent across instances. Sample bookings
// move to the next open days as soon as one has gone by, and the sample calls and messages are re-dated
// once a day so they always read as today's. SAMPLE_DATA=0 turns this off.
/**
 * The next `count` days the spa is open, after today (YYYY-MM-DD).
 * @param {number} count
 */
function nextOpenDays(count) {
  /** @type {string[]} */
  const out = [];
  let d = nowLocal().date;
  for (let i = 0; i < 14 && out.length < count; i += 1) {
    d = new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
    if (business.hours[weekdayOf(d)]) out.push(d);
  }
  return out;
}

/**
 * @param {Booking} b
 * @param {{ date: string, minutes: number }} [now]
 */
function isUpcoming(b, now = nowLocal()) {
  if (b.status !== 'confirmed') return false;
  const start = Number.isFinite(b.startMin) ? b.startMin : toMin(b.time || '00:00');
  return b.date > now.date || (b.date === now.date && start > now.minutes);
}

function ensureSampleData() {
  if (process.env.SAMPLE_DATA === '0') return;
  const data = db.data;
  /** @param {number} m  minutes */
  const ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
  const now = nowLocal();
  const [d1, d2] = nextOpenDays(2);
  const sampleIds = ['CS-5EED03', 'CS-5EED02', 'CS-5EED01'];
  if (
    sampleIds.some((id) => {
      const b = data.bookings.find((x) => x.id === id);
      return !b || !isUpcoming(b, now);
    })
  ) {
    const samples = [
      {
        id: 'CS-5EED03',
        customer: 'Nadine Grant',
        phone: '+1 876 555 3317',
        service: 'manipedi',
        date: d2,
        time: '15:00',
        staff: 'Keisha',
        notes: 'Birthday treat. Prefers a nude polish.',
      },
      {
        id: 'CS-5EED02',
        customer: 'Kevin Bailey',
        phone: '+1 876 555 2290',
        service: 'deep60',
        date: d1,
        time: '16:00',
        staff: 'Tamara',
        notes: 'Lower back tightness from football, wants firm pressure.',
      },
      {
        id: 'CS-5EED01',
        customer: 'Alicia Thompson',
        phone: '+1 876 555 8124',
        service: 'massage60',
        date: d1,
        time: '11:00',
        staff: 'Andre',
        notes: 'Pregnant (second trimester): wants the prenatal option.',
      },
    ];
    for (const s of samples) {
      // Every sample uses a service id from business.json.
      const svc = /** @type {Service} */ (business.services.find((x) => x.id === s.service));
      /** @type {Omit<Booking, 'id' | 'createdAt'>} */
      const fields = {
        status: 'confirmed',
        customer: s.customer,
        phone: s.phone,
        service: svc.name,
        price: svc.price,
        minutes: svc.minutes,
        date: s.date,
        time: s.time,
        startMin: toMin(s.time),
        staff: s.staff,
        notes: s.notes,
        callId: 'sample',
        sample: true,
      };
      const existing = data.bookings.find((b) => b.id === s.id);
      if (existing) Object.assign(existing, fields);
      else db.push('bookings', { id: s.id, ...fields, createdAt: ago(93) }, 300);
    }
  }
  // Re-date the sample calls and messages once they are more than a day old.
  /**
   * True when a sample message or call is missing or more than 20 hours old.
   * @param {string} id
   * @param {'messages' | 'calls'} list
   */
  const stale = (id, list) => {
    /** @type {({ id: string, createdAt?: string, endedAt?: string })[]} */
    const items = data[list];
    const x = items.find((i) => i.id === id);
    return !x || Date.now() - Date.parse(String(x.createdAt || x.endedAt)) > 20 * 3600e3;
  };
  if (stale('sample-msg-1', 'messages')) {
    data.messages = data.messages.filter((m) => !m.sample);
    db.push('messages', {
      id: 'sample-msg-1',
      name: 'Rochelle Brown',
      phone: '+1 876 555 6650',
      reason:
        'Bridal or group package quote for Saturday 13 February (6 people). Wants massages and mani-pedis for the bridal party the morning of the wedding.',
      urgency: 'normal',
      callId: 'sample-call-2',
      createdAt: ago(190),
      sample: true,
    });
    db.push('messages', {
      id: 'sample-msg-2',
      name: 'Marcus Reid',
      phone: '+1 876 555 4021',
      reason: 'Couples massage booking for his anniversary this Friday evening. Asked for Andre and Tamara together.',
      urgency: 'normal',
      callId: 'sample-call-3',
      createdAt: ago(48),
      sample: true,
    });
  }
  if (stale('sample-call-3', 'calls')) {
    data.calls = data.calls.filter((c) => !c.sample);
    /** @param {number} m  minutes ago @param {number} [s]  seconds after that */
    const at = (m, s = 0) => new Date(Date.now() - m * 60e3 + s * 1000).toISOString();
    /**
     * A sample call log.
     * @param {string} id
     * @param {number} minsAgo
     * @param {number} seconds
     * @param {Omit<CallLog, 'id' | 'via' | 'startedAt' | 'endedAt' | 'seconds' | 'turns' | 'transcript'>} fields
     * @param {['agent' | 'caller', string][]} lines
     * @returns {CallLog}
     */
    const log = (id, minsAgo, seconds, fields, lines) => ({
      id,
      via: 'browser',
      startedAt: at(minsAgo),
      endedAt: at(minsAgo, seconds),
      seconds,
      turns: lines.filter((l) => l[0] === 'caller').length,
      sample: true,
      ...fields,
      transcript: lines.map(([who, text], i) => ({
        who,
        text,
        at: at(minsAgo, Math.round((seconds * i) / lines.length)),
      })),
    });
    db.push(
      'calls',
      log(
        'sample-call-1',
        95,
        142,
        {
          caller: '+1 876 555 8124',
          caller_name: 'Alicia Thompson',
          reason: 'Book a Swedish massage',
          outcome: 'booked',
          summary: `Alicia booked a prenatal Swedish massage with Andre for ${d1 ? prettyDate(d1) : 'tomorrow'} at 11 AM. She is in her second trimester; noted for the therapist.`,
          follow_up: 'Have the prenatal set-up ready and check the health form on arrival.',
          sentiment: 'positive',
        },
        [
          ['agent', GREETING],
          ['caller', "Hi, I'd like to book a massage. I'm pregnant, is that okay?"],
          ['agent', 'Congratulations! Yes, we have a prenatal massage option on request. Which day would suit you?'],
          ['caller', 'Tomorrow morning if possible, my name is Alicia Thompson.'],
          ['agent', 'Tomorrow I have 10 AM, 11 AM or 11:30 AM. Would one of those work for you?'],
          ['caller', '11 is perfect.'],
          [
            'agent',
            "Just to confirm, that's a prenatal Swedish massage tomorrow at 11 AM with Andre, under the name Alicia Thompson, and I'll use the number ending in 8 1 2 4. Shall I book that?",
          ],
          ['caller', 'Yes please.'],
          [
            'agent',
            "You're all set, Alicia. That's 9,500 Jamaican dollars, paid at the spa. Please arrive 10 minutes early to fill in a short health form. Is there anything else I can help you with?",
          ],
          ['caller', "No, that's all. Thank you!"],
          ['agent', 'Thank you for calling Coral Bay Day Spa, Alicia. Have a lovely day!'],
        ],
      ),
    );
    db.push(
      'calls',
      log(
        'sample-call-2',
        192,
        98,
        {
          caller: '+1 876 555 6650',
          caller_name: 'Rochelle Brown',
          reason: 'Group or bridal package',
          outcome: 'message_taken',
          summary:
            'Rochelle wants massages and mani-pedis for a bridal party of 6 on the morning of Saturday 13 February. Ava took a message for a quote.',
          follow_up: 'Manager to call Rochelle on +1 876 555 6650 with a bridal package quote.',
          sentiment: 'positive',
        },
        [
          ['agent', GREETING],
          [
            'caller',
            "Hi! I'm getting married in February and I want to bring my bridesmaids in. Do you do bridal packages?",
          ],
          [
            'agent',
            "Congratulations! We'd love to host your group. The manager calls back with a quote. May I have your name, and what date and how many people?",
          ],
          ['caller', "It's Rochelle Brown, Saturday the 13th of February, six of us, massages and mani-pedis."],
          [
            'agent',
            "Thank you, Rochelle. I've passed your message to the front desk, and they'll call you back on the number ending in 6 6 5 0, today if it's before 5 PM. Is there anything else I can help with?",
          ],
          ['caller', 'No, that is great, bye!'],
          ['agent', 'Thank you for calling Coral Bay Day Spa, Rochelle. Have a lovely day!'],
        ],
      ),
    );
    db.push(
      'calls',
      log(
        'sample-call-3',
        50,
        61,
        {
          caller: '+1 876 555 4021',
          caller_name: 'Marcus Reid',
          reason: 'Couples massage enquiry',
          outcome: 'message_taken',
          summary:
            'Marcus asked for a couples massage on Friday evening for his anniversary. Couples sessions are arranged by the front desk, so Ava took a message.',
          follow_up: 'Call Marcus back on +1 876 555 4021 to arrange Andre and Tamara for Friday evening.',
          sentiment: 'neutral',
        },
        [
          ['agent', GREETING],
          ['caller', 'Can I book a couples massage for me and my wife this Friday evening? It is our anniversary.'],
          [
            'agent',
            "Happy anniversary! Couples massages are with Andre and Tamara together, and the front desk arranges those personally. May I have your name, and is the number you're calling from the best one to reach you?",
          ],
          ['caller', 'Marcus Reid, and yes this number is fine.'],
          [
            'agent',
            "Thank you, Marcus. I've passed your message to the front desk, and they'll call you back on the number ending in 4 0 2 1, today if it's before 5 PM. Is there anything else I can help with?",
          ],
          ['caller', 'No thanks.'],
          ['agent', 'Thanks for calling, Marcus. We look forward to seeing you. Goodbye!'],
        ],
      ),
    );
  }
}

module.exports = { tidyLog, nextOpenDays, isUpcoming, ensureSampleData };
