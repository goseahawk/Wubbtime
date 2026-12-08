import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  clockIn,
  datesFrom,
  daysBetween,
  findRehearsal,
  formatSpan,
  formatTime,
  instantIn,
  parseRange,
  rangeText,
} from '../public/schedule.js';

const ET = 'America/New_York';
const band = { members: ['Kirk', 'Matt', 'Tony', 'Zach', 'Zack'], daysAhead: 14, minHours: 2, timeZone: ET };
const NOW = new Date('2026-12-07T15:00:00-05:00'); // Mon Dec 7 2026, 3 PM Eastern
const TODAY = '2026-12-07';

/** Everyone answered Dec 7–20; `free` maps each name to their free times. */
function answers(free, { from = TODAY, to = '2026-12-20' } = {}) {
  const members = {};
  for (const name of band.members) {
    members[name] = free[name] === undefined ? null : { updated: '2026-12-07T12:00:00Z', answeredFrom: from, answeredTo: to, free: free[name] };
  }
  return { members };
}

const all = (free) => Object.fromEntries(band.members.map((name) => [name, free]));

test('date helpers cross months, years and daylight-saving changes', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-03-07', 2), '2026-03-09'); // US clocks change Mar 8
  assert.equal(addDays('2026-10-24', 2), '2026-10-26'); // EU clocks change Oct 25
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 30);
  assert.equal(daysBetween('2026-12-20', '2026-12-07'), -13);
  assert.deepEqual(datesFrom('2026-12-30', 3), ['2026-12-30', '2026-12-31', '2027-01-01']);
});

test('time helpers', () => {
  assert.deepEqual(parseRange('18:30-24:00'), [1110, 1440]);
  assert.equal(rangeText([480, 1440]), '08:00-24:00');
  assert.equal(formatTime(1080), '6 PM');
  assert.equal(formatTime(1110), '6:30 PM');
  assert.equal(formatTime(720), '12 PM');
  assert.equal(formatTime(0), '12 AM');
  assert.equal(formatTime(1440), 'midnight');
  assert.equal(formatTime(1080, false), '18:00');
  assert.equal(formatSpan(1080, 1320), '6 PM – 10 PM');
});

test('the band clock reads Eastern Time, whatever time zone the computer is in', () => {
  // 11:18 PM Monday in New York is already Tuesday in UTC.
  assert.deepEqual(clockIn(ET, new Date('2026-12-08T04:18:00Z')), { date: '2026-12-07', minutes: 23 * 60 + 18 });
  assert.deepEqual(clockIn(ET, new Date('2026-12-08T05:00:00Z')), { date: '2026-12-08', minutes: 0 });
  assert.deepEqual(clockIn(ET, new Date('2026-07-01T03:30:00Z')), { date: '2026-06-30', minutes: 23 * 60 + 30 }); // summer
});

test('band times become the right moments, across daylight-saving changes', () => {
  const at = (date, minutes) => instantIn(ET, date, minutes).toISOString();
  assert.equal(at('2026-12-10', 19 * 60), '2026-12-11T00:00:00.000Z'); // 7 PM, 5 hours behind UTC in winter
  assert.equal(at('2026-07-10', 19 * 60), '2026-07-10T23:00:00.000Z'); // 4 hours in summer
  assert.equal(at('2026-12-10', 24 * 60), '2026-12-11T05:00:00.000Z'); // ending at midnight
  assert.equal(at('2026-03-08', 19 * 60), '2026-03-08T23:00:00.000Z'); // the day clocks spring forward
  assert.equal(at('2026-11-01', 19 * 60), '2026-11-02T00:00:00.000Z'); // the day clocks fall back
});

test("uses the band's clock, not the phone's", () => {
  const late = new Date('2026-12-08T04:00:00Z'); // 11 PM Monday in New York, Tuesday 1 PM in Tokyo
  const data = answers(all({ '2026-12-08': '18:00-22:00' }));
  const r = findRehearsal(data, band, late);
  assert.equal(r.today, '2026-12-07');
  assert.deepEqual(r.next, { date: '2026-12-08', start: 18 * 60, end: 22 * 60 });
  assert.equal(findRehearsal(data, { ...band, timeZone: 'Asia/Tokyo' }, late).today, '2026-12-08');
});

