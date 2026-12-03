// Turns what a customer wrote ("at 3:49 PM", "tomorrow evening", "next Monday", "in 2 hours", "naalaiku kaalai") into one moment.
//
// This is arithmetic, so it is done by code and not by a model: a model can read wording well, but it dated the same
// "at 3:49 PM" as today and as tomorrow on different tries. Everything here is deterministic. When the wording cannot be
// worked out, the answer is null and the customer is asked, never guessed.
//
// The rules, in short:
//   a day (today, tomorrow, a weekday, a date, "in 2 days") with a clock time or part of the day: exactly that moment
//   a day with no time: 10am, when the business opens
//   a clock time with no day: today if it is still ahead, otherwise the next business day
//   parts of the day: morning 10am, afternoon 2pm, evening (or night) 5pm
//   a bare hour has no am or pm, so the business hours decide: 1 to 6 is the afternoon, 7 to 11 the morning, 12 noon
//   "in 30 minutes" / "in 2 hours": that long from now
//   the first such weekday that is ahead; "next Monday" is never today
//   dates are day first, as in India ("12/10" is 12 October); a date already gone this year means next year
// Business hours and quiet hours are applied afterwards, by the scheduler.

const DAY = 86400000;
const MINUTE = 60000;
const HOUR = 3600000;

export const localParts = (instant, timeZone) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

// A wall-clock date and time in the business time zone, as an instant.
export function zonedToUtc(date, time, timeZone) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const offset = (guess) => {
    const local = localParts(new Date(guess), timeZone);
    return Date.parse(`${local.date}T${local.time}:00Z`) - guess;
  };
  return new Date(wall - offset(wall - offset(wall)));
}

const pad = (n) => String(n).padStart(2, '0');
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const validDate = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

const WEEKDAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const MONTH_RE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const MONTH_ORDER = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthNumber = (word) => MONTH_ORDER.indexOf(word.slice(0, 3)) + 1;
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER_RE = Object.keys(NUMBERS).join('|');

const PARTS = [
  ['morning', /\b(?:morning|kaalai|kalai)\b/],
  ['afternoon', /\b(?:afternoon|mathiyam|madhiyam|uchi)\b/],
  ['evening', /\b(?:evening|tonight|night|maalai|malai|sayangalam|iravu)\b/]
];
const PART_TIME = { morning: [10, 0], afternoon: [14, 0], evening: [17, 0] };
const OPENING = [10, 0];

// "five" next to a time word becomes 5, so the rest only has to read digits.
function numberWords(t) {
  const digit = (w) => String(NUMBERS[w]);
  return t
    .replace(new RegExp(`\\b(at|around|by|after|past|to|in)\\s+(${NUMBER_RE})\\b`, 'g'), (_, p, w) => `${p} ${digit(w)}`)
    .replace(new RegExp(`\\b(${NUMBER_RE})(?=\\s*(?:am\\b|pm\\b|o'?clock|manikku|mani\\b|in the (?:morning|afternoon|evening)|at night))`, 'g'), (_, w) => digit(w));
}

// The hour on a 24 hour clock, or null when it cannot be. `meridiem` is 'am' or 'pm' when they wrote it; `part` is a part of the day.
function to24(hour, meridiem, part) {
  if (meridiem) return hour >= 1 && hour <= 12 ? (hour % 12) + (meridiem === 'pm' ? 12 : 0) : null;
  if (hour > 23) return null;
  if (hour >= 13 || hour === 0) return hour; // written on a 24 hour clock
  if (part === 'morning') return hour % 12;
  if (part === 'afternoon' || part === 'evening') return hour === 12 ? 12 : hour + 12;
  // nothing says am or pm: we are open 10 to 7, so 1 to 6 is the afternoon, 7 to 11 the morning, and 12 is noon
  return hour >= 1 && hour <= 6 ? hour + 12 : hour;
}

// Finds the clock time in the text. Returns { minutes } (since midnight), { invalid: true }, or null when there is none.
function findClock(t, part) {
  const at = (hour, minute, meridiem) => {
    if (minute > 59) return { invalid: true };
    const h = to24(hour, meridiem, part);
    return h === null ? { invalid: true } : { minutes: h * 60 + minute };
  };
  let m;
  if ((m = /\b(half past|quarter past|quarter to)\s*(\d{1,2})\b(?:\s*(am|pm))?/.exec(t))) {
    const base = at(Number(m[2]), 0, m[3]);
    if (base.invalid) return base;
    return { minutes: base.minutes + (m[1] === 'half past' ? 30 : m[1] === 'quarter past' ? 15 : -15) };
  }
  if ((m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/.exec(t))) return at(Number(m[1]), Number(m[2] ?? 0), m[3]);
  if ((m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(?:in the |at |of the )?(morning|afternoon|evening|night|kaalai|maalai|mathiyam)\b/.exec(t))) return at(Number(m[1]), Number(m[2] ?? 0), null);
  if ((m = /\b(\d{1,2}):(\d{2})\b/.exec(t))) return at(Number(m[1]), Number(m[2]), null);
  if ((m = /\b(\d{1,2})\s*(?:o'?clock|manikku|mani)\b/.exec(t))) return at(Number(m[1]), 0, null);
  if ((m = /\b(?:at|around|by|after)\s+(\d{1,2})\b(?![:./-]\d)/.exec(t))) return at(Number(m[1]), 0, null);
  if (/\b(?:noon|midday)\b/.test(t)) return { minutes: 12 * 60 };
  return null;
}

// A date written out, with the text that wrote it taken away so its digits are not read as a time. Returns { date, rest } or null.
function findDate(t, today) {
  const [thisYear] = today.split('-').map(Number);
  const make = (year, month, day) => {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let y = year ?? thisYear;
    if (!validDate(y, month, day)) return null;
    let date = `${y}-${pad(month)}-${pad(day)}`;
    if (!year && date < today) { y += 1; if (!validDate(y, month, day)) return null; date = `${y}-${pad(month)}-${pad(day)}`; }
    return date;
  };
  const strip = (m) => t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length);

  let m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTH_RE})\\b(?:\\s*,?\\s*(\\d{4}))?`).exec(t);
  if (m) return { date: make(m[3] ? Number(m[3]) : null, monthNumber(m[2]), Number(m[1])), rest: strip(m) };
  m = new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s*(\\d{4}))?`).exec(t);
  if (m) return { date: make(m[3] ? Number(m[3]) : null, monthNumber(m[1]), Number(m[2])), rest: strip(m) };
  m = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b(?!\s*(?:am|pm|:))/.exec(t);
  if (m) return { date: make(m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null, Number(m[2]), Number(m[1])), rest: strip(m) };
  m = /\b(\d{1,2})(?:st|nd|rd|th)\b/.exec(t);
  if (m) {
    const [y, mo, d] = today.split('-').map(Number);
    const day = Number(m[1]);
    const month = day < d ? (mo === 12 ? 1 : mo + 1) : mo;
    const year = day < d && mo === 12 ? y + 1 : y;
    return { date: validDate(year, month, day) ? `${year}-${pad(month)}-${pad(day)}` : null, rest: strip(m) };
  }
  return null;
}

