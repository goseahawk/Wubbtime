// Band settings. Edit this file to change the names or how far ahead people plan.
// The page and the server both read it, so this is the only place to change.
export default {
  title: 'wubbtime',
  members: ['Kirk', 'Matt', 'Tony', 'Zach', 'Zack'],

  // How many days ahead (starting today) everyone fills in.
  daysAhead: 14,

  // A day only counts when everyone is free together for at least this long.
  minHours: 1.5,

  // Every date and time is on this clock, whatever time zone someone's phone is set to.
  timeZone: 'America/New_York', // Eastern Time
};
