import { Logger } from '@nestjs/common';

export type MailTemplate = 'verify-email' | 'already-registered' | 'password-reset' | 'password-changed' | 'security-alert' | 'studio-invitation';

export interface Mailer {
  readonly configured: boolean;
  send(msg: { to: string; template: MailTemplate; data: Record<string, string> }): Promise<void>;
}
export interface SmsSender {
  readonly configured: boolean;
  send(msg: { to: string; text: string }): Promise<void>;
}
export const MAILER = Symbol('MAILER');
export const SMS_SENDER = Symbol('SMS_SENDER');

export class NotConfiguredError extends Error {
  readonly code = 'DELIVERY_NOT_CONFIGURED';
  constructor(channel: string) {
    super(`${channel} delivery is not configured`);
  }
}

/** Production default until a real provider is chosen (DECISIONS D-11). Fails loudly — never pretends to send. */
export class DisabledMailer implements Mailer {
  readonly configured = false;
  async send(): Promise<void> { throw new NotConfiguredError('Email'); }
}
export class DisabledSms implements SmsSender {
  readonly configured = false;
  async send(): Promise<void> { throw new NotConfiguredError('SMS'); }
}

/** Development only: writes messages (incl. one-time links) to the server log so flows can be exercised locally. */
export class DevLogMailer implements Mailer {
  readonly configured = true;
  private readonly log = new Logger('DevMailer');
  async send(m: { to: string; template: MailTemplate; data: Record<string, string> }): Promise<void> {
    this.log.warn(`[DEV ONLY] ${m.template} → ${m.to} ${JSON.stringify(m.data)}`);
  }
}
export class DevLogSms implements SmsSender {
  readonly configured = true;
  private readonly log = new Logger('DevSms');
  async send(m: { to: string; text: string }): Promise<void> {
    this.log.warn(`[DEV ONLY] sms → ${m.to}: ${m.text}`);
  }
}
