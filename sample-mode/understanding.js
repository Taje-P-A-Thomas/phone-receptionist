// Understanding what a caller says in sample mode (speech, so it is forgiving): dates, times,
// services, staff, names, phone numbers, health notes, and yes / no / goodbye.
const business = require('../business.json');
const { addDays, MONTHS, DAY_RX, dow, DAY_NAMES, toTime, toMin, cap } = require('./helpers');

// ---------- understanding the caller (speech, so be forgiving) ----------
/**
 * A date the caller named ("Saturday", "27 Dec", "tomorrow"...), as YYYY-MM-DD, or null.
 * @param {unknown} text
 * @param {string} today  YYYY-MM-DD at the spa
 * @returns {string | null}
 */
function parseDate(text, today) {
  const t = ` ${String(text).toLowerCase()} `;
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (/day after tomorrow/.test(t)) return addDays(today, 2);
  if (/\b(tomorrow|tmrw)\b/.test(t)) return addDays(today, 1);
  if (/\b(today|tonight|this (morning|afternoon|evening)|later today)\b/.test(t)) return today;
  const year = Number(today.slice(0, 4));
  /** @param {number} day @param {number} mon  0 = January */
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

/** @type {Record<string, number>} */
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

/**
 * A time the caller named, as HH:MM (24-hour), or null.
 * @param {unknown} text
 * @returns {string | null}
 */
function parseTime(text) {
  let t = String(text)
    .toLowerCase()
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(thirty|o'?clock|am|pm|a\.m\.|p\.m\.|in the))/g,
      (w) => String(WORD_NUM[w]),
    );
  t = t.replace(/\b(\d{1,2})\s+thirty\b/g, '$1:30').replace(/half past (\d{1,2})/g, '$1:30');
  if (/\b(noon|midday|12 ?o'?clock)\b/.test(t)) return '12:00';
  /** @type {number | undefined} */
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

/** "morning", "lunch", "afternoon", "evening" or "". @param {unknown} text */
function parsePeriod(text) {
  const t = String(text).toLowerCase();
  if (/\bmorning\b|\bearly\b/.test(t)) return 'morning';
  if (/\blunch\b/.test(t)) return 'lunch';
  if (/\bafternoon\b/.test(t)) return 'afternoon';
  if (/\bevening\b|\bafter work\b|\blate\b/.test(t)) return 'evening';
  return '';
}

/** @param {string} time  HH:MM @param {string} p  a period from parsePeriod */
const inPeriod = (time, p) => {
  const m = toMin(time);
  if (p === 'morning') return m < 12 * 60;
  if (p === 'lunch') return m >= 11 * 60 + 30 && m < 14 * 60;
  if (p === 'afternoon') return m >= 12 * 60 && m < 17 * 60;
  if (p === 'evening') return m >= 16 * 60;
  return true;
};

/** The id of the treatment the caller named, or "". @param {unknown} text */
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

/** @param {unknown} id */
const serviceById = (id) => business.services.find((s) => s.id === id);

/** The team member who usually does a treatment, by service id. @type {Record<string, string>} */
const SPECIALIST = {
  facial: 'Keisha',
  mani: 'Keisha',
  pedi: 'Keisha',
  manipedi: 'Keisha',
  deep60: 'Tamara',
  stone90: 'Andre',
};

/** A service's name as said in a sentence ("Swedish massage"). @param {{ name: string }} svc */
const plainService = (svc) =>
  svc.name
    .replace(/\s*\(\d+ min\)/, '')
    .replace(/^./, (c) => c.toLowerCase())
    .replace('swedish', 'Swedish');

/** The team member the caller asked for, or "". @param {unknown} text */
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

/** Up to two words of a name, stopping at a word that is not a name. @param {unknown} raw */
function cleanName(raw) {
  /** @type {string[]} */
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

/**
 * The caller's name, if the turn gives one ("my name is...", or the whole answer after we asked).
 * @param {string} text
 * @param {boolean} askedForName
 */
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

/** A Jamaican phone number in the text, or "". @param {string} text */
function parseNumber(text) {
  const m = /(\+?1?[\s.-]?\(?876\)?[\s.-]?\d{3}[\s.-]?\d{4}|\b\d{3}[\s.-]\d{4}\b)/.exec(text);
  return m ? m[1].trim() : '';
}

/** Notes for the therapist (pregnancy, back pain, an occasion...). @param {string} text */
function healthNote(text) {
  const t = String(text).toLowerCase();
  /** @type {string[]} */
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

module.exports = {
  parseDate,
  WORD_NUM,
  parseTime,
  parsePeriod,
  inPeriod,
  parseService,
  serviceById,
  SPECIALIST,
  plainService,
  parseStaff,
  NOT_NAMES,
  cleanName,
  parseName,
  parseNumber,
  healthNote,
  AFFIRM,
  NEGATE,
  GOODBYE,
};
