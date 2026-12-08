// The page: pick who you are, mark the days you're free, see the next rehearsal.

import band from './band.config.js';
import {
  addDays,
  clockIn,
  dateFromISO,
  datesFrom,
  daysBetween,
  findRehearsal,
  formatSpan,
  formatTime,
  instantIn,
  parseRange,
  rangeText,
} from './schedule.js';

const API = 'api/availability';
const FIRST = 8 * 60; // earliest choice in the time menus: 8 AM
const LAST = 24 * 60; // latest: midnight
const STEP = 30;
const DEFAULT_RANGE = [18 * 60, 22 * 60]; // 6–10 PM for the first day someone picks
const COLORS = ['#e8590c', '#2f9e44', '#1c7ed6', '#9c36b5', '#d6336c', '#0c8599', '#f08c00'];
const ME_KEY = 'band-rehearsal:me';

const hour12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
const dateFormat = (options) => {
  const format = new Intl.DateTimeFormat(undefined, options);
  return (iso) => format.format(dateFromISO(iso));
};
const longDay = dateFormat({ weekday: 'long', month: 'long', day: 'numeric' });
const longDayParts = (date) => new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).formatToParts(date);
const shortDay = dateFormat({ weekday: 'short', month: 'short', day: 'numeric' });
const weekdayShort = dateFormat({ weekday: 'short' });
const weekdayLong = dateFormat({ weekday: 'long' });
const monthDay = dateFormat({ month: 'short', day: 'numeric' });
const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const time = (minutes) => formatTime(minutes, hour12);
const span = (start, end) => formatSpan(start, end, hour12);
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** The band's time zone by name: "ET" (shortGeneric) or "Eastern Time" (longGeneric). */
function zoneName(style) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: band.timeZone, timeZoneName: style }).formatToParts(new Date());
    return parts.find((part) => part.type === 'timeZoneName')?.value || '';
  } catch {
    return ''; // an older browser without these names
  }
}
const ZONE = zoneName('shortGeneric');
const ZONE_NAME = zoneName('longGeneric');
/** Today's date on the band's clock. */
const bandToday = () => clockIn(band.timeZone).date;

const app = document.getElementById('app');
const state = { data: null, error: null, form: null, message: null };
let cameFromHome = false;
let restoringHash = false;

// ---------- Tiny DOM helper ----------

const PROPS = new Set(['checked', 'value', 'disabled']);

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (PROPS.has(key)) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false && c !== ''));
  return el;
}

const icon = (name) => {
  const paths = {
    check: 'M5 12.5l4.2 4.2L19 7',
    calendar: 'M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
};

const avatar = (name) =>
  h('span', { class: 'avatar', style: `--c: ${COLORS[band.members.indexOf(name) % COLORS.length]}`, 'aria-hidden': 'true' }, name.charAt(0));

const names = (list) => listFormat.format(list);

function remembered() {
  try {
    return localStorage.getItem(ME_KEY);
  } catch {
    return null;
  }
}

// ---------- Loading and saving ----------

async function load() {
  try {
    const res = await fetch(API, { cache: 'no-store', headers: { Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || !body.members) throw new Error((body && body.error) || `The server answered ${res.status}.`);
    state.data = body;
    state.error = null;
  } catch (err) {
    state.error = err instanceof TypeError ? 'Check your internet connection and try again.' : err.message;
  }
  // Don't redraw a form someone is filling in.
  if (!state.form) show();
}

async function save(button) {
  const form = state.form;
  const free = {};
  for (const date of form.dates) if (form.days[date].free) free[date] = rangeText(form.days[date].range);
  const count = Object.keys(free).length;
  if (!count && !confirm(`You didn't pick any days. Save that you're busy for the next ${period()}?`)) return;

  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name: form.name, answeredFrom: form.dates[0], answeredTo: form.dates.at(-1), free }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || !body.members) throw new Error((body && body.error) || `The server answered ${res.status}.`);
    state.data = body;
    state.error = null;
    try {
      localStorage.setItem(ME_KEY, form.name);
    } catch {
      // Private browsing; remembering who you are is only a nicety.
    }
    form.dirty = false;
    state.message = `Saved! Thanks, ${form.name}.`; // shown once the home page is back
    goHome();
  } catch (err) {
    const message = err instanceof TypeError ? 'Check your internet connection and try again.' : err.message;
    toast(`Couldn't save. ${message}`, 'error');
    button.disabled = false;
    button.textContent = 'Save my times';
  }
}

