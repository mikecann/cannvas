// The family calendar is in Perth, which has no daylight saving.
const CALENDAR_UTC_OFFSET = "+08:00";

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * When an event starts or ends, as sent to the wall.
 *
 * node-ical builds an all-day (DATE) start or end at midnight in the server's
 * own time zone, which is UTC on Convex. So 1 December came out as 8am on
 * 1 December to 8am on 2 December in Perth, and showed on both days. Read
 * back the day it meant and send Perth midnight. Timed events already carry
 * their real instant.
 */
export function calendarInstant(value: Date, allDay: boolean): Date {
  if (!allDay) return value;
  return new Date(`${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T00:00:00${CALENDAR_UTC_OFFSET}`);
}
