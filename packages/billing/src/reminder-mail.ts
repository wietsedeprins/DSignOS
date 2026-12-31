import { monthName } from './months.js';

export interface ReminderFacts {
  /** 1 for the first. */
  stage: number;
  /** How many there are. */
  of: number;
  number: string | null;
  month: string;
  totalCents: number;
  dueAt: Date;
  /** Collecting it did not work. */
  collectionFailed: boolean;
  /** Where to pay without logging in. */
  payUrl: string | null;
  dashboardUrl: string;
  mentionCosts: boolean;
}

const euros = (cents: number) =>
  (cents / 100).toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' });

const day = (date: Date) =>
  date.toLocaleDateString('nl-BE', {
    ...{ day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' },
  });

/** Friendly at first, and firmer each time. */
export function reminderMail(facts: ReminderFacts): { subject: string; text: string } {
  const { stage, of, number, payUrl, dashboardUrl } = facts;
  const invoice = `factuur ${number ? `${number} ` : ''}voor ${monthName(facts.month)}`;
  const amount = euros(facts.totalCents);
  const last = stage >= of;
  const opening = last
    ? `Ondanks eerdere herinneringen hebben we voor ${invoice} nog geen betaling ontvangen. Het gaat om ${amount}, te betalen tegen ${day(facts.dueAt)}. Wil je dit binnen 7 dagen in orde brengen?`
    : stage === 1
      ? `Misschien is het je ontgaan: ${invoice} van ${amount} staat nog open. De vervaldag was ${day(facts.dueAt)}.`
      : `We hebben voor ${invoice} nog geen betaling ontvangen. Het gaat om ${amount}, te betalen tegen ${day(facts.dueAt)}. Wil je dit deze week nakijken?`;
  return {
    subject: `${last ? 'Laatste herinnering' : stage === 1 ? 'Herinnering' : 'Tweede herinnering'}: ${invoice}`,
    text: [
      'Beste,',
      opening,
      facts.collectionFailed &&
        'We probeerden het bedrag automatisch te innen, maar dat is niet gelukt of het is teruggevraagd. Betaal deze factuur daarom zelf.',
      payUrl && `Online betalen: ${payUrl}`,
      `Je facturen bekijken: ${dashboardUrl}`,
      last &&
        facts.mentionCosts &&
        'Betaal je niet, dan kunnen we de wettelijke interest en een vaste vergoeding van 40 euro aanrekenen, volgens de wet van 2 augustus 2002 over betalingsachterstand bij handelstransacties.',
      'Heb je intussen betaald, dan mag je deze mail negeren. Klopt er iets niet, laat het ons dan weten.',
      'Met vriendelijke groeten,\nDSignOS',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}
