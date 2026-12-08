// The shape of data/availability.json, and checks on what the page sends.
//
// {
//   "members": {
//     "Kirk": {
//       "updated": "2026-12-07T18:30:00Z",
//       "answeredFrom": "2026-12-07",          the dates Kirk was asked about
//       "answeredTo": "2026-12-20",
//       "free": { "2026-12-10": "18:00-22:00" } every other date in between is busy
//     },
//     "Matt": null                             hasn't picked times yet
//   }
// }

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (message) => new HttpError(400, message);
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RANGE = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;
const MAX_SPAN_DAYS = 62;

function dayNumber(text) {
  const m = typeof text === 'string' && DATE.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const time = Date.UTC(y, mo - 1, d);
  const check = new Date(time);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return time / 86_400_000;
}

function minutes(h, m) {
  const hours = Number(h);
  const mins = Number(m);
  if (mins > 59 || hours > 24 || (hours === 24 && mins !== 0)) return null;
  return hours * 60 + mins;
}

/** Checks a save from the page and returns a clean copy, or throws a 400 error. */
export function validateUpdate(body, members, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Send a JSON object.');
  const { name, answeredFrom, answeredTo, free } = body;
  if (!members.includes(name)) throw bad(`"${name}" isn't in the band.`);

  const first = dayNumber(answeredFrom);
  const last = dayNumber(answeredTo);
  if (first === null || last === null || last < first) throw bad('answeredFrom and answeredTo must be dates (YYYY-MM-DD), in order.');
  if (last - first > MAX_SPAN_DAYS) throw bad(`Answer at most ${MAX_SPAN_DAYS} days at a time.`);
  // The page starts from today on the band's clock (Eastern Time), which can be
  // a day off from the server's (UTC), but never by more than this.
  const serverToday = Math.floor(now.getTime() / 86_400_000);
  if (Math.abs(first - serverToday) > 3) throw bad("The dates don't start today. Check the date on your phone.");

  if (!free || typeof free !== 'object' || Array.isArray(free)) throw bad('free must be an object of date → "HH:MM-HH:MM".');
  const clean = {};
  for (const date of Object.keys(free).sort()) {
    const day = dayNumber(date);
    if (day === null || day < first || day > last) throw bad(`${date} is outside the dates you answered for.`);
    const m = typeof free[date] === 'string' && RANGE.exec(free[date]);
    const start = m && minutes(m[1], m[2]);
    const end = m && minutes(m[3], m[4]);
    if (start === null || end === null || !m || end <= start) throw bad(`The time on ${date} should look like 18:00-22:00.`);
    clean[date] = free[date];
  }
  return { name, answeredFrom, answeredTo, free: clean };
}

/** The data with every band member listed in band order (null for anyone who hasn't answered). */
export function normalize(data, members) {
  const saved = (data && typeof data.members === 'object' && data.members) || {};
  const out = {};
  for (const name of members) out[name] = saved[name] ?? null;
  // Keep entries for names no longer in the band, so editing the config never deletes data.
  for (const [name, entry] of Object.entries(saved)) if (!(name in out)) out[name] = entry;
  return { members: out };
}

/** Returns new data with one member's answers replaced. */
export function applyUpdate(data, update, members, now = new Date()) {
  const next = normalize(data, members);
  next.members[update.name] = {
    updated: now.toISOString().replace(/\.\d+Z$/, 'Z'),
    answeredFrom: update.answeredFrom,
    answeredTo: update.answeredTo,
    free: update.free,
  };
  return next;
}

export function commitMessage(update) {
  const total = Math.round((dayNumber(update.answeredTo) - dayNumber(update.answeredFrom)) + 1);
  const count = Object.keys(update.free).length;
  return `${update.name} updated their times (free ${count} of ${total} days)`;
}
