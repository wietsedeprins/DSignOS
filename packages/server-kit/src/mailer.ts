import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { z } from 'zod';
import { MAIL_ENV } from './tokens.js';

/** Settings of a service that sends mail. Links in it lead to WEB_ORIGIN. */
export const mailEnvSchema = z.object({
  WEB_ORIGIN: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  MAIL_FROM: z.string().min(3),
});
export type MailEnv = z.infer<typeof mailEnvSchema>;

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class Mailer implements OnApplicationShutdown {
  private readonly logger = new Logger(Mailer.name);
  private readonly transport: Transporter;

  constructor(@Inject(MAIL_ENV) private readonly env: MailEnv) {
    this.transport = createTransport({
      url: env.SMTP_URL,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  /**
   * Sends in the background: waiting would make a request slower for addresses that exist. When
   * sending fails, the receiver can still get a link through "forgot password".
   */
  send(mail: Mail): void {
    void this.deliver(mail);
  }

  /** Resolves when the mail server has taken it, or to false when that failed. Never rejects. */
  async deliver(mail: Mail): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.env.MAIL_FROM, ...mail });
      return true;
    } catch (error) {
      // The address is personal data, so it stays out of the log.
      const { code, message } = error as { code?: string; message?: string };
      this.logger.error(`Sending "${mail.subject}" failed: ${code ?? message ?? 'unknown'}`);
      return false;
    }
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}
