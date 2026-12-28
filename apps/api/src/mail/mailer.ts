import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { API_ENV, type ApiEnv } from '../env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class Mailer implements OnApplicationShutdown {
  private readonly logger = new Logger(Mailer.name);
  private readonly transport: Transporter;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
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
    this.transport.sendMail({ from: this.env.MAIL_FROM, ...mail }).catch((error: unknown) => {
      // The address is personal data, so it stays out of the log.
      const { code, message } = error as { code?: string; message?: string };
      this.logger.error(`Sending "${mail.subject}" failed: ${code ?? message ?? 'unknown'}`);
    });
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}
