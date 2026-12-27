// Opening hours, dates and free appointment slots for the phone receptionist, all in the spa's
// timezone (business.json).
const business = require('./business.json');
const { db } = require('./state');

// ---------- Time helpers (all in the spa's timezone) ----------
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const spoken = (t) => {
  const m = toMin(t);
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

function nowLocal() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: business.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const weekdayOf = (date) => DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

const prettyDate = (date) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-JM', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

function findService(idOrName = '') {
  const q = String(idOrName).toLowerCase().trim();
  if (!q) return undefined;
  return (
    business.services.find((s) => s.id === q || s.name.toLowerCase() === q) ||
    business.services.find((s) => s.name.toLowerCase().includes(q) || q.includes(s.id))
  );
}

function staffBusy(name, date, start, minutes) {
  return db.data.bookings.some(
    (b) =>
      b.status === 'confirmed' &&
      b.staff === name &&
      b.date === date &&
      start < b.startMin + b.minutes &&
      b.startMin < start + minutes,
  );
}

function freeSlots(date, service, staffName) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return { error: 'Date must be YYYY-MM-DD.' };
  const now = nowLocal();
  if (date < now.date) return { error: 'That date is in the past.' };
  const hours = business.hours[weekdayOf(date)];
  if (!hours) return { date, closed: true, note: `Closed on ${prettyDate(date)}.` };
  const people = staffName
    ? business.staff.filter((s) => s.name.toLowerCase() === String(staffName).toLowerCase()).map((s) => s.name)
    : business.staff.map((s) => s.name);
  if (!people.length)
    return { error: `No team member named ${staffName}. Team: ${business.staff.map((s) => s.name).join(', ')}` };
  const slots = [];
  for (let t = toMin(hours[0]); t + service.minutes <= toMin(hours[1]); t += business.slotMinutes) {
    if (date === now.date && t <= now.minutes + 60) continue; // one hour notice for same-day bookings
    const free = people.filter((p) => !staffBusy(p, date, t, service.minutes));
    if (free.length) slots.push({ time: toTime(t), spoken: spoken(toTime(t)), staff: free });
  }
  return { date, day: prettyDate(date), service: service.name, open: hours.map(spoken).join(' to '), slots };
}

module.exports = { DAYS, toMin, toTime, spoken, nowLocal, weekdayOf, prettyDate, findService, staffBusy, freeSlots };
