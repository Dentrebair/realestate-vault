// Is it business hours? The text customers see is BUSINESS_HOURS; this is the same window in a form code can check.
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function inBusinessHours(date, { businessDays, businessOpenHour, businessCloseHour, businessTimeZone }) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: businessTimeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  const day = WEEKDAYS[parts.find((p) => p.type === 'weekday').value];
  const hour = Number(parts.find((p) => p.type === 'hour').value);
  return businessDays.includes(day) && hour >= businessOpenHour && hour < businessCloseHour;
}

// The first moment at or after `date` when the business is open. Walks forward in 5 minute steps to find an open slot,
// then back to the exact minute it opened, so it works for any time zone offset.
export function nextOpening(date, hours) {
  if (inBusinessHours(date, hours)) return date;
  const STEP = 5 * 60000;
  const LIMIT = 8 * 24 * 60 * 60000;
  let probe = new Date(Math.ceil(date.getTime() / 60000) * 60000);
  const end = probe.getTime() + LIMIT;
  while (!inBusinessHours(probe, hours)) {
    probe = new Date(probe.getTime() + STEP);
    if (probe.getTime() > end) throw new Error('the business hours never open');
  }
  while (inBusinessHours(new Date(probe.getTime() - 60000), hours) && probe.getTime() - 60000 > date.getTime()) {
    probe = new Date(probe.getTime() - 60000);
  }
  return probe;
}