export function parseWhen(input, { now, config }) {
  const zone = config.businessTimeZone;
  let t = ` ${String(input ?? '').toLowerCase()} `.replace(/a\.m\.?/g, 'am').replace(/p\.m\.?/g, 'pm').replace(/\s+/g, ' ');
  t = numberWords(t);
  const today = localParts(now, zone).date;
  const at = (date, [h, m]) => zonedToUtc(date, `${pad(h)}:${pad(m)}`, zone);
  const ahead = (instant) => instant.getTime() > now.getTime();

  if (/\b(?:yesterday|netru|nethu)\b/.test(t)) return null;

  // "in 30 minutes", "in 2 hours": that long from now. "in 2 days", "in a week": that many days on.
  let date = null;
  const relative = /\b(?:in|after|within)\s+(half an|half a|an|a|\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/.exec(t);
  if (relative) {
    const amount = /^half/.test(relative[1]) ? 0.5 : /^an?$/.test(relative[1]) ? 1 : Number(relative[1]);
    const unit = relative[2][0] === 'm' ? 'minute' : relative[2][0] === 'h' ? 'hour' : relative[2][0] === 'd' ? 'day' : 'week';
    if (unit === 'minute' || unit === 'hour') {
      const ms = Math.ceil((now.getTime() + amount * (unit === 'minute' ? MINUTE : HOUR)) / MINUTE) * MINUTE;
      return { at: new Date(ms) };
    }
    const days = amount * (unit === 'week' ? 7 : 1);
    if (!Number.isInteger(days)) return null;
    date = addDays(today, days);
    t = t.slice(0, relative.index) + ' ' + t.slice(relative.index + relative[0].length);
  }

  let weekday = null;
  let modifier = null;
  let explicitDay = date !== null;
  if (!explicitDay) {
    const written = findDate(t, today);
    if (written) {
      if (!written.date) return null; // a date that does not exist, such as 31 February
      date = written.date; t = written.rest; explicitDay = true;
    }
  }
  if (!explicitDay) {
    if (/\b(?:day after tomorrow|overmorrow)\b/.test(t)) { date = addDays(today, 2); explicitDay = true; }
    else if (/\b(?:tomorrow|tomorow|tmrw|tmr|naalai\w*|nalai\w*)\b/.test(t)) { date = addDays(today, 1); explicitDay = true; }
    else if (/\bnext week\b/.test(t)) { date = addDays(today, ((8 - weekdayOf(today)) % 7) || 7); explicitDay = true; }
    else if (/\b(?:today|tonight|inniki|innaiku|innaikku|indru)\b/.test(t)) { date = today; explicitDay = true; }
    else {
      const named = /\b(?:(next|this|coming|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/.exec(t);
      const weekend = /\b(?:(next|this|coming)\s+)?weekend\b/.exec(t);
      if (named) { weekday = WEEKDAYS[named[2]]; modifier = named[1]; }
      else if (weekend) { weekday = 6; modifier = weekend[1]; }
    }
  }

  const part = PARTS.find(([, pattern]) => pattern.test(t))?.[0] ?? null;
  const clock = findClock(t, part);
  if (clock?.invalid) return null;
  const time = clock ? [Math.floor(clock.minutes / 60), clock.minutes % 60] : part ? PART_TIME[part] : null;
  if (clock && (clock.minutes < 0 || clock.minutes >= 24 * 60)) return null;

  // a weekday: the first such day that is ahead ("next" skips today)
  if (weekday !== null) {
    for (let k = 0; k <= 14; k += 1) {
      const day = addDays(today, k);
      if (weekdayOf(day) !== weekday || (modifier === 'next' && k === 0)) continue;
      const instant = at(day, time ?? OPENING);
      if (ahead(instant)) return { at: instant };
    }
    return null;
  }

  // a day was named or counted: exactly that moment, and if it has already gone there is nothing to schedule
  if (explicitDay) {
    const instant = at(date, time ?? OPENING);
    return ahead(instant) ? { at: instant } : null;
  }

  // only a time: today if it is still ahead, otherwise the next business day
  if (!time) return null;
  const todayAt = at(today, time);
  if (ahead(todayAt)) return { at: todayAt };
  for (let k = 1; k <= 8; k += 1) {
    const day = addDays(today, k);
    if (config.businessDays.includes(weekdayOf(day))) return { at: at(day, time) };
  }
  return null;
}
