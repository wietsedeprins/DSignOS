/** The month in Belgium at this moment, as 2027-01. */
export function monthAt(moment: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Brussels',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(moment);
  const part = (type: string) => parts.find((one) => one.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}`;
}

/** Months are stored as their first day. */
export const toDate = (month: string): Date => new Date(`${month}-01T00:00:00Z`);
export const toMonth = (date: Date): string => date.toISOString().slice(0, 7);

export function monthBefore(month: string): string {
  const date = toDate(month);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return toMonth(date);
}

/** Such as "januari 2027". */
export const monthName = (month: string): string =>
  toDate(month).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** For contracts that count in this month. */
export const during = (month: string) => ({
  firstMonth: { lte: toDate(month) },
  OR: [{ lastMonth: null }, { lastMonth: { gte: toDate(month) } }],
});

/** Monday to Friday from 9 to 17 in Belgium, when somebody can answer to what is sent. */
export function isOfficeHour(moment: Date): boolean {
  const { weekday, hour } = inBelgium(moment);
  return !['Sat', 'Sun'].includes(weekday) && hour >= 9 && hour < 17;
}

/** 1 to 31. */
export const dayOfMonth = (moment: Date): number => inBelgium(moment).day;

function inBelgium(moment: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Brussels',
    ...{ weekday: 'short', day: 'numeric', hour: 'numeric', hourCycle: 'h23' },
  }).formatToParts(moment);
  const part = (type: string) => parts.find((one) => one.type === type)?.value ?? '';
  return { weekday: part('weekday'), day: Number(part('day')), hour: Number(part('hour')) };
}