test('waits for anyone who has not answered', () => {
  const r = findRehearsal(answers({ Kirk: {}, Matt: {}, Tony: {} }), band, NOW);
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.waitingOn, ['Zach', 'Zack']);
  assert.equal(r.next, null);
});

test('nobody has answered: waiting on everyone', () => {
  const r = findRehearsal({ members: {} }, band, NOW);
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.waitingOn, band.members);
  assert.equal(r.soFar, null);
  assert.equal(findRehearsal(null, band, NOW).state, 'waiting');
});

test('while waiting, finds the best days so far for everyone who has answered', () => {
  const r = findRehearsal(
    answers({
      Kirk: { '2026-12-10': '18:00-22:00', '2026-12-12': '12:00-20:00' },
      Matt: { '2026-12-10': '19:00-24:00', '2026-12-12': '10:00-18:00' },
      Zack: { '2026-12-10': '18:30-22:00', '2026-12-12': '13:00-17:00', '2026-12-14': '18:00-22:00' },
    }),
    band,
    NOW,
  );
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.waitingOn, ['Tony', 'Zach']);
  assert.equal(r.next, null, 'not final until everyone answers');
  assert.deepEqual(r.soFar.names, ['Kirk', 'Matt', 'Zack']);
  assert.deepEqual(r.soFar.matches, [
    { date: '2026-12-10', start: 19 * 60, end: 22 * 60 },
    { date: '2026-12-12', start: 13 * 60, end: 17 * 60 },
  ]);
});

test('while waiting, says when nothing works yet for those who answered', () => {
  const r = findRehearsal(answers({ Kirk: { '2026-12-10': '18:00-22:00' }, Matt: { '2026-12-11': '18:00-22:00' } }), band, NOW);
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.soFar.names, ['Kirk', 'Matt']);
  assert.deepEqual(r.soFar.matches, []);
});

test('while waiting, out-of-date answers are left out of the days so far', () => {
  const data = answers({ Kirk: { '2026-12-10': '18:00-22:00' } });
  data.members.Tony = { updated: '2026-11-20T12:00:00Z', answeredFrom: '2026-11-20', answeredTo: '2026-12-03', free: {} };
  const r = findRehearsal(data, band, NOW);
  assert.deepEqual(r.waitingOn, ['Matt', 'Tony', 'Zach', 'Zack']);
  assert.deepEqual(r.soFar.names, ['Kirk']);
  assert.deepEqual(r.soFar.matches, [{ date: '2026-12-10', start: 18 * 60, end: 22 * 60 }]);
});

test('answers that are all in the past count as not answered', () => {
  const data = answers(all({}));
  data.members.Tony = { updated: '2026-11-20T12:00:00Z', answeredFrom: '2026-11-20', answeredTo: '2026-12-03', free: {} };
  const r = findRehearsal(data, band, NOW);
  assert.equal(r.state, 'waiting');
  assert.deepEqual(r.waitingOn, ['Tony']);
  assert.equal(r.people.find((p) => p.name === 'Tony').status, 'expired');
});

test('finds the first day everyone overlaps, using the shared hours', () => {
  const r = findRehearsal(
    answers({
      Kirk: { '2026-12-09': '18:00-22:00', '2026-12-10': '17:00-23:00', '2026-12-12': '12:00-20:00' },
      Matt: { '2026-12-10': '18:00-24:00', '2026-12-12': '10:00-18:00' },
      Tony: { '2026-12-10': '19:00-22:30', '2026-12-12': '14:00-22:00' },
      Zach: { '2026-12-10': '08:00-22:00', '2026-12-12': '12:00-24:00' },
      Zack: { '2026-12-10': '18:30-22:00', '2026-12-12': '13:00-17:00' },
    }),
    band,
    NOW,
  );
  assert.equal(r.state, 'scheduled');
  assert.deepEqual(r.next, { date: '2026-12-10', start: 19 * 60, end: 22 * 60 });
  assert.deepEqual(r.matches[1], { date: '2026-12-12', start: 14 * 60, end: 17 * 60 });
  assert.equal(r.matches.length, 2);
});