// ---------- Navigation: '#Kirk' is Kirk's page, no hash is the home page ----------

function memberFromHash() {
  let name;
  try {
    name = decodeURIComponent(location.hash.slice(1));
  } catch {
    return null;
  }
  return band.members.includes(name) ? name : null;
}

function show() {
  const name = memberFromHash();
  if (name) {
    openForm(name);
  } else {
    state.form = null;
    cameFromHome = false;
    renderHome();
  }
}

window.addEventListener('hashchange', () => {
  if (restoringHash) {
    restoringHash = false;
    return;
  }
  const form = state.form;
  if (form && form.dirty && form.name !== memberFromHash() && !confirm('Leave without saving your times?')) {
    restoringHash = true;
    location.hash = encodeURIComponent(form.name);
    return;
  }
  show();
});

function goHome(event) {
  if (event) event.preventDefault();
  if (state.form && state.form.dirty && !confirm('Leave without saving your times?')) return;
  state.form = null;
  if (cameFromHome) {
    history.back(); // the hashchange that follows shows the home page
  } else {
    history.replaceState(null, '', location.pathname + location.search);
    show();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !state.form) load();
});

// ---------- Home page ----------

function renderHome() {
  const result = state.data ? findRehearsal(state.data, band) : null;
  const me = remembered();
  document.title = band.title;
  document.body.classList.remove('has-savebar');
  app.replaceChildren(
    h(
      'main',
      { class: 'page home' },
      h('header', { class: 'brand' }, h('img', { class: 'logo', src: 'icon.svg', alt: '' }), band.title),
      nextRehearsal(result),
      h(
        'section',
        { class: 'who', 'aria-labelledby': 'who-title' },
        h('h1', { id: 'who-title' }, 'Who are you?'),
        h('ul', { class: 'names' }, band.members.map((name) => h('li', {}, nameButton(name, result, name === me)))),
      ),
      footer(),
    ),
  );
  if (state.message) {
    toast(state.message);
    state.message = null;
  }
}

function nextRehearsal(result) {
  const label = h('p', { class: 'card-label' }, 'Next rehearsal');

  if (!result && state.error) {
    return h(
      'section',
      { class: 'card next problem', role: 'alert' },
      label,
      h('p', { class: 'card-title' }, "Couldn't load the schedule"),
      h('p', { class: 'card-text' }, state.error),
      h('button', { class: 'button secondary', type: 'button', onclick: retry }, 'Try again'),
    );
  }
  if (!result) {
    return h('section', { class: 'card next loading', 'aria-busy': 'true' }, label, h('p', { class: 'card-title' }, "Checking everyone's times…"));
  }

  if (result.state === 'waiting') {
    const { soFar } = result;
    const best = soFar && soFar.matches[0];
    if (best) {
      // Not everyone has answered, but this works for everyone who has.
      return h(
        'section',
        { class: 'card next tentative' },
        h('p', { class: 'card-label' }, 'Next rehearsal', h('span', { class: 'pill' }, 'Not final')),
        h('p', { class: 'card-date' }, bigDate(best.date)),
        cardTime(best, result.today),
        h('p', { class: 'card-text good' }, icon('check'), `Works for ${names(soFar.names)}`),
        h('p', { class: 'card-text todo' }, icon('clock'), `Waiting on ${names(result.waitingOn)}`),
        alsoWorks(soFar.matches.slice(1, 4), 'Also works so far'),
      );
    }
    return h(
      'section',
      { class: 'card next waiting' },
      label,
      h('p', { class: 'card-title' }, `Waiting on ${names(result.waitingOn)}`),
      h(
        'p',
        { class: 'card-text' },
        soFar ? `So far, no day works for ${names(soFar.names)}.` : 'Once everyone has picked their times, the date shows up here.',
      ),
    );
  }

  if (result.state === 'scheduled') {
    const { next } = result;
    return h(
      'section',
      { class: 'card next scheduled' },
      label,
      h('p', { class: 'card-date' }, bigDate(next.date)),
      cardTime(next, result.today),
      h('p', { class: 'card-text' }, icon('check'), "Everyone's free then"),
      h('button', { class: 'button on-color', type: 'button', onclick: () => addToCalendar(next) }, icon('calendar'), 'Add to calendar'),
      alsoWorks(result.matches.slice(1, 4), 'Also works'),
    );
  }

  // Everyone has answered, but no time works for all of them.
  return h(
    'section',
    { class: 'card next nomatch' },
    label,
    h('p', { class: 'card-title' }, 'No day works for everyone yet'),
    h('p', { class: 'card-text' }, `Checked through ${shortDay(result.checkedThrough)}.`),
    result.needMoreDates.length > 0 &&
      h(
        'p',
        { class: 'card-text' },
        `${names(result.needMoreDates)}: add your times after ${monthDay(result.checkedThrough)} so we can look further ahead.`,
      ),
    result.nearMisses.length > 0 &&
      h(
        'div',
        { class: 'more' },
        h('p', { class: 'more-title' }, 'Closest'),
        h(
          'ul',
          {},
          result.nearMisses.map((m) =>
            h(
              'li',
              {},
              `${shortDay(m.date)} · ${span(m.start, m.end)}`,
              h(
                'span',
                { class: 'missing' },
                m.missing.length ? `Everyone but ${names(m.missing)}` : `Everyone, but only for ${duration(m.end - m.start)}`,
              ),
            ),
          ),
        ),
      ),
  );
}

