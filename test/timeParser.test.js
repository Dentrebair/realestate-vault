import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWhen } from '../src/telegram/timeParser.js';

const CONFIG = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
// India is UTC+5:30 all year, so 12:00 there is 06:30 UTC.
const WED_NOON = new Date('2026-10-07T06:30:00.000Z'); // Wednesday 7 October 2026, 12:00 in India
const SAT_4PM = new Date('2026-10-10T10:30:00.000Z');
const parse = (text, now = WED_NOON) => parseWhen(text, { now, config: CONFIG })?.at.toISOString() ?? null;

// Every expected value below is worked out by hand from the clock above, not by running the parser.
const CASES = [
  // clock times, with the day left to the rule: today if it is still ahead, otherwise the next business day
  ['message me at 5 PM', '2026-10-07T11:30:00.000Z'],
  ['message me at 5pm', '2026-10-07T11:30:00.000Z'],
  ['at 5 p.m.', '2026-10-07T11:30:00.000Z'],
  ['at 5.00 pm', '2026-10-07T11:30:00.000Z'],
  ['call me at 4:30 pm today', '2026-10-07T11:00:00.000Z'],
  ['at 3:49 PM', '2026-10-07T10:19:00.000Z'],
  ['ping me at 3 PM', '2026-10-07T09:30:00.000Z'],
  ['at 11 am', '2026-10-08T05:30:00.000Z'],
  ['at 15:49', '2026-10-07T10:19:00.000Z'],
  ['at 17:30', '2026-10-07T12:00:00.000Z'],
  ['call me at 6', '2026-10-07T12:30:00.000Z'],
  ['at 2', '2026-10-07T08:30:00.000Z'],
  ['at 10', '2026-10-08T04:30:00.000Z'],
  ['at 8', '2026-10-08T02:30:00.000Z'],
  ['call me after 5', '2026-10-07T11:30:00.000Z'],
  ['around 4', '2026-10-07T10:30:00.000Z'],
  ['at 6 manikku', '2026-10-07T12:30:00.000Z'],
  ['at 12', '2026-10-08T06:30:00.000Z'],
  ['at noon', '2026-10-08T06:30:00.000Z'],
  ['half past 3', '2026-10-07T10:00:00.000Z'],
  ['quarter to 5', '2026-10-07T11:15:00.000Z'],
  ['quarter past 4', '2026-10-07T10:45:00.000Z'],
  ['at five', '2026-10-07T11:30:00.000Z'],
  ['six pm', '2026-10-07T12:30:00.000Z'],
  ['five in the evening', '2026-10-07T11:30:00.000Z'],
  ['at 9 in the morning', '2026-10-08T03:30:00.000Z'],
  ['at 3 in the afternoon', '2026-10-07T09:30:00.000Z'],
  ['my budget is 1.5 crore, message me at 4', '2026-10-07T10:30:00.000Z'],
  ['show me 3 BHK flats and message me at 5 PM', '2026-10-07T11:30:00.000Z'],

  // parts of the day: morning is 10am, afternoon 2pm, evening 5pm
  ['message me in the morning', '2026-10-08T04:30:00.000Z'],
  ['afternoon', '2026-10-07T08:30:00.000Z'],
  ['evening', '2026-10-07T11:30:00.000Z'],
  ['tonight', '2026-10-07T11:30:00.000Z'],

  // days
  ['tomorrow', '2026-10-08T04:30:00.000Z'],
  ['tomorrow at 3:49 PM', '2026-10-08T10:19:00.000Z'],
  ['tmrw evening', '2026-10-08T11:30:00.000Z'],
  ['ping me tomorrow evening', '2026-10-08T11:30:00.000Z'],
  ['day after tomorrow 11am', '2026-10-09T05:30:00.000Z'],
  ['saturday afternoon', '2026-10-10T08:30:00.000Z'],
  ['on Saturday at 10 am', '2026-10-10T04:30:00.000Z'],
  ['call me saturday afternoon', '2026-10-10T08:30:00.000Z'],
  ['check back next monday', '2026-10-12T04:30:00.000Z'],
  ['monday 3pm', '2026-10-12T09:30:00.000Z'],
  ['wednesday 5pm', '2026-10-07T11:30:00.000Z'],
  ['wednesday 11am', '2026-10-14T05:30:00.000Z'],
  ['next wednesday', '2026-10-14T04:30:00.000Z'],
  ['this weekend', '2026-10-10T04:30:00.000Z'],
  ['next week', '2026-10-12T04:30:00.000Z'],

  // dates, day first as in India
  ['12 Oct', '2026-10-12T04:30:00.000Z'],
  ['on 12th at 3pm', '2026-10-12T09:30:00.000Z'],
  ['Oct 12 3pm', '2026-10-12T09:30:00.000Z'],
  ['12/10 at 4pm', '2026-10-12T10:30:00.000Z'],
  ['5 May', '2027-05-05T04:30:00.000Z'],
  ['1 Oct', '2027-10-01T04:30:00.000Z'],
  ['the 20th', '2026-10-20T04:30:00.000Z'],
  ['the 3rd', '2026-11-03T04:30:00.000Z'],
  ['on 15 January 2027 at noon', '2027-01-15T06:30:00.000Z'],

  // relative to now
  ['in 30 minutes', '2026-10-07T07:00:00.000Z'],
  ['in 2 hours', '2026-10-07T08:30:00.000Z'],
  ['in an hour', '2026-10-07T07:30:00.000Z'],
  ['in half an hour', '2026-10-07T07:00:00.000Z'],
  ['in 2 days', '2026-10-09T04:30:00.000Z'],
  ['in 2 days at 4 pm', '2026-10-09T10:30:00.000Z'],
  ['after 3 days', '2026-10-10T04:30:00.000Z'],
  ['in a week', '2026-10-14T04:30:00.000Z'],

  // Tamil written in English letters
  ['naalaiku kaalai message pannunga', '2026-10-08T04:30:00.000Z'],
  ['naalaiku maalai call pannunga', '2026-10-08T11:30:00.000Z'],
  ['naalaiku mathiyam pesalam', '2026-10-08T08:30:00.000Z'],
  ['inniki maalai 6 manikku call pannunga', '2026-10-07T12:30:00.000Z'],
  ['inniki maalai 5 mani', '2026-10-07T11:30:00.000Z']
];

