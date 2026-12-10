// src/lib/chosen-time.js
// A reminder time the person picked by hand (the dashboard's "Remind at"
// box). It wins over the time read from the words: the person chose it.
// Ignored (null) when it is not a real date, already past (more than a minute
// ago), or more than two years away, so a broken value can never make a
// reminder ring at a strange time; the time read from the words is used then.
const MINUTE = 60e3;
const TWO_YEARS = 2 * 366 * 24 * 3600e3;

export function chosenReminderAt(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const t = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(t)) return null;
  if (t < now - MINUTE || t > now + TWO_YEARS) return null;
  return new Date(t);
}