/** "7 PM – 10 PM ET · tomorrow" ("tomorrow" moves to its own line on a narrow screen). */
function cardTime({ date, start, end }, today) {
  return h(
    'p',
    { class: 'card-time' },
    h('span', {}, span(start, end), ZONE && h('span', { class: 'when' }, ` ${ZONE}`)),
    h('span', { class: 'when' }, relativeDay(date, today)),
  );
}

/** Other days that work, listed under the next rehearsal. */
function alsoWorks(matches, title) {
  if (!matches.length) return null;
  return h(
    'div',
    { class: 'more' },
    h('p', { class: 'more-title' }, title),
    h('ul', {}, matches.map((m) => h('li', {}, `${shortDay(m.date)} · ${span(m.start, m.end)}`))),
  );
}

/** "Thursday, December 10", allowed to wrap only after the weekday. */
function bigDate(date) {
  const parts = longDayParts(dateFromISO(date));
  const split = parts.findIndex((p) => p.type === 'weekday');
  if (split === -1) return longDay(date);
  // The weekday plus the comma or space after it, then the rest kept together.
  const head = parts.slice(0, split + 2).map((p) => p.value).join('').trimEnd();
  const tail = parts.slice(split + 2).map((p) => p.value).join('');
  return [head, ' ', h('span', { class: 'nowrap' }, tail)];
}

function nameButton(name, result, isMe) {
  const person = result && result.people.find((p) => p.name === name);
  let status = 'Checking…';
  let kind = 'muted';
  if (!person && state.error) status = '';
  else if (person && person.status === 'new') [status, kind] = ["Hasn't picked times yet", 'todo'];
  else if (person && person.status === 'expired') [status, kind] = ['Times are out of date', 'todo'];
  else if (person) [status, kind] = [`Picked times · ${updatedLabel(person.updated, result.today)}`, 'done'];

  return h(
    'a',
    { class: 'name', href: `#${encodeURIComponent(name)}`, onclick: () => (cameFromHome = true) },
    avatar(name),
    h(
      'span',
      { class: 'name-text' },
      h('span', { class: 'name-name' }, name, isMe && h('span', { class: 'you' }, 'you')),
      h('span', { class: `name-status ${kind}` }, kind === 'done' && icon('check'), status),
    ),
    h('span', { class: 'chevron', 'aria-hidden': 'true' }),
  );
}

function footer() {
  const source = state.data && state.data.source;
  if (!source) return null;
  const file = source.url ? h('a', { href: source.url, target: '_blank', rel: 'noopener' }, source.path) : h('code', {}, source.path);
  return h('footer', { class: 'foot' }, "Everyone's times are saved in ", file, source.repo ? ` on GitHub.` : '.');
}

function retry(event) {
  event.currentTarget.disabled = true;
  event.currentTarget.textContent = 'Trying…';
  load();
}

// ---------- "When are you free?" page ----------