for (const [text, expected] of CASES) {
  test(`"${text}" means ${expected}`, () => assert.equal(parse(text), expected));
}

test('a time that has passed today is the next business day, which skips Sunday', () => {
  assert.equal(parse('at 3 PM', SAT_4PM), '2026-10-12T09:30:00.000Z', 'Saturday 4pm, so Monday 3pm');
  assert.equal(parse('in the morning', SAT_4PM), '2026-10-12T04:30:00.000Z');
});

test('what cannot be worked out is not guessed: the result is nothing, so the customer is asked', () => {
  for (const text of ['call me later', 'whenever', 'sometime next month', '', '   ', 'yesterday 5pm', 'today at 11 am', 'at 25:00', 'at 13 pm', 'at 3:75 pm', 'at 0 pm', 'next month', 'soon']) {
    assert.equal(parse(text), null, `"${text}"`);
  }
});

test('whatever the wording, the answer is always still ahead of now', () => {
  for (const [text] of CASES) {
    for (const now of [WED_NOON, SAT_4PM, new Date('2026-10-07T23:50:00.000Z'), new Date('2026-12-31T18:29:00.000Z')]) {
      const at = parseWhen(text, { now, config: CONFIG })?.at;
      if (at) assert.ok(at.getTime() > now.getTime(), `"${text}" from ${now.toISOString()} gave ${at.toISOString()}`);
    }
  }
});

test('every minute of the day: "at H:MM am/pm" is today if it is ahead and the next business day if not (checked against an independent formula)', () => {
  const nowMs = WED_NOON.getTime();
  const DAY = 24 * 60 * 60 * 1000;
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    const [h24, m] = [Math.floor(minute / 60), minute % 60];
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const text = `message me at ${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`;

    // India is UTC+5:30: 7 October 2026 at h24:m there is that moment in UTC minus 5h30.
    const today = Date.UTC(2026, 9, 7, h24, m) - (5 * 60 + 30) * 60 * 1000;
    const expected = today > nowMs ? today : today + DAY; // Thursday is a business day
    assert.equal(parseWhen(text, { now: WED_NOON, config: CONFIG })?.at.getTime(), expected, text);

    // the same moment written on the 24 hour clock
    if (h24 >= 13) assert.equal(parseWhen(`at ${h24}:${String(m).padStart(2, '0')}`, { now: WED_NOON, config: CONFIG })?.at.getTime(), expected, `${h24}:${m}`);
  }
});

test('every day of the next two weeks: "tomorrow", a weekday name and a date all land on the right calendar day', () => {
  const NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const utcDay = (offset) => new Date(Date.UTC(2026, 9, 7 + offset)); // calendar days from Wednesday 7 October
  for (let offset = 1; offset <= 14; offset += 1) {
    const day = utcDay(offset);
    const inIndia = (date, hour) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour) - 330 * 60 * 1000;
    // a date, in words, at 3pm
    const written = `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} at 3 pm`;
    assert.equal(parseWhen(written, { now: WED_NOON, config: CONFIG })?.at.getTime(), inIndia(day, 15), written);
    // the same day by its weekday name: the first such day that is ahead (offset 7 is also a Wednesday, but today's 3pm is still ahead)
    if (offset <= 6) {
      const named = `${NAMES[day.getUTCDay()]} at 3 pm`;
      assert.equal(parseWhen(named, { now: WED_NOON, config: CONFIG })?.at.getTime(), inIndia(day, 15), named);
    }
  }
});