test('an overlap shorter than minHours does not count', () => {
  const r = findRehearsal(answers({ ...all({ '2026-12-10': '18:00-22:00' }), Zack: { '2026-12-10': '20:30-23:00' } }), band, NOW);
  assert.equal(r.state, 'nomatch');
  // Everyone is free together for 1.5 hours, which is the closest thing.
  assert.deepEqual(r.nearMisses[0], { date: '2026-12-10', start: 20 * 60 + 30, end: 22 * 60, missing: [] });
});

test('exactly minHours together is enough', () => {
  const r = findRehearsal(answers({ ...all({ '2026-12-10': '18:00-22:00' }), Zack: { '2026-12-10': '20:00-23:00' } }), band, NOW);
  assert.equal(r.state, 'scheduled');
  assert.deepEqual(r.next, { date: '2026-12-10', start: 20 * 60, end: 22 * 60 });
});

test('a time today only counts if it has not started yet', () => {
  const data = answers(all({ [TODAY]: '14:00-18:00', '2026-12-08': '18:00-21:00' }));
  assert.equal(findRehearsal(data, band, NOW).next.date, '2026-12-08'); // 3 PM: today's 2 PM start has passed
  const morning = new Date('2026-12-07T09:00:00-05:00');
  assert.equal(findRehearsal(data, band, morning).next.date, TODAY);
});

test('only checks dates every member has answered for', () => {
  // Matt only answered through Dec 9, so Dec 12 (free for everyone else) can't be confirmed.
  const data = answers(all({ '2026-12-12': '18:00-22:00' }));
  data.members.Matt = { updated: '2026-12-01T12:00:00Z', answeredFrom: '2026-11-26', answeredTo: '2026-12-09', free: { '2026-12-12': '18:00-22:00' } };
  const r = findRehearsal(data, band, NOW);
  assert.equal(r.state, 'nomatch');
  assert.equal(r.checkedThrough, '2026-12-09');
  assert.deepEqual(r.needMoreDates, ['Matt']);
});

test('no match: suggests the closest days, fewest people missing first', () => {
  const r = findRehearsal(
    answers({
      Kirk: { '2026-12-08': '18:00-22:00', '2026-12-11': '18:00-22:00', '2026-12-15': '18:00-22:00' },
      Matt: { '2026-12-08': '18:00-22:00', '2026-12-11': '18:00-22:00', '2026-12-15': '18:00-22:00' },
      Tony: { '2026-12-08': '18:00-22:00', '2026-12-11': '18:00-22:00', '2026-12-15': '18:00-22:00' },
      Zach: { '2026-12-11': '18:00-22:00' },
      Zack: { '2026-12-08': '18:00-22:00', '2026-12-15': '19:00-23:00' },
    }),
    band,
    NOW,
  );
  assert.equal(r.state, 'nomatch');
  assert.deepEqual(
    r.nearMisses.map((m) => [m.date, m.missing]),
    [
      ['2026-12-08', ['Zach']],
      ['2026-12-11', ['Zack']],
      ['2026-12-15', ['Zach']],
    ],
  );
  assert.deepEqual(r.nearMisses[2], { date: '2026-12-15', start: 19 * 60, end: 22 * 60, missing: ['Zach'] });
  assert.deepEqual(r.needMoreDates, []); // everyone answered two weeks ahead
});

test('a member saying they are busy every day is an answer, not "waiting"', () => {
  const r = findRehearsal(answers({ ...all({ '2026-12-10': '18:00-22:00' }), Tony: {} }), band, NOW);
  assert.equal(r.state, 'nomatch');
  assert.deepEqual(r.nearMisses[0].missing, ['Tony']);
});

test('ignores broken times instead of crashing', () => {
  const r = findRehearsal(answers({ ...all({ '2026-12-10': '18:00-22:00' }), Kirk: { '2026-12-10': 'whenever' } }), band, NOW);
  assert.equal(r.state, 'nomatch');
});

test('works for other band sizes', () => {
  const duo = { members: ['A', 'B'], daysAhead: 7, minHours: 1.5 };
  const data = {
    members: {
      A: { answeredFrom: TODAY, answeredTo: '2026-12-13', free: { '2026-12-09': '10:00-12:00' } },
      B: { answeredFrom: TODAY, answeredTo: '2026-12-13', free: { '2026-12-09': '10:30-13:00' } },
    },
  };
  assert.deepEqual(findRehearsal(data, duo, NOW).next, { date: '2026-12-09', start: 630, end: 720 });
});