function openForm(name) {
  if (!state.data) {
    renderFormPlaceholder(name);
    return;
  }
  const dates = datesFrom(bandToday(), band.daysAhead);
  const saved = state.data.members[name];
  const days = {};
  for (const date of dates) {
    const text = saved && saved.free && saved.free[date];
    days[date] = text ? { free: true, range: parseRange(text) } : { free: false, range: null };
  }
  state.form = { name, dates, days, dirty: false, last: lastRange(saved) };
  renderForm();
}

/** The times someone used most recently, as the starting point for the next day they pick. */
function lastRange(saved) {
  const dates = Object.keys((saved && saved.free) || {}).sort();
  return dates.length ? parseRange(saved.free[dates.at(-1)]) : DEFAULT_RANGE;
}

function formHeader(name) {
  return h(
    'header',
    { class: 'bar' },
    h('a', { class: 'back', href: './', onclick: goHome }, h('span', { class: 'back-arrow', 'aria-hidden': 'true' }), 'Back'),
    h('span', { class: 'me' }, avatar(name), name),
  );
}

function renderFormPlaceholder(name) {
  document.body.classList.remove('has-savebar');
  app.replaceChildren(
    h(
      'main',
      { class: 'page form' },
      formHeader(name),
      state.error
        ? h(
            'section',
            { class: 'card problem', role: 'alert' },
            h('p', { class: 'card-title' }, "Couldn't load your times"),
            h('p', { class: 'card-text' }, state.error),
            h('button', { class: 'button secondary', type: 'button', onclick: retry }, 'Try again'),
          )
        : h('section', { class: 'card loading', 'aria-busy': 'true' }, h('p', { class: 'card-title' }, 'Loading your times…')),
    ),
  );
}

function renderForm() {
  const { name, dates } = state.form;
  document.title = `${name} · ${band.title}`;
  document.body.classList.add('has-savebar');
  const saveButton = h('button', { class: 'button primary', type: 'button', onclick: () => save(saveButton) }, 'Save my times');
  const summary = h('p', { class: 'summary', 'aria-live': 'polite' });
  state.form.updateSummary = () => {
    const count = dates.filter((date) => state.form.days[date].free).length;
    summary.textContent = count === 1 ? '1 day picked' : `${count} days picked`;
  };
  state.form.updateSummary();

  app.replaceChildren(
    h(
      'main',
      { class: 'page form' },
      formHeader(name),
      h('h1', {}, `When are you free, ${name}?`),
      h(
        'p',
        { class: 'lead' },
        `Tap every day you could rehearse in the next ${period()}, then set your times. Days you don't tap count as busy.`,
        ZONE_NAME && ` All times are ${ZONE_NAME}.`,
      ),
      weeks(dates).map(([title, days]) =>
        h('section', { class: 'week' }, h('h2', {}, title), h('ul', { class: 'days' }, days.map(dayRow))),
      ),
    ),
    h('div', { class: 'savebar' }, h('div', { class: 'savebar-inner' }, summary, saveButton)),
  );
  window.scrollTo(0, 0);
}

function dayRow(date) {
  const form = state.form;
  const day = form.days[date];
  const offset = daysBetween(form.dates[0], date);
  const tag = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : null;
  const from = timeMenu(`from-${date}`, FIRST, LAST - STEP);
  const to = timeMenu(`to-${date}`, FIRST + STEP, LAST);
  const status = h('span', { class: 'state' });
  const hint = h('p', { class: 'hint' });
  const box = h('input', { type: 'checkbox', class: 'toggle', checked: day.free, 'aria-label': `Free on ${longDay(date)}` });
  const row = h(
    'li',
    { class: 'day' },
    h(
      'label',
      { class: 'day-head' },
      h('span', { class: 'day-name' }, weekdayShort(date)),
      h('span', { class: 'day-date' }, monthDay(date)),
      tag && h('span', { class: 'tag' }, tag),
      status,
      box,
      h('span', { class: 'switch', 'aria-hidden': 'true' }),
    ),
    h('div', { class: 'times' }, h('label', { for: from.id }, 'From'), from, h('label', { for: to.id }, 'to'), to, hint),
  );

  const refresh = () => {
    row.classList.toggle('free', day.free);
    status.textContent = day.free ? 'Free' : 'Busy';
    if (!day.free) return;
    setTimeMenu(from, day.range[0]);
    setTimeMenu(to, day.range[1]);
    const short = day.range[1] - day.range[0] < band.minHours * 60;
    hint.textContent = short ? `Rehearsals need at least ${duration(band.minHours * 60)} together.` : '';
  };
  const changed = (range) => {
    day.range = range;
    form.last = range;
    form.dirty = true;
    refresh();
  };

  box.addEventListener('change', () => {
    day.free = box.checked;
    if (day.free && !day.range) day.range = [...form.last];
    form.dirty = true;
    refresh();
    form.updateSummary();
  });
  // If a change puts the end before the start, move the other time to keep them in order.
  from.addEventListener('change', () => {
    const start = Number(from.value);
    const end = day.range[1] > start ? day.range[1] : Math.min(start + 4 * 60, LAST);
    changed([start, end]);
  });
  to.addEventListener('change', () => {
    const end = Number(to.value);
    const start = day.range[0] < end ? day.range[0] : Math.max(end - 4 * 60, FIRST);
    changed([start, end]);
  });

  refresh();
  return row;
}

