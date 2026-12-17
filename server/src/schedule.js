const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validViewingSchedule(start, end, timeZone) {
  if (typeof start !== 'string' || typeof end !== 'string' || !CLOCK.test(start) || !CLOCK.test(end) || start >= end) return false;
  if (typeof timeZone !== 'string' || timeZone.length < 1 || timeZone.length > 100) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0)); return true; }
  catch { return false; }
}
