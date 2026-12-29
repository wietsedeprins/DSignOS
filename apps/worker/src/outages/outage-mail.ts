import type { Mail } from '@dsignos/server-kit';

const LISTED = 40;

export interface OutageLine {
  player: string;
  location: string | null;
  timezone: string;
  startedAt: Date;
  /** Null while the player is still silent. */
  endedAt: Date | null;
}

/** One email for everything that changed at a customer, however many screens that is. */
export function outageMail(
  tenantName: string,
  lines: OutageLine[],
  playersUrl: string,
): Omit<Mail, 'to'> {
  const down = lines.filter(({ endedAt }) => endedAt === null);
  const back = lines.filter(({ endedAt }) => endedAt !== null);
  const parts = [
    down.length > 0 && `${count(down)} offline`,
    back.length > 0 && `${count(back)} weer online`,
  ].filter((part) => part !== false);
  return {
    subject: `${parts.join(', ')} bij ${tenantName}`,
    text: [
      'Hallo,',
      ...section(
        down,
        down.length === 1
          ? 'We krijgen geen teken van leven meer van dit scherm:'
          : 'We krijgen geen teken van leven meer van deze schermen:',
        ({ startedAt, timezone }) => `voor het laatst gezien ${when(startedAt, timezone)}`,
      ),
      ...(down.length > 0
        ? [
            'Een speler zonder internet blijft afspelen wat hij al heeft. Kijk ter plaatse of de speler stroom heeft en of het netwerk werkt.',
          ]
        : []),
      ...section(
        back,
        back.length === 1 ? 'Dit scherm is weer online:' : 'Deze schermen zijn weer online:',
        ({ startedAt, endedAt, timezone }) =>
          `offline van ${when(startedAt, timezone)} tot ${when(endedAt ?? startedAt, timezone)}`,
      ),
      `Alle schermen: ${playersUrl}`,
      'Wie deze mails krijgt en na hoeveel minuten, stel je in bij de spelers onder Meldingen.',
    ].join('\n\n'),
  };
}

function count(lines: OutageLine[]): string {
  const [only] = lines;
  return lines.length === 1 && only ? only.player : `${lines.length} schermen`;
}

function section(lines: OutageLine[], title: string, describe: (line: OutageLine) => string) {
  if (lines.length === 0) return [];
  const rows = lines.slice(0, LISTED).map((line) => {
    const place = line.location === null ? '' : ` (${line.location})`;
    return `- ${line.player}${place}: ${describe(line)}`;
  });
  if (lines.length > LISTED) rows.push(`- en nog ${lines.length - LISTED} andere`);
  return [[title, ...rows].join('\n')];
}

function when(time: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat('nl-BE', { timeZone, day: 'numeric', month: 'long' });
  const clock = new Intl.DateTimeFormat('nl-BE', { timeZone, hour: '2-digit', minute: '2-digit' });
  return `${date.format(time)} om ${clock.format(time)}`;
}
