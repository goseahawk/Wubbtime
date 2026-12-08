// Finds when the whole band is free. Pure functions with no page code, so the
// browser and the tests run exactly the same logic.
//
// Dates are 'YYYY-MM-DD' strings on the band's clock (band.timeZone, Eastern
// Time), whatever time zone a phone is set to. A time of day is a number of
// minutes after midnight (0–1440). In the saved data a free time is
// written 'HH:MM-HH:MM', for example '18:00-22:00'.

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' for a Date, in local time. */
export function isoDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A Date at local noon, which keeps day arithmetic clear of daylight-saving changes. */
export function dateFromISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(iso, days) {
  const date = dateFromISO(iso);
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

export function daysBetween(from, to) {
  return Math.round((dateFromISO(to) - dateFromISO(from)) / 86_400_000);
}

/** The `count` dates starting with `first`. */
export function datesFrom(first, count) {
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

const clocks = new Map();
function clockFormat(timeZone) {
  if (!clocks.has(timeZone)) {
    const options = { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
    clocks.set(timeZone, new Intl.DateTimeFormat('en-US', options));
  }
  return clocks.get(timeZone);
}

/** What clocks in `timeZone` show at `instant`: the date ('YYYY-MM-DD') and the minutes after midnight. */
export function clockIn(timeZone, instant = new Date()) {
  const part = {};
  for (const { type, value } of clockFormat(timeZone).formatToParts(instant)) part[type] = value;
  return { date: `${part.year}-${part.month}-${part.day}`, minutes: (Number(part.hour) % 24) * 60 + Number(part.minute) };
}

/** The moment when clocks in `timeZone` show `minutes` after midnight on `date`. */
export function instantIn(timeZone, date, minutes) {
  const [y, m, d] = date.split('-').map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minutes);
  // Start as if the zone were UTC, then shift by however far off its clocks are (twice, in case that
  // crosses a daylight-saving change).
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const shown = clockIn(timeZone, new Date(guess));
    const [sy, sm, sd] = shown.date.split('-').map(Number);
    guess += wanted - Date.UTC(sy, sm - 1, sd, 0, shown.minutes);
  }
  return new Date(guess);
}

export function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

export function toHHMM(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** '18:00-22:00' → [1080, 1320] */
export function parseRange(text) {
  const [start, end] = String(text).split('-');
  return [toMinutes(start), toMinutes(end)];
}

/** [1080, 1320] → '18:00-22:00' */
export function rangeText([start, end]) {
  return `${toHHMM(start)}-${toHHMM(end)}`;
}

/** 1080 → '6 PM', 1110 → '6:30 PM', 1440 → 'midnight'. With hour12 false: '18:00', '24:00'. */
export function formatTime(minutes, hour12 = true) {
  if (!hour12) return toHHMM(minutes);
  if (minutes === 24 * 60) return 'midnight';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 || 12}${m ? `:${pad(m)}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

export function formatSpan(start, end, hour12 = true) {
  return `${formatTime(start, hour12)} – ${formatTime(end, hour12)}`;
}

/** Where everyone in `people` is free on `date`: {start, end}, or null if they never overlap. */
function overlap(people, date) {
  let start = 0;
  let end = 24 * 60;
  for (const person of people) {
    const text = person.free[date];
    if (!text) return null;
    const [s, e] = parseRange(text);
    if (!(e > s)) return null; // an unreadable time (say, from a hand edit) counts as busy
    start = Math.max(start, s);
    end = Math.min(end, e);
  }
  return end > start ? { start, end } : null;
}

/** Every way to pick `size` of `items`, keeping their order. */
function* groupsOf(size, items, from = 0, picked = []) {
  if (picked.length === size) {
    yield picked;
    return;
  }
  for (let i = from; i <= items.length - (size - picked.length); i++) {
    yield* groupsOf(size, items, i + 1, [...picked, items[i]]);
  }
}

const MAX_DAYS_CHECKED = 92;

/**
 * Works out the next rehearsal from everyone's saved times.
 *
 * Each member's saved entry says which dates they answered for (answeredFrom to
 * answeredTo) and when they are free on them; a date they answered for but did
 * not mark free means busy. Returns one of three states:
 *   'waiting'   someone hasn't picked times yet, or theirs are all in the past;
 *               `soFar` has the days that work for everyone who has answered
 *   'scheduled' `next` is the first time everyone is free for band.minHours
 *   'nomatch'   everyone answered but no time works; `nearMisses` has the closest
 */
export function findRehearsal(data, band, now = new Date()) {
  const minLength = Math.round(band.minHours * 60);
  const { date: today, minutes: nowMinutes } = clockIn(band.timeZone, now);
  const saved = (data && data.members) || {};

  const people = band.members.map((name) => {
    const entry = saved[name];
    const answered = Boolean(entry && entry.answeredFrom && entry.answeredTo);
    return {
      name,
      status: !answered ? 'new' : entry.answeredTo < today ? 'expired' : 'ok',
      updated: (entry && entry.updated) || null,
      answeredFrom: answered ? entry.answeredFrom : null,
      answeredTo: answered ? entry.answeredTo : null,
      free: (entry && entry.free) || {},
    };
  });

  const result = {
    today,
    people,
    waitingOn: people.filter((p) => p.status !== 'ok').map((p) => p.name),
    checkedThrough: null,
    matches: [],
    next: null,
    nearMisses: [],
    needMoreDates: [],
    soFar: null,
  };

  // A time today only counts if it hasn't started yet.
  const upcoming = (date, slot) => date > today || slot.start > nowMinutes;

  // The dates everyone in `group` has answered for, and the times they're all free long enough.
  const search = (group) => {
    const lastCommon = group.reduce((min, p) => (p.answeredTo < min ? p.answeredTo : min), group[0].answeredTo);
    const dates = [];
    for (let date = today; date <= lastCommon && dates.length < MAX_DAYS_CHECKED; date = addDays(date, 1)) {
      if (group.every((p) => p.answeredFrom <= date)) dates.push(date);
    }
    const matches = [];
    for (const date of dates) {
      const slot = overlap(group, date);
      if (slot && slot.end - slot.start >= minLength && upcoming(date, slot)) matches.push({ date, ...slot });
    }
    return { lastCommon, dates, matches };
  };

  if (result.waitingOn.length || !people.length) {
    // Not final, but show what works for the people who have answered.
    const answered = people.filter((p) => p.status === 'ok');
    if (answered.length) {
      const { lastCommon, matches } = search(answered);
      result.soFar = { names: answered.map((p) => p.name), checkedThrough: lastCommon, matches };
    }
    return { ...result, state: 'waiting' };
  }

  const { lastCommon, dates, matches } = search(people);
  result.checkedThrough = lastCommon;
  result.matches = matches;
  if (matches.length) return { ...result, next: matches[0], state: 'scheduled' };

  // Nothing works for everyone. For each date, find the closest thing: everyone
  // together but for less time, or else the biggest group (all but one or two).
  const n = people.length;
  for (const date of dates) {
    const free = people.filter((p) => p.free[date]);
    let best = null;
    const everyone = free.length === n ? overlap(people, date) : null;
    if (everyone && everyone.end - everyone.start >= minLength / 2 && upcoming(date, everyone)) {
      best = { date, ...everyone, missing: [] };
    }
    for (let size = Math.min(free.length, n - 1); !best && size >= Math.max(1, n - 2); size--) {
      for (const group of groupsOf(size, free)) {
        const slot = overlap(group, date);
        if (!slot || slot.end - slot.start < minLength || !upcoming(date, slot)) continue;
        if (!best || slot.end - slot.start > best.end - best.start) {
          best = { date, ...slot, missing: people.filter((p) => !group.includes(p)).map((p) => p.name) };
        }
      }
    }
    if (best) result.nearMisses.push(best);
  }
  result.nearMisses.sort((a, b) => a.missing.length - b.missing.length || (a.date < b.date ? -1 : 1));
  result.nearMisses.splice(3);

  // If someone's answers stop soon, more dates from them could turn up a match.
  if (daysBetween(today, lastCommon) < 6) {
    result.needMoreDates = people.filter((p) => p.answeredTo === lastCommon).map((p) => p.name);
  }
  return { ...result, state: 'nomatch' };
}
