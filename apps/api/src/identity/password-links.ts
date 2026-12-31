import type { Database } from '@dsignos/database';
import { Mailer } from '@dsignos/server-kit';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../env.js';
import { createToken, DAY, HOUR, inFuture } from './tokens.js';

/** Emails single-use links to choose a password, for new accounts and for forgotten passwords. */
@Injectable()
export class PasswordLinks {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly mailer: Mailer,
  ) {}

  async createReset(db: Database, userId: string): Promise<string> {
    return this.create(db, userId, HOUR);
  }

  async createInvitation(db: Database, userId: string): Promise<string> {
    return this.create(db, userId, 7 * DAY, '?welkom');
  }

  sendReset(to: string, link: string): void {
    this.mailer.send({
      to,
      subject: 'Kies een nieuw wachtwoord voor DSignOS',
      text: [
        'Hallo,',
        'Via deze link kies je een nieuw wachtwoord voor DSignOS. De link werkt één uur en één keer.',
        link,
        'Heb je dit niet gevraagd? Dan hoef je niets te doen.',
      ].join('\n\n'),
    });
  }

  /** `starts`: this person can set up the first screen. */
  sendInvitation(to: string, tenantName: string, link: string, starts: boolean): void {
    this.mailer.send({
      to,
      subject: 'Je hebt toegang gekregen tot DSignOS',
      text: [
        'Hallo,',
        `Je bent toegevoegd aan ${tenantName} op DSignOS. Kies via deze link je wachtwoord. De link werkt zeven dagen en één keer.`,
        link,
        ...(starts
          ? ['Heb je nog geen scherm? Na het inloggen helpen we je stap voor stap naar je eerste.']
          : []),
        `Is de link verlopen? Vraag dan een nieuwe aan op ${this.env.WEB_ORIGIN}/wachtwoord-vergeten`,
      ].join('\n\n'),
    });
  }

  sendAdded(to: string, tenantName: string): void {
    this.mailer.send({
      to,
      subject: 'Je hebt toegang gekregen tot DSignOS',
      text: [
        'Hallo,',
        `Je bent toegevoegd aan ${tenantName} op DSignOS. Log in met je bestaande account:`,
        `${this.env.WEB_ORIGIN}/login`,
      ].join('\n\n'),
    });
  }

  private async create(db: Database, userId: string, ttl: number, query = ''): Promise<string> {
    const { token, hash } = createToken();
    await db.passwordResetToken.create({
      data: { userId, tokenHash: hash, expiresAt: inFuture(ttl) },
    });
    // Browsers do not send the part after # to a server, so the token stays out of access logs.
    return `${this.env.WEB_ORIGIN}/wachtwoord-instellen${query}#${token}`;
  }
}
