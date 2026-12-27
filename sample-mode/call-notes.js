// Sample-mode call notes: after a call ends, the transcript is turned into the summary, outcome and
// follow-up the real model would write.
const business = require('../business.json');
const { textOfContent, sayTime, sayDate } = require('./helpers');
const {
  parseName,
  parseService,
  serviceById,
  plainService,
  parseDate,
  parsePeriod,
  parseTime,
  healthNote,
  parseNumber,
} = require('./understanding');

// ---------- call notes ----------
/**
 * The call notes for a finished call, from the transcript in the request.
 * @param {ClaudeRequest} body  the call_summary request agent.js sends
 * @returns {CallSummary}
 */
function callNotes(body) {
  const transcript = textOfContent((body.messages || [])[0] && body.messages[0].content);
  const actions = ((/Actions the receptionist took: ([^\n]*)/.exec(String(body.system || '')) || [])[1] || '').replace(
    /\.$/,
    '',
  );
  const lines = transcript
    .split('\n')
    .slice(1)
    .flatMap((l) => {
      const m = /^(\w+): (.*)$/.exec(l);
      return m ? [{ who: m[1] === 'Caller' ? 'caller' : 'agent', text: m[2] }] : [];
    });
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
    reason = svc ? `Book a ${plainService(/** @type {Service} */ (serviceById(svc)))}` : 'Booking enquiry';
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
        `${who} asked about booking${svc ? ` a ${plainService(/** @type {Service} */ (serviceById(svc)))}` : ''} but did not confirm a time.`,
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

module.exports = { callNotes };