function timeMenu(id, first, last) {
  const select = h('select', { id });
  for (let m = first; m <= last; m += STEP) select.append(h('option', { value: String(m) }, capitalize(time(m))));
  return select;
}

function setTimeMenu(select, minutes) {
  const value = String(minutes);
  const options = [...select.options];
  if (!options.some((o) => o.value === value)) {
    // A time that isn't on the menu (saved some other way): add it so it isn't lost.
    const later = options.find((o) => Number(o.value) > minutes);
    select.insertBefore(h('option', { value }, capitalize(time(minutes))), later || null);
  }
  select.value = value;
}

/** Groups dates into weeks (Monday to Sunday) with a title for each. */
function weeks(dates) {
  const groups = [];
  for (const date of dates) {
    const monday = addDays(date, -((dateFromISO(date).getDay() + 6) % 7));
    const last = groups.at(-1);
    if (last && last.monday === monday) last.days.push(date);
    else groups.push({ monday, days: [date] });
  }
  return groups.map(({ monday, days }) => {
    const away = Math.round(daysBetween(groups[0].monday, monday) / 7);
    const title = away === 0 ? 'This week' : away === 1 ? 'Next week' : `Week of ${monthDay(monday)}`;
    return [title, days];
  });
}

// ---------- Small helpers ----------

function period() {
  const { daysAhead } = band;
  if (daysAhead === 7) return 'week';
  return daysAhead % 7 === 0 ? `${daysAhead / 7} weeks` : `${daysAhead} days`;
}

function relativeDay(date, today) {
  const away = daysBetween(today, date);
  if (away === 0) return 'today';
  if (away === 1) return 'tomorrow';
  return `in ${away} days`;
}

function updatedLabel(timestamp, today) {
  if (!timestamp) return 'saved';
  const day = clockIn(band.timeZone, new Date(timestamp)).date;
  const ago = daysBetween(day, today);
  if (ago <= 0) return 'updated today';
  if (ago === 1) return 'updated yesterday';
  if (ago < 7) return `updated ${weekdayLong(day)}`;
  return `updated ${monthDay(day)}`;
}

function duration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return `${h} ${h === 1 ? 'hour' : 'hours'}${m ? ` ${m} min` : ''}`;
}

let toastTimer;
function toast(message, kind = 'ok') {
  document.querySelectorAll('.toast').forEach((el) => el.remove());
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 400);
  }, kind === 'error' ? 7000 : 3500);
}

/** Text in a calendar file needs its commas, semicolons and backslashes escaped. */
function icsText(text) {
  return text.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
}

/**
 * Downloads a calendar event (.ics) for the rehearsal. Its times are written in UTC, so it shows at the
 * right time (7 PM Eastern is 4 PM on a phone set to Pacific time).
 */
function addToCalendar({ date, start, end }) {
  const utc = (instant) => instant.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); // 20261211T000000Z
  const stamp = (minutes) => utc(instantIn(band.timeZone, date, minutes));
  const now = utc(new Date());
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//band-rehearsal//EN',
    'BEGIN:VEVENT',
    `UID:${date}-${start}@band-rehearsal`,
    `DTSTAMP:${now}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${icsText(/rehearsal/i.test(band.title) ? band.title : `${band.title} rehearsal`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const link = h('a', { href: url, download: 'rehearsal.ics' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------- Start ----------

show();
load();
