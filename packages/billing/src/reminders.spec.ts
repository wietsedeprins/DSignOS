import { describe, expect, it } from 'vitest';
import { isOfficeHour } from './months.js';
import { reminderMail } from './reminder-mail.js';
import { dueReminder } from './reminders.js';

const DAYS = [3, 10, 20];
const at = (day: number) => new Date(Date.UTC(2027, 0, day, 12));
const next = (now: number, sent: number[] = [], failed?: number) =>
  dueReminder(
    { dueAt: at(1), paymentFailedAt: failed ? at(failed) : null, sentAt: sent.map(at) },
    DAYS,
    at(now),
  );

describe('a reminder', () => {
  it('comes a number of days after the due date, each one once', () => {
    expect(next(3)).toBeNull();
    expect(next(4)).toBe(1);
    expect(next(10, [4])).toBeNull();
    expect(next(11, [4])).toBe(2);
    expect(next(21, [4, 11])).toBe(3);
    expect(next(90, [4, 11, 21])).toBeNull();
  });

  it('does not come together with others when somebody is very late', () => {
    expect(next(60)).toBe(1);
    expect(next(66, [60])).toBeNull();
    expect(next(67, [60])).toBe(2);
  });

  it('counts again from a payment that was taken back', () => {
    expect(next(31, [], 30)).toBeNull();
    expect(next(33, [], 30)).toBe(1);
  });

  it('never comes without a due date', () => {
    expect(dueReminder({ dueAt: null, paymentFailedAt: null, sentAt: [] }, DAYS, at(9))).toBeNull();
  });

  it('gets firmer, and names costs only at the end and when asked', () => {
    const mail = (stage: number, mentionCosts = true, collectionFailed = false) =>
      reminderMail({
        ...{ stage, of: 3, number: '2027-0001', month: '2027-01', totalCents: 12_345 },
        ...{ dueAt: at(1), collectionFailed, mentionCosts },
        ...{ payUrl: 'https://pay.example.test/', dashboardUrl: 'https://app.example.test/' },
      });
    expect(mail(1).subject).toBe('Herinnering: factuur 2027-0001 voor januari 2027');
    expect(mail(1).text).toContain('123,45');
    expect(mail(1).text).toContain('1 januari 2027');
    expect(mail(1).text).toContain('Online betalen: https://pay.example.test/');
    expect(mail(1).text).not.toContain('40 euro');
    expect(mail(1).text).not.toContain('automatisch te innen');
    expect(mail(1, true, true).text).toContain('automatisch te innen');
    expect(mail(3).subject).toMatch(/^Laatste herinnering/);
    expect(mail(3).text).toContain('40 euro');
    expect(mail(3, false).text).not.toContain('40 euro');
  });
});

it('office hours are those of Belgium, in winter and in summer', () => {
  const open = (moment: string) => isOfficeHour(new Date(moment));
  expect(open('2027-01-04T07:59:00Z')).toBe(false);
  expect(open('2027-01-04T08:00:00Z')).toBe(true);
  expect(open('2027-01-04T16:00:00Z')).toBe(false);
  expect(open('2027-07-05T07:00:00Z')).toBe(true);
  expect(open('2027-01-09T12:00:00Z')).toBe(false);
});
