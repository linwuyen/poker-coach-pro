const DAY_MS = 86400000;
/** From year 10000 on, `toISOString()` switches to a longer year format. */
const YEAR_10000_MS = 253402300800000;

/**
 * A key for the UTC calendar day of a timestamp: two timestamps get the same key exactly
 * when `new Date(timestamp).toISOString().slice(0, 10)` is the same for both. Whole-history
 * metrics ask this for every attempt, and dividing is far cheaper than formatting a Date.
 */
export function utcDayKey(timestamp: number): number | string {
  if (typeof timestamp === 'number') {
    // A Date drops the fraction of a millisecond first, so -0.5 belongs to 1970-01-01.
    const milliseconds = Math.trunc(timestamp);
    if (milliseconds >= 0 && milliseconds < YEAR_10000_MS) return Math.floor(milliseconds / DAY_MS);
  }
  // Outside the common range, keep the formatted date (and its RangeError for an invalid time).
  return new Date(timestamp).toISOString().slice(0, 10);
}
